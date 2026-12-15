import { afterEach, describe, expect, it, vi } from 'vitest';

import { MicMonitor } from './monitor';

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
 * Audio de mentira para jsdom: el analizador devuelve el nivel que pida el test
 * y los nodos solo conectan, desconectan y guardan su ganancia.
 */
function installFakeAudio() {
  const scene = {
    level: 0,
    resume: vi.fn(async () => undefined),
    close: vi.fn(async () => undefined),
    gains: [] as { gain: { value: number }; connect: () => void; disconnect: () => void }[],
    nodes: [] as { connect: () => void; disconnect: ReturnType<typeof vi.fn> }[],
  };

  class FakeNode {
    connect(): void {
      /* sin efecto */
    }
    disconnect = vi.fn();
  }

  class FakeGain extends FakeNode {
    gain = { value: 1 };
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
      const node = new FakeAnalyser();
      scene.nodes.push(node);
      return node;
    }
    createMediaStreamSource() {
      const node = new FakeNode();
      scene.nodes.push(node);
      return node;
    }
    createGain() {
      const node = new FakeGain();
      scene.gains.push(node);
      scene.nodes.push(node);
      return node;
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

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'mediaDevices');
});

describe('MicMonitor', () => {
  it('sin acceso al micrófono lo dice con un mensaje accionable', async () => {
    const monitor = new MicMonitor();

    await expect(monitor.start(2)).rejects.toThrow('Este entorno no me da acceso al micrófono.');
  });

  it('traduce el permiso denegado de getUserMedia', async () => {
    installMediaDevices(() => Promise.reject(new DOMException('no', 'NotAllowedError')));
    const monitor = new MicMonitor();

    await expect(monitor.start(2)).rejects.toThrow('No tengo permiso para usar el micrófono.');
  });

  it('abre el micro con los mismos filtros que el dictado y el recorte acotado', async () => {
    const { stream } = fakeStream();
    const getUserMedia = installMediaDevices(async () => stream);
    const scene = installFakeAudio();
    vi.useFakeTimers();

    const monitor = new MicMonitor();
    await monitor.start(99);

    expect(getUserMedia).toHaveBeenCalledWith({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: false,
      },
    });
    expect(monitor.deviceLabel()).toBe('Micrófono de prueba');
    expect(monitor.calibratedDeviceId).toBe('mic-1');
    // El recorte se acota al máximo antes de aplicarlo; la segunda ganancia es
    // el mute del grafo.
    expect(scene.gains[0]?.gain.value).toBe(16);
    expect(scene.gains[1]?.gain.value).toBe(0);

    monitor.stop();
  });

  it('mide en crudo lo que medirá el VAD y suaviza la barra', async () => {
    const { stream } = fakeStream();
    installMediaDevices(async () => stream);
    const scene = installFakeAudio();
    vi.useFakeTimers();

    const monitor = new MicMonitor();
    await monitor.start(2);
    expect(monitor.level()).toBe(0);
    expect(monitor.zone()).toBe('low');

    scene.level = 0.2;
    await vi.advanceTimersByTimeAsync(50);

    // La barra ve el nivel recortado; lo guardado para calibrar es el crudo.
    expect(monitor.level()).toBeCloseTo(0.203125, 4);
    expect(monitor.zone()).toBe('good');
    expect(monitor.measuredCount).toBe(1);
    expect(monitor.floorLevel).toBeCloseTo(0.1015625, 4);
    expect(monitor.voiceLevel).toBeCloseTo(0.1015625, 4);

    scene.level = 0;
    await vi.advanceTimersByTimeAsync(50);

    // La barra baja despacio aunque la señal caiga de golpe.
    expect(monitor.level()).toBeCloseTo(0.203125 * 0.85, 4);
    expect(monitor.measuredCount).toBe(2);

    monitor.stop();
  });

  it('setGain cambia el recorte sin volver a abrir el micrófono', async () => {
    const { stream } = fakeStream();
    const getUserMedia = installMediaDevices(async () => stream);
    const scene = installFakeAudio();
    vi.useFakeTimers();

    const monitor = new MicMonitor();
    await monitor.start(2);
    monitor.setGain(4);
    expect(scene.gains[0]?.gain.value).toBe(4);

    monitor.setGain(999);
    expect(scene.gains[0]?.gain.value).toBe(16);
    expect(getUserMedia).toHaveBeenCalledTimes(1);

    monitor.stop();
  });

  it('stop suelta la pista, cierra el contexto, desconecta y vuelve a cero', async () => {
    const { stream, track } = fakeStream();
    installMediaDevices(async () => stream);
    const scene = installFakeAudio();
    vi.useFakeTimers();

    const monitor = new MicMonitor();
    await monitor.start(2);
    scene.level = 0.2;
    await vi.advanceTimersByTimeAsync(50);
    expect(monitor.level()).toBeGreaterThan(0);

    monitor.stop();
    monitor.stop();

    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(scene.close).toHaveBeenCalled();
    expect(scene.nodes.every((node) => node.disconnect.mock.calls.length > 0)).toBe(true);
    expect(monitor.level()).toBe(0);
    expect(monitor.measuredCount).toBe(1);
  });
});
