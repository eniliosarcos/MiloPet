import type { MiloAction } from './actions';
import type { Destination, DestinationMap } from './destinations';

/**
 * La gramática: de una frase dictada a una acción del catálogo.
 *
 * Es lo que Milo entiende hoy, y es deliberadamente tonto. No hay modelo, no hay
 * red y no hay latencia: un verbo en imperativo y un objeto. Todo lo que no encaja
 * sale por uno de los casos de `ParsedCommand`, y quien llama decide si pregunta
 * o se calla.
 *
 * Vive en `shared/` porque es lógica pura y se prueba con frases escritas a mano.
 * La resolución difusa —"espotifai" cuando existe "spotify"— no está aquí: esto
 * entiende lo que dice la tabla, y punto. Adivinar es otra decisión, con su propio
 * riesgo, y llega después.
 */

/** Los verbos que Milo reconoce, aunque todavía no sepa cumplirlos todos. */
export type CommandVerb = 'open' | 'move' | 'close' | 'shutdown';

/** Lo que salió de una frase. */
export type ParsedCommand =
  /** Una acción lista para ejecutar, ya validable por el catálogo. */
  | { readonly kind: 'action'; readonly action: MiloAction }
  /** El verbo se entiende y el objeto no está en el mapa. */
  | { readonly kind: 'unknown-target'; readonly verb: CommandVerb; readonly target: string }
  /** El verbo se entiende y no hay objeto: "abre". */
  | { readonly kind: 'missing-target'; readonly verb: CommandVerb }
  /** El verbo se reconoce a propósito para poder decir que no se hace. */
  | { readonly kind: 'unsupported-verb'; readonly verb: CommandVerb }
  /** No se entendió ni el verbo. */
  | { readonly kind: 'unknown-verb' };

/**
 * Verbos en imperativo. Se listan las formas que la gente dice de verdad, no
 * todas las del diccionario: cada sinónimo de más es una palabra que puede
 * chocar con un nombre propio.
 */
const VERBS: Readonly<Record<string, CommandVerb>> = {
  abre: 'open',
  abrir: 'open',
  abreme: 'open',
  abrirme: 'open',
  lanza: 'open',
  inicia: 'open',
  mueve: 'move',
  mover: 'move',
  muevete: 'move',
  mueveme: 'move',
  cierra: 'close',
  cerrar: 'close',
  cierrame: 'close',
  apaga: 'shutdown',
  apagar: 'shutdown',
  apagame: 'shutdown',
};

/**
 * Números que el dictado puede dejar en letra.
 *
 * `smart_format` de Deepgram suele convertir "tres" en "3", pero no siempre, y un
 * "pantalla tres" que no se entiende es un fallo tonto de explicar.
 */
const NUMBER_WORDS: Readonly<Record<string, number>> = {
  uno: 1,
  una: 1,
  dos: 2,
  tres: 3,
  cuatro: 4,
  cinco: 5,
  seis: 6,
};

/** Artículos que se comen antes del objeto: "abre **la** wikipedia". */
const LEADING_ARTICLES = new Set(['el', 'la', 'los', 'las', 'un', 'una']);

/** Palabras que acompañan al objeto sin serlo: "la **web** de wikipedia". */
const LEADING_NOISE = new Set(['web', 'pagina', 'sitio', 'app', 'aplicacion', 'programa']);

/**
 * Cómo se empieza a hablarle a alguien sin ser una orden: "Milo, abre youtube".
 *
 * Sin esto, el nombre propio se come el verbo y todo lo que sigue suena a frase
 * que Milo no entiende, que es el peor fallo posible porque la orden era correcta.
 */
const LEADING_CALLS = new Set(['milo', 'oye', 'eh', 'porfa']);

/** Cortesías que se cuelan al final y no son parte del nombre. */
const TRAILING_COURTESY = ['por favor', 'porfa', 'por fa', 'gracias'];

/**
 * Normaliza lo que llegó del proveedor de voz.
 *
 * Minúsculas, sin acentos y con la puntuación convertida en espacio. El punto se
 * conserva porque un dominio lo necesita: "abre youtube.com" y "abre youtube"
 * son dos cosas distintas y las dos son válidas.
 */
export function normalizePhrase(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9.\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[.\s]+$/, '')
    .trim();
}

/**
 * Interpreta una frase contra un mapa de destinos.
 *
 * No valida las URLs ni las rutas: eso es trabajo del catálogo, que es una sola
 * puerta. Aquí solo se decide **qué** se quiso hacer.
 */
export function parseCommand(heard: string, destinations: DestinationMap): ParsedCommand {
  const tokens = stripCalls(normalizePhrase(heard).split(' ').filter(Boolean));
  const verb = tokens.length > 0 ? matchVerb(tokens[0]) : undefined;

  if (!verb) return { kind: 'unknown-verb' };

  // Cerrar y apagar se reconocen para poder contestar "eso todavía no lo hago".
  // Es mejor que un "no te entendí", que mandaría a repetir una frase que estaba
  // perfectamente clara.
  if (verb === 'close' || verb === 'shutdown') return { kind: 'unsupported-verb', verb };

  const rest = tokens.slice(1);

  if (verb === 'move') {
    const screen = screenFrom(rest);
    return screen === null
      ? { kind: 'missing-target', verb }
      : { kind: 'action', action: { kind: 'moveMilo', screen } };
  }

  const target = cleanTarget(rest);
  if (target.length === 0) return { kind: 'missing-target', verb };

  // Un dominio dictado se abre tal cual. `parseAction` seguirá exigiendo que el
  // resultado sea http o https; aquí solo se completa lo que falta.
  if (looksLikeDomain(target)) {
    return { kind: 'action', action: { kind: 'openUrl', url: `https://${target}` } };
  }

  const destination: Destination | undefined = destinations[target];
  return destination
    ? { kind: 'action', action: actionFor(destination) }
    : { kind: 'unknown-target', verb, target };
}

/**
 * Normaliza un nombre para el léxico.
 *
 * Es la misma limpieza que se aplica al objeto de una orden: artículos fuera,
 * ruido fuera, cortesías fuera. Tiene que ser la misma función y no una parecida,
 * porque si guardaras "el banco" y la gramática buscara "banco", el alias no
 * encontraría nunca.
 */
export function normalizeAlias(text: string): string {
  return cleanTarget(normalizePhrase(text).split(' ').filter(Boolean));
}

/** Quita lo que acompaña al objeto sin serlo y devuelve el nombre limpio. */
function cleanTarget(tokens: readonly string[]): string {
  let index = 0;

  while (index < tokens.length && LEADING_ARTICLES.has(tokens[index])) index += 1;

  if (index < tokens.length && LEADING_NOISE.has(tokens[index])) {
    index += 1;
    if (tokens[index] === 'de' || tokens[index] === 'del') index += 1;
  }

  return stripCourtesy(tokens.slice(index).join(' '));
}

/**
 * Se come las cortesías del final, y solo del final.
 *
 * Al principio son una forma de llamar a Milo; al final son relleno. Buscarlas en
 * medio rompería un nombre que las contuviera.
 */
function stripCourtesy(target: string): string {
  let cleaned = target;

  for (let clean = true; clean;) {
    clean = false;

    for (const courtesy of TRAILING_COURTESY) {
      // Si el objeto era solo la cortesía, queda vacío a propósito: quien llama
      // decide qué significa, y "no dijiste qué" es mejor respuesta que buscar un
      // destino llamado "por favor".
      if (cleaned === courtesy || cleaned.endsWith(` ${courtesy}`)) {
        cleaned = cleaned === courtesy ? '' : cleaned.slice(0, -(courtesy.length + 1));
        clean = true;
      }
    }
  }

  return cleaned.trim();
}

/**
 * El verbo, tolerando la letra que se cambia al dictar.
 *
 * No es indulgencia: es la única forma de que "cierra" funcione en un dialecto
 * con seseo, donde el proveedor escribe "sierra" y no hay error que corregir. Se
 * acepta distancia 1 —una letra— y solo si lleva a un único verbo; dos candidatos
 * distintos es ambigüedad, y ahí se prefiere no entender.
 */
function matchVerb(token: string): CommandVerb | undefined {
  const exact = VERBS[token];
  if (exact) return exact;

  const candidates = new Set<CommandVerb>();

  for (const [word, verb] of Object.entries(VERBS)) {
    if (withinOneEdit(token, word)) candidates.add(verb);
  }

  // "abre" y "abrir" son el mismo verbo: que coincidan dos formas no es ambigüedad.
  return candidates.size === 1 ? [...candidates][0] : undefined;
}

/**
 * ¿Están a una sola edición de distancia?
 *
 * Una inserción, un borrado o una sustitución. No es una distancia de Levenshtein
 * completa a propósito: con "una letra" el riesgo está acotado, y calcular la
 * distancia real abriría la puerta a parecidos que no son errores de dictado.
 */
function withinOneEdit(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;

  let left = 0;
  let right = 0;
  let edits = 0;

  while (left < a.length && right < b.length) {
    if (a[left] === b[right]) {
      left += 1;
      right += 1;
      continue;
    }

    edits += 1;
    if (edits > 1) return false;

    if (a.length > b.length) left += 1;
    else if (a.length < b.length) right += 1;
    else {
      left += 1;
      right += 1;
    }
  }

  return edits + (a.length - left) + (b.length - right) <= 1;
}

/** Se come "Milo", "oye" y "por favor" cuando abren la frase. */
function stripCalls(tokens: readonly string[]): readonly string[] {
  let start = 0;

  while (start < tokens.length) {
    if (tokens[start] === 'por' && tokens[start + 1] === 'favor') {
      start += 2;
      continue;
    }

    if (LEADING_CALLS.has(tokens[start])) {
      start += 1;
      continue;
    }

    break;
  }

  return tokens.slice(start);
}

/** El número de pantalla de "a la pantalla 3" o "a la pantalla tres". */
function screenFrom(tokens: readonly string[]): number | null {
  for (const token of tokens) {
    const asNumber = Number(token);
    if (Number.isInteger(asNumber) && asNumber >= 1) return asNumber;

    const asWord: number | undefined = NUMBER_WORDS[token];
    if (asWord !== undefined) return asWord;
  }

  return null;
}

/** "youtube.com" sí; "bloc de notas" no; "a.b" no. */
function looksLikeDomain(target: string): boolean {
  return !target.includes(' ') && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(target);
}

function actionFor(destination: Destination): MiloAction {
  return destination.kind === 'url'
    ? { kind: 'openUrl', url: destination.url }
    : { kind: 'openApp', path: destination.path };
}
