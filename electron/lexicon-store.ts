import { app } from 'electron';
import { access, constants, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import * as path from 'node:path';

import type { LexiconLocation, LexiconLocationResult } from '../src/shared/ipc';
import type { LexiconDraft, LexiconEntry } from '../src/shared/lexicon';
import { checkEntry, checkMove } from '../src/shared/lexicon';
import { readConfig, writeConfig } from './config';

/**
 * El archivo del léxico, y solo eso.
 *
 * El contenido vive en la carpeta que el usuario elija; el puntero vive en
 * `config.json`. Esa separación es obligatoria: si el puntero estuviera junto al
 * archivo, mover el archivo se llevaría el puntero consigo y no habría forma de
 * encontrarlo.
 *
 * No vive en `config.json` (posición y atajo: dos datos pequeños y críticos; un
 * léxico que crece no puede llevárselos por delante) ni en `secrets/` (esto no es
 * un secreto, es una lista de nombres).
 *
 * El proceso main es el único dueño del archivo. El renderer lo lee por IPC y
 * pide cambios por IPC; así no hay dos escritores posibles.
 */

/** El nombre del archivo, separado para poder nombrarlo en los mensajes de error. */
export const LEXICON_FILE = 'lexicon.json';

/**
 * La carpeta por defecto: `Documentos\Milo`.
 *
 * Documentos y no `userData` porque el léxico no es un secreto y sí algo que el
 * usuario puede querer ver, copiar o respaldar. La subcarpeta es para no sembrar
 * Documentos de archivos sueltos.
 */
function defaultLexiconFile(): string {
  let base: string;

  try {
    base = app.getPath('documents');
  } catch {
    // Sin Documentos (perfil móvil, unidad de red caída) se vuelve al sitio
    // privado: mejor escondido que sin léxico.
    base = app.getPath('userData');
  }

  return path.join(base, 'Milo', LEXICON_FILE);
}

/** Ruta del archivo del léxico: la elegida por el usuario, o la de por defecto. */
export function lexiconFile(): string {
  return readConfig().lexiconPath ?? defaultLexiconFile();
}

/** El archivo de siempre, el que escribieron las versiones anteriores. */
function legacyLexiconFile(): string {
  return path.join(app.getPath('userData'), LEXICON_FILE);
}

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

/**
 * Lee un léxico. Nunca lanza.
 *
 * Un archivo corrupto, a medio escribir o editado a mano no puede dejar a Milo sin
 * arrancar: sin léxico sigue abriendo la semilla, que es lo que hacía ayer.
 */
async function readAt(file: string): Promise<LexiconEntry[]> {
  try {
    const raw = await readFile(file, 'utf8');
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

/** Lee el léxico que toca ahora mismo. */
export async function readLexicon(): Promise<LexiconEntry[]> {
  return readAt(lexiconFile());
}

/**
 * Guarda un léxico entero en una ruta, de forma atómica.
 *
 * Se escribe a un temporal y se renombra: `rename` es atómico en el mismo volumen,
 * así que un corte de luz a mitad deja el archivo anterior entero en vez de uno a
 * medias que se leería como léxico vacío. La carpeta se crea si no existe: es lo
 * que permite que la primera vez haya un `Documentos\Milo` que nadie hizo.
 */
async function writeAt(file: string, entries: readonly LexiconEntry[]): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });

  const payload: StoredLexicon = { version: FORMAT_VERSION, entries: [...entries] };
  const temporary = `${file}.tmp`;

  await writeFile(temporary, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  await rename(temporary, file);
}

/** Guarda el léxico en la ruta configurada. */
export async function writeLexicon(entries: readonly LexiconEntry[]): Promise<void> {
  await writeAt(lexiconFile(), entries);
}

/** ¿La carpeta existe y admite escritura? Un disco extraíble caído responde que no. */
async function isUsableFolder(folder: string): Promise<boolean> {
  try {
    const info = await stat(folder);

    if (!info.isDirectory()) return false;

    await access(folder, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/** Dónde vive el léxico y si se puede usar ahora mismo. */
export async function lexiconLocation(): Promise<LexiconLocation> {
  const file = lexiconFile();

  return { file, usable: await isUsableFolder(path.dirname(file)) };
}

/**
 * Prepara el léxico al arrancar, antes de abrir ventanas.
 *
 * Dos cosas: crear la carpeta por defecto (para que la primera vez exista) y
 * traerse el léxico que quedó en `userData` en las versiones anteriores. Se hace
 * aquí y no al leer porque la migración escribe, y leer no debe escribir.
 */
export async function prepareLexicon(): Promise<void> {
  const file = lexiconFile();

  try {
    await mkdir(path.dirname(file), { recursive: true });
  } catch {
    // Sin carpeta, ajustes lo dirá con `usable: false`. No es motivo para no
    // arrancar: la semilla sigue funcionando.
  }

  // Si ya hay una ruta elegida, la migración ya se hizo (o el usuario decidió).
  if (readConfig().lexiconPath !== undefined) return;

  await migrateLegacy(file);
}

/**
 * Trae el léxico viejo de `userData` a la ubicación nueva.
 *
 * Orden: escribir, releer, apuntar, borrar. Si algo falla se apunta al archivo
 * viejo y no se borra nada: perder los nombres del usuario por una migración
 * automática sería el peor fallo posible de esta pieza.
 */
async function migrateLegacy(target: string): Promise<void> {
  const legacy = legacyLexiconFile();
  if (path.resolve(legacy) === path.resolve(target)) return;
  if (!(await existsFile(legacy))) return;

  // Ya hay un léxico en el destino (restaurado de una copia, por ejemplo): no se
  // pisa. Se sigue con el del destino y el viejo se queda donde está.
  if (await existsFile(target)) return;

  try {
    const entries = await readAt(legacy);
    await writeAt(target, entries);

    if ((await readAt(target)).length !== entries.length) throw new Error('copia incompleta');

    writeConfig({ lexiconPath: target });
    await rm(legacy, { force: true });

    if (process.env['MILOPET_DEV'] === '1') {
      console.debug('[milo] léxico migrado a', target);
    }
  } catch {
    // Se sigue apuntando al archivo viejo hasta que el usuario decida movirlo.
    writeConfig({ lexiconPath: legacy });
  }
}

/**
 * Mueve el léxico a otra carpeta y borra el anterior.
 *
 * El orden importa: escribir, releer, apuntar y solo entonces borrar. Si se corta
 * a mitad, como mucho hay dos copias; nunca cero.
 */
export async function setLexiconFolder(folder: string): Promise<LexiconLocationResult> {
  const current = lexiconFile();
  const target = path.join(folder, LEXICON_FILE);

  const check = checkMove({
    current: path.resolve(current),
    target: path.resolve(target),
    targetExists: await existsFile(target),
    folderUsable: await isUsableFolder(folder),
  });

  if (!check.ok) return { ok: false, failure: check.failure };

  try {
    const entries = await readLexicon();
    await writeAt(target, entries);

    // Se relee antes de tocar la configuración: un archivo a medias se detecta
    // aquí y no en el arranque siguiente, sin léxico y sin saber por qué.
    if ((await readAt(target)).length !== entries.length) throw new Error('copia incompleta');

    writeConfig({ lexiconPath: target });
    await rm(current, { force: true });

    return { ok: true, location: await lexiconLocation() };
  } catch {
    return { ok: false, failure: 'unknown' };
  }
}

/** Añade o reemplaza un alias. Devuelve la lista completa, que es lo que se pinta. */
export async function upsertEntry(draft: LexiconDraft): Promise<LexiconEntry[]> {
  const check = checkEntry(draft);
  if (!check.ok) throw new Error(`Borrador inválido: ${check.failure}`);

  const entries = await readLexicon();
  const withoutPrevious = entries.filter((entry) => entry.alias !== check.entry.alias);

  await writeAt(lexiconFile(), [...withoutPrevious, check.entry]);
  return readLexicon();
}

/** Borra un alias. Si no estaba, no es un error: el resultado es el mismo. */
export async function removeEntry(alias: string): Promise<LexiconEntry[]> {
  const entries = await readLexicon();
  const remaining = entries.filter((entry) => entry.alias !== alias);

  if (remaining.length !== entries.length) await writeAt(lexiconFile(), remaining);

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
