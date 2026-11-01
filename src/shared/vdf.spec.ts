import { describe, expect, it } from 'vitest';

import { child, isVdfObject, parseVdf } from './vdf';

describe('parseVdf', () => {
  it('lee un par clave-valor suelto', () => {
    expect(parseVdf('"nombre" "Counter-Strike"')).toEqual({ nombre: 'Counter-Strike' });
  });

  it('lee un objeto anidado', () => {
    const text = `"AppState"
    {
      "appid"  "10"
      "nombre" "Half-Life"
    }`;

    expect(parseVdf(text)).toEqual({
      AppState: { appid: '10', nombre: 'Half-Life' },
    });
  });

  it('deshace los escapes de una ruta de Windows', () => {
    // Es la razón de que este parser exista: `libraryfolders.vdf` guarda
    // `C:\\Program Files (x86)\\Steam` y quien la use necesita una ruta de verdad.
    const text = '"path" "C:\\\\Program Files (x86)\\\\Steam"';

    expect(parseVdf(text)?.['path']).toBe('C:\\Program Files (x86)\\Steam');
  });

  it('deshace comillas, salto de línea y tabulador escapados', () => {
    expect(parseVdf('"a" "di \\"hola\\"\\n\\tfin"')?.['a']).toBe('di "hola"\n\tfin');
  });

  it('ignora los comentarios de línea', () => {
    const text = `// cabecera
    "clave" "valor" // al final`;

    expect(parseVdf(text)).toEqual({ clave: 'valor' });
  });

  it('acepta anidamiento de varios niveles', () => {
    const text = `"a" { "b" { "c" "d" } }`;

    expect(parseVdf(text)).toEqual({ a: { b: { c: 'd' } } });
  });

  it('devuelve null si las llaves no cierran', () => {
    // Un archivo a medio escribir no puede tumbar el índice del equipo: quien
    // llama recibe null y sigue con las demás bibliotecas.
    expect(parseVdf('"a" { "b" "c"')).toBeNull();
  });

  it('devuelve null si sobra una llave de cierre', () => {
    expect(parseVdf('"a" "b" }')).toBeNull();
  });

  it('devuelve null si falta el valor de una clave', () => {
    expect(parseVdf('"a"')).toBeNull();
    expect(parseVdf('"a" { "b" }')).toBeNull();
  });
});

describe('child', () => {
  it('busca una clave sin importar el tamaño', () => {
    // Valve escribe `AppState` en los manifiestos y `libraryfolders` en minúscula
    // en el índice de bibliotecas: la misma idea, dos estilos.
    const node = parseVdf('"AppState" { "StateFlags" "4" }') ?? {};
    const appState = child(node, 'appstate');

    expect(isVdfObject(appState) ? child(appState, 'stateflags') : undefined).toBe('4');
  });

  it('devuelve undefined cuando no está', () => {
    expect(child({ a: 'b' }, 'c')).toBeUndefined();
  });

  it('no confunde un objeto con un valor', () => {
    const node = parseVdf('"a" { "b" "c" }');

    expect(typeof child(node ?? {}, 'a')).toBe('object');
  });
});
