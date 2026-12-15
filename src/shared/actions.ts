/**
 * El catálogo cerrado de acciones de Milo y su validador.
 *
 * Vive en `shared/` porque lo usan los dos mundos: el renderer decide qué hacer
 * y el proceso main lo ejecuta. Y es, además, la frontera de seguridad del
 * proyecto: todo lo que entra aquí es **dato no confiable** —hoy sale de una
 * gramática, mañana puede salir de un modelo— y solo se convierte en acción si
 * cumple estas reglas.
 *
 * La regla de diseño es **fallar cerrado**: lo que no encaja no se ejecuta y no
 * se "arregla" por el camino. Preferimos decir "no sé hacer eso" a abrir algo
 * que nadie pidió.
 *
 * "No sé hacerlo" no es una acción de este catálogo: es la ausencia de acción,
 * y por eso no existe un miembro para ella. Un tipo que no puede representar
 * algo ejecutable es más difícil de usar mal que uno que hay que recordar no
 * ejecutar.
 */

/** Abrir una dirección web en el navegador del sistema. */
export interface OpenUrlAction {
  readonly kind: 'openUrl';
  /** URL canónica, ya normalizada por `parseAction`. */
  readonly url: string;
}

/** Lanzar un programa instalado. */
export interface OpenAppAction {
  readonly kind: 'openApp';
  /** Ruta absoluta a un `.exe` o un acceso directo `.lnk`. */
  readonly path: string;
}

/** Mover la ventana de Milo a una pantalla. */
export interface MoveMiloAction {
  readonly kind: 'moveMilo';
  /** Número de pantalla empezando en 1, en el orden que define `electron/window.ts`. */
  readonly screen: number;
}

/**
 * Abrir un juego de Steam por su número (D26).
 *
 * Lleva un `appid` y no una URI a propósito: el catálogo acepta `http` y `https`
 * y eso no se relaja con una URL libre. El renderer manda un número; el proceso
 * main compone `steam://rungameid/<appid>`. El modelo —hoy la gramática, mañana
 * un LLM— sigue sin poder inventar un esquema.
 */
export interface OpenSteamGameAction {
  readonly kind: 'openSteamGame';
  /** Identificador del juego en Steam. Entero positivo, ya validado. */
  readonly appid: number;
}

/**
 * Cerrar una ventana o una pestaña ya localizada (5.3).
 *
 * Lleva **índices**, no nombres: el proceso main es el único que sabe qué había
 * cuando se ofreció el cierre, y compara los títulos antes de tocar nada. Un
 * índice inventado no cierra «otra cosa»: no coincide y se rechaza.
 */
export interface CloseElementAction {
  readonly kind: 'closeElement';
  /** Posición de la ventana en la última foto del escritorio. */
  readonly window: number;
  /** Posición de la pestaña dentro de esa ventana. Ausente: se cierra la ventana. */
  readonly tab?: number;
}

/** Un elemento concreto a cerrar: una ventana, o una pestaña dentro de ella. */
export interface CloseTarget {
  /** Posición de la ventana en la última foto del escritorio. */
  readonly window: number;
  /** Posición de la pestaña dentro de esa ventana. Ausente: la ventana entera. */
  readonly tab?: number;
}

/**
 * Cerrar varias cosas de una vez (5.3c): la opción «Todas» de la lista.
 *
 * Va como **una** acción y no como varias porque el usuario pidió una cosa: si
 * fueran acciones sueltas, cada una podría entrar o no y no habría una sola
 * respuesta que darle. El main las cierra en serie y contesta cuántas quedaron.
 */
export interface CloseElementsAction {
  readonly kind: 'closeElements';
  readonly elements: readonly CloseTarget[];
}

/**
 * Traer una ventana al frente (5.3e).
 *
 * No cambia nada dentro: mueve el foco. Existe porque avisar de un aviso que el
 * usuario no ve a medias es peor que no avisar, y porque traerla sin preguntar
 * es brusco — se hace solo si el usuario dice que sí.
 */
export interface ShowWindowAction {
  readonly kind: 'showWindow';
  /** Posición de la ventana en la última foto del escritorio. */
  readonly window: number;
}

/** Tope de cierres en una sola orden: más que eso es limpiar el escritorio. */
const MAX_CLOSES = 12;

/**
 * Los controles de reproducción que Milo sabe pedir (5.3f).
 *
 * Son cuatro y no uno: «pausa» pausa y «reanuda» reproduce. No hay un «alterna»
 * porque un «pausa» que arranca la música es peor que dos palabras.
 */
export type MediaCommand = 'play' | 'pause' | 'next' | 'previous';

/**
 * Mover la sesión de medios del sistema (5.3f).
 *
 * Lleva un **índice** y un comando del catálogo, nunca el nombre de la app: el
 * proceso main es el único que sabe qué estaba sonando cuando se ofreció el
 * control, y comprueba que la sesión sigue siendo la misma antes de tocarla. Un
 * índice inventado no controla «otra app»: no coincide y se rechaza.
 */
export interface MediaControlAction {
  readonly kind: 'mediaControl';
  /** Posición de la sesión en la última foto de la reproducción. */
  readonly session: number;
  readonly command: MediaCommand;
}

/**
 * Apagar el equipo (5.3g), con un minuto de gracia como mínimo.
 *
 * `minutes` es cuánto tarda en apagarse, y se valida en la puerta: entero entre
 * 1 y 24 horas. El mínimo de un minuto es la red —nunca hay un apagado
 * instantáneo— y el máximo evita cuentas atrás que se olvidan. El ejecutor solo
 * compone `/s /t <minutes * 60>`, sin `/f`: forzar el cierre se lleva por delante
 * lo que las apps tengan sin guardar.
 */
export interface PowerOffAction {
  readonly kind: 'powerOff';
  /** Minutos hasta el apagado. Entero, de 1 a 1440. Ausente en el dato: uno. */
  readonly minutes: number;
}

/** Tope de una cuenta atrás de apagado: un día. Una semana se olvida. */
export const MAX_POWER_OFF_MINUTES = 1440;

/**
 * Cancelar un apagado ya programado (5.3g).
 *
 * Existe como acción propia y no como un «deshaz» genérico: lo único que Milo
 * sabe deshacer hoy es el minuto que él mismo programó, y decirlo así evita
 * prometer una cancelación que no se puede cumplir.
 */
export interface CancelPowerOffAction {
  readonly kind: 'cancelPowerOff';
}

/** Todo lo que Milo puede ejecutar hoy. Si un caso no está aquí, no se ejecuta. */
export type MiloAction =
  | OpenUrlAction
  | OpenAppAction
  | MoveMiloAction
  | OpenSteamGameAction
  | CloseElementAction
  | CloseElementsAction
  | ShowWindowAction
  | MediaControlAction
  | PowerOffAction
  | CancelPowerOffAction;

/**
 * Por qué se rechazó algo que decía ser una acción.
 *
 * Son cinco y no diez a propósito: el usuario no necesita distinguir "el
 * esquema era `javascript:`" de "la URL no parsea". Las dos cosas significan lo
 * mismo en la burbuja: solo abro enlaces http o https.
 */
export type ActionRejection =
  'kind' | 'url' | 'app' | 'appid' | 'screen' | 'element' | 'media' | 'power';

/** Resultado de validar algo que viene de fuera. El rechazo viaja, no se lanza. */
export type ParsedAction =
  | { readonly ok: true; readonly action: MiloAction }
  | { readonly ok: false; readonly rejection: ActionRejection };

/**
 * Tope de longitud de una URL.
 *
 * Una orden dictada no produce URLs de kilobytes: si llega una, no es una orden,
 * es basura o un intento de marear al validador.
 */
const MAX_URL_LENGTH = 2048;

/**
 * Tope de un appid de Steam.
 *
 * Los appid son enteros de 32 bits sin signo; el máximo de un entero seguro en
 * JavaScript es 2^53, así que un número más grande no es un appid, es basura.
 */
const MAX_APPID = 2_147_483_647;

/**
 * Extensiones que sabemos lanzar.
 *
 * `.bat`, `.cmd`, `.ps1` y `.msi` quedan fuera a propósito: los tres primeros son
 * scripts y el último instala cosas. Milo abre programas; no ejecuta comandos.
 */
const ALLOWED_APP_EXTENSIONS = ['.exe', '.lnk'];

/**
 * Ruta absoluta de Windows: letra de unidad o UNC.
 *
 * Se aceptan las dos formas al validar la sintaxis; la UNC se descarta más abajo
 * por lo que explica `isAllowedAppPath`.
 */
const ABSOLUTE_PATH = /^(?:[a-zA-Z]:[\\/]|\\\\)/;

/**
 * Caracteres imposibles en un nombre de archivo de Windows.
 *
 * No es una lista negra de shell: aquí no hay shell, la ruta se le pasa a
 * `shell.openPath` tal cual. Es que un nombre con `"` o `|` no puede existir, así
 * que su presencia significa que lo que llegó no es una ruta.
 */
const ILLEGAL_PATH_CHARS = /["<>|?*\0]/;

/**
 * Valida algo que dice ser una acción y devuelve la acción canónica.
 *
 * Es estricto a propósito: no acepta `"3"` donde espera `3` ni completa un
 * `youtube.com` sin esquema. Quien tenga un dato más amable —lo que escribe una
 * persona en ajustes— lo normaliza antes de llamar aquí. Esta función es la
 * última puerta, no la primera.
 */
export function parseAction(value: unknown): ParsedAction {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { ok: false, rejection: 'kind' };
  }

  const candidate = value as Record<string, unknown>;

  switch (candidate['kind']) {
    case 'openUrl': {
      const url = normalizeUrl(candidate['url']);
      return url ? { ok: true, action: { kind: 'openUrl', url } } : { ok: false, rejection: 'url' };
    }

    case 'openApp': {
      const path = candidate['path'];
      return typeof path === 'string' && isAllowedAppPath(path)
        ? { ok: true, action: { kind: 'openApp', path } }
        : { ok: false, rejection: 'app' };
    }

    case 'moveMilo': {
      const screen = candidate['screen'];
      return Number.isInteger(screen) && (screen as number) >= 1
        ? { ok: true, action: { kind: 'moveMilo', screen: screen as number } }
        : { ok: false, rejection: 'screen' };
    }

    case 'openSteamGame': {
      const appid = candidate['appid'];

      // Entero positivo y dentro del rango de un appid de Steam. Un `3.5`, un
      // `"3"` o un `0` no son juegos: se rechazan en la puerta y no se
      // "arreglan" por el camino.
      return Number.isInteger(appid) && (appid as number) >= 1 && (appid as number) <= MAX_APPID
        ? { ok: true, action: { kind: 'openSteamGame', appid: appid as number } }
        : { ok: false, rejection: 'appid' };
    }

    case 'closeElement': {
      const window = candidate['window'];
      const tab = candidate['tab'];

      // Índices, no nombres: el main los contrasta con la foto que él mismo
      // ofreció. Un negativo o un decimal no es una posición y no se "arregla".
      if (!isIndex(window)) return { ok: false, rejection: 'element' };
      if (tab !== undefined && !isIndex(tab)) return { ok: false, rejection: 'element' };

      return {
        ok: true,
        action:
          tab === undefined
            ? { kind: 'closeElement', window: window as number }
            : { kind: 'closeElement', window: window as number, tab: tab as number },
      };
    }

    case 'closeElements': {
      const elements = candidate['elements'];

      // Una lista vacía no es «cerrar nada»: es una orden sin objeto. Y una de
      // trece es limpiar el escritorio, no cerrar algo concreto.
      if (!Array.isArray(elements) || elements.length === 0 || elements.length > MAX_CLOSES) {
        return { ok: false, rejection: 'element' };
      }

      const targets: CloseTarget[] = [];
      for (const item of elements) {
        if (typeof item !== 'object' || item === null) return { ok: false, rejection: 'element' };

        const record = item as Record<string, unknown>;
        const window = record['window'];
        const tab = record['tab'];
        if (!isIndex(window)) return { ok: false, rejection: 'element' };
        if (tab !== undefined && !isIndex(tab)) return { ok: false, rejection: 'element' };

        targets.push(
          tab === undefined
            ? { window: window as number }
            : { window: window as number, tab: tab as number },
        );
      }

      return { ok: true, action: { kind: 'closeElements', elements: targets } };
    }

    case 'showWindow': {
      const window = candidate['window'];
      return isIndex(window)
        ? { ok: true, action: { kind: 'showWindow', window: window as number } }
        : { ok: false, rejection: 'element' };
    }

    case 'mediaControl': {
      const session = candidate['session'];
      const command = candidate['command'];

      // Índice, no nombre, y comando de una tabla cerrada. Un «stop», un «toggle»
      // o un comando en mayúsculas no están en el catálogo: se rechazan sin
      // "arreglarlos" por el camino.
      if (!isIndex(session)) return { ok: false, rejection: 'media' };
      if (!isMediaCommand(command)) return { ok: false, rejection: 'media' };

      return {
        ok: true,
        action: { kind: 'mediaControl', session: session as number, command },
      };
    }

    // Las dos acciones de apagado no llevan datos de texto: un apagado acepta
    // `minutes` entero dentro de rango (ausente = uno) y cualquier otro campo se
    // ignora. Cancelar no lleva ninguno.
    case 'powerOff': {
      const value = candidate['minutes'];
      const minutes = value === undefined ? 1 : value;
      if (
        !Number.isInteger(minutes) ||
        (minutes as number) < 1 ||
        (minutes as number) > MAX_POWER_OFF_MINUTES
      ) {
        return { ok: false, rejection: 'power' };
      }

      return { ok: true, action: { kind: 'powerOff', minutes: minutes as number } };
    }

    case 'cancelPowerOff':
      return { ok: true, action: { kind: 'cancelPowerOff' } };

    // Incluye `undefined`, `null`, un `kind` inventado y cualquier campo que no
    // conozcamos: el catálogo es cerrado y no tiene casos "parecidos".
    default:
      return { ok: false, rejection: 'kind' };
  }
}

/** Un índice de lista: entero y no negativo. Cero es la primera ventana. */
function isIndex(value: unknown): boolean {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

/** ¿Es uno de los cuatro controles que Milo sabe pedir? */
function isMediaCommand(value: unknown): value is MediaCommand {
  return value === 'play' || value === 'pause' || value === 'next' || value === 'previous';
}

/**
 * Devuelve la URL canónica si es un enlace web que se puede abrir, o `null`.
 *
 * Solo `http` y `https`. `file:` abriría rutas del disco, `data:` y
 * `javascript:` son ejecución disfrazada de enlace, y `mailto:`/`tel:` no son
 * "abrir una web". Los enlaces con usuario y contraseña incrustados también se
 * rechazan: son el truco más viejo para que un enlace parezca de un sitio y
 * apunte a otro.
 */
export function normalizeUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;

  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_URL_LENGTH) return null;

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.hostname.length === 0) return null;
  if (url.username.length > 0 || url.password.length > 0) return null;

  // `href` y no el texto original: normaliza mayúsculas del esquema, el puerto
  // por defecto y las barras, para que el mismo enlace sea el mismo string.
  return url.href;
}

/**
 * ¿Se puede lanzar esta ruta?
 *
 * La comprobación es de forma, no de existencia: `fs` no vive aquí, y este
 * módulo se prueba en el runner del renderer sin Electron. Que el archivo exista
 * lo verifica el proceso main justo antes de lanzarlo, que es el único que puede
 * hacerlo.
 *
 * Las rutas UNC (`\\servidor\recurso\app.exe`) se rechazan aunque la sintaxis
 * sea válida: abrir una de esas dispara una autenticación SMB contra otro equipo,
 * y ninguna app propia vive ahí. Una letra de unidad mapeada (`Z:\`) sí pasa,
 * porque no manda credenciales a ningún sitio.
 */
export function isAllowedAppPath(value: string): boolean {
  if (value.length === 0 || !ABSOLUTE_PATH.test(value)) return false;
  if (value.startsWith('\\\\')) return false;
  if (ILLEGAL_PATH_CHARS.test(value)) return false;

  const name = value.slice(Math.max(value.lastIndexOf('\\'), value.lastIndexOf('/')) + 1);
  const dot = name.lastIndexOf('.');

  // `dot <= 0` cubre dos casos: sin extensión, y un nombre que empieza por punto
  // (que en Windows no es un nombre válido, es un resto de otro sistema).
  if (dot <= 0) return false;

  return ALLOWED_APP_EXTENSIONS.includes(name.slice(dot).toLowerCase());
}
