import {
  calibratedFloor,
  clampMicGain,
  downsample,
  effectiveGain,
  followLevel,
  levelOf,
  MIC_GAIN_MAX,
  MIC_GAIN_MIN,
  MIC_LEVEL_HOT,
  MIC_LEVEL_LOW,
  micZone,
  meterPercent,
  pcmToWav,
  percentile,
  sanitizeMicCalibration,
  sanitizeMicPrompt,
  shouldWarnMic,
  softLimit,
  STT_SAMPLE_RATE,
  trimEdges,
} from './audio';

/**
 * El WAV y el remuestreo son la única parte del envío al proveedor que se puede
 * probar sin red y sin micrófono. Se prueban aquí, en el mismo runner que el
 * resto del renderer.
 */

const ascii = (view: DataView, offset: number, length: number) =>
  String.fromCharCode(...Array.from({ length }, (_unused, index) => view.getUint8(offset + index)));

describe('pcmToWav', () => {
  it('escribe una cabecera PCM mono de 16 bits coherente', () => {
    const pcm = new Float32Array(4);
    const buffer = pcmToWav(pcm, 16_000);
    const view = new DataView(buffer);

    expect(ascii(view, 0, 4)).toBe('RIFF');
    expect(ascii(view, 8, 4)).toBe('WAVE');
    expect(ascii(view, 12, 4)).toBe('fmt ');
    expect(ascii(view, 36, 4)).toBe('data');

    expect(view.getUint16(20, true)).toBe(1); // PCM
    expect(view.getUint16(22, true)).toBe(1); // mono
    expect(view.getUint32(24, true)).toBe(16_000);
    expect(view.getUint16(34, true)).toBe(16); // bits por muestra

    // Los dos tamaños que un reproductor usa para saber dónde acaba el audio.
    expect(view.getUint32(40, true)).toBe(pcm.length * 2);
    expect(view.getUint32(4, true)).toBe(buffer.byteLength - 8);
    expect(buffer.byteLength).toBe(44 + pcm.length * 2);
  });

  it('convierte las muestras y recorta lo que se sale de rango', () => {
    const pcm = new Float32Array([0, 1, -1, 2, -2]);
    const view = new DataView(pcmToWav(pcm, 16_000));

    expect(view.getInt16(44, true)).toBe(0);
    expect(view.getInt16(46, true)).toBe(32_767);
    expect(view.getInt16(48, true)).toBe(-32_767);
    // Sin recorte, 2 desborda el entero de 16 bits y suena como un chasquido.
    expect(view.getInt16(50, true)).toBe(32_767);
    expect(view.getInt16(52, true)).toBe(-32_767);
  });
});

describe('downsample', () => {
  it('deja el audio intacto si ya está por debajo de la frecuencia pedida', () => {
    const pcm = new Float32Array([0.1, 0.2, 0.3]);
    expect(downsample(pcm, 16_000, STT_SAMPLE_RATE)).toBe(pcm);
  });

  it('reduce 48 kHz a 16 kHz promediando grupos de tres', () => {
    // Una rampa de 48 muestras a 48 kHz son 16 muestras a 16 kHz.
    const pcm = new Float32Array(48).map((_value, index) => index / 48);
    const result = downsample(pcm, 48_000, 16_000);

    expect(result.length).toBe(16);
    // La primera muestra es la media de 0, 1 y 2 (sobre 48).
    expect(result[0]).toBeCloseTo(1 / 48, 6);
  });

  it('no pierde muestras por redondeo al final', () => {
    const pcm = new Float32Array(50).fill(0.5);
    const result = downsample(pcm, 48_000, 16_000);

    // 50 / 3 = 16,66: se queda con 16 y no inventa una muestra incompleta.
    expect(result.length).toBe(16);
    expect(result.every((sample) => Math.abs(sample - 0.5) < 1e-6)).toBe(true);
  });
});

describe('clampMicGain', () => {
  it('deja pasar un recorte que ya está en rango', () => {
    expect(clampMicGain(1)).toBe(1);
    expect(clampMicGain(2.5)).toBe(2.5);
    expect(clampMicGain(MIC_GAIN_MAX)).toBe(MIC_GAIN_MAX);
  });

  it('encierra lo que se sale del rango utilizable', () => {
    // Por debajo de 1 se estaría atenuando justo lo que falta por subir.
    expect(clampMicGain(-3)).toBe(MIC_GAIN_MIN);
    expect(clampMicGain(0)).toBe(MIC_GAIN_MIN);
    // Por encima del techo, el ruido de fondo sube hasta ser «voz».
    expect(clampMicGain(99)).toBe(MIC_GAIN_MAX);
  });

  it('cae al mínimo cuando el valor no es un número usable', () => {
    // `config.json` se lee sin validar: un número roto no puede acabar aplicado.
    expect(clampMicGain(Number.NaN)).toBe(MIC_GAIN_MIN);
    expect(clampMicGain(Number.POSITIVE_INFINITY)).toBe(MIC_GAIN_MIN);
    expect(clampMicGain('6')).toBe(MIC_GAIN_MIN);
    expect(clampMicGain(undefined)).toBe(MIC_GAIN_MIN);
  });
});

describe('micZone', () => {
  it('marca bajo lo que no llegaría a transcribirse', () => {
    // Los picos de 0.0216–0.0681 del 2026-11-03 volvieron con texto vacío.
    expect(micZone(0)).toBe('low');
    expect(micZone(MIC_LEVEL_LOW - 0.001)).toBe('low');
  });

  it('marca bueno desde el corte bajo y hasta el techo', () => {
    expect(micZone(MIC_LEVEL_LOW)).toBe('good');
    expect(micZone(0.1)).toBe('good');
    expect(micZone(MIC_LEVEL_HOT - 0.001)).toBe('good');
  });

  it('marca saturado desde el techo, porque también rompe el reconocimiento', () => {
    expect(micZone(MIC_LEVEL_HOT)).toBe('hot');
    expect(micZone(1)).toBe('hot');
  });

  it('trata un nivel imposible como bajo, que es el fallo seguro', () => {
    // Invita a subir en vez de decir que ya está bien.
    expect(micZone(Number.NaN)).toBe('low');
  });
});

describe('effectiveGain', () => {
  it('no aplica nada cuando no hay calibración', () => {
    expect(effectiveGain(undefined, { deviceLabel: 'Mic' })).toBe(MIC_GAIN_MIN);
  });

  it('aplica el número cuando el micrófono es el que se midió', () => {
    const calibration = {
      gain: 4,
      deviceLabel: 'Razer',
      calibratedAt: '2026-11-16T10:00:00.000Z',
    };
    expect(effectiveGain(calibration, { deviceLabel: 'Razer' })).toBe(4);
  });

  it('no aplica un número medido en otro micrófono', () => {
    // Un ×4 de un micro flojo sobre un micro potente satura, y durante el dictado
    // no hay nadie mirando la barra.
    const calibration = {
      gain: 4,
      deviceLabel: 'Razer',
      calibratedAt: '2026-11-16T10:00:00.000Z',
    };
    expect(effectiveGain(calibration, { deviceLabel: 'Blue Yeti' })).toBe(MIC_GAIN_MIN);
  });

  it('compara por etiqueta y no por id, porque el micro por defecto se llama «default»', () => {
    // Medido en la ventana real: con `deviceId: "default"` en los dos casos, el id
    // no distingue un micro de otro y la puerta dejaría pasar el recorte.
    const calibration = {
      gain: 4,
      deviceId: 'default',
      deviceLabel: 'Default - Micrófono (Razer Barracuda X)',
      calibratedAt: '2026-11-16T10:00:00.000Z',
    };
    const otherMic = { deviceId: 'default', deviceLabel: 'Default - Micrófono (Blue Yeti)' };

    expect(effectiveGain(calibration, otherMic)).toBe(MIC_GAIN_MIN);
  });

  it('se fía del número guardado cuando no hay nada con lo que comparar', () => {
    // Configuración vieja o entorno que no expone ni id ni etiqueta.
    const calibration = { gain: 3, calibratedAt: '2026-11-16T10:00:00.000Z' };
    expect(effectiveGain(calibration, {})).toBe(3);
  });

  it('recorta el número guardado si alguien lo editó a mano', () => {
    const calibration = {
      gain: 99,
      deviceLabel: 'Razer',
      calibratedAt: '2026-11-16T10:00:00.000Z',
    };
    expect(effectiveGain(calibration, { deviceLabel: 'Razer' })).toBe(MIC_GAIN_MAX);
  });
});

describe('meterPercent', () => {
  it('pinta cero en el suelo y en cualquier nivel por debajo', () => {
    expect(meterPercent(0)).toBe(0);
    expect(meterPercent(0.001)).toBe(0);
    expect(meterPercent(Number.NaN)).toBe(0);
  });

  it('llega al final justo por encima de la saturación', () => {
    expect(meterPercent(0.5)).toBeCloseTo(100, 6);
    expect(meterPercent(2)).toBe(100);
  });

  it('deja la zona buena con al menos dos tercios del ancho', () => {
    // Es la propiedad que hace la barra usable: con escala lineal la zona verde
    // empezaba al 5,7 % y no había dónde apuntar (medido en la ventana real).
    const low = meterPercent(MIC_LEVEL_LOW);
    expect(low).toBeGreaterThan(25);
    expect(low).toBeLessThan(35);
    expect(meterPercent(MIC_LEVEL_HOT) - low).toBeGreaterThan(60);
  });

  it('crece con el nivel, sin saltos', () => {
    const quiet = meterPercent(0.02);
    const talking = meterPercent(0.05);
    const loud = meterPercent(0.2);

    expect(talking).toBeGreaterThan(quiet);
    expect(loud).toBeGreaterThan(talking);
  });
});

describe('calibratedFloor', () => {
  it('lleva el ruido medido a la escala del analizador', () => {
    // El VAD mide el nivel recortado: el suelo tiene que venir en las mismas
    // unidades, o se compara un número con otro de otra escala.
    expect(
      calibratedFloor({ gain: 4, floor: 0.005, calibratedAt: '2026-11-16T10:00:00.000Z' }, 4),
    ).toBe(0.02);
  });

  it('no devuelve nada sin una medición utilizable', () => {
    expect(calibratedFloor(undefined, 4)).toBeUndefined();
    expect(
      calibratedFloor({ gain: 4, calibratedAt: '2026-11-16T10:00:00.000Z' }, 4),
    ).toBeUndefined();
    expect(
      calibratedFloor({ gain: 4, floor: 0, calibratedAt: '2026-11-16T10:00:00.000Z' }, 4),
    ).toBeUndefined();
  });

  it('con un recorte de 1 deja el número como se midió', () => {
    expect(
      calibratedFloor({ gain: 1, floor: 0.005, calibratedAt: '2026-11-16T10:00:00.000Z' }, 1),
    ).toBe(0.005);
  });
});

describe('sanitizeMicCalibration', () => {
  it('conserva el nivel, el ruido y la voz al validar', () => {
    // El main reconstruye el objeto con los campos que conoce: si uno se queda
    // fuera de esa lista, la medición se pierde en silencio y `config.json` acaba
    // con una calibración a medias que parece correcta.
    const sanitized = sanitizeMicCalibration({
      gain: 4,
      deviceLabel: 'Razer',
      calibratedAt: '2026-11-16T10:00:00.000Z',
      floor: 0.0054,
      voice: 0.029,
    });

    expect(sanitized).toMatchObject({ gain: 4, floor: 0.0054, voice: 0.029 });
  });

  it('descarta lo que no es una energía, en vez de guardarlo', () => {
    const sanitized = sanitizeMicCalibration({
      gain: 4,
      calibratedAt: '2026-11-16T10:00:00.000Z',
      floor: -1,
      voice: 'mucho',
    });

    expect(sanitized?.floor).toBeUndefined();
    expect(sanitized?.voice).toBeUndefined();
  });

  it('no inventa una calibración de la nada', () => {
    expect(sanitizeMicCalibration(null)).toBeUndefined();
    expect(sanitizeMicCalibration('4')).toBeUndefined();
  });
});

describe('sanitizeMicPrompt', () => {
  it('se queda con el micro y la fecha del aviso', () => {
    const prompt = sanitizeMicPrompt({
      deviceLabel: '  Microphone (Razer Barracuda X) ',
      promptedAt: '2026-11-18T10:00:00.000Z',
    });

    expect(prompt).toEqual({
      deviceLabel: 'Microphone (Razer Barracuda X)',
      promptedAt: '2026-11-18T10:00:00.000Z',
    });
  });

  it('acepta el micro sin nombre, que es el de antes del permiso', () => {
    // Chromium no nombra el dispositivo hasta que hay permiso: la etiqueta vacía es
    // «el micro sin nombre», no un dato ausente.
    const prompt = sanitizeMicPrompt({ deviceLabel: '', promptedAt: '2026-11-18T10:00:00.000Z' });

    expect(prompt).toEqual({ deviceLabel: '', promptedAt: '2026-11-18T10:00:00.000Z' });
  });

  it('no guarda un aviso sin fecha usable', () => {
    // Sin fecha no habría forma de callarse nunca: el aviso se repetiría siempre.
    expect(sanitizeMicPrompt({ deviceLabel: 'Razer' })).toBeUndefined();
    expect(sanitizeMicPrompt({ deviceLabel: 'Razer', promptedAt: 'ayer' })).toBeUndefined();
    expect(sanitizeMicPrompt({ promptedAt: '2026-11-18T10:00:00.000Z' })).toBeUndefined();
    expect(sanitizeMicPrompt(null)).toBeUndefined();
    expect(sanitizeMicPrompt('Razer')).toBeUndefined();
  });
});

describe('shouldWarnMic', () => {
  const warned = { deviceLabel: 'Razer', promptedAt: '2026-11-18T10:00:00.000Z' };

  it('avisa cuando no se avisó nunca', () => {
    expect(shouldWarnMic(undefined, 'Razer')).toBe(true);
  });

  it('no repite el aviso en el mismo micro', () => {
    expect(shouldWarnMic(warned, 'Razer')).toBe(false);
    expect(shouldWarnMic(warned, '  Razer  ')).toBe(false);
  });

  it('vuelve a avisar cuando el micro es otro', () => {
    expect(shouldWarnMic(warned, 'Microphone (Realtek(R) Audio)')).toBe(true);
  });

  it('trata el micro sin nombre como un micro propio, no como cualquiera', () => {
    // Aquí no hay ningún número que proteger, así que se elige lo contrario que la
    // puerta del recorte: repetir el aviso en cada dictado sería peor que callarlo.
    expect(shouldWarnMic({ deviceLabel: '', promptedAt: '2026-11-18T10:00:00.000Z' }, '')).toBe(
      false,
    );
  });
});

describe('softLimit', () => {
  it('deja intacta una voz normal', () => {
    // tanh(x) ≈ x para señales pequeñas: el limitador no debe colorear el audio.
    expect(softLimit(0.05)).toBeCloseTo(0.05, 3);
    expect(softLimit(-0.2)).toBeCloseTo(-0.197, 2);
  });

  it('comprime los picos en vez de dejarlos fuera de rango', () => {
    // El caso real del 2026-11-16: ×4 sobre una voz fuerte dejaba un pico de 2.7.
    expect(softLimit(2.7)).toBeLessThan(1);
    expect(softLimit(2.7)).toBeGreaterThan(0.98);
    expect(softLimit(-2.7)).toBeGreaterThan(-1);
  });
});

describe('trimEdges', () => {
  const loud = (value: number) => new Float32Array([value, value]);
  const quiet = () => new Float32Array([0.001, 0.001]);

  it('quita el silencio de delante y de detrás', () => {
    const chunks = [quiet(), quiet(), loud(0.2), loud(0.1), quiet(), quiet()];
    const trimmed = trimEdges(chunks, 0.01);

    expect(trimmed).toHaveLength(2);
    expect(trimmed[0]).toBe(chunks[2]);
  });

  it('no toca un hueco del medio: silenciar dentro de la frase corta palabras', () => {
    const chunks = [quiet(), loud(0.2), quiet(), loud(0.2), quiet()];

    expect(trimEdges(chunks, 0.01)).toHaveLength(3);
  });

  it('devuelve todo si no encuentra nada que quitar', () => {
    // Un umbral mal puesto no puede dejar la frase vacía.
    const chunks = [quiet(), quiet()];

    expect(trimEdges(chunks, 0.01)).toHaveLength(2);
  });
});

describe('percentile', () => {
  it('devuelve cero sin medidas', () => {
    expect(percentile([], 0.5)).toBe(0);
  });

  it('separa el silencio de la voz en la misma lista', () => {
    // Diez ratos de silencio y diez sílabas: es lo que se mide al leer un párrafo.
    const levels = [
      ...new Array(10).fill(0.005),
      ...new Array(5).fill(0.02),
      ...new Array(5).fill(0.03),
    ];

    expect(percentile(levels, 0.2)).toBe(0.005);
    expect(percentile(levels, 0.9)).toBe(0.03);
  });
});

describe('levelOf', () => {
  it('mide cero con el silencio, que es el byte centrado', () => {
    expect(levelOf(new Uint8Array(32).fill(128))).toBe(0);
  });

  it('mide casi uno en el techo de un byte', () => {
    // 255 se centra en 127/128, no en 1: el desplazamiento de 128 deja el techo
    // un pelo por debajo. Con una sola muestra, el nivel es esa misma muestra.
    expect(levelOf(new Uint8Array([255]))).toBeCloseTo(127 / 128, 6);
  });

  it('da lo mismo que la raíz del valor medio, no el pico', () => {
    // Una onda de ±0.5 tiene nivel 0.5 aunque su pico sea 0.5 y su media 0.
    expect(levelOf(new Uint8Array([64, 192, 64, 192]))).toBeCloseTo(0.5, 6);
  });
});

describe('followLevel', () => {
  it('sube de golpe cuando el sonido aparece', () => {
    // Sin retardo al subir: la barra tiene que contestar ya.
    expect(followLevel(0, 0.4)).toBe(0.4);
  });

  it('baja despacio cuando el sonido cesa', () => {
    // Rápido arriba y lento abajo es lo que hace la barra legible.
    expect(followLevel(0.4, 0)).toBeCloseTo(0.34, 6);
  });

  it('nunca se queda por encima del instante ni del arrastre', () => {
    expect(followLevel(0.4, 0.5)).toBe(0.5);
    expect(followLevel(0, 0)).toBe(0);
  });
});
