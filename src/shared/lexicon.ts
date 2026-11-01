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

/**
 * Un nombre aprendido y adónde lleva.
 *
 * Desde el formato v2 hay **un nombre canónico** y sus **alias**: el canónico es
 * lo que Milo enseña y lo que se pregunta («¿Era Steam?»), y los alias son las
 * formas en que el usuario lo dice —incluidas las que el STT estropea—. Sin esa
 * separación, guardar «stiim» hacía que la pregunta ofreciera «stiim» en vez del
 * programa.
 */
export interface LexiconEntry {
  readonly canonical: string;
  readonly target: Destination;
  readonly aliases: readonly string[];
}

/**
 * Lo que llega desde ajustes o desde el aprendizaje: texto sin validar.
 *
 * `canonical` es opcional: cuando no viene, el alias es también el nombre
 * canónico (alta manual). En el aprendizaje sí viene, porque el nombre bueno lo
 * conoce Milo y el alias es lo que dijo el usuario.
 */
export type LexiconDraft =
  | { readonly alias: string; readonly canonical?: string; readonly url: string }
  | { readonly alias: string; readonly canonical?: string; readonly path: string }
  | { readonly alias: string; readonly canonical?: string; readonly appid: number };

/** Los motivos por los que un borrador no sirve, ya clasificados. */
export type LexiconFailure = 'alias' | 'url' | 'path' | 'appid';

/** Por qué no se pudo aplicar un cambio sobre lo ya aprendido. */
export type LexiconConflict = 'conflict';

export type LexiconCheck =
  | { readonly ok: true; readonly entry: LexiconEntry }
  | { readonly ok: false; readonly failure: LexiconFailure };

/**
 * Qué se aprendió, para poder deshacerlo.
 *
 * Aprender sin poder desaprender es cómo se enseña mal para siempre: en cuanto
 * «stiim» queda guardado, «abre stiim» ya no pregunta y abre lo que apunte. Este
 * recibo viaja hasta la burbuja, que enseña «Aprendí: stiim → steam» con un
 * botón para deshacer.
 */
export interface LearnReceipt {
  /** Lo que dijo el usuario, ya normalizado. */
  readonly alias: string;
  /** El nombre que Milo enseña. */
  readonly canonical: string;
  readonly target: Destination;
  /** `true` si la entrada nació con este aprendizaje (deshacer la borra entera). */
  readonly created: boolean;
}

export type LexiconApply =
  | { readonly ok: true; readonly entries: LexiconEntry[]; readonly receipt: LearnReceipt }
  | { readonly ok: false; readonly failure: LexiconConflict };

/** ¿Dos destinos apuntan al mismo sitio? */
export function sameTarget(a: Destination, b: Destination): boolean {
  if (a.kind === 'url') return b.kind === 'url' && a.url === b.url;
  if (a.kind === 'app') return b.kind === 'app' && a.path === b.path;

  return b.kind === 'steam' && a.appid === b.appid;
}

/** Todos los nombres por los que responde una entrada. */
export function namesOf(entry: LexiconEntry): string[] {
  return [entry.canonical, ...entry.aliases];
}

/**
 * Convierte lo escrito por una persona en una entrada utilizable, o dice por qué no.
 *
 * El alias se normaliza con la misma función que usa la gramática al buscar; si no,
 * guardarías una cosa y se buscaría otra.
 */
export function checkEntry(draft: LexiconDraft): LexiconCheck {
  const alias = normalizeAlias(draft.alias ?? '');
  if (alias.length === 0) return { ok: false, failure: 'alias' };

  const canonical = normalizeAlias(draft.canonical ?? draft.alias ?? '');
  if (canonical.length === 0) return { ok: false, failure: 'alias' };

  const aliases = alias === canonical ? [] : [alias];

  if ('url' in draft) {
    const url = normalizeUrl(draft.url);
    return url
      ? { ok: true, entry: { canonical, target: { kind: 'url', url }, aliases } }
      : { ok: false, failure: 'url' };
  }

  if ('appid' in draft) {
    const appid = draft.appid;
    return Number.isInteger(appid) && appid >= 1
      ? { ok: true, entry: { canonical, target: { kind: 'steam', appid }, aliases } }
      : { ok: false, failure: 'appid' };
  }

  const path = (draft.path ?? '').trim();
  return isAllowedAppPath(path)
    ? { ok: true, entry: { canonical, target: { kind: 'app', path }, aliases } }
    : { ok: false, failure: 'path' };
}

/**
 * Aplica una entrada nueva sobre lo aprendido.
 *
 * Une por **destino y nombre canónico**: aprender «stiim» cuando ya está «steam»
 * no crea una segunda fila, añade un alias a la que hay.
 *
 * Si algún nombre ya pertenece a **otro destino**, se rechaza. No se pisa en
 * silencio: un alias que significa dos cosas es una pregunta, no un dato, y la
 * pregunta la hace quien llama (con la lista de candidatos).
 */
export function applyEntry(
  entries: readonly LexiconEntry[],
  candidate: LexiconEntry,
): LexiconApply {
  const incoming = namesOf(candidate);

  for (const name of incoming) {
    const owner = entries.find((entry) => namesOf(entry).includes(name));
    if (owner && !sameTarget(owner.target, candidate.target)) {
      return { ok: false, failure: 'conflict' };
    }
  }

  const existing = entries.find(
    (entry) =>
      entry.canonical === candidate.canonical && sameTarget(entry.target, candidate.target),
  );
  const spoken = candidate.aliases[0] ?? candidate.canonical;

  if (!existing) {
    return {
      ok: true,
      entries: [...entries, candidate],
      receipt: {
        alias: spoken,
        canonical: candidate.canonical,
        target: candidate.target,
        created: true,
      },
    };
  }

  const merged: LexiconEntry = {
    ...existing,
    aliases: [...new Set([...existing.aliases, ...candidate.aliases])],
  };

  return {
    ok: true,
    entries: entries.map((entry) => (entry === existing ? merged : entry)),
    receipt: {
      alias: spoken,
      canonical: existing.canonical,
      target: existing.target,
      created: false,
    },
  };
}

/** Deshace un aprendizaje: quita el alias, o la entrada entera si nació con él. */
export function undoLearn(entries: readonly LexiconEntry[], receipt: LearnReceipt): LexiconEntry[] {
  if (receipt.created) {
    return entries.filter(
      (entry) =>
        !(entry.canonical === receipt.canonical && sameTarget(entry.target, receipt.target)),
    );
  }

  return entries.map((entry) =>
    entry.canonical === receipt.canonical && sameTarget(entry.target, receipt.target)
      ? { ...entry, aliases: entry.aliases.filter((alias) => alias !== receipt.alias) }
      : entry,
  );
}

/**
 * Quita un nombre.
 *
 * Si es el canónico, se va la entrada entera: borrar el nombre de un programa
 * sin borrar sus alias dejaría alias apuntando a algo que ya no se enseña.
 */
export function removeName(entries: readonly LexiconEntry[], name: string): LexiconEntry[] {
  const remaining: LexiconEntry[] = [];

  for (const entry of entries) {
    if (entry.canonical === name) continue;

    const aliases = entry.aliases.filter((alias) => alias !== name);
    remaining.push(aliases.length === entry.aliases.length ? entry : { ...entry, aliases });
  }

  return remaining;
}

/** El nombre canónico de quien responde a `name`, si hay alguien. */
export function canonicalOf(name: string, entries: readonly LexiconEntry[]): string | undefined {
  return entries.find((entry) => namesOf(entry).includes(name))?.canonical;
}

/** La entrada que responde a `name`, si hay una. */
export function entryOf(name: string, entries: readonly LexiconEntry[]): LexiconEntry | undefined {
  return entries.find((entry) => namesOf(entry).includes(name));
}

/**
 * Junta la semilla con lo aprendido.
 *
 * Lo aprendido gana: si alguien decide que "youtube" es otra cosa, su decisión
 * manda sobre la tabla de fábrica. Es la única forma de corregir una semilla sin
 * publicar una versión nueva.
 *
 * Lo que **no** hace es elegir entre dos entradas que reclaman el mismo nombre:
 * el archivo es editable a mano, así que pueden existir dos, y quedarse con la
 * última convierte la duda en una decisión silenciosa. Esos nombres se dejan
 * fuera del mapa a propósito; quien busca los ofrece en la lista (`Orders`).
 */
export function toDestinationMap(
  learned: readonly LexiconEntry[],
  seed: DestinationMap,
): DestinationMap {
  const map: Record<string, Destination> = { ...seed };
  const ambiguous = ambiguousNames(learned);

  for (const entry of learned) {
    for (const name of namesOf(entry)) {
      if (ambiguous.has(name)) continue;
      map[name] = entry.target;
    }
  }

  return map;
}

/**
 * Los nombres que dos entradas se disputan, con destinos distintos.
 *
 * El léxico se escribe con `applyEntry`, que ya rechaza el duplicado, pero el
 * archivo vive en `Documentos\Milo` y está pensado para poder tocarlo a mano.
 * Una edición puede dejar «warcraft» en dos programas, y eso no es un dato: es
 * una pregunta. Dos entradas que apuntan al mismo destino no se disputan nada.
 */
export function ambiguousNames(entries: readonly LexiconEntry[]): ReadonlySet<string> {
  const owners = new Map<string, Destination>();
  const disputed = new Set<string>();

  for (const entry of entries) {
    for (const name of namesOf(entry)) {
      const owner = owners.get(name);

      if (owner === undefined) {
        owners.set(name, entry.target);
      } else if (!sameTarget(owner, entry.target)) {
        disputed.add(name);
      }
    }
  }

  return disputed;
}

/**
 * Lee lo guardado en disco, sea formato v1 (una fila por alias) o v2.
 *
 * v1 se convierte al vuelo y sin perder nada: dos alias del mismo destino pasan a
 * ser una entrada con un canónico y un alias. La conversión se guarda la próxima
 * vez que se escriba.
 */
export function parseStored(raw: readonly unknown[]): LexiconEntry[] {
  const modern: LexiconEntry[] = [];
  const legacy: { alias: string; target: Destination }[] = [];

  for (const value of raw) {
    const modernEntry = asModern(value);
    if (modernEntry) {
      modern.push(modernEntry);
      continue;
    }

    const legacyEntry = asLegacy(value);
    if (legacyEntry) legacy.push(legacyEntry);
  }

  let result = [...modern];

  for (const old of legacy) {
    const existing = result.find((entry) => sameTarget(entry.target, old.target));

    result = existing
      ? result.map((entry) =>
          entry === existing ? { ...entry, aliases: [...entry.aliases, old.alias] } : entry,
        )
      : [...result, { canonical: old.alias, target: old.target, aliases: [] }];
  }

  return result;
}

function asModern(value: unknown): LexiconEntry | null {
  if (typeof value !== 'object' || value === null) return null;

  const candidate = value as Partial<LexiconEntry>;
  if (typeof candidate.canonical !== 'string') return null;
  if (!Array.isArray(candidate.aliases)) return null;
  if (!candidate.aliases.every((alias) => typeof alias === 'string')) return null;

  const target = asTarget(candidate.target);
  return target ? { canonical: candidate.canonical, target, aliases: candidate.aliases } : null;
}

function asLegacy(value: unknown): { alias: string; target: Destination } | null {
  if (typeof value !== 'object' || value === null) return null;

  const candidate = value as { alias?: unknown; target?: unknown };
  if (typeof candidate.alias !== 'string') return null;

  const target = asTarget(candidate.target);
  return target ? { alias: candidate.alias, target } : null;
}

/** Un destino editado a mano puede traer cualquier cosa: lo que no encaja se ignora. */
function asTarget(value: unknown): Destination | null {
  if (typeof value !== 'object' || value === null) return null;

  const target = value as { kind?: unknown; url?: unknown; path?: unknown; appid?: unknown };
  if (target.kind === 'url' && typeof target.url === 'string') {
    return { kind: 'url', url: target.url };
  }
  if (target.kind === 'app' && typeof target.path === 'string') {
    return { kind: 'app', path: target.path };
  }
  // Los juegos de Steam llegaron después de v2 y no rompen el formato: la
  // entrada gana un `kind` más. Una versión anterior de Milo ignora estas
  // entradas en vez de confundirlas con otra cosa.
  if (
    target.kind === 'steam' &&
    typeof target.appid === 'number' &&
    Number.isInteger(target.appid) &&
    target.appid >= 1
  ) {
    return { kind: 'steam', appid: target.appid };
  }

  return null;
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
