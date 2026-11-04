import { InjectionToken } from '@angular/core';

import { Vad, floorLevel, thresholdForFloor } from './vad';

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

/** Voz seguida para abrir la frase. Tres frames: un clic dura uno. */
const ONSET_MS = 150;

/** Silencio seguido para cerrarla. Es la pausa que se toma al terminar de hablar. */
const HANGOVER_MS = 800;

/** Tope de una frase: 15 s cubren de sobra una orden dictada. */
const MAX_SPEECH_MS = 15_000;

/** Tope sin hablar: pulsaste el atajo y te fuiste. */
const MAX_WAIT_MS = 6_000;

/**
 * Tamaño del bloque del procesador de audio: 4096 muestras.
 *
 * A 48 kHz son ~85 ms por bloque, suficiente para reconstruir la frase sin
 * llenar la memoria (15 s son unas 180 entregas).
 */
const PROCESSOR_BUFFER = 4096;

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
   * Techo propio del umbral, por debajo del general de 0.12.
   *
   * Existe para las respuestas: si quien contesta habla en el acto, los frames de
   * calibración son su propia voz, el suelo sale alto y el umbral se iba al techo
   * general —por encima de la voz que tenía que oír—. Con un techo más bajo, la
   * respuesta abre; el vocabulario cerrado decide después, así que abrir de más es
   * barato (D6).
   */
  readonly maxThreshold?: number;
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
          autoGainControl: true,
        },
      });
    } catch (error) {
      throw describeFailure(error);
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
      chunks.push(new Float32Array(event.inputBuffer.getChannelData(0)));
    };
    source.connect(processor);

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

    return new Promise<CaptureResult>((resolve) => {
      /** Nulo mientras no hay latido: `dispose()` antes del primer frame no rompe. */
      let timer: ReturnType<typeof setInterval> | null = null;

      const release = (): void => {
        if (timer !== null) clearInterval(timer);
        timer = null;
        processor.onaudioprocess = null;
        processor.disconnect();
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
        const pcm = concat(chunks);
        const peak = peakOf(chunks);
        release();
        resolve({
          heardSpeech,
          durationMs: Math.round(performance.now() - startedAt),
          pcm,
          peak,
          sampleRate,
        });
      };

      const cancel = (): void => finish(false);
      this.cancel = cancel;

      timer = setInterval(() => {
        const level = rms(analyser, samples);

        if (!vad) {
          calibration.push(level);
          // Mientras calibra no se juzga: el umbral todavía no existe.
          if (calibration.length < calibrationFrames) return;

          vad = new Vad({
            threshold: thresholdForFloor(floorLevel(calibration), options.maxThreshold),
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

          // El frame actual ya fue uno de los reproducidos: volver a pasarlo
          // adelantaría el reloj del VAD 50 ms en cada arranque.
          return;
        }

        const signal = vad.push(level);
        if (signal === 'close') finish(vad.heardSpeech);
      }, FRAME_MS);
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

  let sum = 0;
  for (const sample of samples) {
    // Los bytes vienen centrados en 128; se normalizan a -1..1 antes de elevar.
    const centered = (sample - 128) / 128;
    sum += centered * centered;
  }

  return Math.sqrt(sum / samples.length);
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
function describeFailure(error: unknown): MicrophoneError {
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
