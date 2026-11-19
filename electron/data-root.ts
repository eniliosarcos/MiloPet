import { app } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';

import type { DataRootPointer } from '../src/shared/storage';
import { decideDataRoot, sanitizeDataRootPointer } from '../src/shared/storage';

/**
 * La carpeta única de Milo, y la mudanza desde `AppData`.
 *
 * Todo cuelga de aquí: `config.json`, `secrets/`, el léxico y el registro. Lo único
 * que se queda en `AppData` es `location.json`, porque un config no puede decir
 * dónde está el config.
 *
 * La mudanza copia, no borra: si algo falla, lo viejo sigue en `AppData` y Milo
 * arranca desde ahí como antes de este cambio. Borrar el original es una decisión
 * aparte, y no la toma este archivo.
 */

const POINTER_FILE = 'location.json';
const CONFIG_FILE = 'config.json';
const SECRETS_FOLDER = 'secrets';

let resolved: string | null = null;

/**
 * La carpeta de Milo. Antes de `ensureDataRoot()` devuelve `AppData`, que es donde
 * estaban las cosas: nunca una ruta a medio decidir.
 */
export function dataRoot(): string {
  return resolved ?? app.getPath('userData');
}

function pointerFile(): string {
  return path.join(app.getPath('userData'), POINTER_FILE);
}

function documentsDir(): string {
  try {
    return app.getPath('documents');
  } catch {
    // Perfil móvil o unidad de red caída: mejor escondido que sin carpeta.
    return app.getPath('userData');
  }
}

function readPointer(): DataRootPointer | undefined {
  try {
    return sanitizeDataRootPointer(JSON.parse(fs.readFileSync(pointerFile(), 'utf-8')));
  } catch {
    return undefined;
  }
}

/**
 * El `lexiconPath` del config anterior, leído crudo.
 *
 * No se usa `readConfig()`: el config nuevo todavía no existe, y llamarlo aquí
 * cerraría el círculo de «el config necesita la carpeta, la carpeta necesita el
 * config».
 */
function legacyLexiconPath(): string | undefined {
  try {
    const raw = JSON.parse(
      fs.readFileSync(path.join(app.getPath('userData'), CONFIG_FILE), 'utf-8'),
    ) as Record<string, unknown>;
    const value = raw['lexiconPath'];

    return typeof value === 'string' ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Copia sin pisar: lo que ya está en la carpeta nueva manda. */
function copyIfMissing(from: string, to: string): boolean {
  if (!fs.existsSync(from) || fs.existsSync(to)) return false;

  fs.copyFileSync(from, to);
  return true;
}

/**
 * Fija la carpeta y, la primera vez, se lleva lo que vivía en `AppData`.
 *
 * Devuelve lo que hizo para poder dejarlo en el registro: una mudanza silenciosa es
 * indistinguible de un config perdido.
 */
export function ensureDataRoot(): { root: string; moved: string[]; failed: string[] } {
  const moved: string[] = [];
  const failed: string[] = [];
  const pointer = readPointer();
  const root = decideDataRoot({
    pointer,
    legacyLexiconPath: legacyLexiconPath(),
    documentsDir: documentsDir(),
  });

  try {
    fs.mkdirSync(root, { recursive: true });
  } catch (error) {
    failed.push(`carpeta ${root}: ${(error as Error).message}`);
    resolved = app.getPath('userData');

    return { root: resolved, moved, failed };
  }

  if (!pointer) {
    try {
      if (
        copyIfMissing(path.join(app.getPath('userData'), CONFIG_FILE), path.join(root, CONFIG_FILE))
      ) {
        moved.push(CONFIG_FILE);
      }

      const from = path.join(app.getPath('userData'), SECRETS_FOLDER);
      const to = path.join(root, SECRETS_FOLDER);
      if (fs.existsSync(from)) {
        fs.mkdirSync(to, { recursive: true });
        for (const name of fs.readdirSync(from)) {
          if (copyIfMissing(path.join(from, name), path.join(to, name))) {
            moved.push(`${SECRETS_FOLDER}/${name}`);
          }
        }
      }

      // El puntero va al final: apuntar a una carpeta a medias dejaría a Milo sin
      // atajo y sin clave sin que nadie hubiera decidido eso.
      fs.writeFileSync(pointerFile(), JSON.stringify({ dataRoot: root }, null, 2), 'utf-8');
    } catch (error) {
      failed.push(`mudanza a ${root}: ${(error as Error).message}`);
      resolved = app.getPath('userData');

      return { root: resolved, moved, failed };
    }
  }

  resolved = root;

  return { root, moved, failed };
}

/** Cambia la carpeta en caliente y lo apunta. Lo usa la mudanza desde Ajustes. */
export function setDataRoot(root: string): void {
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(pointerFile(), JSON.stringify({ dataRoot: root }, null, 2), 'utf-8');
  resolved = root;
}

/**
 * Se lleva el config y la clave a la carpeta nueva.
 *
 * Copia y **pisa**: a diferencia del registro, el config de esta instalación es el
 * estado vivo —atajo, calibraciones, marcas de aviso— y una copia vieja que hubiera
 * en el destino no puede devolverlo al pasado. El original se queda donde estaba: si
 * algo falla antes de apuntar la carpeta nueva, Milo sigue arrancando con él.
 */
export function carryDataFiles(from: string, to: string): string[] {
  if (path.resolve(from) === path.resolve(to)) return [];

  const moved: string[] = [];

  const configFrom = path.join(from, CONFIG_FILE);
  if (fs.existsSync(configFrom)) {
    fs.mkdirSync(to, { recursive: true });
    fs.copyFileSync(configFrom, path.join(to, CONFIG_FILE));
    moved.push(CONFIG_FILE);
  }

  const secretsFrom = path.join(from, SECRETS_FOLDER);
  if (fs.existsSync(secretsFrom)) {
    const secretsTo = path.join(to, SECRETS_FOLDER);
    fs.mkdirSync(secretsTo, { recursive: true });
    for (const name of fs.readdirSync(secretsFrom)) {
      fs.copyFileSync(path.join(secretsFrom, name), path.join(secretsTo, name));
      moved.push(`${SECRETS_FOLDER}/${name}`);
    }
  }

  return moved;
}
