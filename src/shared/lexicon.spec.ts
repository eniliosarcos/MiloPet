import {
  ambiguousNames,
  applyEntry,
  canonicalOf,
  checkEntry,
  checkMove,
  parseStored,
  removeName,
  toDestinationMap,
  undoLearn,
  type LearnReceipt,
  type LexiconEntry,
} from './lexicon';

/**
 * La validación del léxico es la puerta por la que entra lo que Milo va a abrir
 * después. Se prueba sin disco y sin Electron: lo que se guarda es lo que se pudo
 * validar.
 */

const seed = {
  youtube: { kind: 'url' as const, url: 'https://youtube.com' },
  github: { kind: 'url' as const, url: 'https://github.com' },
};

const spotifyPath = 'C:\\Program Files\\Spotify\\Spotify.exe';

const spotify: LexiconEntry = {
  canonical: 'spotify',
  target: { kind: 'app', path: spotifyPath },
  aliases: [],
};

describe('checkEntry', () => {
  it('normaliza el alias con la misma regla que usa la gramática al buscar', () => {
    // Si guardara "el Banco" y la gramática buscara "banco", no se encontrarían.
    const check = checkEntry({ alias: '  El  Banco ', url: 'https://banco.example' });

    expect(check).toEqual({
      ok: true,
      entry: {
        canonical: 'banco',
        target: { kind: 'url', url: 'https://banco.example/' },
        aliases: [],
      },
    });
  });

  it('separa el alias del nombre canónico cuando el aprendizaje lo trae', () => {
    // Lo que dijo el STT y lo que el usuario quiso decir son dos cosas distintas.
    const check = checkEntry({ alias: 'stiim', canonical: 'Steam', path: spotifyPath });

    expect(check).toEqual({
      ok: true,
      entry: {
        canonical: 'steam',
        target: { kind: 'app', path: spotifyPath },
        aliases: ['stiim'],
      },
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
      entry: {
        canonical: 'mi banco',
        target: { kind: 'url', url: 'https://banco.example/' },
        aliases: [],
      },
    });
  });

  it('acepta un juego de Steam y guarda su appid', () => {
    // Es lo que permite que un juego aprendido no pregunte cada vez (D25): el
    // archivo gana un `kind` más y no hay migración que hacer.
    expect(checkEntry({ alias: 'contra', canonical: 'Counter-Strike', appid: 10 })).toEqual({
      ok: true,
      entry: {
        canonical: 'counter strike',
        target: { kind: 'steam', appid: 10 },
        aliases: ['contra'],
      },
    });
  });

  it('rechaza un appid que no es un entero positivo', () => {
    for (const appid of [0, -10, 1.5, Number.NaN]) {
      expect(checkEntry({ alias: 'x', appid })).toEqual({ ok: false, failure: 'appid' });
    }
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
    expect(checkEntry({ alias: 'spotify', path: spotifyPath })).toEqual({
      ok: true,
      entry: { canonical: 'spotify', target: { kind: 'app', path: spotifyPath }, aliases: [] },
    });

    for (const path of ['C:\\scripts\\tarea.bat', 'Spotify.exe', '\\\\servidor\\x\\app.exe']) {
      expect(checkEntry({ alias: 'algo', path })).toEqual({ ok: false, failure: 'path' });
    }
  });
});

describe('applyEntry', () => {
  it('crea la entrada cuando el destino no existía', () => {
    const applied = applyEntry([], spotify);

    expect(applied.ok).toBe(true);
    if (!applied.ok) return;

    expect(applied.entries).toEqual([spotify]);
    expect(applied.receipt).toEqual({
      alias: 'spotify',
      canonical: 'spotify',
      target: spotify.target,
      created: true,
    });
  });

  it('añade el alias a la entrada que ya apunta al mismo sitio', () => {
    // Es el caso «stiim» cuando «steam» ya está aprendido: una fila, dos nombres.
    const applied = applyEntry([spotify], {
      canonical: 'spotify',
      target: spotify.target,
      aliases: ['espotifai'],
    });

    expect(applied.ok).toBe(true);
    if (!applied.ok) return;

    expect(applied.entries).toHaveLength(1);
    expect(applied.entries[0].aliases).toEqual(['espotifai']);
    expect(applied.receipt).toMatchObject({ alias: 'espotifai', created: false });
  });

  it('no repite un alias ya guardado', () => {
    const applied = applyEntry([{ ...spotify, aliases: ['espotifai'] }], {
      canonical: 'spotify',
      target: spotify.target,
      aliases: ['espotifai'],
    });

    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    expect(applied.entries[0].aliases).toEqual(['espotifai']);
  });

  it('rechaza un nombre que ya es de otro programa', () => {
    // Un alias que significa dos cosas es una pregunta, no un dato: se rechaza y
    // quien llama decide (en el corte 2, con la lista de candidatos).
    const applied = applyEntry([spotify], {
      canonical: 'otra cosa',
      target: { kind: 'url', url: 'https://otra.example/' },
      aliases: ['spotify'],
    });

    expect(applied).toEqual({ ok: false, failure: 'conflict' });
  });
});

describe('undoLearn', () => {
  const created: LearnReceipt = {
    alias: 'spotify',
    canonical: 'spotify',
    target: spotify.target,
    created: true,
  };

  it('borra la entrada entera si nació con ese aprendizaje', () => {
    expect(undoLearn([spotify], created)).toEqual([]);
  });

  it('quita solo el alias si la entrada ya existía', () => {
    const entries = [{ ...spotify, aliases: ['stiim', 'espotifai'] }];
    const receipt: LearnReceipt = { ...created, alias: 'stiim', created: false };

    expect(undoLearn(entries, receipt)).toEqual([{ ...spotify, aliases: ['espotifai'] }]);
  });

  it('no toca una entrada del mismo nombre en otro destino', () => {
    const other: LexiconEntry = {
      canonical: 'spotify',
      target: { kind: 'app', path: 'C:\\Otra\\Spotify.exe' },
      aliases: [],
    };

    expect(undoLearn([spotify, other], created)).toEqual([other]);
  });
});

describe('removeName', () => {
  it('quitar el canónico se lleva la entrada y sus alias', () => {
    const entries = [{ ...spotify, aliases: ['stiim'] }];
    expect(removeName(entries, 'spotify')).toEqual([]);
  });

  it('quitar un alias deja el programa en pie', () => {
    const entries = [{ ...spotify, aliases: ['stiim', 'espotifai'] }];
    expect(removeName(entries, 'stiim')).toEqual([{ ...spotify, aliases: ['espotifai'] }]);
  });
});

describe('canonicalOf', () => {
  it('resuelve tanto el canónico como sus alias al mismo nombre', () => {
    const entries = [{ ...spotify, aliases: ['stiim'] }];

    expect(canonicalOf('spotify', entries)).toBe('spotify');
    expect(canonicalOf('stiim', entries)).toBe('spotify');
    expect(canonicalOf('otra', entries)).toBeUndefined();
  });
});

describe('toDestinationMap', () => {
  const learned: LexiconEntry[] = [{ ...spotify, aliases: ['stiim'] }];

  it('suma lo aprendido a la semilla', () => {
    const map = toDestinationMap(learned, seed);

    expect(map['youtube']).toEqual(seed.youtube);
    expect(map['spotify']).toEqual(learned[0].target);
  });

  it('los alias llevan al mismo destino que su canónico', () => {
    expect(toDestinationMap(learned, seed)['stiim']).toEqual(learned[0].target);
  });

  it('deja que lo aprendido corrija una semilla', () => {
    // Es la única forma de arreglar una semilla sin publicar una versión nueva.
    const override: LexiconEntry[] = [
      {
        canonical: 'youtube',
        target: { kind: 'url', url: 'https://music.youtube.com/' },
        aliases: [],
      },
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

  it('no resuelve un nombre que dos entradas se disputan', () => {
    // El archivo se edita a mano: «warcraft» puede acabar en dos programas. Elegir
    // la última entrada sería decidir por el usuario, y eso es una pregunta.
    const disputed: LexiconEntry[] = [
      { canonical: 'world of warcraft', target: { kind: 'app', path: 'A' }, aliases: ['warcraft'] },
      {
        canonical: 'world of warcraft classic',
        target: { kind: 'app', path: 'B' },
        aliases: ['warcraft'],
      },
    ];

    const map = toDestinationMap(disputed, seed);

    expect(map['warcraft']).toBeUndefined();
    // Lo que no se disputa sigue resolviendo.
    expect(map['world of warcraft']).toEqual({ kind: 'app', path: 'A' });
  });

  it('dos entradas que apuntan al mismo destino no se disputan nada', () => {
    const sameTargetEntries: LexiconEntry[] = [
      { canonical: 'steam', target: { kind: 'app', path: 'A' }, aliases: ['stin'] },
      { canonical: 'valve', target: { kind: 'app', path: 'A' }, aliases: ['stin'] },
    ];

    expect(toDestinationMap(sameTargetEntries, seed)['stin']).toEqual({ kind: 'app', path: 'A' });
  });
});

describe('ambiguousNames', () => {
  it('señala solo los nombres con dueños distintos', () => {
    const entries: LexiconEntry[] = [
      { canonical: 'steam', target: { kind: 'app', path: 'A' }, aliases: ['stin'] },
      { canonical: 'valve', target: { kind: 'app', path: 'A' }, aliases: ['stin'] },
      { canonical: 'discord', target: { kind: 'app', path: 'B' }, aliases: ['warcraft'] },
      { canonical: 'wow', target: { kind: 'app', path: 'C' }, aliases: ['warcraft'] },
    ];

    expect([...ambiguousNames(entries)]).toEqual(['warcraft']);
  });
});

describe('parseStored', () => {
  it('lee el formato v2 tal cual', () => {
    expect(
      parseStored([{ canonical: 'steam', target: spotify.target, aliases: ['stiim'] }]),
    ).toEqual([{ canonical: 'steam', target: spotify.target, aliases: ['stiim'] }]);
  });

  it('lee una entrada de Steam escrita por esta versión', () => {
    // El formato no cambia de número por un `kind` más: la entrada se lee igual.
    const entries = [
      { canonical: 'counter-strike', target: { kind: 'steam', appid: 10 }, aliases: [] },
    ];

    expect(parseStored(entries)).toEqual(entries);
  });

  it('ignora una entrada de Steam con un appid que no sirve', () => {
    // Un archivo editado a mano puede traer cualquier cosa: se descarta la entrada
    // y no se inventa un destino.
    expect(
      parseStored([{ canonical: 'x', target: { kind: 'steam', appid: 0 }, aliases: [] }]),
    ).toEqual([]);
  });

  it('convierte v1 sin perder nombres y fusiona los que van al mismo sitio', () => {
    // Dos filas viejas del mismo programa pasan a ser una entrada con su alias.
    const legacy = [
      { alias: 'spotify', target: spotify.target },
      { alias: 'espotifai', target: spotify.target },
      { alias: 'youtube', target: { kind: 'url', url: 'https://youtube.com' } },
    ];

    expect(parseStored(legacy)).toEqual([
      { canonical: 'spotify', target: spotify.target, aliases: ['espotifai'] },
      { canonical: 'youtube', target: { kind: 'url', url: 'https://youtube.com' }, aliases: [] },
    ]);
  });

  it('ignora lo que un archivo editado a mano haya dejado roto', () => {
    const roto = [null, 42, { alias: 'x' }, { canonical: 'y', target: { kind: 'url' } }];
    expect(parseStored(roto)).toEqual([]);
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
