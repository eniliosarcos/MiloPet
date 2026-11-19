import { Signal, computed, signal } from '@angular/core';

import {
  MicZone,
  clampMicGain,
  followLevel,
  levelOf,
  micZone,
  percentile,
} from '../../../shared/audio';
import { MicrophoneError, describeMicrophoneFailure } from './capture';

/**
 * Medidor del micrófono para la pantalla de calibración.
 *
 * No reutiliza `MicrophoneCapture` por dos razones. La primera: su nivel es local
 * y no se publica; el medidor necesita verlo mientras la persona habla. La
 * segunda, más importante: la captura se ata a una escucha de push-to-talk y aquí
 * no hay atajo, hay alguien leyendo un párrafo.
 *
 * **Abre el micrófono solo mientras la pestaña está abierta** y lo suelta al
 * salir. La ventana de ajustes no abre el micro a propósito —no instancia la
 * máquina de estados del personaje—, así que esta es una excepción deliberada y
 * acotada: si el medidor se queda vivo, el icono de micrófono de Windows queda
 * encendido para siempre y eso parece espionaje.
 */
export class MicMonitor {
  /** Los mismos 50 ms del VAD: 20 medidas por segundo. */
  private static readonly FRAME_MS = 50;

  private readonly current = signal(0);
  private readonly device = signal('');
  private nodes: AudioNode[] = [];
  private stream: MediaStream | null = null;
  private context: AudioContext | null = null;
  private trim: GainNode | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private deviceId: string | undefined;
  /**
   * Los niveles medidos, **en unidades crudas** (ya deshecho el recorte).
   *
   * Crudos porque el VAD mide la señal sin recortar. Se convierten según llegan,
   * así mover el deslizante a mitad de la medición no corrompe lo ya medido.
   */
  private readonly measured: number[] = [];

  /**
   * Nivel suavizado y **después del recorte**: exactamente lo que el proveedor
   * recibiría. Si midiera la señal cruda, la persona subiría el recorte y no
   * vería moverse nada, que es justo el fallo que estamos arreglando.
   */
  readonly level: Signal<number> = this.current.asReadonly();

  /** Dónde cae ese nivel para pintar la barra: flojo, bueno o saturado. */
  readonly zone: Signal<MicZone> = computed(() => micZone(this.current()));

  /** Nombre legible del dispositivo medido, para poder nombrarlo en la pantalla. */
  readonly deviceLabel: Signal<string> = this.device.asReadonly();

  /** Identificador estable del dispositivo: es la clave de la calibración. */
  get calibratedDeviceId(): string | undefined {
    return this.deviceId;
  }

  /**
   * Abre el micrófono y empieza a medir. Rechaza con un mensaje ya escrito para
   * la pantalla si no hay permiso o no hay dispositivo.
   */
  async start(gain: number): Promise<void> {
    this.stop();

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
          // Los MISMOS filtros que el dictado (`capture.ts`). Si aquí quedara el AGC
          // encendido, mediríamos una señal que se mueve sola y guardaríamos un nivel
          // que no es el que se aplica al dictar (D51).
          autoGainControl: false,
        },
      });
    } catch (error) {
      throw describeMicrophoneFailure(error);
    }

    const track = stream.getAudioTracks()[0];
    const settings = track?.getSettings();
    this.deviceId = settings?.deviceId;
    this.device.set(track?.label ?? '');

    const context = new AudioContext();
    // Por política de autoplay el contexto puede nacer suspendido, y entonces el
    // analizador lee ceros para siempre.
    await context.resume();

    const source = context.createMediaStreamSource(stream);
    const trim = context.createGain();
    trim.gain.value = clampMicGain(gain);
    const analyser = context.createAnalyser();
    analyser.fftSize = 1024;

    // La ganancia va ANTES del analizador, al revés que en la captura: aquí el
    // analizador es el que tiene que ver la señal ya recortada.
    source.connect(trim);
    trim.connect(analyser);

    // Un analizador sin destino se queda sin datos. Se cierra el grafo con una
    // ganancia a cero: el micrófono no vuelve a los altavoces.
    const mute = context.createGain();
    mute.gain.value = 0;
    analyser.connect(mute);
    mute.connect(context.destination);

    const samples = new Uint8Array(analyser.fftSize);
    this.stream = stream;
    this.context = context;
    this.trim = trim;
    this.nodes = [source, trim, analyser, mute];
    this.current.set(0);
    this.measured.length = 0;

    this.timer = setInterval(() => {
      analyser.getByteTimeDomainData(samples);
      const instant = levelOf(samples);
      // Se guarda crudo: lo que el VAD va a medir cuando dicte de verdad.
      this.measured.push(instant / trim.gain.value);
      this.current.update((previous) => followLevel(previous, instant));
    }, MicMonitor.FRAME_MS);
  }

  /**
   * El ruido de la habitación, medido en los ratos de silencio.
   *
   * Percentil bajo y no media: leer un párrafo incluye pausas, y con la media el
   * propio ruido saldría contaminado por la voz.
   */
  get floorLevel(): number | undefined {
    return this.measured.length > 0 ? percentile(this.measured, 0.2) : undefined;
  }

  /** El nivel de voz, medido en las sílabas fuertes. */
  get voiceLevel(): number | undefined {
    return this.measured.length > 0 ? percentile(this.measured, 0.9) : undefined;
  }

  /** Cuántas medidas hay: por debajo de unas pocas, no hay calibración que valga. */
  get measuredCount(): number {
    return this.measured.length;
  }

  /** Cambia el recorte sin volver a abrir el micrófono: el efecto se ve al instante. */
  setGain(gain: number): void {
    if (this.trim) this.trim.gain.value = clampMicGain(gain);
  }

  /** Suelta el micrófono. Idempotente: se llama al salir de la pestaña y al destruir. */
  stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;

    for (const node of this.nodes) node.disconnect();
    this.nodes = [];
    this.trim = null;

    // Sin `stop()` la pista sigue viva y Windows mantiene el icono de micro
    // encendido: parece que Milo escucha para siempre.
    for (const track of this.stream?.getTracks() ?? []) track.stop();
    this.stream = null;

    if (this.context) void this.context.close();
    this.context = null;

    this.current.set(0);
  }
}
