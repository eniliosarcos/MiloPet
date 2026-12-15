import { afterEach, describe, expect, it, vi } from 'vitest';

import type { MicCalibration } from '../../../shared/ipc';
import {
  MicrophoneCapture,
  describeMicrophoneFailure,
  peakOf,
  type CaptureResult,
  type ListenOptions,
} from './capture';

describe('peakOf', () => {
  it('devuelve el pico de varias entregas del procesador', () => {
    const chunks = [new Float32Array([0.01, -0.02]), new Float32Array([0.5, 0.03])];

    expect(peakOf(chunks)).toBeCloseTo(0.5, 5);
  });

  it('devuelve cero cuando no llegó señal', () => {
    // Es el dato que separa «el micrófono no entregó nada» de «había voz y el
    // umbral quedó alto»: los dos acaban en `timeout`, y sin esto son iguales.
    expect(peakOf([new Float32Array(16)])).toBe(0);
  });

  it('no se rompe sin bloques', () => {
    expect(peakOf([])).toBe(0);
  });
});

describe('describeMicrophoneFailure', () => {
  it('traduce el permiso denegado', () => {
    const failure = describeMicrophoneFailure(new DOMException('no', 'NotAllowedError'));

    expect(failure).toBeInstanceOf(Error);
    expect(failure.name).toBe('MicrophoneError');
    expect(failure.message).toBe('No tengo permiso para usar el micrófono.');
  });

  it('distingue que no hay micrófono de que otro programa lo use', () => {
    expect(describeMicrophoneFailure(new DOMException('x', 'NotFoundError')).message).toBe(
      'No encuentro ningún micrófono conectado.',
    );
    expect(describeMicrophoneFailure(new DOMException('x', 'NotReadableError')).message).toBe(
      'Otro programa está usando el micrófono.',
    );
  });

  it('un fallo desconocido no se queda en inglés', () => {
    expect(describeMicrophoneFailure(new Error('boom')).message).toBe(
      'No pude abrir el micrófono.',
    );
  });
});

/** Un stream de mentira con una pista que dice si la soltaron. */
function fakeStream(deviceId = 'mic-1', label = 'Micrófono de prueba') {
  const track = {
    label,
    getSettings: () => ({ deviceId }),
    stop: vi.fn(),
  };

  const stream = {
    getAudioTracks: () => [track],
    getTracks: () => [track],
  } as unknown as MediaStream;

  return { stream, track };
}

/**
 * Audio de mentira para jsdom: el analizador devuelve frames con el nivel que
 * pida el test y el resto de nodos solo conectan y desconectan.
 */
function installFakeAudio() {
  const scene = {
    level: 0,
    resume: vi.fn(async () => undefined),
    close: vi.fn(async () => undefined),
  };

  class FakeNode {
    connect(): void {
      /* sin efecto */
    }
    disconnect(): void {
      /* sin efecto */
    }
  }

  class FakeGain extends FakeNode {
    gain = { value: 1 };
  }

  class FakeFilter extends FakeNode {
    type = '';
    frequency = { value: 0 };
    Q = { value: 0 };
  }

  class FakeProcessor extends FakeNode {
    onaudioprocess: unknown = null;
  }

  class FakeAnalyser extends FakeNode {
    fftSize = 1024;
    getByteTimeDomainData(samples: Uint8Array): void {
      const clamped = Math.max(-1, Math.min(1, scene.level));
      samples.fill(Math.max(0, Math.min(255, Math.round(128 + clamped * 128))));
    }
  }

  class FakeAudioContext {
    sampleRate = 48000;
    destination = new FakeNode();
    resume = scene.resume;
    close = scene.close;

    createAnalyser() {
      return new FakeAnalyser();
    }
    createMediaStreamSource() {
      return new FakeNode();
    }
    createScriptProcessor() {
      return new FakeProcessor();
    }
    createGain() {
      return new FakeGain();
    }
    createBiquadFilter() {
      return new FakeFilter();
    }
  }

  vi.stubGlobal('AudioContext', FakeAudioContext);
  return scene;
}

function installMediaDevices(getUserMedia: () => Promise<MediaStream>) {
  const fn = vi.fn(getUserMedia);
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: fn },
  });
  return fn;
}

/** Deja correr la escucha con temporizadores de mentira hasta que resuelva. */
async function drive(options: ListenOptions): Promise<CaptureResult> {
  const capture = new MicrophoneCapture();
  const pending = capture.listen(options);

  await vi.advanceTimersByTimeAsync(5000);
  return pending;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'mediaDevices');
});

describe('MicrophoneCapture', () => {
  it('sin acceso al micrófono lo dice con un mensaje accionable', async () => {
    const capture = new MicrophoneCapture();

    await expect(capture.listen()).rejects.toThrow('Este entorno no me da acceso al micrófono.');
  });

  it('traduce el permiso denegado de getUserMedia', async () => {
    installMediaDevices(() => Promise.reject(new DOMException('no', 'NotAllowedError')));
    const capture = new MicrophoneCapture();

    await expect(capture.listen()).rejects.toThrow('No tengo permiso para usar el micrófono.');
  });

  it('pide el micro sin ganancia automática y con el recorte del sistema', async () => {
    const { stream, track } = fakeStream();
    const getUserMedia = installMediaDevices(async () => stream);
    installFakeAudio();
    vi.useFakeTimers();

    const capture = new MicrophoneCapture();
    const pending = capture.listen({ calibrationFrames: 1, threshold: 0.05, maxTotalMs: 200 });
    await vi.advanceTimersByTimeAsync(100);
    capture.dispose();
    await pending;

    expect(getUserMedia).toHaveBeenCalledWith({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: false,
      },
    });
    expect(track.stop).toHaveBeenCalled();
  });

  it('sin voz agota el tope, no oye nada y suelta el micro', async () => {
    const { stream, track } = fakeStream();
    installMediaDevices(async () => stream);
    const scene = installFakeAudio();
    vi.useFakeTimers();

    const result = await drive({
      calibrationFrames: 2,
      threshold: 0.05,
      maxTotalMs: 300,
    });

    expect(result.heardSpeech).toBe(false);
    expect(result.closeReason).toBe('maxTotal');
    expect(result.threshold).toBe(0.05);
    expect(result.peak).toBe(0);
    expect(result.pcm.length).toBe(0);
    expect(result.gain).toBe(1);
    expect(result.loudest).toBe(0);
    expect(result.startLevels).toEqual([0, 0]);
    expect(track.stop).toHaveBeenCalled();
    expect(scene.close).toHaveBeenCalled();
  });

  it('con voz sostiene la frase, avisa una vez y cierra por silencio', async () => {
    const { stream, track } = fakeStream();
    installMediaDevices(async () => stream);
    const scene = installFakeAudio();
    vi.useFakeTimers();
    const onSpeech = vi.fn();

    const capture = new MicrophoneCapture();
    const pending = capture.listen({
      calibrationFrames: 2,
      threshold: 0.1,
      onsetMs: 100,
      hangoverMs: 100,
      maxTotalMs: 3000,
      onSpeech,
    });

    // Calibración: dos frames de silencio.
    await vi.advanceTimersByTimeAsync(100);
    // Dos frames de voz seguidos: abre la frase y avisa.
    scene.level = 0.3;
    await vi.advanceTimersByTimeAsync(100);
    // Dos frames de silencio: cierra por silencio.
    scene.level = 0;
    await vi.advanceTimersByTimeAsync(200);
    const result = await pending;

    expect(result.heardSpeech).toBe(true);
    expect(result.closeReason).toBe('silence');
    expect(onSpeech).toHaveBeenCalledTimes(1);
    expect(result.threshold).toBe(0.1);
    expect(result.loudest).toBeCloseTo(0.3, 2);
    expect(result.pcm.length).toBeGreaterThanOrEqual(0);
    expect(result.normalization).toBeTypeOf('number');
    expect(track.stop).toHaveBeenCalled();
  });

  it('aplica el recorte solo si el micrófono es el calibrado', async () => {
    const { stream } = fakeStream('mic-1', 'Micrófono de prueba');
    installMediaDevices(async () => stream);
    installFakeAudio();
    vi.useFakeTimers();

    const matched: MicCalibration = {
      gain: 8,
      deviceId: 'mic-1',
      deviceLabel: 'Micrófono de prueba',
      calibratedAt: '2026-11-18T00:00:00Z',
    };
    const onGainMiss = vi.fn(() => undefined);

    const first = new MicrophoneCapture();
    const matchedPending = first.listen({
      calibration: matched,
      calibrationFrames: 1,
      threshold: 0.05,
      maxTotalMs: 100,
      onGainMiss,
    });
    await vi.advanceTimersByTimeAsync(100);
    const matchedResult = await matchedPending;

    expect(matchedResult.gain).toBe(8);
    expect(onGainMiss).not.toHaveBeenCalled();

    const other: MicCalibration = { ...matched, deviceLabel: 'Otro micrófono' };
    const second = new MicrophoneCapture();
    const otherPending = second.listen({
      calibration: other,
      calibrationFrames: 1,
      threshold: 0.05,
      maxTotalMs: 100,
      onGainMiss,
    });
    await vi.advanceTimersByTimeAsync(100);
    const otherResult = await otherPending;

    expect(otherResult.gain).toBe(1);
    expect(onGainMiss).toHaveBeenCalledWith({
      deviceId: 'mic-1',
      deviceLabel: 'Micrófono de prueba',
    });
  });

  it('dispose cancela la escucha en curso y no deja el micro abierto', async () => {
    const { stream, track } = fakeStream();
    installMediaDevices(async () => stream);
    const scene = installFakeAudio();
    vi.useFakeTimers();

    const capture = new MicrophoneCapture();
    const pending = capture.listen({ calibrationFrames: 6, threshold: 0.1, maxTotalMs: 5000 });
    await vi.advanceTimersByTimeAsync(50);
    capture.dispose();
    const result = await pending;

    expect(result.heardSpeech).toBe(false);
    expect(result.closeReason).toBeNull();
    expect(track.stop).toHaveBeenCalled();
    expect(scene.close).toHaveBeenCalled();
  });
});
