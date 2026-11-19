import {
  Vad,
  closeForFloor,
  floorLevel,
  medianLevel,
  settledFloor,
  thresholdForFloor,
  type VadConfig,
} from './vad';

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

describe('settledFloor', () => {
  // Los números medidos el 2026-11-18 en la ventana real: la misma sala en silencio
  // marcó 0,0055 los primeros 300 ms —todo el arranque del stream— y 0,0007 después.
  const spikes = [0.0055, 0.0058, 0.0054, 0.0056, 0.0051, 0.0059];
  const quiet = [0.0007, 0.0006, 0.0008, 0.0007, 0.0005, 0.0009];

  it('con la ventana vieja de seis frames, el suelo era el pico de apertura', () => {
    // El bug: 0,0055 de suelo ponía la puerta en 0,079 y la voz entera del micro
    // flojo quedaba en 0,05. La escucha no abría nunca y el registro solo decía
    // «maxWait», sin explicar por qué.
    expect(floorLevel(spikes)).toBeGreaterThan(0.005);
  });

  it('descartando el arranque, el suelo es la sala', () => {
    expect(settledFloor([...spikes, ...quiet], spikes.length)).toBeLessThan(0.001);
  });

  it('sin arranque que descartar mide lo mismo que floorLevel', () => {
    expect(settledFloor(quiet, 0)).toBe(floorLevel(quiet));
  });
});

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

  it('deja dicho lo que llegó a sostenerse, aunque no abriera', () => {
    // El caso del 2026-11-18: pico de 0,069 contra una puerta de 0,025 y `maxWait`.
    // Con solo el pico no se sabe si fue una sílaba o voz que no aguantó; esto sí.
    const vad = new Vad(BASE);

    push(vad, VOICE, 2);
    push(vad, SILENCE, 1);
    push(vad, VOICE, 1);

    expect(vad.heardSpeech).toBe(false);
    expect(vad.onsetHeldMs).toBe(100);
  });

  it('con la frase abierta, lo sostenido ya no cuenta para el diagnóstico', () => {
    const vad = new Vad(BASE);

    push(vad, VOICE, 4);

    expect(vad.heardSpeech).toBe(true);
    // Se quedó en los 150 ms del inicio: la frase abrió, no hay nada que explicar.
    expect(vad.onsetHeldMs).toBe(150);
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

describe('histéresis de cierre', () => {
  /** Abre la frase con voz clara y devuelve el VAD ya hablando. */
  function speaking(): Vad {
    const vad = new Vad({ ...BASE, closeThreshold: 0.075 });
    push(vad, 0.2, 4);

    return vad;
  }

  it('el ruido por encima del umbral no mantiene la escucha abierta', () => {
    // Este era el fallo de verdad: con un solo umbral, cualquier ruido que lo
    // superara reiniciaba el silencio y la frase no cerraba nunca. Medido el
    // 2026-11-16: Milo se quedaba escuchando cuando la persona ya había callado.
    const vad = speaking();

    // 0.06 pasa el umbral (0.05) pero no llega a 0.075: es ruido, no voz.
    const signals = push(vad, 0.06, 16);

    expect(signals).toContain('close');
    expect(vad.closeReason).toBe('silence');
  });

  it('la voz clara sí mantiene la escucha abierta', () => {
    const vad = speaking();

    expect(push(vad, 0.2, 16)).not.toContain('close');
    expect(vad.closeReason).toBeNull();
  });

  it('apunta el tope de frase como motivo, no como silencio', () => {
    // Sin esto, «se quedó escuchando» y «cerró tarde» eran lo mismo en el log.
    const vad = new Vad({ ...BASE, maxSpeechMs: 300, closeThreshold: 0.075 });
    push(vad, 0.2, 4);
    push(vad, 0.2, 10);

    expect(vad.closeReason).toBe('maxSpeech');
  });

  it('sin histéresis declarada se comporta como antes', () => {
    const vad = new Vad(BASE);
    push(vad, 0.2, 4);

    // 0.06 supera el umbral único, así que sigue contando como voz.
    expect(push(vad, 0.06, 16)).not.toContain('close');
  });
});

describe('thresholdForFloor', () => {
  it('exige que la voz destaque sobre el ruido de ese momento', () => {
    // 0.02 x 1.8 = 0.036. La voz del usuario está 3-5 veces por encima de su
    // ruido, así que el margen tiene que ser pequeño o no abre.
    expect(thresholdForFloor(0.02)).toBeCloseTo(0.036);
  });

  it('no baja del mínimo audible: un micro silencioso no dispara con la respiración', () => {
    expect(thresholdForFloor(0.001)).toBeCloseTo(0.012);
  });

  it('no sube del techo: en una sala ruidosa todavía se puede hablar', () => {
    expect(thresholdForFloor(0.5)).toBeCloseTo(0.12);
  });
});

describe('closeForFloor', () => {
  it('cierra por debajo de donde abre, y por encima del ruido', () => {
    // Mismo ruido: abre a 0.036 y cierra a 0.026. El fondo de la casa queda por
    // debajo del cierre, así que termina la frase en vez de sostenerla.
    expect(closeForFloor(0.02)).toBeCloseTo(0.026);
    expect(closeForFloor(0.02)).toBeLessThan(thresholdForFloor(0.02));
    expect(closeForFloor(0.02)).toBeGreaterThan(0.02);
  });
});
