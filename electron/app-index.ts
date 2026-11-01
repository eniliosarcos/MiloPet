import { readdir, readFile } from 'node:fs/promises';
import * as path from 'node:path';

import { app } from 'electron';

import { toInstalledIndex, type InstalledApp, type Shortcut } from '../src/shared/installed';
import { steamLibraryPaths, toSteamGames, type SteamGame } from '../src/shared/steam';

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

/**
 * Dónde puede estar Steam.
 *
 * Es una lista corta y fija a propósito (D27): el registro diría la ruta exacta,
 * pero leerlo pide permisos y una dependencia para ahorrar dos intentos de
 * `readdir`. Si Steam vive en otro sitio, el índice simplemente no trae juegos y
 * el resto de Milo sigue funcionando.
 */
function steamRoots(): string[] {
  const programFilesX86 = process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)';
  const programFiles = process.env['ProgramFiles'] ?? 'C:\\Program Files';

  return [path.join(programFilesX86, 'Steam'), path.join(programFiles, 'Steam')];
}

/** Un archivo de texto, o `null` si no se puede leer. Nada de esto es un error. */
async function readText(file: string): Promise<string | null> {
  try {
    return await readFile(file, 'utf8');
  } catch {
    // Una biblioteca en un disco desconectado no es un fallo: se salta.
    return null;
  }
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
 * Los juegos instalados de Steam, leídos donde Steam los escribe (D27).
 *
 * `libraryfolders.vdf` dice qué bibliotecas hay y cada `appmanifest_<appid>.acf`
 * dice el nombre del juego. Se lee todo de una vez: son textos pequeños y el
 * índice no se guarda, así que un juego desinstalado desaparece solo.
 */
async function readSteamGames(): Promise<SteamGame[]> {
  for (const root of steamRoots()) {
    const folders = await readText(path.join(root, 'steamapps', 'libraryfolders.vdf'));
    if (folders === null) continue;

    const manifests: string[] = [];

    for (const library of steamLibraryPaths(folders)) {
      const steamapps = path.join(library, 'steamapps');

      let files: string[];
      try {
        files = await readdir(steamapps);
      } catch {
        continue;
      }

      for (const file of files) {
        if (!/^appmanifest_\d+\.acf$/.test(file)) continue;

        const text = await readText(path.join(steamapps, file));
        if (text !== null) manifests.push(text);
      }
    }

    return toSteamGames(manifests);
  }

  return [];
}

/**
 * Lo instalado en este equipo: el menú Inicio y los juegos de Steam.
 *
 * Se lee en cada llamada y no se guarda: son dos carpetas con un centenar de
 * accesos y unos pocos textos, tarda milisegundos, y un índice cacheado miente en
 * cuanto instalas o desinstalas algo (D20). El renderer lo pide al arrancar y otra
 * vez cuando una búsqueda no encuentra nada.
 */
export async function discoverInstalledApps(): Promise<InstalledApp[]> {
  const shortcuts: Shortcut[] = [];

  for (const dir of startMenuDirs()) {
    shortcuts.push(...(await readShortcuts(dir)));
  }

  return toInstalledIndex(shortcuts, await readSteamGames());
}
