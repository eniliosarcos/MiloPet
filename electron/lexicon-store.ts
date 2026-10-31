import { app } from 'electron';
import { access, readFile, rename, writeFile } from 'node:fs/promises';
import * as path from 'node:path';

import type { LexiconDraft, LexiconEntry } from '../src/shared/lexicon';
import { checkEntry } from '../src/shared/lexicon';

/**
 * El archivo del léxico, y solo eso.
 *
 * Vive en `userData` y no en `config.json` a propósito: ahí están la posición y el
 * atajo, que son dos datos pequeños y críticos, y no queremos que un archivo que
 * crece se lleve por delante la ventana. Tampoco en `secrets/`: esto no es un
 * secreto, es una lista de nombres.
 *
 * El proceso main es el único dueño del archivo. El renderer lo lee por IPC y
 * pide cambios por IPC; así no hay dos escritores posibles.
 */

/** El nombre del archivo, separado para poder nombrarlo en los mensajes de error. */
export const LEXICON_FILE = 'lexicon.json';

/**
 * Versión del formato.
 *
 * Se guarda desde el primer día aunque hoy solo haya una: cambiar la forma de un
 * archivo que ya está en los equipos sin saber qué forma tiene es cómo se pierden
 * los datos de alguien.
 */
const FORMAT_VERSION = 1;

interface StoredLexicon {
  version: number;
  entries: LexiconEntry[];
}

function filePath(): string {
  return path.join(app.getPath('userData'), LEXICON_FILE);
}

/**
 * Lee el léxico guardado. Nunca lanza.
 *
 * Un archivo corrupto, a medio escribir o editado a mano no puede dejar a Milo sin
 * arrancar: sin léxico sigue abriendo la semilla, que es lo que hacía ayer.
 */
export async function readLexicon(): Promise<LexiconEntry[]> {
  try {
    const raw = await readFile(filePath(), 'utf8');
    const parsed = JSON.parse(raw) as Partial<StoredLexicon>;

    if (!Array.isArray(parsed.entries)) return [];

    return parsed.entries.filter(isEntry);
  } catch (error) {
    // Solo interesa en desarrollo: en producción, un archivo ausente es lo normal
    // la primera vez.
    if (process.env['MILOPET_DEV'] === '1' && !isMissing(error)) {
      console.debug('[milo] léxico ilegible, se usa la semilla:', error);
    }
    return [];
  }
}

/**
 * Guarda el léxico entero, de forma atómica.
 *
 * Se escribe a un temporal y se renombra: `rename` es atómico en el mismo volumen,
 * así que un corte de luz a mitad deja el archivo anterior entero en vez de uno a
 * medias que se leería como léxico vacío.
 */
export async function writeLexicon(entries: readonly LexiconEntry[]): Promise<void> {
  const payload: StoredLexicon = { version: FORMAT_VERSION, entries: [...entries] };
  const temporary = `${filePath()}.tmp`;

  await writeFile(temporary, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  await rename(temporary, filePath());
}

/** Añade o reemplaza un alias. Devuelve la lista completa, que es lo que se pinta. */
export async function upsertEntry(draft: LexiconDraft): Promise<LexiconEntry[]> {
  const check = checkEntry(draft);
  if (!check.ok) throw new Error(`Borrador inválido: ${check.failure}`);

  const entries = await readLexicon();
  const withoutPrevious = entries.filter((entry) => entry.alias !== check.entry.alias);

  await writeLexicon([...withoutPrevious, check.entry]);
  return readLexicon();
}

/** Borra un alias. Si no estaba, no es un error: el resultado es el mismo. */
export async function removeEntry(alias: string): Promise<LexiconEntry[]> {
  const entries = await readLexicon();
  const remaining = entries.filter((entry) => entry.alias !== alias);

  if (remaining.length !== entries.length) await writeLexicon(remaining);

  return remaining;
}

/** ¿Existe ese archivo? Es lo único que el módulo puro no podía comprobar. */
export async function existsFile(target: string): Promise<boolean> {
  try {
    await access(target);
    return true;
  } catch {
    return false;
  }
}

/** Un archivo editado a mano puede traer cualquier cosa: lo que no encaja se ignora. */
function isEntry(value: unknown): value is LexiconEntry {
  if (typeof value !== 'object' || value === null) return false;

  const candidate = value as Partial<LexiconEntry>;
  const target = candidate.target;

  return (
    typeof candidate.alias === 'string' &&
    typeof target === 'object' &&
    target !== null &&
    ((target.kind === 'url' && typeof target.url === 'string') ||
      (target.kind === 'app' && typeof target.path === 'string'))
  );
}

function isMissing(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as NodeJS.ErrnoException).code === 'ENOENT'
  );
}
