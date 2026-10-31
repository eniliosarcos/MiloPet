import { checkEntry, checkMove, toDestinationMap, type LexiconEntry } from './lexicon';

/**
 * La validación del léxico es la puerta por la que entra lo que Milo va a abrir
 * después. Se prueba sin disco y sin Electron: lo que se guarda es lo que se pudo
 * validar.
 */

const seed = {
  youtube: { kind: 'url' as const, url: 'https://youtube.com' },
  github: { kind: 'url' as const, url: 'https://github.com' },
};

describe('checkEntry', () => {
  it('normaliza el alias con la misma regla que usa la gramática al buscar', () => {
    // Si guardara "el Banco" y la gramática buscara "banco", no se encontrarían.
    const check = checkEntry({ alias: '  El  Banco ', url: 'https://banco.example' });

    expect(check).toEqual({
      ok: true,
      entry: { alias: 'banco', target: { kind: 'url', url: 'https://banco.example/' } },
    });
  });

  it('rechaza un alias vacío o que solo tiene ruido', () => {
    for (const alias of ['', '   ', 'la', 'la web de', 'por favor']) {
      expect(checkEntry({ alias, url: 'https://a.dev' })).toEqual({ ok: false, failure: 'alias' });
    }
  });

  it('acepta un nombre de varias palabras con espacios dentro', () => {
    expect(checkEntry({ alias: 'mi banco', url: 'https://banco.example' })).toEqual({
      ok: true,
      entry: { alias: 'mi banco', target: { kind: 'url', url: 'https://banco.example/' } },
    });
  });

  it('rechaza lo que no es una web abrible', () => {
    for (const url of [
      'file:///C:/Windows/System32/calc.exe',
      'javascript:alert(1)',
      'youtube.com',
    ]) {
      expect(checkEntry({ alias: 'algo', url })).toEqual({ ok: false, failure: 'url' });
    }
  });

  it('acepta una ruta de programa válida y rechaza scripts', () => {
    expect(
      checkEntry({ alias: 'spotify', path: 'C:\\Program Files\\Spotify\\Spotify.exe' }),
    ).toEqual({
      ok: true,
      entry: {
        alias: 'spotify',
        target: { kind: 'app', path: 'C:\\Program Files\\Spotify\\Spotify.exe' },
      },
    });

    for (const path of ['C:\\scripts\\tarea.bat', 'Spotify.exe', '\\\\servidor\\x\\app.exe']) {
      expect(checkEntry({ alias: 'algo', path })).toEqual({ ok: false, failure: 'path' });
    }
  });
});

describe('toDestinationMap', () => {
  const learned: LexiconEntry[] = [
    { alias: 'spotify', target: { kind: 'app', path: 'C:\\Spotify\\Spotify.exe' } },
  ];

  it('suma lo aprendido a la semilla', () => {
    const map = toDestinationMap(learned, seed);

    expect(map['youtube']).toEqual(seed.youtube);
    expect(map['spotify']).toEqual(learned[0].target);
  });

  it('deja que lo aprendido corrija una semilla', () => {
    // Es la única forma de arreglar una semilla sin publicar una versión nueva.
    const override: LexiconEntry[] = [
      { alias: 'youtube', target: { kind: 'url', url: 'https://music.youtube.com/' } },
    ];

    expect(toDestinationMap(override, seed)['youtube']).toEqual({
      kind: 'url',
      url: 'https://music.youtube.com/',
    });
  });

  it('no muta la semilla', () => {
    toDestinationMap(learned, seed);
    expect(Object.keys(seed)).toEqual(['youtube', 'github']);
  });
});

describe('checkMove', () => {
  const base = {
    current: 'C:\\Users\\ana\\Documents\\Milo\\lexicon.json',
    target: 'D:\\Milo\\lexicon.json',
    targetExists: false,
    folderUsable: true,
  };

  it('deja mover cuando el destino está libre y la carpeta responde', () => {
    expect(checkMove(base)).toEqual({ ok: true });
  });

  it('no mueve un archivo sobre sí mismo', () => {
    expect(checkMove({ ...base, target: base.current })).toEqual({ ok: false, failure: 'same' });
  });

  it('no pisa un léxico que ya existe en el destino', () => {
    // Fusionar dos léxicos en silencio es cómo un alias se pisa sin que se vea.
    expect(checkMove({ ...base, targetExists: true })).toEqual({
      ok: false,
      failure: 'exists',
    });
  });

  it('no mueve a una carpeta que no responde', () => {
    // El caso real: el usuario guardó el léxico en un disco que ahora no está.
    expect(checkMove({ ...base, folderUsable: false })).toEqual({
      ok: false,
      failure: 'unreachable',
    });
  });
});
