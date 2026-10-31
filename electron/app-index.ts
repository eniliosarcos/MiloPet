import { readdir } from 'node:fs/promises';
import * as path from 'node:path';

import { app } from 'electron';

import { toInstalledApps, type InstalledApp, type Shortcut } from '../src/shared/installed';

/**
 * Las dos carpetas del menú Inicio, en el orden que importa.
 *
 * Primero la del usuario y después la del equipo: si un acceso está en las dos
 * (Firefox suele estarlo), la deduplicación de `toInstalledApps` se queda con el
 * primero, y el del usuario es el que el usuario ve en su menú.
 */
function startMenuDirs(): string[] {
  const programData = process.env['ProgramData'] ?? 'C:\\ProgramData';

  return [
    path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    path.join(programData, 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
  ];
}

/** Los `.lnk` de una carpeta y sus subcarpetas, sin lanzar si no existe. */
async function readShortcuts(dir: string): Promise<Shortcut[]> {
  let entries;

  try {
    entries = await readdir(dir, { withFileTypes: true, recursive: true });
  } catch {
    // Una carpeta que no existe no es un error: el menú cambia de un equipo a
    // otro, y en el peor caso el índice sale vacío.
    return [];
  }

  return entries
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.lnk'))
    .map((entry) => ({
      name: entry.name.slice(0, -'.lnk'.length),
      path: path.join(entry.parentPath, entry.name),
    }));
}

/**
 * Lo instalado en este equipo, leído del menú Inicio.
 *
 * Se lee en cada llamada y no se guarda: son dos carpetas con un centenar de
 * accesos, tarda milisegundos, y un índice cacheado miente en cuanto instalas o
 * desinstalas algo (D20). El renderer lo pide al arrancar y otra vez cuando una
 * búsqueda no encuentra nada.
 */
export async function discoverInstalledApps(): Promise<InstalledApp[]> {
  const shortcuts: Shortcut[] = [];

  for (const dir of startMenuDirs()) {
    shortcuts.push(...(await readShortcuts(dir)));
  }

  return toInstalledApps(shortcuts);
}
