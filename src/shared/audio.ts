/**
 * Conversión de muestras a WAV PCM 16 bits.
 *
 * Vive en `shared/` y no en `electron/` por una razón práctica: se compila en
 * los dos mundos y el test de Angular lo puede probar sin arrancar Electron.
 * Es la única parte del envío al proveedor que se puede verificar sin red.
 */

import type { MicCalibration } from './ipc';

/** Cabecera canónica de 44 bytes para PCM 16 bits mono. */
const HEADER_BYTES = 44;

export function pcmToWav(pcm: Float32Array, sampleRate: number): ArrayBuffer {
  const bytesPerSample = 2;
  const dataBytes = pcm.length * bytesPerSample;
  const buffer = new ArrayBuffer(HEADER_BYTES + dataBytes);
  const view = new DataView(buffer);

  // RIFF / WAVE / fmt  (los nombres son los del estándar, no traducciones).
  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, HEADER_BYTES - 8 + dataBytes, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // tamaño del bloque fmt
  view.setUint16(20, 1, true); // PCM sin comprimir
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * bytesPerSample, true); // bytes por segundo
  view.setUint16(32, bytesPerSample, true); // alineación de bloque
  view.setUint16(34, 16, true); // bits por muestra
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataBytes, true);

  for (let index = 0; index < pcm.length; index += 1) {
    // Se recorta antes de escalar: una muestra fuera de rango desborda el
    // entero de 16 bits y suena como un chasquido.
    const sample = Math.max(-1, Math.min(1, pcm[index]));
    view.setInt16(HEADER_BYTES + index * bytesPerSample, Math.round(sample * 32767), true);
  }

  return buffer;
}

/** Frecuencia de muestreo que espera el proveedor si hay que remuestrear. */
export const STT_SAMPLE_RATE = 16_000;

/**
 * Reduce las muestras a `targetRate` promediando grupos.
 *
 * Promediar y no tomar una de cada N es lo que evita el aliasing: quedarse con
 * una muestra de cada tres convierte el ruido agudo en un tono. Para voz no
 * hace falta un filtro serio; para música sí.
 */
export function downsample(pcm: Float32Array, fromRate: number, targetRate: number): Float32Array {
  if (targetRate >= fromRate) return pcm;

  const ratio = fromRate / targetRate;
  const length = Math.floor(pcm.length / ratio);
  const out = new Float32Array(length);

  for (let index = 0; index < length; index += 1) {
    const start = Math.floor(index * ratio);
    const end = Math.min(pcm.length, Math.floor((index + 1) * ratio));
    let sum = 0;

    for (let cursor = start; cursor < end; cursor += 1) sum += pcm[cursor];
    out[index] = sum / (end - start);
  }

  return out;
}

/** Recorte mínimo: no se atenúa la señal, solo se deja como está. */
export const MIC_GAIN_MIN = 1;

/**
 * Recorte máximo.
 *
 * Subió de 8 a 16 con medición (2026-11-18): con un micro flojo y el AGC apagado,
 * la voz llegaba a 0,0062 en crudo y el dictado mandaba picos de 0,02–0,05 al
 * proveedor — bajo. A ×16 esos mismos dictados viajan al doble.
 *
 * Ojo con lo que **no** arregla: el margen del VAD no depende de este número. La
 * puerta sale del suelo de ruido, y el suelo se multiplica por la misma ganancia que
 * la voz, así que el factor se cancela. Con una relación voz/suelo de 8,9 y un
 * multiplicador de ruido de 1,8, el margen máximo es 4,9× diga lo que diga el techo;
 * se gana solo mientras la puerta está pegada al mínimo.
 */
export const MIC_GAIN_MAX = 16;

/**
 * Deja cualquier recorte dentro de lo utilizable.
 *
 * `electron/config.ts` lee el JSON sin validar, así que un `config.json` tocado
 * a mano puede traer `-3`, `"6"` o `Infinity`. Aquí se decide UNA vez qué es un
 * recorte aceptable, y ese mismo número es el que se aplica y el que se guarda.
 */
export function clampMicGain(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return MIC_GAIN_MIN;
  return Math.min(MIC_GAIN_MAX, Math.max(MIC_GAIN_MIN, value));
}

/**
 * Nivel por debajo del cual el proveedor devuelve texto vacío aunque haya voz.
 *
 * Provisional y a sabiendas. Sale de la única medición real que tenemos: picos
 * de 0.0216, 0.0477 y 0.0681 volvieron vacíos, mientras 0.0898 transcribió. El
 * medidor trabaja con nivel efectivo, que es más bajo que el pico, así que el
 * corte se corrige con la primera medición en la ventana — igual que se corrigió
 * D44 dos veces.
 */
export const MIC_LEVEL_LOW = 0.02;

/**
 * Nivel a partir del cual la señal satura al codificar (`pcmToWav` recorta en
 * 1). Satura también rompe el reconocimiento: el medidor avisa por arriba, no
 * solo por abajo.
 */
export const MIC_LEVEL_HOT = 0.35;

/** Lo que identifica a un micrófono mientras se está usando. */
export interface MicIdentity {
  /** Id del dispositivo. Ojo: para el micro por defecto Chromium devuelve `"default"`. */
  readonly deviceId?: string;
  /** Nombre legible, que sí nombra el equipo real. */
  readonly deviceLabel?: string;
}

/**
 * ¿El micrófono activo es el que se calibró?
 *
 * **La etiqueta manda, y no el id.** Comprobado en la ventana real el 2026-11-16:
 * Chromium devuelve `deviceId: "default"` para el micrófono por defecto, porque no
 * se pide un dispositivo concreto. Comparando por id, cambiar de micro en Windows
 * no se notaría nunca y el recorte de un micro flojo se aplicaría a uno potente.
 * La etiqueta sí cambia: `Default - Micrófono (Razer Barracuda X)`.
 */
export function sameMicrophone(
  calibration: MicCalibration | undefined,
  active: MicIdentity,
): boolean {
  if (!calibration) return false;

  const stored = calibration.deviceLabel?.trim() || calibration.deviceId?.trim();
  const current = active.deviceLabel?.trim() || active.deviceId?.trim();

  // Sin nada que comparar —configuración vieja o un entorno que no expone
  // etiquetas— se confía en el número guardado.
  if (!stored || !current) return true;

  return stored === current;
}

/**
 * Qué recorte se aplica de verdad, mirando si el micrófono es el que se calibró.
 *
 * La puerta está aquí y no en la pantalla porque el dictado ocurre en otra
 * ventana y sin nadie mirando: un ×4 medido en un micro flojo, aplicado a ciegas
 * sobre uno potente, satura la señal y el proveedor oye peor que sin recorte.
 * Antes de arriesgar eso, se aplica el mínimo y la próxima calibración lo arregla.
 */
export function effectiveGain(
  calibration: MicCalibration | undefined,
  active: MicIdentity,
): number {
  if (!calibration) return MIC_GAIN_MIN;

  return sameMicrophone(calibration, active) ? clampMicGain(calibration.gain) : MIC_GAIN_MIN;
}

/** Nivel que se pinta a cero en la barra: por debajo no hay nada que ver. */
const MIC_METER_FLOOR = 0.005;

/**
 * Extremo derecho de la barra, por encima de la saturación.
 *
 * La barra es **logarítmica**, y no es un capricho: la voz ocupa una franja
 * estrechísima en el extremo bajo (0.02 a 0.1) y una escala lineal la aplasta
 * contra el borde izquierdo. Medido en la ventana real el 2026-11-16: con escala
 * lineal la zona verde empezaba al 5,7 % del ancho, así que se ponía verde al
 * instante y el resto era un desierto que solo se cruzaba saturando.
 */
const MIC_METER_CEILING = 0.5;

/**
 * Dónde cae un nivel en la barra, de 0 a 100.
 *
 * Los umbrales (`MIC_LEVEL_LOW`, `MIC_LEVEL_HOT`) siguen siendo físicos y no se
 * mueven: lo que cambia es el reparto del ancho. Con esta escala la zona buena
 * ocupa casi dos tercios de la barra, que es lo que permite apuntar a ella.
 */
export function meterPercent(level: number): number {
  if (!Number.isFinite(level) || level <= MIC_METER_FLOOR) return 0;

  const span = Math.log(MIC_METER_CEILING / MIC_METER_FLOOR);
  const position = Math.log(level / MIC_METER_FLOOR) / span;

  return Math.min(100, Math.max(0, position * 100));
}

/**
 * El percentil que se pida de una lista de niveles.
 *
 * Se usa para dos cosas distintas en la calibración: el ruido de la habitación es
 * un percentil bajo (los ratos de silencio) y la voz es uno alto (las sílabas
 * fuertes). La mediana mentiría en las dos: mezcla silencio con voz.
 */
export function percentile(values: readonly number[], fraction: number): number {
  if (values.length === 0) return 0;

  const sorted = [...values].sort((left, right) => left - right);
  const index = Math.min(
    sorted.length - 1,
    Math.max(0, Math.floor((sorted.length - 1) * fraction)),
  );

  return sorted[index];
}

/**
 * El ruido de fondo medido en la prueba, llevado a la escala del analizador.
 *
 * Se multiplica por el mismo recorte que el audio, porque **el VAD también trabaja
 * ahora en esa escala** y los dos números tienen que hablar el mismo idioma.
 *
 * Existe porque el suelo que se mide al abrir el micro son seis frames (300 ms) de
 * percentil 25, y eso no es el ruido de la habitación: es lo que hubiera en ese
 * instante, incluido el final del clic del atajo o una respiración. Medido el
 * 2026-11-16 en el mismo cuarto y el mismo micro: 0.0055 al abrir, contra 0.0014
 * medido durante minutos en la prueba. Cuatro veces de diferencia, y todo lo que
 * viniera después del suelo heredaba ese error.
 */
export function calibratedFloor(
  calibration: MicCalibration | undefined,
  gain: number,
): number | undefined {
  const floor = calibration?.floor;
  if (floor === undefined || !Number.isFinite(floor) || floor <= 0) return undefined;

  return floor * gain;
}

/** Dónde cae un nivel medido después del recorte. */
export type MicZone = 'low' | 'good' | 'hot';

/**
 * Convierte lo que llegue del renderer en una calibración usable.
 *
 * El renderer es nuestro, pero eso no lo hace de fiar, y `config.json` se lee sin
 * validar: este es el único sitio donde un número roto deja de ser aplicable. Si
 * lo que llega no es ni un objeto, devuelve `undefined` y quien llama no escribe
 * nada — mejor quedarse con lo anterior que guardar basura.
 */
export function sanitizeMicCalibration(value: unknown): MicCalibration | undefined {
  if (typeof value !== 'object' || value === null) return undefined;

  const raw = value as Record<string, unknown>;
  const text = (input: unknown): string | undefined => {
    if (typeof input !== 'string') return undefined;
    const trimmed = input.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  };
  // Un nivel es una energía: número finito y no negativo. Cualquier otra cosa se
  // descarta, y `calibratedThreshold` sabrá que le falta la medida.
  const level = (input: unknown): number | undefined =>
    typeof input === 'number' && Number.isFinite(input) && input >= 0 ? input : undefined;

  const calibratedAt = text(raw['calibratedAt']);
  const dated = calibratedAt !== undefined && !Number.isNaN(Date.parse(calibratedAt));

  return {
    gain: clampMicGain(raw['gain']),
    deviceId: text(raw['deviceId']),
    deviceLabel: text(raw['deviceLabel']),
    // Sin fecha válida se pone la de ahora: la calibración acaba de ocurrir, y el
    // sello es contabilidad, no un dato que valga la pena rechazar por él.
    calibratedAt: dated ? calibratedAt : new Date().toISOString(),
    promptedAt: text(raw['promptedAt']),
    floor: level(raw['floor']),
    voice: level(raw['voice']),
  };
}

/**
 * Nivel al que se lleva cada frase antes de mandarla.
 *
 * Con la calibración sola, la ganancia es una perilla por sesión; la voz, en cambio,
 * cambia de una frase a otra. Medido el 2026-11-17: dentro de la misma sesión la voz
 * varió 30 veces. Normalizar cada frase deja el nivel del proveedor fuera de la
 * ecuación.
 */
export const CLIP_TARGET_LEVEL = 0.1;

/** Cuánto se permite mover una frase. Fuera de esto se estaría inventando señal. */
const CLIP_MIN_FACTOR = 0.5;
const CLIP_MAX_FACTOR = 4;

/**
 * Techo de la muestra después de normalizar.
 *
 * Por encima de 0,5 el limitador suave ya no es lineal: `tanh(0,96)` sale de una
 * muestra de 1,9, o sea que el pico llega a la mitad. Medido el 2026-11-19 en la
 * ventana real: una frase con ×4 de normalización salió con `peak` 0,96 y el
 * limitador se estaba comiendo los picos.
 */
const CLIP_HEADROOM = 0.5;

/**
 * Factor que hay que aplicar a una frase para que llegue al nivel objetivo.
 *
 * Se mide con el percentil 90 de los niveles, no con el máximo: un golpe de mesa
 * dispara el máximo y bajaría el volumen de una frase perfectamente buena. Y se
 * acota a la banda `[0.5, 4]`: más de ×4 sobre una frase casi muda solo amplifica el
 * ruido de la habitación, y bajar de ×0.5 es igual que tirar el audio.
 *
 * `peak` es el pico de muestra de la frase sin normalizar. Con él se recorta el factor
 * para no empujar la señal al tramo no lineal del limitador: subir una frase que ya
 * viene fuerte no la hace más audible, la deforma.
 */
export function clipNormalization(
  levels: readonly number[],
  target = CLIP_TARGET_LEVEL,
  peak?: number,
): number {
  const voice = percentile(levels, 0.9);
  if (!Number.isFinite(voice) || voice <= 0) return 1;

  let factor = Math.min(CLIP_MAX_FACTOR, Math.max(CLIP_MIN_FACTOR, target / voice));

  if (peak !== undefined && Number.isFinite(peak) && peak > 0) {
    factor = Math.min(factor, CLIP_HEADROOM / peak);
  }

  return factor;
}

/**
 * Clasifica un nivel para pintar la barra. Un valor imposible cuenta como bajo:
 * es el fallo seguro, porque invita a subir en vez de a creer que ya está bien.
 */
export function micZone(level: number): MicZone {
  if (!Number.isFinite(level) || level < MIC_LEVEL_LOW) return 'low';
  if (level >= MIC_LEVEL_HOT) return 'hot';
  return 'good';
}

/**
 * Nivel efectivo de un bloque de bytes del analizador, de 0 a 1.
 *
 * Los bytes llegan centrados en 128 (0..255), así que se centran antes de elevar
 * al cuadrado. Vive aquí, y no en la captura, porque **la barra de calibración y
 * el VAD tienen que medir con la misma vara**: si cada uno calcula a su manera,
 * el umbral deja de significar lo que la barra enseña.
 */
export function levelOf(samples: Uint8Array): number {
  let sum = 0;
  for (const sample of samples) {
    const centered = (sample - 128) / 128;
    sum += centered * centered;
  }

  return Math.sqrt(sum / samples.length);
}

/** Cuánto baja la barra en cada frame cuando el sonido cesa. */
const LEVEL_DECAY = 0.85;

/**
 * El nivel que pinta la barra: sube de golpe y baja despacio.
 *
 * El nivel instantáneo de una voz parpadea a la frecuencia de las sílabas y el
 * ojo no lo puede seguir. Con caída suave se lee como se lee un vúmetro: rápido
 * arriba, lento abajo. Es lo que hace que la persona pueda apuntar a una zona en
 * vez de adivinar.
 */
export function followLevel(previous: number, instant: number): number {
  return Math.max(instant, previous * LEVEL_DECAY);
}

/**
 * Limitador suave: comprime los picos en vez de recortarlos.
 *
 * `tanh` vale casi lo mismo que la entrada para señales pequeñas (una voz normal
 * no se toca) y se acerca a ±1 sin llegar nunca. Un recorte duro convierte la voz
 * en una onda cuadrada, que es justo lo que peor reconoce un modelo de voz:
 * medido el 2026-11-16, el recorte ×4 de una voz fuerte dejó `peak: 2.7`.
 */
export function softLimit(sample: number): number {
  return Math.tanh(sample);
}

/**
 * Quita los bloques de silencio de los extremos de una frase.
 *
 * Se comparan los bloques ya recortados y limitados, así que el umbral está en las
 * mismas unidades que ellos. Los bloques del medio no se tocan nunca: una compuerta
 * que silencia dentro de la frase corta palabras y el reconocedor oye peor.
 *
 * Devuelve la lista original si no encuentra nada que quitar, para no dejar la
 * frase vacía por un umbral mal puesto.
 */
export function trimEdges(
  chunks: readonly Float32Array[],
  threshold: number,
): readonly Float32Array[] {
  const hasSound = (chunk: Float32Array): boolean => {
    for (const sample of chunk) if (Math.abs(sample) >= threshold) return true;

    return false;
  };

  let first = 0;
  let last = chunks.length - 1;

  while (first <= last && !hasSound(chunks[first])) first += 1;
  while (last >= first && !hasSound(chunks[last])) last -= 1;

  if (first > last) return chunks;

  return chunks.slice(first, last + 1);
}

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let index = 0; index < text.length; index += 1) {
    view.setUint8(offset + index, text.charCodeAt(index));
  }
}
