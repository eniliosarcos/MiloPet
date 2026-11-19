import { InjectionToken } from '@angular/core';

import {
  calibratedFloor,
  effectiveGain,
  levelOf,
  sameMicrophone,
  softLimit,
  trimEdges,
} from '../../../shared/audio';
import type { MicIdentity } from '../../../shared/audio';
import type { MicCalibration } from '../../../shared/ipc';
import { Vad, closeForFloor, settledFloor, thresholdForFloor } from './vad';
import type { VadCloseReason } from './vad';

/**
 * Captura de micrófono con detección de voz.
 *
 * Vive en el renderer a propósito: Chromium ya trae cancelación de eco,
 * supresión de ruido y ganancia automática, y el grafo de audio está aquí. En el
 * proceso main habría que meter dependencias nativas para lo mismo.
 *
 * La captura guarda el PCM de la frase además de medir energía: devuelve las
 * muestras y el main las convierte en WAV y las manda al proveedor de voz. Lo que
 * la captura no hace es decidir cuándo acaba la frase; eso es del VAD.
 */

/** Duración de cada frame de análisis. 50 ms son 20 medidas por segundo. */
const FRAME_MS = 50;

/**
 * Frames de calibración antes de decidir el umbral: 300 ms.
 *
 * Se miden al abrir el micro, no al arrancar la app: el ruido de fondo cambia
 * con la habitación y con el ventilador del portátil.
 */
const CALIBRATION_FRAMES = 6;

/**
 * Frames que se descartan antes de medir el suelo.
 *
 * Seis frames, 300 ms: es lo que duraba el pico de apertura medido en la ventana real
 * apertura. Se descartan **solo para medir el suelo**, no para el audio: esas
 * muestras siguen en `chunks` y siguen yendo al proveedor.
 */
const WARMUP_FRAMES = 6;

/** Voz seguida para abrir la frase. Tres frames: un clic dura uno. */
const ONSET_MS = 150;

/** Silencio seguido para cerrarla. Es la pausa que se toma al terminar de hablar. */
const HANGOVER_MS = 800;

/**
 * Tope de una frase: 8 s cubren de sobra una orden dictada.
 *
 * Bajó de 15 s con medida: cuando el ruido de la habitación está cerca del nivel de
 * voz, el cierre por silencio deja de ser fiable y la escucha agota el tope. Medido
 * el 2026-11-16: 15,17 s de micrófono abierto con la persona ya callada. Un tope
 * corto no arregla la causa, pero impide que se convierta en un cuelgue.
 */
const MAX_SPEECH_MS = 8_000;

/** Tope sin hablar: pulsaste el atajo y te fuiste. */
const MAX_WAIT_MS = 6_000;

/**
 * Tamaño del bloque del procesador de audio: 4096 muestras.
 *
 * A 48 kHz son ~85 ms por bloque, suficiente para reconstruir la frase sin
 * llenar la memoria (15 s son unas 180 entregas).
 */
const PROCESSOR_BUFFER = 4096;

/** Corte del paso alto, en hercios. Por debajo de esto no hay voz que sirva. */
const HIGH_PASS_HZ = 120;

export interface CaptureResult {
  /** Si llegó a haber voz. Sin voz no hay nada que transcribir ni que responder. */
  readonly heardSpeech: boolean;
  /**
   * El pico de nivel de toda la captura.
   *
   * Cerca de cero significa que el micrófono no entregó señal; alto con
   * `heardSpeech: false` significa que había voz y el umbral quedó por encima. Es
   * el dato que separa «no me oíste» de «no hablaste», y sin él un timeout es
   * indistinguible de un micro muerto.
   */
  readonly peak: number;
  /** Cuánto duró la captura completa, para trazas y para medir el VAD real. */
  readonly durationMs: number;
  /** Muestras mono de toda la captura, listas para el proceso main. */
  readonly pcm: Float32Array;
  /** Frecuencia real del contexto de audio; el main decide si remuestrea. */
  readonly sampleRate: number;
  /**
   * El recorte que se aplicó antes de mandar el audio al proveedor.
   *
   * `peak` se mide **después** de este factor: sin este número en el registro, el
   * pico de una captura calibrada no se puede comparar con los picos de antes.
   */
  readonly gain: number;
  /**
   * El nivel de ruido de fondo medido en los primeros frames, tal cual.
   *
   * Si esto es alto, la calibración midió voz: alguien empezó a hablar mientras
   * Milo escuchaba el silencio de la habitación.
   */
  readonly floor: number;
  /** El umbral que se aplicó a partir de ese suelo. `0` si nunca llegó a haberlo. */
  readonly threshold: number;
  /**
   * El nivel más alto medido durante la escucha, sin suavizar.
   *
   * Comparado con `threshold` dice de qué lado quedó el fallo: por debajo, no
   * había señal suficiente; por encima, había y no se sostuvo lo bastante para
   * que el VAD abriera.
   */
  readonly loudest: number;
  /**
   * Milisegundos que la voz llegó a sostenerse seguida, sin abrir la frase.
   *
   * Es el número que separa «faltó nivel» de «faltó aguante»: el pico dice que
   * hubo voz, esto dice si duró lo que el VAD pide (`onsetMs`).
   */
  readonly onsetHeldMs?: number;
  /**
   * Los niveles de los primeros frames, en orden.
   *
   * Existen para poder mirar el arranque del stream con datos: el 2026-11-18 el
   * suelo medido en esos frames era ocho veces el de la misma sala en la prueba, y
   * con solo el número final no había forma de saber que era un pico de apertura.
   */
  readonly startLevels?: readonly number[];
  /** Por qué cerró el VAD. `null` si la soltó un `dispose()` o un `cancel`. */
  readonly closeReason: VadCloseReason | null;
}

/** Lo que el bucle de interacción necesita del micrófono. */
export interface VoiceCapture {
  /**
   * Abre el micro y resuelve cuando el VAD cierra la frase (o cuando se agota
   * el tope). Rechaza si no hay permiso o no hay dispositivo.
   *
   * Las opciones existen por la respuesta a una pregunta: un «sí» no necesita
   * los 800 ms de cortesía de una orden dictada ni los 6 s de espera, y sobre
   * todo necesita un tope duro que no dependa de lo que la persona esté haciendo.
   */
  listen(options?: ListenOptions): Promise<CaptureResult>;
  /** Suelta el micrófono. Idempotente: se llama al terminar y al destruir. */
  dispose(): void;
}

/** Lo que se puede acortar en una escucha. Lo que no se diga, va por defecto. */
export interface ListenOptions {
  /** Tope duro de la escucha completa. */
  readonly maxTotalMs?: number;
  /** Silencio seguido que cierra la frase. */
  readonly hangoverMs?: number;
  /** Tope de una frase ya empezada. */
  readonly maxSpeechMs?: number;
  /**
   * Frames de calibración antes de decidir el umbral.
   *
   * Mientras calibra, la captura no juzga nada: es tiempo sordo. Para una orden
   * da igual, porque la frase dura segundos; para un «sí» de 300 ms, no.
   */
  readonly calibrationFrames?: number;
  /** Voz seguida para dar la frase por empezada. */
  readonly onsetMs?: number;
  /**
   * Umbral fijo, sin medir el suelo de la sala.
   *
   * Para una respuesta: su calibración es la voz de quien contesta, así que el
   * suelo medido es la propia voz y el umbral queda por encima de lo que tenía que
   * oír. Con la tabla cerrada decidiendo después, abrir de más es barato (D6).
   */
  readonly threshold?: number;
  /**
   * La calibración guardada del micrófono.
   *
   * Viaja entera y no como un número porque el recorte solo vale para el equipo
   * con el que se midió: es `effectiveGain` quien decide si se aplica o no. Se
   * aplica **solo a la rama que va al proveedor de voz**, no a la que mide el VAD.
   */
  readonly calibration?: MicCalibration;
  /**
   * Avisa en cuanto el VAD da la frase por empezada.
   *
   * Existe porque el silencio de la interfaz hace repetir: medido el 2026-11-16,
   * el usuario dijo la misma orden tres y cuatro veces dentro de una sola escucha
   * porque Milo no daba ninguna señal de estar oyéndolo. La captura ya sabe cuándo
   * abre; esto lo cuenta.
   */
  readonly onSpeech?: () => void;
  /**
   * Avisa de que el recorte guardado **no** se aplicó en esta escucha.
   *
   * Pasa en dos casos: nunca se calibró, o el micrófono activo no es el que se
   * midió. La captura es el único sitio que lo sabe —la identidad sale del stream
   * recién abierto— y por eso lo cuenta: sin esto, el usuario solo nota que Milo
   * entiende peor y no hay mensaje que lo explique.
   */
  readonly onGainMiss?: (identity: MicIdentity) => void;
}

/**
 * Fallo de micrófono con un mensaje ya escrito para la burbuja.
 *
 * El mensaje se escribe aquí y no en el bucle porque depende del error real:
 * "no hay permiso" y "no hay micrófono" se arreglan de forma distinta.
 */
export class MicrophoneError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MicrophoneError';
  }
}

export class MicrophoneCapture implements VoiceCapture {
  /** Cancelación de la escucha en curso, para poder soltar el micro desde fuera. */
  private cancel: (() => void) | null = null;

  async listen(options: ListenOptions = {}): Promise<CaptureResult> {
    // Una escucha nueva manda: si la anterior seguía abierta, se cierra antes de
    // pedir el micro. Dos peticiones simultáneas dejan el dispositivo bloqueado.
    this.dispose();

    if (!navigator.mediaDevices?.getUserMedia) {
      throw new MicrophoneError('Este entorno no me da acceso al micrófono.');
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          // Apagado el 2026-11-18 con medición (D51): con un tono constante la barra
          // del medidor subía y luego caía sola, o sea que el AGC movía el nivel
          // mientras nuestro recorte también lo movía. Dos manos en el mismo mando.
          // El precio: quien no calibre recibe una señal más floja — y para eso está
          // el aviso de micrófono sin ajustar.
          autoGainControl: false,
        },
      });
    } catch (error) {
      throw describeMicrophoneFailure(error);
    }

    const context = new AudioContext();
    // Por política de autoplay el contexto puede nacer suspendido. En Electron
    // no suele pasar, pero un `resume()` fallido dejaría el VAD leyendo ceros.
    await context.resume();

    const analyser = context.createAnalyser();
    analyser.fftSize = 1024;
    const source = context.createMediaStreamSource(stream);
    source.connect(analyser);

    // El VAD mide con el analizador; el audio se recoge aparte, con el
    // procesador, porque el analizador no entrega muestras. `ScriptProcessor`
    // está marcado como obsoleto, pero sigue vivo en Chromium y no exige ni un
    // archivo extra ni tocar el CSP como un `AudioWorklet`.
    const processor = context.createScriptProcessor(PROCESSOR_BUFFER, 1, 1);
    const chunks: Float32Array[] = [];
    processor.onaudioprocess = (event) => {
      // Se limita cada bloque al entrar: así el WAV nunca lleva una muestra fuera
      // de rango, y el pico del diagnóstico es el que de verdad se envió.
      const chunk = new Float32Array(event.inputBuffer.getChannelData(0));
      for (let index = 0; index < chunk.length; index += 1) chunk[index] = softLimit(chunk[index]);

      chunks.push(chunk);
    };

    // El recorte va SOLO en esta rama. `source → analyser` sigue midiendo la
    // señal cruda, así que el umbral del VAD —y el «silencio» que ya funciona—
    // no se mueven aunque la persona suba el micrófono (D50).
    const activeDevice = stream.getAudioTracks()[0];
    const identity: MicIdentity = {
      deviceId: activeDevice?.getSettings().deviceId,
      deviceLabel: activeDevice?.label,
    };
    const applied =
      options.calibration !== undefined && sameMicrophone(options.calibration, identity);
    if (!applied) options.onGainMiss?.(identity);

    const gain = effectiveGain(options.calibration, identity);
    // El suelo de la prueba solo vale para el mismo micrófono, por la misma razón
    // que el recorte: se midió con ESE ruido de fondo.
    const ownFloor =
      options.calibration && sameMicrophone(options.calibration, identity)
        ? calibratedFloor(options.calibration, gain)
        : undefined;
    const trim = context.createGain();
    trim.gain.value = gain;
    source.connect(trim);

    // Paso alto a 120 Hz: fuera retumbe, golpes de mesa, ventilador y el zumbido
    // de red (50/60 Hz). La voz por debajo de esa frecuencia aporta casi nada al
    // reconocimiento, y en cambio es donde vive casi todo el ruido de una casa.
    const highpass = context.createBiquadFilter();
    highpass.type = 'highpass';
    highpass.frequency.value = HIGH_PASS_HZ;
    highpass.Q.value = 0.7;
    trim.connect(highpass);
    highpass.connect(processor);

    // Un `ScriptProcessor` sin destino no siempre recibe datos. Se conecta a una
    // ganancia a cero: el micro no vuelve a los altavoces.
    const mute = context.createGain();
    mute.gain.value = 0;
    processor.connect(mute);
    mute.connect(context.destination);

    const sampleRate = context.sampleRate;
    const samples = new Uint8Array(analyser.fftSize);
    const calibration: number[] = [];
    const calibrationFrames = options.calibrationFrames ?? CALIBRATION_FRAMES;
    const startedAt = performance.now();
    let vad: Vad | null = null;
    let done = false;
    /**
     * El suelo medido y el umbral que se aplicó.
     *
     * Se guardan para el diagnóstico. Sin ellos, «no me oyó» tiene dos causas
     * indistinguibles desde fuera: un umbral que quedó alto porque la calibración
     * midió la voz de quien empezó a hablar en ese instante, o una señal cruda que
     * no llega al mínimo. El pico solo no las separa.
     */
    let floor = 0;
    let threshold = 0;
    /** El aviso de «te escucho» sale una vez por captura, no por frame. */
    let announced = false;
    /**
     * El nivel más alto que se llegó a medir.
     *
     * Es el número que dice si una escucha falló por nivel o por tiempo: si no
     * alcanza el umbral, faltaba señal; si lo alcanza y aun así no abrió, el
     * problema es que no se sostuvo los tres frames que pide el VAD.
     */
    let loudest = 0;

    return new Promise<CaptureResult>((resolve) => {
      /** Nulo mientras no hay latido: `dispose()` antes del primer frame no rompe. */
      let timer: ReturnType<typeof setInterval> | null = null;

      const release = (): void => {
        if (timer !== null) clearInterval(timer);
        timer = null;
        processor.onaudioprocess = null;
        processor.disconnect();
        highpass.disconnect();
        trim.disconnect();
        mute.disconnect();
        // Sin `stop()` la pista sigue viva y Windows mantiene el icono de micro
        // encendido: parece que Milo escucha para siempre.
        for (const track of stream.getTracks()) track.stop();
        void context.close();
        if (this.cancel === cancel) this.cancel = null;
      };

      const finish = (heardSpeech: boolean): void => {
        if (done) return;
        done = true;
        // Las muestras se copian antes de soltar el contexto: después del
        // `close()` los buffers del procesador ya no son de fiar.
        //
        // Se recortan los extremos con el mismo umbral que abrió la frase: fuera
        // los 300 ms de antes y los 800 de cola, que son ruido pagado por token.
        const pcm = concat(trimEdges(chunks, threshold));
        const peak = peakOf(chunks);
        release();
        resolve({
          heardSpeech,
          durationMs: Math.round(performance.now() - startedAt),
          pcm,
          peak,
          sampleRate,
          gain,
          floor,
          threshold,
          loudest,
          onsetHeldMs: vad?.onsetHeldMs ?? 0,
          startLevels: calibration.slice(0, WARMUP_FRAMES + calibrationFrames),
          closeReason: vad?.closeReason ?? null,
        });
      };

      const cancel = (): void => finish(false);
      this.cancel = cancel;

      timer = setInterval(() => {
        // El nivel se mide en la MISMA escala que el audio que va al proveedor.
        //
        // Esto es lo que faltaba: el recorte se aplicaba solo a la rama del STT, y
        // el VAD seguía midiendo la señal cruda. En un micrófono flojo eso significa
        // exigirle a la puerta el nivel de un micrófono normal, y la persona acaba
        // hablando más alto para compensar lo que el código no aplica. Con el nivel
        // recortado, las constantes vuelven a significar lo mismo para todos.
        const level = rms(analyser, samples) * gain;
        if (level > loudest) loudest = level;

        if (!vad) {
          calibration.push(level);
          // Mientras calibra no se juzga: el umbral todavía no existe.
          //
          // El suelo se mide DESPUÉS del arranque del stream, no desde el primer
          // frame. Medido el 2026-11-18: los tres primeros frames de una sala en
          // silencio marcaban 0,0055 en crudo mientras la calibración de la misma
          // sala daba 0,0007. Ese pico de arranque no es ruido de la habitación: es
          // el micrófono abriéndose, y con un micro flojo es más grande que la voz
          // —la puerta acababa en 0,079 y la voz entera en 0,05—.
          if (calibration.length < WARMUP_FRAMES + calibrationFrames) return;

          floor = Math.max(ownFloor ?? 0, settledFloor(calibration, WARMUP_FRAMES));
          // El umbral se pone por encima del ruido de AHORA, no del que había
          // cuando se calibró. Medido el 2026-11-16: con el suelo de la prueba
          // (0.0014) el umbral quedaba en 0.0138, por debajo del ambiente real
          // (0.033), y la escucha agotó los 15 s sin cerrar jamás.
          const base = thresholdForFloor(floor);
          threshold = options.threshold ?? base;

          vad = new Vad({
            threshold,
            // El cierre sale del mismo ruido, no de la apertura: así el fondo de la
            // habitación termina la frase en vez de mantenerla viva.
            closeThreshold: options.threshold ? threshold : closeForFloor(floor),
            onsetMs: options.onsetMs ?? ONSET_MS,
            hangoverMs: options.hangoverMs ?? HANGOVER_MS,
            maxSpeechMs: options.maxSpeechMs ?? MAX_SPEECH_MS,
            // Con tope duro, la espera se mide contra él: el total manda.
            maxWaitMs: options.maxTotalMs ?? MAX_WAIT_MS,
            maxTotalMs: options.maxTotalMs,
            frameMs: FRAME_MS,
          });

          // Lo ya oído se juzga ahora. Durante la calibración el audio se guardó
          // en `chunks` pero nadie lo miró, y ahí cae justo la primera palabra de
          // quien habla en cuanto pulsa el atajo: un «sí» entero, medido tres
          // veces en el log.
          for (const seen of calibration) {
            if (vad.push(seen) === 'close') {
              finish(vad.heardSpeech);
              return;
            }
          }

          announce();
          // El frame actual ya fue uno de los reproducidos: volver a pasarlo
          // adelantaría el reloj del VAD 50 ms en cada arranque.
          return;
        }

        const signal = vad.push(level);
        announce();
        if (signal === 'close') finish(vad.heardSpeech);
      }, FRAME_MS);

      /** Avisa una sola vez de que ya hay voz, en cuanto el VAD la da por empezada. */
      function announce(): void {
        if (announced || !vad?.heardSpeech) return;

        announced = true;
        options.onSpeech?.();
      }
    });
  }

  dispose(): void {
    this.cancel?.();
  }
}

/**
 * `setInterval` y no `requestAnimationFrame`: el VAD tiene que seguir latiendo
 * cuando la ventana está tapada por otra aplicación, y ahí el rAF se detiene.
 * La ventana lleva `backgroundThrottling: false` por el mismo motivo.
 */
function rms(analyser: AnalyserNode, samples: Uint8Array<ArrayBuffer>): number {
  analyser.getByteTimeDomainData(samples);
  // La cuenta vive en `shared/audio.ts` porque la barra de calibración mide con
  // la misma: dos varas distintas harían que el umbral no signifique lo que se ve.
  return levelOf(samples);
}

/**
 * El pico de nivel de lo capturado, de 0 a 1.
 *
 * Se calcula sobre las mismas muestras que van al proveedor, así que no depende
 * del analizador: si el micrófono entregó silencio, esto es cero.
 */
export function peakOf(chunks: readonly Float32Array[]): number {
  let peak = 0;

  for (const chunk of chunks) {
    for (const sample of chunk) {
      const value = Math.abs(sample);
      if (value > peak) peak = value;
    }
  }

  return peak;
}

/**
 * Une los bloques del procesador en una sola tira de muestras.
 *
 * Se copia todo a un `Float32Array` nuevo porque los bloques que entrega el
 * procesador se reutilizan: guardar referencias daría la última frase repetida.
 */
function concat(chunks: readonly Float32Array[]): Float32Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const merged = new Float32Array(total);
  let offset = 0;

  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }

  return merged;
}

/** Traduce el error del navegador a algo que el usuario pueda accionar. */
export function describeMicrophoneFailure(error: unknown): MicrophoneError {
  const name = error instanceof DOMException ? error.name : '';

  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return new MicrophoneError('No tengo permiso para usar el micrófono.');
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return new MicrophoneError('No encuentro ningún micrófono conectado.');
  }
  if (name === 'NotReadableError') {
    return new MicrophoneError('Otro programa está usando el micrófono.');
  }

  return new MicrophoneError('No pude abrir el micrófono.');
}

/**
 * Punto de inyección de la captura.
 *
 * Es un token y no la clase directamente para que los tests puedan sustituir el
 * micrófono por uno de mentira: en CI no hay dispositivo y `getUserMedia` no
 * existe en jsdom.
 */
export const VOICE = new InjectionToken<VoiceCapture>('VOICE', {
  providedIn: 'root',
  factory: () => new MicrophoneCapture(),
});
