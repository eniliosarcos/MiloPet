import { describe, expect, it } from 'vitest';

import { diagnosticLine, describeAction, shouldPersist } from './diagnostics';
import type { DiagnosticRecord } from './diagnostics';

const base: DiagnosticRecord = {
  at: '2026-11-01T19:30:00.000Z',
  event: 'order',
  outcome: 'failed',
  heard: 'abre age of empires dos',
};

describe('diagnosticLine', () => {
  it('deja una sola línea aunque el dictado traiga saltos', () => {
    // El archivo se lee con `tail` y con los ojos: una transcripción con un salto
    // partiría el registro en dos líneas y rompería las dos.
    const line = diagnosticLine({ ...base, heard: 'abre\nspotify' });

    expect(line.includes('\n')).toBe(false);
    expect(JSON.parse(line).heard).toBe('abre\nspotify');
  });

  it('guarda lo que hace falta para reconstruir la decisión', () => {
    const line = JSON.parse(
      diagnosticLine({
        ...base,
        parsed: 'unknown-target',
        target: 'age of empires dos',
        suggestion: 'age of empires ii definitive edition',
        message: 'No conozco «age of empires dos». ¿Era Age of Empires II…?',
      }),
    );

    expect(line).toMatchObject({
      event: 'order',
      outcome: 'failed',
      parsed: 'unknown-target',
      target: 'age of empires dos',
      suggestion: 'age of empires ii definitive edition',
    });
  });

  it('recorta un texto desmedido sin perder la línea', () => {
    const line = JSON.parse(diagnosticLine({ ...base, heard: 'x'.repeat(5000) }));

    expect(line.heard.length).toBe(401);
    expect(line.heard.endsWith('…')).toBe(true);
  });

  it('no inventa campos que no hubo', () => {
    const line = JSON.parse(diagnosticLine(base));

    expect('failure' in line).toBe(false);
    expect('action' in line).toBe(false);
  });
});

describe('shouldPersist', () => {
  it('en desarrollo guarda también los aciertos', () => {
    // Estás probando: el recorrido completo es la evidencia, no solo el fallo.
    expect(shouldPersist({ ...base, outcome: 'done' }, true)).toBe(true);
    expect(shouldPersist({ ...base, outcome: 'asking' }, true)).toBe(true);
  });

  it('en la app instalada guarda solo lo que salió mal', () => {
    expect(shouldPersist({ ...base, outcome: 'done' }, false)).toBe(false);
    expect(shouldPersist({ ...base, outcome: 'asking' }, false)).toBe(false);
    expect(shouldPersist({ ...base, outcome: 'failed' }, false)).toBe(true);
    expect(shouldPersist({ ...base, event: 'speech', outcome: 'error' }, false)).toBe(true);
  });
});

describe('describeAction', () => {
  it.each([
    [{ kind: 'openUrl', url: 'https://youtube.com/' }, 'openUrl https://youtube.com/'],
    [{ kind: 'openApp', path: 'C:\\Apps\\Spotify.exe' }, 'openApp C:\\Apps\\Spotify.exe'],
    [{ kind: 'openSteamGame', appid: 813780 }, 'openSteamGame 813780'],
    [{ kind: 'moveMilo', screen: 2 }, 'moveMilo 2'],
  ] as const)('describe %o', (action, expected) => {
    expect(describeAction(action)).toBe(expected);
  });
});
