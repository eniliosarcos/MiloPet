import { Vad, floorLevel, medianLevel, thresholdForFloor, type VadConfig } from './vad';

/**
 * VAD con números, sin micrófono.
 *
 * Estos tests no comprueban que el umbral sea "el correcto" para tu habitación
 * —eso se mide con `npm run dev` y el micro real—, sino que la máquina de
 * tiempos corta donde dice cortar.
 */
const BASE: VadConfig = {
  threshold: 0.05,
  onsetMs: 150,
  hangoverMs: 800,
  maxSpeechMs: 15_000,
  maxWaitMs: 6000,
  frameMs: 50,
};

/** Alimenta `count` frames con el mismo nivel y devuelve las señales que salieron. */
function push(vad: Vad, level: number, count: number): string[] {
  const signals: string[] = [];
  for (let frame = 0; frame < count; frame += 1) signals.push(vad.push(level));
  return signals;
}

const VOICE = BASE.threshold;
const SILENCE = 0;

describe('floorLevel', () => {
  it('se queda con el silencio aunque la mitad de la ventana sea voz', () => {
    // El caso medido: se pulsa el atajo y se habla enseguida, así que la voz cae
    // dentro de los 300 ms de calibración. La mediana quedaría a medio camino
    // entre ruido y voz, y el umbral por encima de la propia voz.
    const levels = [0.005, 0.006, 0.007, 0.09, 0.1, 0.11];

    expect(floorLevel(levels)).toBe(0.006);
    expect(medianLevel(levels)).toBeCloseTo(0.0485, 4);
  });

  it('con la ventana en silencio coincide con lo que mediría la mediana', () => {
    const quiet = [0.004, 0.005, 0.005, 0.006, 0.006, 0.007];

    expect(floorLevel(quiet)).toBe(0.005);
  });

  it('no se rompe con una ventana vacía o de un solo frame', () => {
    expect(floorLevel([])).toBe(0);
    expect(floorLevel([0.02])).toBe(0.02);
  });
});

describe('Vad', () => {
  it('abre la frase cuando la voz aguanta el tiempo de inicio', () => {
    const vad = new Vad(BASE);

    // 100 ms (dos frames) todavía no son una frase: puede ser un golpe de teclado.
    expect(push(vad, VOICE, 2)).toEqual(['none', 'none']);
    expect(vad.heardSpeech).toBe(false);

    expect(push(vad, VOICE, 1)).toEqual(['open']);
    expect(vad.heardSpeech).toBe(true);
  });

  it('un solo frame de ruido no abre nada', () => {
    const vad = new Vad(BASE);

    expect(push(vad, VOICE, 1)).toEqual(['none']);
    // El silencio reinicia la racha: dos golpes separados tampoco son una frase.
    expect(push(vad, VOICE, 1)).toEqual(['none']);
    expect(vad.heardSpeech).toBe(false);
  });

  it('cierra la frase tras el silencio de cortesía', () => {
    const vad = new Vad(BASE);
    push(vad, VOICE, 3);

    // 750 ms de silencio: aún puede ser una pausa para respirar.
    expect(push(vad, SILENCE, 15)).not.toContain('close');

    // El frame 16 llega a los 800 ms y cierra.
    expect(push(vad, SILENCE, 1)).toEqual(['close']);
    expect(vad.heardSpeech).toBe(true);
  });

  it('una voz intermitente no cierra la frase', () => {
    const vad = new Vad(BASE);
    push(vad, VOICE, 3);

    // Hablar, callar 200 ms y volver a hablar: el silencio se reinicia.
    expect(push(vad, SILENCE, 4)).toEqual(['none', 'none', 'none', 'none']);
    expect(push(vad, VOICE, 1)).toEqual(['none']);
    expect(push(vad, SILENCE, 10)).not.toContain('close');
  });

  it('corta sin voz al agotarse la espera y lo dice', () => {
    const vad = new Vad(BASE);

    // 6 s escuchando el silencio: pulsaste el atajo y no hablaste.
    const signals = push(vad, SILENCE, BASE.maxWaitMs / BASE.frameMs - 1);
    expect(signals).not.toContain('close');

    expect(push(vad, SILENCE, 1)).toEqual(['close']);
    expect(vad.heardSpeech).toBe(false);
  });

  it('corta una frase que no termina nunca', () => {
    const vad = new Vad(BASE);
    push(vad, VOICE, 3);

    // El frame de apertura no cuenta como habla: se empieza a contar después.
    const signals = push(vad, VOICE, BASE.maxSpeechMs / BASE.frameMs - 1);
    expect(signals).not.toContain('close');

    expect(push(vad, VOICE, 1)).toEqual(['close']);
    // El tope no borra que hubo voz: hay algo que transcribir.
    expect(vad.heardSpeech).toBe(true);
  });

  it('el tope duro cierra la escucha aunque la frase esté empezando', () => {
    // La pregunta de sí/no abre el micrófono con un tope que no depende de la
    // fase: si se cumple, la escucha acaba aunque haya voz (D6).
    const vad = new Vad({ ...BASE, maxTotalMs: 4000 });

    const signals = push(vad, VOICE, 79);
    expect(signals).not.toContain('close');

    // Frame 80: 4 s exactos, con la frase abierta y sin silencio.
    expect(push(vad, VOICE, 1)).toEqual(['close']);
    // Hubo voz, así que lo capturado se puede transcribir: decidir si vale
    // como respuesta ya es trabajo de `parseAnswer`.
    expect(vad.heardSpeech).toBe(true);
  });

  it('después de cerrar no emite nada más', () => {
    const vad = new Vad(BASE);
    push(vad, VOICE, 3);
    expect(push(vad, SILENCE, 16)).toContain('close');

    // El micrófono ya se soltó: un frame tardío no puede reabrir la frase.
    expect(push(vad, VOICE, 10)).not.toContain('open');
    expect(push(vad, SILENCE, 30)).toEqual(Array<string>(30).fill('none'));
  });
});

describe('medianLevel', () => {
  it('devuelve 0 sin muestras', () => {
    expect(medianLevel([])).toBe(0);
  });

  it('con un número impar de muestras devuelve la del centro', () => {
    expect(medianLevel([0.3, 0.1, 0.2])).toBe(0.2);
  });

  it('con un número par promedia las dos del centro', () => {
    expect(medianLevel([0.4, 0.2, 0.1, 0.3])).toBeCloseTo(0.25);
  });

  it('aguanta un golpe de teclado en la calibración', () => {
    // Un frame a 0.9 (un golpe en el teclado) no debe arrastrar el umbral: la
    // mediana lo deja fuera, la media lo habría subido a 0.25.
    expect(medianLevel([0.002, 0.002, 0.9, 0.002, 0.002])).toBeCloseTo(0.002);
  });
});

describe('thresholdForFloor', () => {
  it('exige que la voz destaque sobre el ruido medido', () => {
    expect(thresholdForFloor(0.02)).toBeCloseTo(0.06);
  });

  it('no baja del suelo: un micro silencioso no dispara con la respiración', () => {
    // 0.001 x 3 = 0.003, por debajo del mínimo audible y del ruido propio.
    expect(thresholdForFloor(0.001)).toBeCloseTo(0.012);
  });

  it('no sube del techo: en una sala ruidosa todavía se puede hablar', () => {
    expect(thresholdForFloor(0.5)).toBeCloseTo(0.12);
  });

  it('un techo propio deja abrir una respuesta aunque el suelo sea voz', () => {
    // Medido en la ventana real: los tres frames de calibración de una respuesta
    // son la propia voz de quien contesta en el acto, así que el suelo sale alto y
    // el umbral se iba al techo de 0.12. Con `peak` en 0.2627 el VAD no abrió ni
    // una vez y la respuesta se perdió por `timeout`.
    expect(thresholdForFloor(0.06, 0.03)).toBeCloseTo(0.03);
  });

  it('el techo propio no sube el umbral cuando el suelo es silencio', () => {
    // Sigue mandando el suelo: en una sala callada se abre igual de pronto que antes.
    expect(thresholdForFloor(0.004, 0.03)).toBeCloseTo(0.012);
  });
});
