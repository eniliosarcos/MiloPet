/**
 * Detección de voz por energía (VAD), sin Web Audio ni temporizadores.
 *
 * Es la pieza que decide cuándo termina una frase. No es un adorno: el
 * `globalShortcut` de Electron no emite el evento de tecla soltada, así que no
 * existe push-to-talk (decisión 5 de `docs/ARQUITECTURA.md`). Se pulsa una vez y
 * el VAD es el botón de parar.
 *
 * Entra el nivel de un frame y sale una señal; quién mide ese nivel y con qué
 * reloj vive fuera, en `capture.ts`. Así esta clase se prueba con números: en CI
 * no hay micrófono.
 */

export interface VadConfig {
  /** Nivel RMS (0..1) por debajo del cual un frame cuenta como silencio. */
  threshold: number;
  /** ms de voz seguidos para dar la frase por empezada. */
  onsetMs: number;
  /** ms de silencio seguidos para darla por terminada. */
  hangoverMs: number;
  /** Tope de una frase ya empezada: más allá, algo se quedó abierto. */
  maxSpeechMs: number;
  /** Tope sin oír nada: pulsaste el atajo y no hablaste. */
  maxWaitMs: number;
  /**
   * Tope duro de la escucha completa, contando todas las fases.
   *
   * `maxWaitMs` y `maxSpeechMs` topan cada fase por separado; esto topa el
   * total. Existe por la pregunta de sí/no (D6): el micrófono se abre sin que
   * nadie lo pida y no puede quedarse escuchando más de lo prometido, ni
   * siquiera si alguien empieza a hablar en el último segundo.
   */
  maxTotalMs?: number;
  /** Duración de cada frame. El VAD cuenta con ella, no con el reloj real. */
  frameMs: number;
  /**
   * Nivel por debajo del cual la frase se da por terminada.
   *
   * Es la histéresis: **abrir es barato y cerrar es exigente**. Sin ella, el mismo
   * número que abre la frase la mantiene abierta, así que un ruido apenas por
   * encima del umbral —un ventilador, un teclado, una respiración— impide que la
   * escucha termine nunca. Con dos números, el ruido de fondo cierra la frase y la
   * voz la sostiene.
   *
   * Por defecto vale lo mismo que `threshold`: sin histéresis, como antes.
   */
  closeThreshold?: number;
}

/**
 * Por qué terminó una escucha.
 *
 * Existe por una queja concreta y no resuelta: «se queda escuchando». Sin saber si
 * cerró por silencio, por el tope de frase o por el tope de espera, la única salida
 * era tocar constantes a ciegas.
 */
export type VadCloseReason = 'silence' | 'maxSpeech' | 'maxWait' | 'maxTotal';

/**
 * Lo que el VAD le cuenta a quien lo alimenta.
 *
 * `open` y `close` son aristas, no estados: se emiten una sola vez.
 */
export type VadSignal = 'none' | 'open' | 'close';

export class Vad {
  private phase: 'waiting' | 'speaking' | 'closed' = 'waiting';
  /** Tiempo total desde el primer frame, para el tope de espera. */
  private waitedMs = 0;
  /** Voz seguida mientras espera; se reinicia con cualquier silencio. */
  private onsetRunMs = 0;
  /**
   * Lo que más llegó a sostenerse la voz seguida sin abrir la frase.
   *
   * Existe porque un máximo de nivel no explica un `maxWait`: 0,069 contra una
   * puerta de 0,025 puede ser una sílaba suelta o voz que nunca aguantó tres
   * frames. Sin este número, el registro no distingue las dos, y se acaba
   * culpando al umbral sin prueba.
   */
  private heldMs = 0;
  /** Silencio seguido mientras habla; se reinicia con cualquier voz. */
  private silenceRunMs = 0;
  /** Tiempo desde que la frase empezó, para el tope de duración. */
  private spokenMs = 0;
  /** Se enciende al abrir la frase: es lo que distingue "nada" de "ya hablaste". */
  private voiced = false;
  /** Cómo terminó. Nulo mientras la escucha sigue viva. */
  private closedBy: VadCloseReason | null = null;

  constructor(private readonly config: VadConfig) {}

  /**
   * ¿Se llegó a oír algo? Es la pregunta que importa al cerrar: distinguir "no
   * dijiste nada" de "dijiste algo y ya terminaste". No se puede deducir del
   * estado, porque cerrar por espera y cerrar por silencio acaban en el mismo.
   */
  get heardSpeech(): boolean {
    return this.voiced;
  }

  /** Por qué terminó la escucha, o `null` si sigue abierta. */
  get closeReason(): VadCloseReason | null {
    return this.closedBy;
  }

  /**
   * Milisegundos que llegó a aguantar la voz seguida, aunque no abriera.
   *
   * Con `onsetMs` al lado, el registro dice si faltó nivel o si faltó aguante:
   * 50 ms de tope es una sílaba, 150 seguidos abren la frase.
   */
  get onsetHeldMs(): number {
    return this.heldMs;
  }

  /** Alimenta un frame. Devuelve la arista si este frame la cruzó. */
  push(level: number): VadSignal {
    if (this.phase === 'closed') return 'none';

    const { threshold, onsetMs, hangoverMs, maxSpeechMs, maxWaitMs, maxTotalMs, frameMs } =
      this.config;
    const voiced = level >= threshold;
    // El silencio que cuenta para cerrar es más exigente que la voz que abre: por
    // debajo de este número se considera que ya no estás hablando, aunque el ruido
    // de la habitación siga por encima del umbral de apertura.
    const closeAt = this.config.closeThreshold ?? threshold;
    const silent = level < closeAt;
    this.waitedMs += frameMs;

    // El tope duro no distingue fases: si se cumple, la escucha termina. Es lo
    // que impide que una pregunta abierta por Milo se alargue porque llegó voz
    // justo antes del límite.
    if (maxTotalMs !== undefined && this.waitedMs >= maxTotalMs) {
      this.phase = 'closed';
      this.closedBy = 'maxTotal';
      return 'close';
    }

    if (this.phase === 'waiting') {
      this.onsetRunMs = voiced ? this.onsetRunMs + frameMs : 0;
      if (this.onsetRunMs > this.heldMs) this.heldMs = this.onsetRunMs;

      // La voz tiene que aguantar varios frames: un clic o un golpe de teclado
      // dura uno y no debe abrir una frase.
      if (this.onsetRunMs >= onsetMs) {
        this.phase = 'speaking';
        this.voiced = true;
        this.silenceRunMs = 0;
        return 'open';
      }

      if (this.waitedMs >= maxWaitMs) {
        this.phase = 'closed';
        this.closedBy = 'maxWait';
        return 'close';
      }

      return 'none';
    }

    this.spokenMs += frameMs;
    this.silenceRunMs = silent ? this.silenceRunMs + frameMs : 0;

    // Dos finales distintos: el silencio natural o el tope de seguridad.
    if (this.silenceRunMs >= hangoverMs) {
      this.phase = 'closed';
      this.closedBy = 'silence';
      return 'close';
    }

    if (this.spokenMs >= maxSpeechMs) {
      this.phase = 'closed';
      this.closedBy = 'maxSpeech';
      return 'close';
    }

    return 'none';
  }
}

/**
 * Cuánto tiene que destacar la voz sobre el ruido de fondo medido **en ese
 * momento**.
 *
 * Bajó de 3 a 2,5 y luego a 1,8 con medida. Con el micrófono del usuario su voz
 * está entre 3 y 5 veces por encima del ruido de su cuarto: eso es poco margen, y
 * un ×3 ponía el umbral tan cerca de la voz que abría unas veces y otras no. Abrir
 * de más es barato (la tabla cerrada decide después); no abrir obliga a repetir.
 */
const FLOOR_MULTIPLIER = 1.8;

/**
 * Por debajo de este múltiplo del ruido se considera que ya no hablas.
 *
 * Es la histéresis, y va **por debajo** del umbral de apertura para que el ruido de
 * fondo cierre la frase en vez de sostenerla: medido el 2026-11-16, con el cierre a
 * 1,5 veces la apertura y un ambiente de 0.033, la escucha agotó los 15 segundos
 * porque el ruido nunca bajaba del corte.
 */
const CLOSE_MULTIPLIER = 1.3;
/**
 * El mínimo audible.
 *
 * Es el umbral de una respuesta: su calibración es la voz de quien contesta, así
 * que no sirve para medir la sala y el umbral no se deriva de ella.
 */
export const MIN_THRESHOLD = 0.012;
const MAX_THRESHOLD = 0.12;

/**
 * El suelo de ruido de los frames de calibración.
 *
 * Percentil 25 y no mediana: el usuario pulsa el atajo y habla enseguida, así que
 * sus primeras palabras caen **dentro** de la calibración. Con la mediana, media
 * ventana de voz sube el suelo y el umbral acaba por encima de la propia voz, que
 * es lo que dejaba un «sí» sin transcribir (log del 2026-11-01, tres veces). El
 * percentil bajo ignora esos frames y se queda con los que de verdad son silencio.
 *
 * Con una palabra corta y silencio alrededor, el percentil bajo es casi el mismo
 * que la mediana; solo cambia cuando hay voz, que es justo cuando importa.
 */
export function floorLevel(levels: readonly number[]): number {
  if (levels.length === 0) return 0;

  const sorted = [...levels].sort((a, b) => a - b);
  const index = Math.floor((sorted.length - 1) * 0.25);

  return sorted[index];
}

/**
 * El suelo de ruido de una escucha, sin el pico con que arranca el micrófono.
 *
 * Medido el 2026-11-18: los primeros frames de una sala en silencio daban 0,0055 en
 * crudo mientras la prueba de la misma sala daba 0,0007. No era la habitación: era
 * el stream abriéndose. Con ese pico dentro del cálculo, la puerta de entrada queda
 * ocho veces más alta que la voz de un micrófono flojo y la escucha no abre nunca.
 *
 * Los frames descartados no se pierden para el audio: siguen en los `chunks` y van al
 * proveedor. Aquí solo se decide con qué número se compara.
 */
export function settledFloor(levels: readonly number[], warmup = 4): number {
  return floorLevel(levels.slice(warmup));
}

/**
 * Mediana de los frames de calibración.
 *
 * Se conserva porque describe el ruido de fondo cuando no hay voz encima, y sigue
 * siendo la lectura honesta de una sala: la usa quien quiera informar, no el
 * umbral.
 */
export function medianLevel(levels: readonly number[]): number {
  if (levels.length === 0) return 0;

  const sorted = [...levels].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);

  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** Umbral de voz a partir del ruido de fondo medido, acotado por los dos lados. */
export function thresholdForFloor(floor: number): number {
  return Math.min(MAX_THRESHOLD, Math.max(MIN_THRESHOLD, floor * FLOOR_MULTIPLIER));
}

/**
 * Nivel por debajo del cual la frase se da por terminada.
 *
 * Sale del mismo ruido que el umbral de apertura y queda por debajo de él: lo que
 * se busca es que el fondo cierre la frase, no que la sostenga. La excepción es
 * una sala muy callada —por debajo de un ruido de 0,0067 los dos chocan con el
 * mínimo audible y la histéresis se queda en cero—, y ahí no hay margen que
 * repartir: con el mínimo ya está por encima del fondo.
 */
export function closeForFloor(floor: number): number {
  return Math.min(MAX_THRESHOLD, Math.max(MIN_THRESHOLD, floor * CLOSE_MULTIPLIER));
}
