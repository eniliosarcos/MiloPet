import { editDistance, normalizePhrase } from './grammar';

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

/** Un programa que Milo puede lanzar, con el nombre que enseña el menú Inicio. */
export interface InstalledApp {
  /** Nombre legible, sin la extensión del acceso directo. */
  readonly name: string;
  /** La ruta del `.lnk` que lo lanza, ya absoluta. */
  readonly path: string;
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
    apps.push({ name, path: shortcut.path });
  }

  return apps.sort((a, b) => normalizePhrase(a.name).localeCompare(normalizePhrase(b.name), 'es'));
}

/**
 * Ediciones que se toleran antes de dejar de llamar «parecido» a un nombre.
 *
 * Es la misma tolerancia que usa la pista de `nearestName`: una para ejecutar,
 * dos o tres para ofrecer. Más allá, la lista enseña programas que no tienen
 * nada que ver y la pregunta deja de ser útil.
 */
const SIMILAR_LIMIT = 3;

/**
 * Los programas que se parecen a lo dictado, del más al menos parecido (D22).
 *
 * La lista es lo que Milo enseña cuando una frase encaja con varios: en este
 * equipo hay tres «World of Warcraft», así que elegir uno en silencio sería
 * adivinar. Se ordena por parecido y, entre iguales, alfabético —el orden de
 * `toInstalledApps` ya es alfabético y el `sort` de JS es estable, así que el
 * desempate sale solo— para que «abre counter» deje `Counter-Strike` arriba.
 *
 * Devuelve vacío cuando nada se parece: una lista de postres no es una respuesta.
 */
export function rankInstalled(target: string, apps: readonly InstalledApp[]): InstalledApp[] {
  const wanted = normalizePhrase(target);
  if (wanted.length === 0) return [];

  const scored: { readonly app: InstalledApp; readonly score: number }[] = [];

  for (const app of apps) {
    const score = similarity(wanted, normalizePhrase(app.name));
    if (score !== undefined) scored.push({ app, score });
  }

  return scored.sort((left, right) => left.score - right.score).map((entry) => entry.app);
}

/**
 * Parecido de un nombre con lo dictado: 0 es idéntico y sube con la distancia.
 *
 * `undefined` es «no se parece lo suficiente». El prefijo cuenta como casi
 * idéntico porque dictar «counter» para «Counter-Strike» no es un error: es el
 * nombre corto del programa. Sin esa regla, la distancia de edición nunca lo
 * alcanzaría y el juego no aparecería en la lista.
 */
function similarity(target: string, name: string): number | undefined {
  if (name === target) return 0;
  if (name.startsWith(target)) return 1;

  const distance = editDistance(target, name, SIMILAR_LIMIT);
  return distance > SIMILAR_LIMIT ? undefined : distance + 1;
}
