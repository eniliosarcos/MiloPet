import { describe, expect, it } from 'vitest';

import {
  DATA_ROOT_FOLDER,
  decideDataRoot,
  dirName,
  joinPath,
  sanitizeDataRootPointer,
} from './storage';

/**
 * La carpeta de Milo decide dónde acaban los datos del usuario, así que se prueba
 * aquí, sin disco: es la única forma de cubrir la migración sin tocar un perfil de
 * verdad.
 */

describe('dirName', () => {
  it('saca la carpeta de una ruta de Windows y de una de Unix', () => {
    expect(dirName('D:\\miloMemoriaTest\\lexicon.json')).toBe('D:\\miloMemoriaTest');
    expect(dirName('/home/enilio/Milo/lexicon.json')).toBe('/home/enilio/Milo');
  });

  it('ignora el separador final', () => {
    expect(dirName('D:\\miloMemoriaTest\\lexicon.json\\')).toBe('D:\\miloMemoriaTest');
  });

  it('devuelve vacío cuando no hay carpeta', () => {
    // Un nombre suelto no dice dónde vive nada.
    expect(dirName('lexicon.json')).toBe('');
  });
});

describe('joinPath', () => {
  it('respeta el separador de la carpeta', () => {
    expect(joinPath('D:\\Milo', 'config.json')).toBe('D:\\Milo\\config.json');
    expect(joinPath('/home/enilio/Milo', 'config.json')).toBe('/home/enilio/Milo/config.json');
  });

  it('no duplica el separador si la carpeta ya lo trae', () => {
    expect(joinPath('D:\\Milo\\', 'secrets')).toBe('D:\\Milo\\secrets');
  });
});

describe('sanitizeDataRootPointer', () => {
  it('acepta una ruta absoluta', () => {
    expect(sanitizeDataRootPointer({ dataRoot: ' D:\\miloMemoriaTest ' })).toEqual({
      dataRoot: 'D:\\miloMemoriaTest',
    });
  });

  it('rechaza lo que no es una ruta utilizable', () => {
    expect(sanitizeDataRootPointer({ dataRoot: 'Milo' })).toBeUndefined();
    expect(sanitizeDataRootPointer({ dataRoot: '' })).toBeUndefined();
    expect(sanitizeDataRootPointer({ dataRoot: 42 })).toBeUndefined();
    expect(sanitizeDataRootPointer({})).toBeUndefined();
    expect(sanitizeDataRootPointer(null)).toBeUndefined();
    expect(sanitizeDataRootPointer('D:\\Milo')).toBeUndefined();
  });
});

describe('decideDataRoot', () => {
  const documentsDir = 'C:\\Users\\Enilio\\Documents';

  it('manda el puntero cuando existe', () => {
    expect(
      decideDataRoot({
        pointer: { dataRoot: 'E:\\respaldo\\Milo' },
        legacyLexiconPath: 'D:\\miloMemoriaTest\\lexicon.json',
        documentsDir,
      }),
    ).toBe('E:\\respaldo\\Milo');
  });

  it('migra a la carpeta donde ya vivía el léxico', () => {
    // Es el caso real del 2026-11-18: el usuario eligió `D:\miloMemoriaTest` para
    // el léxico, y sus datos no pueden cambiar de carpeta por un refactor.
    expect(
      decideDataRoot({ legacyLexiconPath: 'D:\\miloMemoriaTest\\lexicon.json', documentsDir }),
    ).toBe('D:\\miloMemoriaTest');
  });

  it('sin léxico ni puntero cae a Documentos\\Milo', () => {
    expect(decideDataRoot({ documentsDir })).toBe(
      `C:\\Users\\Enilio\\Documents\\${DATA_ROOT_FOLDER}`,
    );
  });

  it('un lexiconPath sin carpeta no se traga la decisión', () => {
    expect(decideDataRoot({ legacyLexiconPath: 'lexicon.json', documentsDir })).toBe(
      `C:\\Users\\Enilio\\Documents\\${DATA_ROOT_FOLDER}`,
    );
  });
});
