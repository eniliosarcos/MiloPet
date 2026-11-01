import { describe, expect, it } from 'vitest';

import { sttKeywords } from './stt-hints';

describe('sttKeywords', () => {
  it('parte los nombres en palabras sueltas', () => {
    // La documentación pide términos individuales: «wanted» se refuerza,
    // «most wanted» no.
    expect(sttKeywords(['need for speed most wanted'])).toEqual(['need', 'speed', 'wanted']);
  });

  it('se queda con el nombre que el proveedor destroza', () => {
    // «need for speed most wanted» llegó como «y for espimos guantes»: la palabra
    // que hacía falta reforzar era «wanted».
    expect(sttKeywords(['need for speed most wanted'])).toContain('wanted');
  });

  it('no manda artículos ni palabras corrientes', () => {
    const terms = sttKeywords(['the finals', 'age of empires']);
    expect(terms).not.toContain('the');
    expect(terms).not.toContain('of');
  });

  it('no manda números ni mezclas', () => {
    expect(sttKeywords(['1.6', 'left 4 dead', 'gta v'])).toEqual(['left', 'dead', 'gta']);
  });

  it('no repite un término que aparece en dos nombres', () => {
    expect(sttKeywords(['world of warcraft', 'warcraft classic'])).toEqual([
      'world',
      'warcraft',
      'classic',
    ]);
  });

  it('conserva las mayúsculas tal como se escriben', () => {
    // El proveedor escribe el término como se lo manden; el nombre real se enseña
    // con su forma («THE FINALS», «NFS»). «the» cae por ser palabra corriente.
    expect(sttKeywords(['THE FINALS', 'NFS most wanted'])).toEqual(['FINALS', 'NFS', 'wanted']);
  });

  it('acota la lista para no sesgar la transcripción entera', () => {
    const many = Array.from({ length: 60 }, (_, index) => `juego${'x'.repeat(3)}numero${index}`);

    expect(sttKeywords(many).length).toBeLessThanOrEqual(30);
  });

  it('se queda vacío cuando no hay nada que reforzar', () => {
    expect(sttKeywords(['de la', '123', ''])).toEqual([]);
  });
});
