import { orderScreens, placeInArea, screenByNumber } from './displays';

/**
 * La numeración de pantallas es una decisión nuestra, no del sistema: Windows no
 * da el número que enseña en Configuración. Se prueba aquí porque un error aquí
 * manda a Milo al monitor equivocado sin ningún error de por medio.
 */

const izquierda = { x: 0, y: 0, width: 1920, height: 1080 };
const centro = { x: 1920, y: 0, width: 2560, height: 1440 };
const arriba = { x: 1920, y: 1440, width: 2560, height: 1440 };

describe('orderScreens', () => {
  it('ordena de izquierda a derecha aunque el sistema las devuelva desordenadas', () => {
    expect(orderScreens([centro, izquierda])).toEqual([izquierda, centro]);
  });

  it('desempata por altura cuando dos pantallas comparten columna', () => {
    expect(orderScreens([arriba, centro])).toEqual([centro, arriba]);
  });

  it('no muta la lista que recibe', () => {
    const original = [centro, izquierda];
    orderScreens(original);

    expect(original).toEqual([centro, izquierda]);
  });

  it('pone primero un monitor a la izquierda del principal, que tiene x negativa', () => {
    const secundario = { x: -1920, y: 0, width: 1920, height: 1080 };

    expect(orderScreens([izquierda, secundario])).toEqual([secundario, izquierda]);
  });
});

describe('screenByNumber', () => {
  const pantallas = [centro, izquierda, arriba];

  it('cuenta desde 1', () => {
    expect(screenByNumber(pantallas, 1)).toBe(izquierda);
    expect(screenByNumber(pantallas, 2)).toBe(centro);
    expect(screenByNumber(pantallas, 3)).toBe(arriba);
  });

  it('devuelve undefined fuera de rango en vez de caer en la primera', () => {
    expect(screenByNumber(pantallas, 0)).toBeUndefined();
    expect(screenByNumber(pantallas, 4)).toBeUndefined();
    expect(screenByNumber([], 1)).toBeUndefined();
  });

  it('devuelve undefined con un número que no es entero', () => {
    expect(screenByNumber(pantallas, 1.5)).toBeUndefined();
    expect(screenByNumber(pantallas, Number.NaN)).toBeUndefined();
  });
});

describe('placeInArea', () => {
  const ventana = { x: 0, y: 0, width: 340, height: 340 };

  it('deja la ventana en la misma esquina aunque el monitor tenga otra resolución', () => {
    // Pegada a la esquina inferior derecha del monitor de la izquierda.
    const origen = { ...ventana, x: 1920 - 340, y: 1080 - 340 };

    expect(placeInArea(origen, izquierda, centro)).toEqual({
      x: 1920 + 2560 - 340,
      y: 1440 - 340,
    });
  });

  it('deja centrada una ventana que estaba centrada', () => {
    const origen = { ...ventana, x: (1920 - 340) / 2, y: (1080 - 340) / 2 };

    expect(placeInArea(origen, izquierda, centro)).toEqual({
      x: 1920 + (2560 - 340) / 2,
      y: (1440 - 340) / 2,
    });
  });

  it('se queda quieta si la pantalla de destino es la misma', () => {
    const origen = { ...ventana, x: 100, y: 200 };
    expect(placeInArea(origen, izquierda, izquierda)).toEqual({ x: 100, y: 200 });
  });

  it('pega la ventana al origen cuando el monitor es más pequeño que ella', () => {
    const pequena = { x: 0, y: 0, width: 300, height: 300 };

    expect(placeInArea({ ...ventana, x: 1580, y: 740 }, izquierda, pequena)).toEqual({
      x: 0,
      y: 0,
    });
  });

  it('vuelve a meter dentro una ventana que ya estaba medio fuera', () => {
    const fuera = { ...ventana, x: 1920 + 500, y: -900 };

    expect(placeInArea(fuera, izquierda, centro)).toEqual({
      x: 1920 + 2560 - 340,
      y: 0,
    });
  });
});
