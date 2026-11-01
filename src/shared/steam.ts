import { normalizePhrase } from './grammar';
import { child, isVdfObject, parseVdf } from './vdf';

/**
 * Los juegos de Steam instalados en este equipo.
 *
 * Steam guarda la verdad en dos sitios de texto (D27): `steamapps/libraryfolders.vdf`
 * dice qué bibliotecas hay —en este equipo tres, en `C:`, `E:` y `F:`— y cada
 * `steamapps/appmanifest_<appid>.acf` dice el nombre del juego. Se leen tal cual:
 * sin registro, sin shell y sin módulo nativo.
 *
 * Vive en `shared/` porque todo esto es lógica pura sobre texto; quien toca el
 * disco es `electron/app-index.ts`.
 */

/** Un juego instalado: lo que Milo enseña y el número con el que Steam lo abre. */
export interface SteamGame {
  readonly appid: number;
  readonly name: string;
}

/**
 * El manifiesto de las bibliotecas compartidas de Steam.
 *
 * Aparece en **cada** biblioteca porque no es un juego: es donde Steam deja las
 * librerías que todos los juegos necesitan. Sin filtrarlo, «abre steamworks»
 * ofrecería una herramienta y abrirla no hace nada visible.
 */
const REDISTRIBUTABLES_APPID = 228980;

/**
 * Nombres que no son juegos aunque tengan manifiesto.
 *
 * Proton y las runtimes son capas de compatibilidad; SteamVR es una herramienta.
 * El filtro es por nombre y no por appid porque Valve publica versiones nuevas con
 * números nuevos, y una lista de números quedaría vieja en un mes.
 */
const NOT_A_GAME = /^(steamworks|steam linux runtime|proton|steamvr)/i;

/**
 * El bit de «instalado del todo» en `StateFlags`.
 *
 * Los manifiestos sobreviven a la desinstalación: quedan con este bit apagado.
 * Medido en este equipo, Nova Roma trae 6 (instalado + actualización pendiente) y
 * Half-Life 68 (instalado + solo depósitos compartidos), así que exigir
 * exactamente 4 dejaría fuera juegos que se abren bien. Se exige el bit, no el
 * número.
 */
const FULLY_INSTALLED = 4;

/**
 * Las carpetas de biblioteca, en el orden en que Steam las numeró.
 *
 * Acepta los dos formatos que existen en disco: el actual, donde cada número es
 * un nodo con su `path`, y el viejo, donde el número apunta la ruta directamente.
 * En el viejo conviven claves de estadísticas (`TimeNextStatsReport`,
 * `ContentStatsID`) que también son texto, y por eso solo se aceptan las que son
 * números: sin eso, la ruta «1234567890» entraría como biblioteca.
 */
export function steamLibraryPaths(text: string): string[] {
  const root = parseVdf(text);
  if (root === null) return [];

  const folders = child(root, 'libraryfolders');
  if (!isVdfObject(folders)) return [];

  const paths: string[] = [];

  for (const [key, value] of Object.entries(folders)) {
    if (typeof value === 'string') {
      if (/^\d+$/.test(key) && value.trim().length > 0) paths.push(value.trim());
      continue;
    }

    // Un nodo sin `path` (el `apps` de cada biblioteca cuelga del mismo nivel) no
    // es una biblioteca.
    const inside = child(value, 'path');
    if (typeof inside === 'string' && inside.trim().length > 0) paths.push(inside.trim());
  }

  return paths;
}

/**
 * Lee un `appmanifest_<appid>.acf`.
 *
 * Devuelve `null` sin lanzar cuando el archivo no es lo que dice ser: un
 * manifiesto a medio escribir por una actualización en curso se ignora y los
 * demás siguen leyéndose.
 */
export function steamGameOf(text: string): SteamGame | null {
  return readManifest(text)?.game ?? null;
}

/** El manifiesto leído, con el `StateFlags` que decide si está instalado. */
function readManifest(text: string): { readonly game: SteamGame; readonly flags?: number } | null {
  const root = parseVdf(text);
  if (root === null) return null;

  const state = child(root, 'appstate');
  if (!isVdfObject(state)) return null;

  const rawAppid = child(state, 'appid');
  const rawName = child(state, 'name');
  if (typeof rawAppid !== 'string' || typeof rawName !== 'string') return null;

  const appid = Number(rawAppid);
  if (!Number.isInteger(appid) || appid <= 0) return null;

  const name = rawName.trim();
  if (name.length === 0) return null;

  const rawFlags = child(state, 'stateflags');
  const flags = typeof rawFlags === 'string' ? Number(rawFlags) : undefined;

  return {
    game: { appid, name },
    flags: Number.isInteger(flags) ? flags : undefined,
  };
}

/** ¿Este manifiesto corresponde a un juego y no a una herramienta de Steam? */
export function isSteamGame(appid: number, name: string): boolean {
  return appid !== REDISTRIBUTABLES_APPID && !NOT_A_GAME.test(name);
}

/**
 * La lista de juegos que Milo ofrece, a partir de los manifiestos leídos.
 *
 * - Fuera lo que no es un juego (`isSteamGame`).
 * - Fuera el manifiesto que quedó de una desinstalación.
 * - Sin repetir: el mismo `appid` puede estar en dos bibliotecas.
 * - Alfabético, que es el orden base del resto del índice (D22 reordena por
 *   parecido después).
 */
export function toSteamGames(manifests: readonly string[]): SteamGame[] {
  const seen = new Set<number>();
  const games: SteamGame[] = [];

  for (const text of manifests) {
    const manifest = readManifest(text);
    if (manifest === null) continue;

    const { game, flags } = manifest;
    if (flags !== undefined && (flags & FULLY_INSTALLED) === 0) continue;
    if (!isSteamGame(game.appid, game.name)) continue;
    if (seen.has(game.appid)) continue;

    seen.add(game.appid);
    games.push(game);
  }

  return games.sort((a, b) => normalizePhrase(a.name).localeCompare(normalizePhrase(b.name), 'es'));
}
