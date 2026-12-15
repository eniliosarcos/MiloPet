import { isAllowedAppPath, normalizeUrl, parseAction } from './actions';

/**
 * El catálogo es la frontera de seguridad: aquí no se prueba "abrir cosas", se
 * prueba que lo que no debe abrirse **no pase**. Por eso casi todos los casos
 * son rechazos.
 */

describe('parseAction', () => {
  it('rechaza todo lo que no sea un objeto con `kind`', () => {
    for (const value of [null, undefined, 'openUrl', 42, true, [], ['openUrl']]) {
      expect(parseAction(value)).toEqual({ ok: false, rejection: 'kind' });
    }
  });

  it('rechaza un `kind` fuera del catálogo, aunque suene parecido', () => {
    for (const kind of ['openFile', 'run', 'shell', 'openurl', 'OPEN_URL', undefined]) {
      expect(parseAction({ kind })).toEqual({ ok: false, rejection: 'kind' });
    }
  });

  it('acepta `openUrl` y devuelve la URL canónica', () => {
    expect(parseAction({ kind: 'openUrl', url: 'HTTPS://YouTube.com' })).toEqual({
      ok: true,
      action: { kind: 'openUrl', url: 'https://youtube.com/' },
    });
  });

  it('no deja pasar campos de más: la acción que sale es la del catálogo', () => {
    const parsed = parseAction({ kind: 'openUrl', url: 'https://a.dev', args: 'rm -rf /' });

    expect(parsed).toEqual({ ok: true, action: { kind: 'openUrl', url: 'https://a.dev/' } });
  });

  it('rechaza `openUrl` si la url no es una cadena', () => {
    for (const url of [null, 42, { href: 'https://a.dev' }, ['https://a.dev']]) {
      expect(parseAction({ kind: 'openUrl', url })).toEqual({ ok: false, rejection: 'url' });
    }
  });

  it('rechaza los esquemas que no son web', () => {
    const urls = [
      'file:///C:/Windows/System32/calc.exe',
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'mailto:alguien@example.com',
      'ms-settings:privacy',
      'spotify:track:4uLU6hMCjMI75M1A2tKUQC',
    ];

    for (const url of urls) {
      expect(parseAction({ kind: 'openUrl', url })).toEqual({ ok: false, rejection: 'url' });
    }
  });

  it('rechaza una URL sin esquema o sin host', () => {
    for (const url of ['youtube.com', '//example.com', 'https://', '   ', '']) {
      expect(parseAction({ kind: 'openUrl', url })).toEqual({ ok: false, rejection: 'url' });
    }
  });

  it('rechaza un enlace con credenciales incrustadas', () => {
    // `https://banco.com@malicioso.dev` se lee como el banco y apunta a otro sitio.
    expect(parseAction({ kind: 'openUrl', url: 'https://banco.com@malicioso.dev' })).toEqual({
      ok: false,
      rejection: 'url',
    });
    expect(parseAction({ kind: 'openUrl', url: 'https://user:pass@a.dev' })).toEqual({
      ok: false,
      rejection: 'url',
    });
  });

  it('acepta una URL de desarrollo en localhost', () => {
    expect(parseAction({ kind: 'openUrl', url: 'http://localhost:4200' })).toEqual({
      ok: true,
      action: { kind: 'openUrl', url: 'http://localhost:4200/' },
    });
  });

  it('acepta `openApp` con un ejecutable o un acceso directo', () => {
    for (const path of [
      'C:\\Program Files\\Spotify\\Spotify.exe',
      'C:/Users/Enilio/AppData/Roaming/Spotify/Spotify.lnk',
      'z:\\portables\\notepad.EXE',
    ]) {
      expect(parseAction({ kind: 'openApp', path })).toEqual({
        ok: true,
        action: { kind: 'openApp', path },
      });
    }
  });

  it('rechaza scripts e instaladores: Milo abre programas, no ejecuta comandos', () => {
    for (const path of [
      'C:\\scripts\\tarea.bat',
      'C:\\scripts\\tarea.cmd',
      'C:\\scripts\\tarea.ps1',
      'C:\\instaladores\\setup.msi',
      'C:\\Windows\\System32\\cmd.exe ',
    ]) {
      expect(parseAction({ kind: 'openApp', path })).toEqual({ ok: false, rejection: 'app' });
    }
  });

  it('rechaza rutas relativas, UNC y nombres sin extensión', () => {
    for (const path of [
      'Spotify.exe',
      '.\\Spotify.exe',
      '..\\Spotify.exe',
      '\\\\servidor\\recurso\\Spotify.exe',
      'C:\\Program Files\\Spotify',
      'C:\\Program Files\\Spotify\\',
      'C:\\Program Files\\a.b\\app',
      'C:\\Program Files\\Spotify\\Spotify" .exe',
    ]) {
      expect(parseAction({ kind: 'openApp', path })).toEqual({ ok: false, rejection: 'app' });
    }
  });

  it('rechaza `moveMilo` con una pantalla que no es un entero positivo', () => {
    for (const screen of [0, -1, 1.5, '2', null, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(parseAction({ kind: 'moveMilo', screen })).toEqual({ ok: false, rejection: 'screen' });
    }
  });

  it('acepta `moveMilo` desde la pantalla 1', () => {
    expect(parseAction({ kind: 'moveMilo', screen: 2 })).toEqual({
      ok: true,
      action: { kind: 'moveMilo', screen: 2 },
    });
  });

  it('acepta `openSteamGame` con un appid entero positivo', () => {
    expect(parseAction({ kind: 'openSteamGame', appid: 813780 })).toEqual({
      ok: true,
      action: { kind: 'openSteamGame', appid: 813780 },
    });
  });

  it('rechaza un appid que no es un entero positivo', () => {
    // La acción viaja por IPC y no es de fiar: aquí se cierra la puerta, no en el
    // ejecutor. `3.5`, `"10"` o `0` no son juegos de Steam.
    for (const appid of [
      0,
      -10,
      1.5,
      '10',
      null,
      undefined,
      Number.NaN,
      Number.POSITIVE_INFINITY,
    ]) {
      expect(parseAction({ kind: 'openSteamGame', appid })).toEqual({
        ok: false,
        rejection: 'appid',
      });
    }
  });

  it('rechaza un appid fuera del rango de un entero de 32 bits', () => {
    expect(parseAction({ kind: 'openSteamGame', appid: 2_147_483_648 })).toEqual({
      ok: false,
      rejection: 'appid',
    });
  });
});

describe('parseAction con reproducción', () => {
  it('acepta un control de medios con índice y comando del catálogo', () => {
    expect(parseAction({ kind: 'mediaControl', session: 0, command: 'pause' })).toEqual({
      ok: true,
      action: { kind: 'mediaControl', session: 0, command: 'pause' },
    });
  });

  it('rechaza un comando que no está en el catálogo', () => {
    for (const command of ['stop', 'PAUSE', 'toggle', '', null, 42]) {
      expect(parseAction({ kind: 'mediaControl', session: 0, command })).toEqual({
        ok: false,
        rejection: 'media',
      });
    }
  });

  it('rechaza una sesión que no es un índice', () => {
    for (const session of [-1, 1.5, '0', null, undefined]) {
      expect(parseAction({ kind: 'mediaControl', session, command: 'next' })).toEqual({
        ok: false,
        rejection: 'media',
      });
    }
  });
});

describe('parseAction con apagado', () => {
  it('acepta programar y cancelar el apagado; sin minutos, es uno', () => {
    expect(parseAction({ kind: 'powerOff' })).toEqual({
      ok: true,
      action: { kind: 'powerOff', minutes: 1 },
    });
    expect(parseAction({ kind: 'powerOff', minutes: 10 })).toEqual({
      ok: true,
      action: { kind: 'powerOff', minutes: 10 },
    });
    expect(parseAction({ kind: 'powerOff', minutes: 1440 })).toEqual({
      ok: true,
      action: { kind: 'powerOff', minutes: 1440 },
    });
    expect(parseAction({ kind: 'cancelPowerOff' })).toEqual({
      ok: true,
      action: { kind: 'cancelPowerOff' },
    });
  });

  it('rechaza un retardo fuera de un minuto a 24 horas', () => {
    // Nunca un apagado instantáneo (`0`), ni cuenta atrás de días, ni un número
    // que no es entero: se rechaza en la puerta y no se "arregla" por el camino.
    for (const minutes of [0, -5, 1.5, '10', null, Number.NaN, 1441]) {
      expect(parseAction({ kind: 'powerOff', minutes })).toEqual({
        ok: false,
        rejection: 'power',
      });
    }
  });

  it('ignora campos de más y descarta un nombre en mayúsculas', () => {
    expect(parseAction({ kind: 'powerOff', minutes: 5, force: true, args: ['/f'] })).toEqual({
      ok: true,
      action: { kind: 'powerOff', minutes: 5 },
    });
    expect(parseAction({ kind: 'PowerOff' })).toEqual({ ok: false, rejection: 'kind' });
  });
});

describe('normalizeUrl', () => {
  it('quita espacios de los extremos, como los que deja un dictado', () => {
    expect(normalizeUrl('  https://a.dev  ')).toBe('https://a.dev/');
  });

  it('rechaza una URL desmesurada', () => {
    expect(normalizeUrl(`https://a.dev/${'x'.repeat(2048)}`)).toBeNull();
  });
});

describe('isAllowedAppPath', () => {
  it('exige una ruta absoluta con extensión permitida', () => {
    expect(isAllowedAppPath('C:\\Program Files\\Spotify\\Spotify.exe')).toBe(true);
    expect(isAllowedAppPath('C:\\Program Files\\Spotify\\Spotify')).toBe(false);
    expect(isAllowedAppPath('')).toBe(false);
  });
});
