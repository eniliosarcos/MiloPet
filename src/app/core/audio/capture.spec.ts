import { describe, expect, it } from 'vitest';

import { peakOf } from './capture';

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
