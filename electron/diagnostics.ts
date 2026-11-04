import { appendFile, rename, stat, writeFile } from 'node:fs/promises';
import * as path from 'node:path';

import { diagnosticLine, shouldPersist, type DiagnosticRecord } from '../src/shared/diagnostics';
import { lexiconFile } from './lexicon-store';

/**
 * El archivo de diagnóstico, al lado del léxico.
 *
 * Se guarda en la misma carpeta que `lexicon.json` por una razón práctica: es la
 * carpeta que el usuario ya eligió, ya sabe dónde está y puede abrir. Un log en
 * `AppData` no se consulta nunca.
 *
 * Escribe solo el proceso main: el renderer manda la línea ya formada y aquí solo
 * se persiste.
 */

/** `log-errors.log`, junto al archivo del léxico. */
export function diagnosticsFile(): string {
  return path.join(path.dirname(lexiconFile()), 'log-errors.log');
}

/**
 * Se lleva el registro a la carpeta nueva cuando el léxico se muda.
 *
 * El registro vive junto al léxico, así que mudarlo sin él deja la historia en la
 * carpeta vieja y lo nuevo en la nueva: dos archivos que hay que leer juntos para
 * entender una sesión de pruebas. Se mueve también su copia rotada, y sin ruido:
 * un registro de diagnóstico no puede hacer fallar una mudanza de datos del
 * usuario. Si no existe, o si el destino está en otro volumen y el renombrado no
 * vale, se queda donde estaba.
 */
export async function carryDiagnostics(fromFolder: string, toFolder: string): Promise<void> {
  if (path.resolve(fromFolder) === path.resolve(toFolder)) return;

  for (const suffix of ['', '.old']) {
    const name = `log-errors.log${suffix}`;

    try {
      await rename(path.join(fromFolder, name), path.join(toFolder, name));
    } catch {
      // No estaba, o no se pudo mover: el registro es descartable.
    }
  }
}

/**
 * Tope del archivo.
 *
 * Pasado el tope se guarda una copia como `log-errors.old.log` y se empieza de
 * cero. Un solo archivo viejo: interesa lo de la sesión de pruebas, no un
 * histórico de meses comiéndose el disco.
 */
const MAX_BYTES = 512 * 1024;

/** ¿Está Milo en modo desarrollo? Decide si se guarda todo o solo los fallos. */
function isDev(): boolean {
  return process.env['MILOPET_DEV'] === '1';
}

/**
 * Guarda una línea si corresponde.
 *
 * Devuelve `false` cuando el registro no se guarda, para que quien llama pueda
 * distinguir «se ignoró» de «falló el disco» sin mirar el archivo.
 */
export async function recordDiagnostic(record: DiagnosticRecord): Promise<boolean> {
  if (!shouldPersist(record, isDev())) return false;

  const file = diagnosticsFile();
  await rotateIfNeeded(file);
  await appendFile(file, `${diagnosticLine(record)}\n`, 'utf8');

  return true;
}

/** Si el archivo pasó el tope, se aparta y se deja uno nuevo. */
async function rotateIfNeeded(file: string): Promise<void> {
  let size: number;

  try {
    size = (await stat(file)).size;
  } catch {
    // Todavía no existe: no hay nada que rotar.
    return;
  }

  if (size < MAX_BYTES) return;

  try {
    await rename(file, `${file}.old`);
  } catch {
    // Si no se puede apartar (archivo abierto por otro programa), se sigue
    // escribiendo: perder la rotación es mejor que perder el diagnóstico.
    return;
  }

  await writeFile(file, '', 'utf8');
}
