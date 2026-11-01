import { nameScore, normalizePhrase } from './grammar';
import type { Destination } from './destinations';
import type { SteamGame } from './steam';

/**
 * Lo que hay instalado en el equipo, según el menú Inicio.
 *
 * Esto **no es el léxico** (decisión D17 del backlog de la fase 4): el léxico es
 * cómo llama el usuario a las cosas y vive en disco; este índice es lo que hay,
 * se lee cuando hace falta y no se guarda. Un índice guardado miente en cuanto
 * desinstalas algo.
 *
 * Vive en `shared/` porque el filtro es lógica pura y se prueba con nombres
 * escritos a mano, sin tocar el sistema de archivos.
 */

/** Un programa que Milo puede lanzar, con el nombre que se le enseña al usuario. */
export interface InstalledApp {
  /** Nombre legible: el del acceso directo sin extensión, o el que escribe Steam. */
  readonly name: string;
  /**
   * Adónde manda el índice.
   *
   * Es un destino y no una ruta porque un juego de Steam no tiene ruta que Milo
   * pueda abrir: tiene un número. Con el destino, quien construye la acción mira
   * el `kind` igual que en el léxico, y no hay dos formas de abrir lo mismo.
   */
  readonly launch: Destination;
}

/** Un acceso directo leído del menú Inicio, antes de filtrar. */
export interface Shortcut {
  readonly name: string;
  readonly path: string;
}

/**
 * Palabras que delatan un acceso que no lanza una aplicación.
 *
 * Desinstaladores, páginas de ayuda, licencias y registros de cambios aparecen
 * en el mismo menú que los programas, y confirmarlos sería enseñarle al usuario
 * un botón que rompe cosas. El filtro es por nombre y es heurística: algo puede
 * escaparse, y la salida barata es borrarlo en Ajustes.
 *
 * No se resuelve el destino del `.lnk` para distinguirlos: eso pide COM y no
 * aporta nada que el usuario no vea ya en el nombre.
 */
const NOISE =
  /\b(uninstall|uninstaller|desinstalar|desinstalacion|readme|leeme|license|licencia|website|sitio web|help|ayuda|changelog|cambios)\b/;

/** ¿Este nombre corresponde a un acceso que conviene esconder? */
export function isNoiseShortcut(name: string): boolean {
  return NOISE.test(normalizePhrase(name));
}

/**
 * Convierte los accesos leídos en la lista que Milo ofrece.
 *
 * - Fuera el ruido (ver `NOISE`).
 * - Fuera los duplicados: el mismo programa puede tener acceso por usuario y
 *   por equipo. Gana el primero, y por eso quien llama pasa la carpeta del
 *   usuario delante de la del sistema.
 * - Alfabético como orden base; el que busca reordena por parecido (D22).
 */
export function toInstalledApps(shortcuts: readonly Shortcut[]): InstalledApp[] {
  const seen = new Set<string>();
  const apps: InstalledApp[] = [];

  for (const shortcut of shortcuts) {
    const name = shortcut.name.trim();
    if (name.length === 0 || isNoiseShortcut(name)) continue;

    // La clave es el nombre normalizado: "Counter-Strike" y "counter strike"
    // son el mismo programa y no deben aparecer dos veces.
    const key = normalizePhrase(name);
    if (key.length === 0 || seen.has(key)) continue;

    seen.add(key);
    apps.push({ name, launch: { kind: 'app', path: shortcut.path } });
  }

  return apps.sort(byName);
}

/**
 * El índice completo: los accesos del menú Inicio más los juegos de Steam.
 *
 * El `.lnk` gana cuando un juego y su acceso directo se llaman igual: el acceso
 * abre el programa sin depender de que Steam esté corriendo, y ofrecer los dos
 * sería una lista con dos filas para la misma cosa.
 *
 * Vive aquí y no en `app-index.ts` porque la regla es lógica pura: el archivo del
 * main solo lee textos.
 */
export function toInstalledIndex(
  shortcuts: readonly Shortcut[],
  games: readonly SteamGame[],
): InstalledApp[] {
  const apps = toInstalledApps(shortcuts);
  const seen = new Set(apps.map((app) => normalizePhrase(app.name)));

  for (const game of games) {
    const key = normalizePhrase(game.name);
    if (key.length === 0 || seen.has(key)) continue;

    seen.add(key);
    apps.push({ name: game.name, launch: { kind: 'steam', appid: game.appid } });
  }

  return apps.sort(byName);
}

/** Alfabético y estable: el desempate de `rankInstalled` depende de esto. */
function byName(a: InstalledApp, b: InstalledApp): number {
  return normalizePhrase(a.name).localeCompare(normalizePhrase(b.name), 'es');
}

/**
 * Los programas que se parecen a lo dictado, del más al menos parecido (D22).
 *
 * La lista es lo que Milo enseña cuando una frase encaja con varios: en este
 * equipo hay tres «World of Warcraft», así que elegir uno en silencio sería
 * adivinar. Se ordena por parecido y, entre iguales, alfabético —el orden de
 * `toInstalledApps` ya es alfabético y el `sort` de JS es estable, así que el
 * desempate sale solo— para que «abre counter» deje `Counter-Strike` arriba.
 *
 * El parecido lo decide `nameScore` en la gramática, el mismo que usa la pista
 * del léxico: dos ideas de «se parece» darían listas y preguntas distintas.
 *
 * Devuelve vacío cuando nada se parece: una lista de postres no es una respuesta.
 */
export function rankInstalled(target: string, apps: readonly InstalledApp[]): InstalledApp[] {
  const wanted = normalizePhrase(target);
  if (wanted.length === 0) return [];

  const scored: { readonly app: InstalledApp; readonly score: number }[] = [];

  for (const app of apps) {
    const score = nameScore(wanted, normalizePhrase(app.name));
    if (score !== undefined) scored.push({ app, score });
  }

  return scored.sort((left, right) => left.score - right.score).map((entry) => entry.app);
}
