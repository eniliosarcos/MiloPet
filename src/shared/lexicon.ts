import { isAllowedAppPath, normalizeUrl } from './actions';
import type { Destination, DestinationMap } from './destinations';
import { normalizeAlias } from './grammar';

/**
 * El léxico: los nombres que Milo aprende en este equipo.
 *
 * Es un diccionario, no un modelo (decisión D2 del backlog). Se puede leer, se
 * puede borrar y no generaliza: si guardas "spotify", "espotifai" no pasa a
 * existir por arte de magia. Eso es una ventaja, no una carencia: un alias
 * equivocado se ve y se quita.
 *
 * Vive en `shared/` porque la validación tiene que ser la misma al guardar y al
 * ejecutar, y porque se prueba sin tocar disco. El archivo lo escribe el proceso
 * main, que es el único con permiso para hacerlo.
 */

/** Un nombre aprendido y adónde lleva. */
export interface LexiconEntry {
  readonly alias: string;
  readonly target: Destination;
}

/**
 * Lo que llega desde ajustes: texto escrito por una persona, sin validar.
 *
 * Se pide `url` o `path` y no un `Destination` armado a mano para que el tipo no
 * permita colar un destino sin pasar por la validación.
 */
export type LexiconDraft =
  | { readonly alias: string; readonly url: string }
  | { readonly alias: string; readonly path: string };

/** Los motivos por los que un borrador no sirve, ya clasificados. */
export type LexiconFailure = 'alias' | 'url' | 'path';

export type LexiconCheck =
  | { readonly ok: true; readonly entry: LexiconEntry }
  | { readonly ok: false; readonly failure: LexiconFailure };

/**
 * Convierte lo escrito por una persona en una entrada utilizable, o dice por qué no.
 *
 * El alias se normaliza con la misma función que usa la gramática al buscar; si no,
 * guardarías una cosa y se buscaría otra.
 */
export function checkEntry(draft: LexiconDraft): LexiconCheck {
  const alias = normalizeAlias(draft.alias ?? '');
  if (alias.length === 0) return { ok: false, failure: 'alias' };

  if ('url' in draft) {
    const url = normalizeUrl(draft.url);
    return url
      ? { ok: true, entry: { alias, target: { kind: 'url', url } } }
      : { ok: false, failure: 'url' };
  }

  const path = (draft.path ?? '').trim();
  return isAllowedAppPath(path)
    ? { ok: true, entry: { alias, target: { kind: 'app', path } } }
    : { ok: false, failure: 'path' };
}

/**
 * Junta la semilla con lo aprendido.
 *
 * Lo aprendido gana: si alguien decide que "youtube" es otra cosa, su decisión
 * manda sobre la tabla de fábrica. Es la única forma de corregir una semilla sin
 * publicar una versión nueva.
 */
export function toDestinationMap(
  learned: readonly LexiconEntry[],
  seed: DestinationMap,
): DestinationMap {
  const map: Record<string, Destination> = { ...seed };

  for (const entry of learned) map[entry.alias] = entry.target;

  return map;
}

/** Por qué no se mueve el léxico a la carpeta que pidió el usuario. */
export type LexiconMoveRefusal = 'same' | 'exists' | 'unreachable';

export type LexiconMoveCheck =
  { readonly ok: true } | { readonly ok: false; readonly failure: LexiconMoveRefusal };

/**
 * Decide si el léxico se puede mover a otra carpeta.
 *
 * Vive aquí y no en el proceso main porque es la parte que se puede equivocar en
 * silencio: mover el archivo del usuario y borrar el anterior no admite un "más
 * o menos". Las rutas llegan ya resueltas (`path.resolve`), que es lo único que
 * hace comparables dos caminos de Windows.
 *
 * Las tres negativas son distintas a propósito:
 * - `same`: ya vive ahí, no hay nada que mover.
 * - `exists`: hay otro `lexicon.json` en el destino. No se pisa ni se fusiona:
 *   fusionar dos léxicos es cómo un alias se pisa sin que nadie lo vea.
 * - `unreachable`: la carpeta no existe o no admite escritura (disco extraíble
 *   desconectado, permisos).
 */
export function checkMove(input: {
  readonly current: string;
  readonly target: string;
  readonly targetExists: boolean;
  readonly folderUsable: boolean;
}): LexiconMoveCheck {
  if (input.current === input.target) return { ok: false, failure: 'same' };
  if (!input.folderUsable) return { ok: false, failure: 'unreachable' };
  if (input.targetExists) return { ok: false, failure: 'exists' };

  return { ok: true };
}
