import { mediaAppName, mediaLabel, parseMediaSessions } from './media';

/**
 * La lectura es defensiva por la misma razón que `parseWindows`: lo que llega del
 * guion no es de fiar. Un `ConvertTo-Json` a medias, un campo cambiado de tipo o
 * una sesión sin app no pueden convertirse en algo que Milo toque.
 */

describe('parseMediaSessions', () => {
  it('lee una sesión completa', () => {
    const raw = JSON.stringify([
      {
        appId: 'Spotify.exe',
        appName: 'Spotify',
        title: 'Timber',
        artist: 'Pitbull',
        album: 'Global Warming',
        status: 'Playing',
        canPlay: false,
        canPause: true,
        canNext: true,
        canPrevious: true,
      },
    ]);

    expect(parseMediaSessions(raw)).toEqual([
      {
        appId: 'Spotify.exe',
        appName: 'Spotify',
        title: 'Timber',
        artist: 'Pitbull',
        album: 'Global Warming',
        status: 'playing',
        canPlay: false,
        canPause: true,
        canNext: true,
        canPrevious: true,
      },
    ]);
  });

  it('acepta el objeto suelto: ConvertTo-Json desenvuelve los arrays de uno', () => {
    const raw = JSON.stringify({ appId: 'Spotify.exe', title: 'Timber', status: 'Paused' });

    const [session] = parseMediaSessions(raw);

    expect(session?.title).toBe('Timber');
    expect(session?.status).toBe('paused');
  });

  it('devuelve una lista vacía con basura o con algo que no es JSON', () => {
    for (const raw of ['', 'no es json', 'null', '42', '"texto"']) {
      expect(parseMediaSessions(raw)).toEqual([]);
    }
  });

  it('descarta lo que no tiene app y conserva una sesión sin título', () => {
    const raw = JSON.stringify([
      { title: 'Sin app' },
      { appId: '', title: 'App vacía' },
      { appId: 'Spotify.exe' },
      null,
      'texto',
    ]);

    // Sin título se sigue pudiendo pausar: la sesión vale, solo que no se puede
    // nombrar por la canción.
    expect(parseMediaSessions(raw)).toEqual([
      {
        appId: 'Spotify.exe',
        appName: '',
        title: '',
        artist: '',
        album: '',
        status: 'unknown',
        canPlay: false,
        canPause: false,
        canNext: false,
        canPrevious: false,
      },
    ]);
  });

  it('deja vacíos los textos que falten en vez de inventarlos', () => {
    const [session] = parseMediaSessions(JSON.stringify({ appId: 'Spotify.exe', title: 'Timber' }));

    expect(session?.artist).toBe('');
    expect(session?.album).toBe('');
  });

  it('traduce el estado y deja `unknown` lo que no conoce', () => {
    const raw = JSON.stringify([
      { appId: 'a', status: 'Playing' },
      { appId: 'b', status: 'Paused' },
      { appId: 'c', status: 'Stopped' },
      { appId: 'd', status: 'Closed' },
      { appId: 'e', status: 'Opening' },
      { appId: 'f', status: 'Changing' },
      { appId: 'g', status: 'lo que sea' },
      { appId: 'h' },
    ]);

    expect(parseMediaSessions(raw).map((session) => session.status)).toEqual([
      'playing',
      'paused',
      'stopped',
      'closed',
      'unknown',
      'unknown',
      'unknown',
      'unknown',
    ]);
  });

  it('solo da por bueno un booleano de verdad', () => {
    const [session] = parseMediaSessions(
      JSON.stringify({
        appId: 'Spotify.exe',
        canPlay: 'true',
        canPause: 1,
        canNext: true,
      }),
    );

    expect(session?.canPlay).toBe(false);
    expect(session?.canPause).toBe(false);
    expect(session?.canNext).toBe(true);
    expect(session?.canPrevious).toBe(false);
  });
});

describe('mediaAppName', () => {
  it('recorta la extensión de un ejecutable', () => {
    expect(mediaAppName('Spotify.exe')).toBe('Spotify');
    expect(mediaAppName('chrome.exe')).toBe('chrome');
  });

  it('lee el nombre de una app empaquetada', () => {
    expect(mediaAppName('SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify')).toBe('Spotify');
  });

  it('no inventa un nombre para un identificador opaco', () => {
    expect(mediaAppName('308046B0AF4A39CB')).toBeUndefined();
  });
});

describe('mediaLabel', () => {
  it('nombra la canción con su artista y el programa', () => {
    const label = mediaLabel({
      appId: 'Spotify.exe',
      appName: 'Spotify',
      title: 'Timber',
      artist: 'Pitbull',
      album: 'Global Warming',
      status: 'playing',
      canPlay: false,
      canPause: true,
      canNext: true,
      canPrevious: true,
    });

    expect(label).toBe('Timber — Pitbull (Spotify)');
  });

  it('usa el nombre que resolvió el main aunque el appId sea opaco', () => {
    // Firefox publica un hash; sin el nombre resuelto, la fila no diría qué es.
    const label = mediaLabel({
      appId: '308046B0AF4A39CB',
      appName: 'Firefox',
      title: '(1) WhatsApp',
      artist: '',
      album: '',
      status: 'paused',
      canPlay: true,
      canPause: false,
      canNext: false,
      canPrevious: false,
    });

    expect(label).toBe('(1) WhatsApp (Firefox)');
  });

  it('cae al título y luego al nombre de la app', () => {
    const base = {
      appName: '',
      album: '',
      status: 'playing' as const,
      canPlay: false,
      canPause: true,
      canNext: false,
      canPrevious: false,
    };

    expect(mediaLabel({ ...base, appId: 'Spotify.exe', title: 'Timber', artist: '' })).toBe(
      'Timber (Spotify)',
    );
    expect(mediaLabel({ ...base, appId: 'Spotify.exe', title: '', artist: '' })).toBe('Spotify');
  });
});
