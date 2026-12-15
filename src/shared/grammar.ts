import { MAX_POWER_OFF_MINUTES, type MediaCommand, type MiloAction } from './actions';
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
export type CommandVerb =
  'open' | 'move' | 'close' | 'shutdown' | 'cancel' | 'play' | 'pause' | 'next' | 'previous';

/** Lo que salió de una frase. */
export type ParsedCommand =
  /**
   * Una acción lista para ejecutar, ya validable por el catálogo.
   *
   * `trimmed` dice que el nombre solo encajó **recortando el final** de la frase
   * («need for speed unbauund» → «need for speed»). Es la única forma de
   * coincidencia que puede estar mirando el mapa equivocado, y por eso quien
   * llama la contrasta con el índice del equipo antes de ejecutar.
   */
  | {
      readonly kind: 'action';
      readonly action: MiloAction;
      readonly target?: string;
      readonly name?: string;
      readonly trimmed?: boolean;
    }
  /** El verbo se entiende y el objeto no está en el mapa. */
  | {
      readonly kind: 'unknown-target';
      readonly verb: CommandVerb;
      readonly target: string;
      /**
       * La palabra tal como se dictó, cuando el verbo venía pegado a ella.
       *
       * `target` es lo que se buscó —«stim» en «abrestim»—, y eso es lo que hay
       * que consultar. Pero cuando el verbo solo encajó a una edición, el trozo
       * que queda no es una palabra que nadie dijera: «adrenalin» se partía en
       * «adre» + «nalin» y el mensaje nombraba «nalin». Quien habla usa esto
       * para nombrar lo dictado.
       */
      readonly spoken?: string;
      /** El nombre conocido más parecido, si lo hay y es único. */
      readonly suggestion?: string;
    }
  /** El verbo se entiende y no hay objeto: "abre". */
  | { readonly kind: 'missing-target'; readonly verb: CommandVerb }
  /**
   * Cerrar algo que está abierto (5.3).
   *
   * `level` es la pista que dio el usuario —«la pestaña de», «la ventana de»— y
   * viaja tal cual: sin ella, quien decide baja al nivel más fino que encaje;
   * con ella, no se sube ni se baja de ese nivel.
   */
  | {
      readonly kind: 'close';
      readonly target: string;
      readonly level?: CloseLevel;
    }
  /** El verbo se reconoce a propósito para poder decir que no se hace. */
  | { readonly kind: 'unsupported-verb'; readonly verb: CommandVerb }
  /**
   * Un control de reproducción (5.3f).
   *
   * Va aparte de `action` porque el objeto no se dicta: el destino es la sesión
   * de medios, y se elige después, mirando lo que suena. Aquí solo se decide qué
   * control se pidió y, si se nombró algo —«reanuda Spotify»—, a quién.
   */
  | { readonly kind: 'media'; readonly command: MediaCommand; readonly target?: string }
  /**
   * «¿Qué suena?» (5.3f): no es una orden, es una pregunta.
   *
   * No tiene verbo porque en español se pregunta así —«qué suena», «qué canción
   * es»—, y tratarla como `unknown-verb` mandaría a repetir una frase clarísima.
   */
  | { readonly kind: 'nowPlaying' }
  /**
   * Apagar el equipo (5.3g): se entiende, pero no se ejecuta al entenderlo.
   *
   * Va aparte de `action` porque apagar pregunta antes: la acción `powerOff` que
   * viaja al main solo existe después de un sí. Entender y ejecutar no pueden ser
   * el mismo paso en lo único que no tiene vuelta atrás.
   */
  | { readonly kind: 'powerOff'; readonly minutes: number }
  /**
   * «Apaga el equipo en…» con un tiempo que no se entiende o está fuera de
   * rango (menos de un minuto o más de un día).
   *
   * No cae a un minuto por defecto: si se pidió un tiempo y no se entendió, se
   * dice, en vez de apagar antes de lo que la persona quiso.
   */
  | { readonly kind: 'unknown-time' }
  /** Cancelar el apagado programado (5.3g). */
  | { readonly kind: 'cancelPowerOff' }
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
  // Cancelar (5.3g). Solo hay una cosa que cancelar hoy, y el objeto se exige
  // más abajo: «cancela» a secas no es una orden.
  cancela: 'cancel',
  cancelar: 'cancel',
  cancelalo: 'cancel',
  // Reproducción (5.3f). «pausa» pausa y «reanuda» reproduce: no son el mismo
  // verbo porque un «pausa» que arranca la música es peor que dos palabras. Se
  // listan las formas que la gente dice, no todas las del diccionario.
  pausa: 'pause',
  pausar: 'pause',
  pausalo: 'pause',
  pausala: 'pause',
  // Medido el 2026-12-04: «Para la canción» y «Detén la canción» se dijeron de
  // verdad y se contestó «No te entendí».
  para: 'pause',
  parar: 'pause',
  parala: 'pause',
  deten: 'pause',
  detener: 'pause',
  detenla: 'pause',
  frena: 'pause',
  frenar: 'pause',
  reanuda: 'play',
  reanudar: 'play',
  reanudalo: 'play',
  continua: 'play',
  continuar: 'play',
  // «Coloca la canción», «Pon música», «Dale play a la canción» y «Reproduce»
  // están en el registro del 2026-12-04. «Pon» con un destino conocido se trata
  // como abrir: «pon YouTube» abre, «pon música» reproduce.
  reproduce: 'play',
  reproducir: 'play',
  pon: 'play',
  ponme: 'play',
  poner: 'play',
  coloca: 'play',
  colocame: 'play',
  colocar: 'play',
  dale: 'play',
  sigue: 'next',
  siguiente: 'next',
  salta: 'next',
  saltar: 'next',
  pasa: 'next',
  pasar: 'next',
  cambia: 'next',
  cambiar: 'next',
  adelanta: 'next',
  adelantar: 'next',
  vuelve: 'previous',
  volver: 'previous',
  anterior: 'previous',
  atras: 'previous',
  retrocede: 'previous',
  retroceder: 'previous',
  regresa: 'previous',
  regresar: 'previous',
};

/**
 * Verbos de «poner», que son reproducir o abrir según lo que venga detrás.
 *
 * «Pon música» es reanudar; «pon YouTube» es abrir. Decidirlo con el mismo mapa
 * de destinos que usa «abre» es lo único que evita que «pon Spotify» se convierta
 * en reanudar una canción que nadie nombró.
 */
const PUT_WORDS = new Set(['pon', 'ponme', 'poner', 'coloca', 'colocame', 'colocar']);

/**
 * Niveles en los que se puede cerrar algo.
 *
 * No incluye «programa» a propósito: un programa sin ventana se cierra por
 * proceso, y esa decisión no la toma la gramática. Aquí solo se reconoce lo que
 * el usuario nombra: una pestaña o una ventana.
 */
export type CloseLevel = 'tab' | 'window';

/** Lo que se dice antes del objeto para decir qué se está cerrando. */
const CLOSE_LEVELS: Readonly<Record<string, CloseLevel>> = {
  pestana: 'tab',
  pestanas: 'tab',
  tab: 'tab',
  tabs: 'tab',
  ventana: 'window',
  ventanas: 'window',
};

/**
 * Lo que puede ser objeto de «cancela» hoy (5.3g).
 *
 * Milo solo sabe cancelar una cosa: el apagado que él mismo programó. Exigir la
 * palabra evita que un «cancela» suelto se lea como un deshacer genérico que no
 * existe —y que prometería más de lo que hay—. «apagar» entra porque el dictado
 * alterna «el apagado» y «el apagar»; «apagón» llega sin tilde, ya normalizado.
 */
const CANCEL_WORDS = new Set(['apagado', 'apagon', 'apagar']);

/**
 * Lo que puede ser objeto de «apaga» cuando se quiere apagar el equipo (5.3g).
 *
 * «Apaga» mira su objeto antes de decidir, porque «apaga la música» y «apaga el
 * equipo» empiezan igual y piden cosas distintas. El objeto se compara **exacto**
 * —después de quitar artículos, relleno y cortesías—, nunca por palabra
 * contenida: «apaga el equipo de música» tiene dos lecturas y se queda en «no lo
 * apago» en vez de resolver por suposición.
 */
const SYSTEM_OBJECTS = new Set([
  'equipo',
  'pc',
  'computadora',
  'computador',
  'ordenador',
  'maquina',
  'sistema',
  'laptop',
  'portatil',
]);

/**
 * Lo que «apaga» cuando se habla de reproducción: un alias de pausar.
 *
 * Es una entrada de tabla, como «para» → pausar, y el error si la frase era otra
 * cosa es pausar: reversible y sin consecuencia. Lo que no está aquí —un nombre
 * de app, una luz, una mezcla— no se apaga.
 */
const MEDIA_OBJECTS = new Set(['musica', 'cancion', 'reproduccion', 'audio', 'sonido', 'video']);

/** Palabras que acompañan al objeto sin serlo; los artículos ya los quita `cleanTarget`. */
const OBJECT_FILLERS = new Set(['de', 'del', 'al', 'mi', 'mis']);

/**
 * El valor de un token que es un número, en cifra o en letra.
 *
 * El dictado alterna las dos formas —«prueba 2» y «prueba dos»— y para comparar
 * nombres da igual cómo se escribió: se comparan valores, no letras (medido el
 * 2026-11-19: `target: "prueba 2"` no encontró `prueba dos.txt`).
 */
export function numberValue(token: string): number | undefined {
  const word = NUMBER_WORDS[token];
  if (word !== undefined) return word;

  const digits = Number(token);
  return Number.isInteger(digits) && digits >= 1 && digits <= 10 ? digits : undefined;
}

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
  siete: 7,
  ocho: 8,
  nueve: 9,
  diez: 10,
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
 * Las respuestas que Milo acepta a una pregunta.
 *
 * `pick` es la elección de una fila de la lista, 1-based y referida a la página
 * que se está viendo; `more` pide la siguiente tanda. Los dos existen porque con
 * cinco candidatos no cabe todo en una burbuja de 340 px.
 */
export type Answer =
  | { readonly kind: 'yes' }
  | { readonly kind: 'no' }
  | { readonly kind: 'cancel' }
  | { readonly kind: 'more' }
  | { readonly kind: 'pick'; readonly position: number };

/**
 * Palabras que valen por cada respuesta.
 *
 * El conjunto es cerrado a propósito (decisión D6): un «claro», un «vale» o un
 * «pues sí» no entran, aunque suenen a sí. Una confirmación que admite matices
 * acaba confirmando lo que no era, y aquí lo que se confirma es abrir algo.
 * «cancelar» y «cancelalo» sí están porque son la misma palabra con otra forma.
 */
const ANSWERS: Readonly<Record<string, Answer>> = {
  si: { kind: 'yes' },
  no: { kind: 'no' },
  cancela: { kind: 'cancel' },
  cancelar: { kind: 'cancel' },
  cancelalo: { kind: 'cancel' },
};

/** Formas de pedir la siguiente tanda. */
const MORE_WORDS = new Set(['otro', 'otra', 'otros', 'otras', 'siguiente', 'siguientes', 'mas']);

/** Artículos que se cuelan antes del número: «el dos», «la tres». */
const PICK_ARTICLES = new Set(['el', 'la', 'los', 'las', 'numero', 'opcion']);

/** Números en palabra, y sus ordinales, que es como se elige una fila. */
const PICK_WORDS: Readonly<Record<string, number>> = {
  uno: 1,
  primero: 1,
  primera: 1,
  dos: 2,
  segundo: 2,
  segunda: 2,
  tres: 3,
  tercero: 3,
  tercera: 3,
  cuatro: 4,
  cuarto: 4,
  cuarta: 4,
  cinco: 5,
  quinto: 5,
  quinta: 5,
  seis: 6,
  sexto: 6,
  sexta: 6,
};

/**
 * Interpreta una respuesta a la pregunta de Milo.
 *
 * Mira la primera palabra y, si es un artículo, la siguiente: «el dos» elige la
 * fila dos. Lo que no está en las tablas devuelve `null`, que **no** es un no: es
 * no haber respondido, y quien llama decide si repite la pregunta o se calla.
 */
export function parseAnswer(heard: string): Answer | null {
  // La puntuación puede quedar pegada a la palabra: «No. Cierra, no.» normaliza a
  // `no. cierra no`, y `no.` no es `no`. Se limpia por token, porque
  // `normalizePhrase` solo quita la puntuación del final de la frase.
  const tokens = normalizePhrase(heard)
    .split(' ')
    .map((token) => token.replace(/[^a-z0-9]/g, ''))
    .filter(Boolean);

  const [first] = tokens;

  if (first === undefined) return null;

  const direct = ANSWERS[first];
  if (direct) return direct;

  // «el dos», «la segunda», «las otras»: el artículo se salta antes de mirar.
  let index = 0;
  while (index < tokens.length && PICK_ARTICLES.has(tokens[index])) index += 1;

  const word = tokens[index];
  if (word === undefined) return null;

  if (MORE_WORDS.has(word)) return { kind: 'more' };

  const numeric = Number(word);
  const position = Number.isInteger(numeric) && numeric > 0 ? numeric : PICK_WORDS[word];

  return position === undefined ? null : { kind: 'pick', position };
}

/**
 * Separa un verbo pegado al objeto: «abrestim» → «abre» + «stim».
 *
 * El proveedor une palabras cuando no hay pausa («milo, abre steam» llegó como
 * «vilo, avrestin»), y sin esto la frase entera cae en «no te entendí» aunque el
 * verbo esté ahí. Se prueba el prefijo más largo que reconozca un verbo —exacto o
 * a una edición, el mismo margen que el resto— y se deja al menos dos letras de
 * objeto, porque un verbo con una letra detrás no es nada.
 *
 * No parte palabras que ya son un verbo entero: «abre» se queda «abre».
 */
function splitGluedVerb(token: string): { verb: CommandVerb; rest: string } | null {
  // Primero el verbo escrito bien: si existe, no debe comerse la letra siguiente
  // («abrestim» es «abre» + «stim», no «abres» + «tim»).
  for (let length = token.length - 3; length >= 4; length -= 1) {
    const head = token.slice(0, length);
    const exact = VERBS[head];
    if (exact) return { verb: exact, rest: token.slice(length) };
  }

  // Después, con el mismo margen de una edición que usa el resto de la gramática:
  // «avrestin» trae «avre», que está a una letra de «abre».
  for (let length = token.length - 3; length >= 4; length -= 1) {
    const head = token.slice(0, length);
    const verb = matchVerb(head);
    if (verb) return { verb, rest: token.slice(length) };
  }

  return null;
}

/**
 * La primera frase de lo dictado.
 *
 * Medido en la ventana real: quien cree que no le oyeron repite la orden dentro de
 * la misma escucha, y llega «abre curseforge. abre curse forge.» — dos frases
 * pegadas, ningún nombre que encaje y un eco sin sentido. Milo hace una acción por
 * dictado, así que vale la primera. El corte exige puntuación seguida de espacio o
 * de final: «youtube.com» no tiene espacio detrás del punto y no se rompe.
 */
function firstSentence(text: string): string {
  const boundary = text.search(/[.!?](\s|$)/);
  return boundary === -1 ? text : text.slice(0, boundary);
}

/**
 * El verbo de un dictado anterior, si lo tenía.
 *
 * La primera pasada pide el idioma español y acierta el verbo; el reintento pide
 * otro idioma para acertar el nombre y puede perder el verbo. Ese verbo ya está
 * entendido y no se vuelve a pedir (D48).
 */
function verbOf(text: string): CommandVerb | undefined {
  const first = normalizePhrase(firstSentence(text)).split(' ')[0];
  return first === undefined ? undefined : matchVerb(first);
}

/**
 * ¿La frase pregunta qué está sonando? (5.3f)
 *
 * Dos formas, porque el dictado hace de las suyas:
 *
 * - La completa: «qué suena», «qué canción es esta». Exige la palabra «qué» al
 *   principio y una de las palabras que hablan de música; sin las dos, «que abra
 *   youtube» no es una pregunta.
 * - La que llega sin «qué»: medido el 2026-12-04, «¿Qué suena?» se transcribió
 *   como «Suena?» dos veces seguidas. Sin verbo delante, «suena» o «sonando» no
 *   son otra cosa, así que se toman por la pregunta en vez de mandar a repetir
 *   una frase que ya estaba bien dicha.
 */
function readNowPlaying(tokens: readonly string[]): boolean {
  const [first] = tokens;
  if (first === undefined) return false;

  const words = new Set(tokens);
  if (first === 'que') return NOW_PLAYING_WORDS.some((word) => words.has(word));

  return first === 'suena' || first === 'sonando';
}

/** Lo que convierte un «qué» en una pregunta de música y no en otra cosa. */
const NOW_PLAYING_WORDS = ['suena', 'sonando', 'cancion', 'musica', 'tema'];

/**
 * Interpreta una frase contra un mapa de destinos.
 *
 * No valida las URLs ni las rutas: eso es trabajo del catálogo, que es una sola
 * puerta. Aquí solo se decide **qué** se quiso hacer.
 *
 * `verbFrom` es el dictado de la pasada anterior, cuando esta es un reintento: si
 * esta frase no trae verbo, se usa el de aquella y todo lo dictado pasa a ser el
 * objeto.
 */
export function parseCommand(
  heard: string,
  destinations: DestinationMap,
  verbFrom?: string,
): ParsedCommand {
  const tokens = stripCalls(normalizePhrase(firstSentence(heard)).split(' ').filter(Boolean));

  let verb = tokens.length > 0 ? matchVerb(tokens[0]) : undefined;
  let rest: readonly string[] = tokens.slice(1);
  /** La palabra dictada, cuando hubo que partirla para encontrar el verbo. */
  let spoken: string | undefined;

  // «El siguiente.»: el dictado mete el artículo delante del verbo, y antes eso
  // contestaba «No te entendí» a una frase clarísima (medido el 2026-12-14). Se
  // mira la palabra de después solo si la primera es un artículo, y solo para
  // verbos de verdad: «el dos» sigue siendo una respuesta de lista, no una orden.
  if (!verb && tokens.length > 1 && LEADING_ARTICLES.has(tokens[0] ?? '')) {
    const afterArticle = matchVerb(tokens[1] ?? '');
    if (afterArticle !== undefined) {
      verb = afterArticle;
      rest = tokens.slice(2);
    }
  }

  // Sin verbo al principio, puede que venga pegado al objeto.
  if (!verb && tokens.length > 0) {
    const glued = splitGluedVerb(tokens[0]);
    if (glued) {
      verb = glued.verb;
      rest = [glued.rest, ...tokens.slice(1)];
      spoken = tokens[0];
    }
  }

  // El reintento puede llegar sin verbo, y el verbo ya se entendió antes. En ese
  // caso todo lo dictado es el objeto: no hay nada que recortar.
  if (!verb && verbFrom !== undefined) {
    verb = verbOf(verbFrom);
    if (verb) rest = tokens;
  }

  // Sin verbo puede ser el final del camino… o la pregunta de qué suena, que no
  // lleva verbo. Antes de mandar a repetir, se mira.
  if (!verb) {
    return readNowPlaying(tokens) ? { kind: 'nowPlaying' } : { kind: 'unknown-verb' };
  }

  // Cerrar ya se hace (5.3). El verbo se reconoce con o sin objeto.
  if (verb === 'close') {
    const close = readClose(rest);
    return close === null ? { kind: 'missing-target', verb } : { kind: 'close', ...close };
  }

  // Apagar ya se hace (5.3g), pero no al entenderlo: la pregunta resuelve y solo
  // un sí llega al main. El objeto decide qué se pidió —el equipo, la música— y
  // una frase que no encaja no se resuelve por suposición. Cancelar no pregunta:
  // deshacer una cuenta atrás que el usuario mismo pidió no necesita otra
  // confirmación.
  if (verb === 'shutdown') return readShutdown(rest);

  if (verb === 'cancel') {
    return rest.some((word) => CANCEL_WORDS.has(word))
      ? { kind: 'cancelPowerOff' }
      : { kind: 'missing-target', verb };
  }

  // «Pon X» es ambiguo: con un destino conocido es abrir («pon YouTube»); sin él
  // es reproducir («pon música»). Se decide con el mapa de siempre.
  if (verb === 'play' && PUT_WORDS.has(tokens[0]) && rest.length > 0) {
    if (findTarget(cleanTarget(rest), destinations) !== undefined) verb = 'open';
  }

  // Reproducción (5.3f): el objeto es opcional, pero no se tira. «Reanuda
  // Spotify» nombra a quién, y sin eso se preguntaría lo que ya se dijo.
  if (verb === 'play' || verb === 'pause' || verb === 'next' || verb === 'previous') {
    const target = mediaTarget(rest);
    return target.length === 0
      ? { kind: 'media', command: verb }
      : { kind: 'media', command: verb, target };
  }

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

  const match = findTarget(target, destinations);

  if (match !== undefined) {
    const base = {
      kind: 'action' as const,
      action: actionForDestination(destinations[match.name] as Destination),
    };

    // Los datos del recorte solo viajan cuando hubo recorte: una acción exacta
    // sigue siendo exactamente la misma forma que antes.
    return match.trimmed ? { ...base, target, name: match.name, trimmed: true } : base;
  }

  return {
    kind: 'unknown-target',
    verb,
    target,
    ...(spoken === undefined ? {} : { spoken }),
    suggestion: nearestName(target, destinations),
  };
}

/**
 * Busca el destino de un nombre, tolerando lo que el dictado estropea.
 *
 * Tres intentos, en este orden: el nombre exacto, el nombre sin las palabras que
 * se pegaron al final ("spotify ponme musica"), y el nombre a una letra de
 * distancia ("sputify"). El primero que acierta gana, y si el difuso encuentra
 * dos candidatos no se elige ninguno: abrir la cosa equivocada es peor que
 * preguntar.
 */
/** El nombre que se reconoció y si hubo que recortar para llegar a él. */
interface TargetMatch {
  readonly name: string;
  readonly trimmed: boolean;
}

/**
 * La búsqueda de un nombre, con el detalle de cómo se encontró.
 *
 * `trimmed` no es información de adorno: es la única coincidencia que puede estar
 * mirando el mapa equivocado, porque el recorte tira palabras que quizá eran parte
 * de otro nombre. Quien ejecuta lo contrasta con el índice del equipo.
 */
function findTarget(target: string, destinations: DestinationMap): TargetMatch | undefined {
  if (destinations[target]) return { name: target, trimmed: false };

  // Solo se recorta por el final: cortar por el medio convertiría cualquier frase
  // en un nombre y abriría cosas que nadie pidió.
  const tokens = target.split(' ');
  for (let length = tokens.length - 1; length >= 1; length -= 1) {
    const shortened = tokens.slice(0, length).join(' ');
    if (destinations[shortened]) return { name: shortened, trimmed: true };
  }

  const close = namesWithin(target, destinations, 1);
  return close.length === 1 ? { name: close[0], trimmed: false } : undefined;
}

/**
 * El **nombre** que corresponde a lo dictado, si la coincidencia es segura.
 *
 * Misma búsqueda que usa la gramática —exacto, recorte por el final y una
 * edición de distancia— pero devolviendo la clave en vez del destino: quien
 * busca en lo instalado necesita el nombre para contárselo al usuario y para
 * guardarlo en el léxico (D25 de la fase 4). Duplicar esta lógica en otro sitio
 * sería la forma más rápida de que dos búsquedas decidan distinto.
 */
export function matchTarget(target: string, destinations: DestinationMap): string | undefined {
  return findTarget(target, destinations)?.name;
}

/** Los nombres conocidos a `limit` ediciones de distancia como mucho. */
function namesWithin(target: string, destinations: DestinationMap, limit: number): string[] {
  return Object.keys(destinations).filter((name) => editDistance(target, name, limit) <= limit);
}

/**
 * El nombre más parecido, para poder preguntar "¿era Spotify?".
 *
 * Solo devuelve algo si hay un único candidato a esa distancia: dos parecidos
 * iguales no son una pista, son otra duda.
 *
 * Se exporta porque la fase 4 pregunta con esta misma regla cuando el nombre
 * viene de lo instalado: una pista para preguntar sí puede tolerar más que una
 * para ejecutar, y la tolerancia debe ser la misma en los dos caminos.
 */
export function nearestName(target: string, destinations: DestinationMap): string | undefined {
  const scored: { readonly name: string; readonly score: number }[] = [];

  for (const name of Object.keys(destinations)) {
    const score = nameScore(target, name);
    if (score !== undefined) scored.push({ name, score });
  }

  if (scored.length === 0) return undefined;

  const closest = Math.min(...scored.map((entry) => entry.score));
  const winners = scored.filter((entry) => entry.score === closest);
  return winners.length === 1 ? winners[0].name : undefined;
}

/**
 * Ediciones de distancia que todavía valen como «se parece».
 *
 * Escala con lo dictado, y no es un capricho: medido en la ventana real, «aion»
 * (cuatro letras) está a tres ediciones de «stin» —el alias de Steam— y Milo
 * preguntaba «¿Era steam?»; «baul» ofrecía gmail, maps, EA, Run y Warp. Con pocas
 * letras, tres ediciones incluyen casi cualquier palabra.
 */
function distanceLimit(target: string): number {
  if (target.length < 5) return 1;
  if (target.length < 8) return 2;

  return 3;
}

/** Longitud mínima de lo dictado para buscar dentro de un nombre. */
const CONTAINED_MIN_LENGTH = 3;

/**
 * Longitud mínima de una palabra para tolerarle una letra de diferencia.
 *
 * Debajo de cinco, una errata convierte una palabra en otra que también existe
 * («arte»/«arte»… «casa»/«cama»), y una pista que ofrece de más es peor que no
 * ofrecer.
 */
const WORD_TOLERANCE_MIN = 5;

/**
 * Parecido de un nombre con lo dictado: 0 es idéntico y sube al alejarse.
 *
 * `undefined` es «no se parece lo suficiente». Los cuatro escalones, en orden:
 *
 * 1. **Idéntico** (0). No hay duda que resolver.
 * 2. **Prefijo** (1). «counter» para «Counter-Strike» no es un error: es el
 *    nombre corto. La distancia de edición nunca lo alcanzaría.
 * 3. **Contenido** (2). «warcraft» dentro de «world of warcraft». Se exige que
 *    sean palabras completas y seguidas, y al menos tres letras: media palabra
 *    («craft») no es un nombre, y «of» está en medio menú Inicio.
 * 4. **Distancia** (3 + ediciones, hasta 3 ediciones). Dos erratas del dictado
 *    pesan menos que una palabra entera del nombre, y por eso van después.
 *
 * Contenido y distancia solo alimentan preguntas y listas; el camino que
 * ejecuta (`matchTarget`) sigue exigiendo exacto, recorte o una edición.
 * Un nombre parcial que abre algo sin preguntar es abrir el programa equivocado.
 *
 * Espera los dos textos ya normalizados: quien llama suele tenerlos así y
 * normalizar dos veces por nombre sería trabajo tirado.
 */
export function nameScore(target: string, name: string): number | undefined {
  // Los números se comparan por valor y no por letra: Steam escribe «Age of
  // Empires II», el dictado dice «age of empires dos» y el STT puede devolver
  // «age of empires 2». Sin esto, media biblioteca es invisible por voz.
  // El tope se mide sobre lo dictado, no sobre su forma sonora: la fonética
  // colapsa las dobles («stiim» → «stim») y acortaría el nombre de mentira.
  const limit = distanceLimit(target);
  const a = phoneticText(canonicalNumbers(target));
  const b = phoneticText(canonicalNumbers(name));

  if (b === a) return 0;
  if (b.startsWith(a)) return 1;
  if (containsWords(b, a)) return 2;

  const distance = editDistance(a, b, limit);

  return distance > limit ? undefined : 3 + distance;
}

/**
 * Deja un texto como suena, para comparar lo que se escribe distinto y se dice
 * igual.
 *
 * El caso que lo trajo: «age of mitology retalt» contra «Age of Mythology:
 * Retold». Nadie teclea así; se **pronuncia** así, con fonética española sobre un
 * nombre inglés, y la distancia de letras no es la herramienta. Con esto
 * `mythology` y `mitology` quedan idénticas, y `retold`/`retalt` a una edición.
 *
 * Solo se aplica al calcular parecido: el camino que ejecuta sigue viendo el
 * texto tal cual, así que el peor caso sigue siendo una pregunta de más (D29).
 */
function phoneticText(text: string): string {
  return text
    .split(' ')
    .map((word) => phoneticWord(word))
    .join(' ');
}

/** Las reglas, cortas y justificadas una por una. */
function phoneticWord(word: string): string {
  return (
    word
      // «ph» suena a «f»: «pharmacy» / «farmacy».
      .replace(/ph/g, 'f')
      // La «h» detrás de consonante es muda en español: «mythology» → «mytology».
      .replace(/([bcdfgklmnprstvz])h/g, '$1')
      // La «y» se escribe «i» al oírla: «mythology» → «mitology».
      .replace(/y/g, 'i')
      // «ck» y «qu» son el mismo sonido que «k».
      .replace(/ck|qu/g, 'k')
      // La «d» final se ensordece en «t»: «retold» → «retolt».
      .replace(/d$/, 't')
      // Una consonante doble suena igual que una: «league» → «legue» no, pero
      // «ll»/«rr»/«tt» sí, y colapsarlas evita diferencias que nadie pronuncia.
      .replace(/(.)\1+/g, '$1')
  );
}

/** Los números que alguien dice en voz alta y acaban siendo una cifra. */
/**
 * Los numerales romanos que aparecen en nombres de juegos.
 *
 * Van hasta doce porque es donde llegan las secuelas que la gente dice en voz
 * alta. Incluye `i`, `v` y `x` sueltos a sabiendas: pueden ser letras en otro
 * nombre, pero el peor caso es una pregunta de más, que es el criterio de D29.
 */
const ROMAN_NUMERALS: Readonly<Record<string, string>> = {
  i: '1',
  ii: '2',
  iii: '3',
  iv: '4',
  v: '5',
  vi: '6',
  vii: '7',
  viii: '8',
  ix: '9',
  x: '10',
  xi: '11',
  xii: '12',
};

/** El valor numérico de una palabra, si es que es un número. */
function numberOf(token: string): string | undefined {
  if (/^\d+$/.test(token)) return String(Number(token));

  const word = NUMBER_WORDS[token] ?? ROMAN_NUMERALS[token];
  return word === undefined ? undefined : String(word);
}

/**
 * Deja los números en cifra para poder comparar textos ya normalizados.
 *
 * Solo se usa al calcular parecido: `matchTarget`, que es el camino que ejecuta,
 * sigue viendo el texto tal cual llegó. Comparar por valor aquí no puede abrir
 * nada por sí solo, como mucho convierte un «no conozco» en una pregunta.
 */
function canonicalNumbers(text: string): string {
  return text
    .split(' ')
    .map((token) => numberOf(token) ?? token)
    .join(' ');
}

/**
 * ¿Las palabras de `target` aparecen completas y seguidas dentro de `name`?
 *
 * Se compara por palabras y no por texto para no aceptar media palabra:
 * «craft» está dentro de «warcraft» como letras, pero no es cómo nadie llama a
 * ese programa, y aceptarlo convertiría cualquier sílaba en una pista.
 */
function containsWords(name: string, target: string): boolean {
  if (target.length < CONTAINED_MIN_LENGTH) return false;

  const haystack = name.split(' ').filter(Boolean);
  const needle = target.split(' ').filter(Boolean);
  if (needle.length === 0 || needle.length > haystack.length) return false;

  const last = haystack.length - needle.length;

  for (let start = 0; start <= last; start += 1) {
    if (needle.every((word, offset) => sameWord(haystack[start + offset], word))) return true;
  }

  return false;
}

/**
 * ¿Dos palabras del nombre son la misma para quien habla?
 *
 * Medido: «abre age of empire 2» no encontraba «Age of Empires II», porque
 * `empire` y `empires` no son iguales y la distancia de edición se mide contra el
 * nombre entero, donde una letra se pierde entre seis palabras. La tolerancia es
 * corta a propósito: plurales y derivaciones («empire»/«empires»,
 * «vampire»/«vampires»), y una errata como mucho.
 *
 * El mínimo de letras evita que una palabra corta se coma media biblioteca
 * («art» dentro de «artist», «the» dentro de «them»). Y como esto solo alimenta
 * pistas y listas, el peor caso sigue siendo una pregunta de más (D29).
 */
/** Los artículos que el limpiador se lleva delante del objeto. */
const LEADING_ARTICLE_FORMS = ['un', 'una', 'unos', 'unas', 'el', 'la', 'los', 'las'];

function sameWord(one: string, other: string): boolean {
  if (one === other) return true;

  const shorter = one.length <= other.length ? one : other;
  const longer = one.length <= other.length ? other : one;

  if (shorter.length < WORD_TOLERANCE_MIN) return false;

  // El artículo que se quitó por delante podía ser parte de la palabra. Medido:
  // «unbound» llega como «un bound», el limpiador se lleva el «un» por ser
  // artículo y queda «bound». Se recompone solo esa forma, no cualquier sufijo:
  // «craft» dentro de «warcraft» sigue sin ser una palabra del nombre (D29).
  if (LEADING_ARTICLE_FORMS.some((article) => longer === `${article}${shorter}`)) return true;

  if (longer.startsWith(shorter)) return true;

  return editDistance(shorter, longer, 1) <= 1;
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

/**
 * Interpreta el objeto de un «cierra».
 *
 * Además del nombre se lleva la pista del nivel, cuando se dice («la pestaña
 * de»). Sin pista, el nombre va tal cual y quien busca baja al nivel más fino
 * que encaje: es la regla del 5.3, y por eso no se rellena aquí.
 */
function readClose(tokens: readonly string[]): { target: string; level?: CloseLevel } | null {
  let index = 0;
  while (index < tokens.length && LEADING_ARTICLES.has(tokens[index])) index += 1;

  const first = tokens[index];
  const level = first === undefined ? undefined : CLOSE_LEVELS[first];
  let rest = level === undefined ? tokens.slice(index) : tokens.slice(index + 1);

  // «la pestaña **de** jira»: el enlace no es parte del nombre.
  if (level !== undefined && (rest[0] === 'de' || rest[0] === 'del')) rest = rest.slice(1);

  const target = cleanTarget(rest);
  if (target.length === 0) return null;

  return level === undefined ? { target } : { target, level };
}

/**
 * «Apaga…» decide con su objeto y su tiempo (5.3g).
 *
 * La frase no se resuelve por una palabra contenida sino por el objeto exacto,
 * ya limpio de artículos, relleno y cortesías:
 *
 * - sin objeto, o con un objeto del equipo, pregunta por el apagado del equipo
 *   (siempre pregunta: aquí no se ejecuta nada), con el tiempo pedido si lo hay;
 * - con un objeto de medios, o con cualquier nombre que no sea del equipo, pausa
 *   la reproducción: «apaga la música» pausa lo que suena y «apaga Spotify» pausa
 *   la sesión que se llame así, si está sonando;
 * - si el objeto mezcla el equipo con otra cosa («el equipo de música»), hay dos
 *   lecturas y se contesta que no se apaga, en vez de elegir una.
 *
 * El tiempo va al final («en 10 minutos», «en media hora»). Si hay un «en» y lo
 * que sigue no se entiende o se sale de rango, no se apaga en un minuto por
 * defecto: se dice que no se entendió el tiempo. Un tiempo sobre la música no se
 * finge: pausar no se programa.
 */
function readShutdown(rest: readonly string[]): ParsedCommand {
  const words = stripCourtesy(rest.join(' '))
    .split(' ')
    .filter((word) => word.length > 0);

  let minutes = 1;
  let objectWords: readonly string[] = words;
  const timeAt = words.lastIndexOf('en');

  if (timeAt !== -1) {
    const delay = parseShutdownDelay(words.slice(timeAt + 1));
    if (delay === null) return { kind: 'unknown-time' };
    minutes = delay;
    objectWords = words.slice(0, timeAt);
  }

  const object = cleanTarget(objectWords)
    .split(' ')
    .filter((word) => word.length > 0 && !OBJECT_FILLERS.has(word));

  if (object.length === 0 || object.every((word) => SYSTEM_OBJECTS.has(word))) {
    return { kind: 'powerOff', minutes };
  }

  if (object.some((word) => SYSTEM_OBJECTS.has(word))) {
    return { kind: 'unsupported-verb', verb: 'shutdown' };
  }

  // Un tiempo solo vale para el equipo: «apaga la música en 10 minutos» no se
  // hace ahora ni después, y no se finge que se programó.
  if (timeAt !== -1) return { kind: 'unsupported-verb', verb: 'shutdown' };

  const target = object.filter((word) => !MEDIA_OBJECTS.has(word));
  return target.length === 0
    ? { kind: 'media', command: 'pause' }
    : { kind: 'media', command: 'pause', target: target.join(' ') };
}

/** Unidades de tiempo que entiende «apaga … en …». `min`/`h` son lo que deja el dictado corto. */
const TIME_UNITS: Readonly<Record<string, 'minute' | 'hour'>> = {
  minuto: 'minute',
  minutos: 'minute',
  min: 'minute',
  mins: 'minute',
  hora: 'hour',
  horas: 'hour',
  h: 'hour',
  hs: 'hour',
};

/** Números en letra para el tiempo, hasta veintinueve; las decenas van aparte. */
const TIME_ONES: Readonly<Record<string, number>> = {
  un: 1,
  uno: 1,
  una: 1,
  dos: 2,
  tres: 3,
  cuatro: 4,
  cinco: 5,
  seis: 6,
  siete: 7,
  ocho: 8,
  nueve: 9,
  diez: 10,
  once: 11,
  doce: 12,
  trece: 13,
  catorce: 14,
  quince: 15,
  dieciseis: 16,
  diecisiete: 17,
  dieciocho: 18,
  diecinueve: 19,
  veinte: 20,
  veintiuno: 21,
  veintiuna: 21,
  veintidos: 22,
  veintitres: 23,
  veinticuatro: 24,
  veinticinco: 25,
  veintiseis: 26,
  veintisiete: 27,
  veintiocho: 28,
  veintinueve: 29,
};

/** Decenas en letra: «treinta y cinco», «noventa minutos». */
const TIME_TENS: Readonly<Record<string, number>> = {
  treinta: 30,
  cuarenta: 40,
  cincuenta: 50,
  sesenta: 60,
  setenta: 70,
  ochenta: 80,
  noventa: 90,
};

/**
 * «10 minutos», «una hora», «media hora», «hora y media», «treinta y cinco
 * minutos» → minutos. `null` si no encaja o se sale de 1 a 1440.
 */
function parseShutdownDelay(tokens: readonly string[]): number | null {
  const words = [...tokens];
  if (words.length === 0) return null;

  let extra = 0;
  if (words.length >= 2 && words[words.length - 2] === 'y' && words[words.length - 1] === 'media') {
    extra = 30;
    words.splice(-2);
  }

  // Formas sin número: «media hora», «un cuarto de hora», «hora y media».
  if (extra === 0 && matchesWords(words, ['media', 'hora'])) return 30;
  if (extra === 0 && matchesWords(words, ['cuarto', 'de', 'hora'])) return 15;
  if (extra === 0 && matchesWords(words, ['un', 'cuarto', 'de', 'hora'])) return 15;
  if (extra === 0 && matchesWords(words, ['tres', 'cuartos', 'de', 'hora'])) return 45;
  if (extra === 30 && words.length === 1 && TIME_UNITS[words[0] ?? ''] === 'hour') return 90;

  if (words.length < 2) return null;

  const unit = TIME_UNITS[words[words.length - 1] ?? ''];
  if (unit === undefined) return null;
  if (extra > 0 && unit !== 'hour') return null;

  const amount = parseTimeNumber(words.slice(0, -1));
  if (amount === null) return null;

  const minutes = unit === 'hour' ? amount * 60 + extra : amount;
  return minutes >= 1 && minutes <= MAX_POWER_OFF_MINUTES ? minutes : null;
}

/** Un número en cifra o en letra: «10», «una», «treinta y cinco». */
function parseTimeNumber(tokens: readonly string[]): number | null {
  if (tokens.length === 1) {
    const token = tokens[0];
    if (token === undefined) return null;

    const word = TIME_ONES[token] ?? TIME_TENS[token];
    if (word !== undefined) return word;

    const digits = Number(token);
    return Number.isInteger(digits) && digits >= 1 ? digits : null;
  }

  if (tokens.length === 3 && tokens[1] === 'y') {
    const tens = TIME_TENS[tokens[0] ?? ''];
    const ones = TIME_ONES[tokens[2] ?? ''];
    if (tens !== undefined && ones !== undefined && ones >= 1 && ones <= 9) return tens + ones;
  }

  return null;
}

function matchesWords(words: readonly string[], expected: readonly string[]): boolean {
  return words.length === expected.length && words.every((word, index) => word === expected[index]);
}

/**
 * El objeto de un control de reproducción, si nombra algo.
 *
 * «Reanuda Spotify» → `spotify`. «Siguiente canción», «vuelve a la anterior» o
 * «dale play» no nombran app: sus palabras son el objeto obvio del verbo y se
 * descartan. Sin esto, «vuelve a la anterior» buscaría una sesión llamada
 * «anterior», y con dos reproductores contestaría «No tengo nada sonando en
 * «anterior»» a una orden perfectamente clara.
 */
function mediaTarget(rest: readonly string[]): string {
  return cleanTarget(rest.filter((word) => !MEDIA_FILLER.has(word)));
}

/** Palabras que, tras un verbo de medios, no nombran una app. */
const MEDIA_FILLER = new Set([
  // El objeto obvio del verbo.
  'cancion',
  'canciones',
  'musica',
  'tema',
  'temas',
  'pista',
  'pistas',
  'play',
  'algo',
  // Y lo que puede quedar entre el verbo y el nombre.
  'a',
  'al',
  'de',
  'del',
  'el',
  'en',
  'eso',
  'esta',
  'este',
  'esto',
  'la',
  'las',
  'los',
  'mi',
  'mis',
  'otra',
  'otro',
  'un',
  'una',
  'anterior',
  'anteriores',
  'siguiente',
  'siguientes',
]);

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
 * ¿Aparecen todas las palabras dictadas entre las palabras del nombre?
 *
 * Con la tolerancia de `nameScore`, no con igualdad: el Bloc de notas se llama
 * «Bloc» y quien dicta dice «block», y una letra de diferencia no puede dejar al
 * usuario sin poder cerrar lo que está viendo (medido el 2026-11-19: `parsed:
 * "close"` y `candidates: []` por esa única letra).
 *
 * La tolerancia escala con la longitud de lo dictado, igual que en el léxico, así
 * que «fig» no alcanza «figma» pero «block» sí alcanza «bloc».
 */
export function includesWords(label: string, wanted: readonly string[]): boolean {
  // Se parte también por el punto: un título real llega como «prueba dos.txt» y
  // si el punto mantiene «dos.txt» pegado, no hay token que comparar con «dos».
  const words = normalizePhrase(label)
    .split(/[.\s]+/)
    .filter(Boolean);

  return wanted.every((spoken) => words.some((word) => sameToken(spoken, word)));
}

/**
 * ¿Son el mismo token?
 *
 * Primero por valor cuando los dos son números —«2» y «dos» son lo mismo—, y
 * después con la misma tolerancia que el léxico (`nameScore`): «block» alcanza
 * «Bloc» por una letra, y eso no puede dejar a nadie sin cerrar lo que ve
 * (medido el 2026-11-19).
 */
function sameToken(spoken: string, word: string): boolean {
  const left = numberValue(spoken);
  const right = numberValue(word);
  if (left !== undefined && right !== undefined) return left === right;

  return nameScore(spoken, word) !== undefined;
}

/**
 * ¿La frase dictada nombra esta fila de una lista?
 *
 * Existe para elegir por nombre y no solo por número: con la etiqueta diciendo
 * «(Spotify)», decir «Spotify» es lo natural (medido el 2026-12-04: se dijo
 * «spotify» en vez de «el 2» y la lista no supo qué hacer).
 */
export function matchesLabel(heard: string, label: string): boolean {
  const wanted = normalizePhrase(heard).split(' ').filter(Boolean);
  return wanted.length > 0 && includesWords(label, wanted);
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
    if (editDistance(token, word, 1) <= 1) candidates.add(verb);
  }

  // "abre" y "abrir" son el mismo verbo: que coincidan dos formas no es ambigüedad.
  return candidates.size === 1 ? [...candidates][0] : undefined;
}

/**
 * Distancia de edición, cortando en `limit + 1`.
 *
 * Se corta a propósito: solo interesa saber si está "a una letra", "a dos" o
 * "lejos", y calcular el número exacto para palabras que no se parecen en nada es
 * trabajo tirado. Devolver `limit + 1` significa "más lejos que el límite".
 *
 * Sin salida temprana por fila: la primera versión cortaba comparando el mínimo de
 * cada fila con el límite, y la columna del string vacío (que vale justo el número
 * de fila) disparaba el corte antes de tiempo. Palabras cortas, DP barata: no
 * compensa el riesgo.
 *
 * Se exporta porque la lista de candidatos (`rankInstalled`) ordena con la misma
 * medida: dos ideas distintas de «parecido» acabarían ofreciendo listas distintas.
 */
export function editDistance(a: string, b: string, limit: number): number {
  const ceiling = limit + 1;
  if (Math.abs(a.length - b.length) > limit) return ceiling;

  let previous = Array.from({ length: b.length + 1 }, (_unused, index) => index);

  for (let left = 1; left <= a.length; left += 1) {
    const current = [left];

    for (let right = 1; right <= b.length; right += 1) {
      const substitution = previous[right - 1] + (a[left - 1] === b[right - 1] ? 0 : 1);
      current[right] = Math.min(previous[right] + 1, current[right - 1] + 1, substitution);
    }

    previous = current;
  }

  return Math.min(previous[b.length], ceiling);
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

    // «Milo» mal transcrito: «vilo», «mimo». Se come el nombre igual, porque una
    // frase que empieza por una errata del nombre no es una orden de nadie.
    if (editDistance(tokens[start], 'milo', 1) <= 1) {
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

/**
 * La acción de abrir un destino.
 *
 * Es pública porque la confirmación hablada necesita lo mismo: cuando Milo
 * pregunta «¿era google?», el sí tiene que ejecutar exactamente la acción que la
 * gramática habría ejecutado, no una parecida.
 */
export function actionForDestination(destination: Destination): MiloAction {
  switch (destination.kind) {
    case 'url':
      return { kind: 'openUrl', url: destination.url };
    case 'app':
      return { kind: 'openApp', path: destination.path };
    case 'steam':
      return { kind: 'openSteamGame', appid: destination.appid };
  }
}
