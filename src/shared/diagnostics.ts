import type { MiloAction } from './actions';

/**
 * El registro de lo que Milo hizo, para poder diagnosticar sin adivinar.
 *
 * Cada orden deja una línea: lo que se transcribió, qué decidió el parser, qué
 * se ofreció, qué se dijo en la burbuja y qué se ejecutó. Es la fuente de verdad
 * cuando algo «no funciona» en la ventana real: sin esto, la única evidencia es
 * lo que el usuario recuerde haber dicho.
 *
 * Vive en `shared/` porque lo construye el renderer —que es quien sabe qué pasó—
 * y lo escribe el main, que es el único con permiso de disco.
 */

/** De qué tipo es la línea: una orden, una respuesta, un fallo de voz o el reintento. */
export type DiagnosticEvent = 'order' | 'answer' | 'speech' | 'retry';

/**
 * En qué quedó. `unrecognized` es «hubo voz y no era una respuesta»;
 * `dismissed` es «se entendió y se dejó sin ejecutar» (un «no» o un «cancela»).
 */
export type DiagnosticOutcome =
  'done' | 'asking' | 'failed' | 'answered' | 'spoken' | 'unrecognized' | 'dismissed' | 'error';

export interface DiagnosticRecord {
  /** Cuándo, en ISO, para ordenar el archivo tal como pasó. */
  readonly at: string;
  readonly event: DiagnosticEvent;
  readonly outcome: DiagnosticOutcome;
  /** La transcripción, tal cual llegó del proveedor. */
  readonly heard: string;
  /** Lo que devolvió `parseCommand`: `action`, `unknown-target`… */
  readonly parsed?: string;
  /** El objeto que se buscó, si hubo uno. */
  readonly target?: string;
  /** La pista que dio la gramática, si la hubo. */
  readonly suggestion?: string;
  /** Los nombres de la lista, en el orden en que se ofrecieron. */
  readonly candidates?: readonly string[];
  /** Lo que contestó el usuario, ya transcrito. */
  readonly said?: string;
  /** Lo que se leyó en la burbuja. */
  readonly message?: string;
  /**
   * El aviso que impidió una acción, si se pudo leer: pregunta y botones.
   *
   * No se dice al usuario —el mensaje es general a propósito—, pero queda en el
   * archivo: es la única forma de saber mañana qué preguntaba esa app.
   */
  readonly dialog?: string;
  /** La acción que se ejecutó, si se ejecutó alguna. */
  readonly action?: string;
  /** El código del fallo, tal cual. */
  readonly failure?: string;
  /**
   * Cuántos nombres conocía Milo en ese instante.
   *
   * Es el dato que separa «no lo sabía» de «lo sabía y aun así no resolvió»: si
   * esta orden preguntó por algo que estaba en el léxico, aquí se ve si el mapa
   * en memoria llegó vacío o completo.
   */
  readonly known?: number;
  /**
   * Cuántas entradas del léxico tenía el renderer, no cuántos nombres.
   *
   * Separa las dos formas de quedarse corto: una carga vieja (`entries` menor que
   * el archivo) o un mapa que descarta una entrada al construirse (`entries`
   * correcto y `known` corto).
   */
  readonly entries?: number;
  /**
   * El pico de nivel del audio capturado, en una respuesta.
   *
   * Cerca de cero, el micrófono no entregó señal. Alto con `timeout` o `silent`,
   * había voz y la falla estaba en el umbral. Es lo que separa «no me oíste» de
   * «no hablaste» cuando el log es lo único que queda.
   */
  readonly peak?: number;
  /**
   * El recorte que se aplicó al audio antes de mandarlo al proveedor.
   *
   * `peak` se mide **después** de este factor, así que sin él dos picos de
   * capturas distintas no se pueden comparar: 0.09 con ×1 y 0.09 con ×4 no
   * significan lo mismo.
   */
  readonly gain?: number;
  /**
   * El suelo de ruido medido y el umbral que se aplicó.
   *
   * Separan las dos causas de «no me oyó»: un umbral alto porque la calibración
   * midió la voz de quien habló demasiado pronto, o un nivel que no llegaba.
   */
  readonly floor?: number;
  readonly threshold?: number;
  /** El nivel más alto alcanzado; comparado con `threshold`, dice qué falló. */
  readonly loudest?: number;
  /**
   * Cuántos milisegundos llegó a sostenerse la voz seguida.
   *
   * El pico separa «no hubo señal» de «hubo señal»; esto separa «hubo señal» de
   * «hubo señal el tiempo que el VAD pide». Sin él, un `maxWait` con pico alto no
   * se puede diagnosticar: puede ser una sílaba o un umbral demasiado exigente.
   */
  readonly onsetHeldMs?: number;
  /**
   * Los niveles de los primeros frames de la escucha, tal cual.
   *
   * Sirven para ver si el stream arranca con un pico: el 2026-11-18 los tres
   * primeros frames de una sala en silencio daban 0,0055 en crudo, ocho veces el
   * suelo de la calibración, y la puerta de entrada quedaba por encima de la voz.
   */
  readonly startLevels?: readonly number[];
  /**
   * Lo que se subió o bajó la frase para llevarla al nivel objetivo.
   *
   * Explica por qué un dictado flojo transcribió igual que uno fuerte, y avisa cuando
   * el factor tocó su tope: `4` o `0.5` significan que la frase venía demasiado baja
   * o demasiado alta para rescatarla.
   */
  readonly normalization?: number;
  /**
   * Cuánto duró la escucha y por qué cerró.
   *
   * Es lo que distingue «se quedó escuchando» de «cerró bien pero tarde»: sin
   * estos dos campos, la queja era indistinguible de un cuelgue.
   */
  readonly durationMs?: number;
  readonly closeReason?: string;
}

/**
 * Tope de una línea.
 *
 * Un dictado no produce kilómetros de texto; si aparece, no es evidencia, es
 * basura que hace ilegible el archivo. Se recorta en vez de perder la línea.
 */
const MAX_TEXT = 400;

/** La acción como texto corto: lo que hace falta para saber qué se abrió. */
export function describeAction(action: MiloAction): string {
  switch (action.kind) {
    case 'openUrl':
      return `openUrl ${action.url}`;
    case 'openApp':
      return `openApp ${action.path}`;
    case 'openSteamGame':
      return `openSteamGame ${action.appid}`;
    case 'moveMilo':
      return `moveMilo ${action.screen}`;
    case 'closeElement':
      return action.tab === undefined
        ? `closeElement ${action.window}`
        : `closeElement ${action.window}/${action.tab}`;
    case 'closeElements':
      return `closeElements ${action.elements.length}`;
    case 'showWindow':
      return `showWindow ${action.window}`;
    case 'mediaControl':
      return `mediaControl ${action.session} ${action.command}`;
    case 'powerOff':
      return `powerOff ${action.minutes}`;
    case 'cancelPowerOff':
      return 'cancelPowerOff';
  }
}

/** Recorta un texto largo dejando ver que se recortó. */
function clip(text: string): string {
  return text.length <= MAX_TEXT ? text : `${text.slice(0, MAX_TEXT)}…`;
}

/**
 * Una línea del archivo: JSON de un objeto, sin saltos dentro.
 *
 * JSON y no texto libre porque el que lee esto puede ser Milo o una persona: el
 * formato sobrevive a los dos, y un mensaje con comillas no rompe nada.
 */
export function diagnosticLine(record: DiagnosticRecord): string {
  return JSON.stringify({
    ...record,
    heard: clip(record.heard),
    message: record.message === undefined ? undefined : clip(record.message),
    said: record.said === undefined ? undefined : clip(record.said),
  });
}

/**
 * ¿Esta línea se guarda, con el modo en que corre Milo?
 *
 * En desarrollo se guarda todo: es una sesión de pruebas y lo que interesa es el
 * recorrido completo, también cuando acertó. En la app instalada solo se guardan
 * los fallos, porque un archivo que crece con cada orden acertada se vuelve un
 * registro que nadie lee.
 */
export function shouldPersist(record: DiagnosticRecord, dev: boolean): boolean {
  if (dev) return true;

  return (
    record.outcome === 'failed' || record.outcome === 'error' || record.outcome === 'unrecognized'
  );
}
