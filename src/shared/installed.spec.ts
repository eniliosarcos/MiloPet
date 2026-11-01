import { describe, expect, it } from 'vitest';

import {
  isNoiseShortcut,
  rankInstalled,
  toInstalledApps,
  toInstalledIndex,
  type Shortcut,
} from './installed';
import type { SteamGame } from './steam';

/** Un acceso directo con una ruta inventada: aquí solo importa el nombre. */
const link = (name: string, path = `C:\\Milo\\${name}.lnk`): Shortcut => ({ name, path });

describe('isNoiseShortcut', () => {
  it.each([
    'Uninstall Node.js',
    'Desinstalar qBittorrent',
    'Readme',
    'Website',
    'Licencia de uso',
    'Changelog',
    'Ayuda',
  ])('esconde «%s»', (name) => {
    expect(isNoiseShortcut(name)).toBe(true);
  });

  it.each(['Steam', 'Counter-Strike', 'World of Warcraft', 'Visual Studio Code'])(
    'deja pasar «%s»',
    (name) => {
      // Nombres reales del menú Inicio de un equipo de desarrollo: un filtro que
      // se los coma dejaría el índice sin nada que ofrecer.
      expect(isNoiseShortcut(name)).toBe(false);
    },
  );
});

describe('toInstalledApps', () => {
  it('quita el ruido del menú Inicio', () => {
    const apps = toInstalledApps([
      link('Steam'),
      link('Uninstall Node.js'),
      link('Readme'),
      link('Counter-Strike'),
    ]);

    expect(apps.map((app) => app.name)).toEqual(['Counter-Strike', 'Steam']);
  });

  it('deduplica por nombre normalizado y gana el primero (el del usuario)', () => {
    const user = link('Firefox', 'C:\\Users\\yo\\Start Menu\\Firefox.lnk');
    const machine = link('firefox', 'C:\\ProgramData\\Start Menu\\Firefox.lnk');

    const apps = toInstalledApps([user, machine]);

    // Un solo Firefox, y el que se queda es el primero que llegó, que es el del
    // usuario: la carpeta del sistema se lee después a propósito.
    expect(apps).toHaveLength(1);
    expect(apps[0].launch).toEqual({ kind: 'app', path: user.path });
  });

  it('trata como el mismo programa un nombre con guion y con espacio', () => {
    const apps = toInstalledApps([link('Counter-Strike'), link('counter strike')]);

    expect(apps).toHaveLength(1);
  });

  it('ordena alfabéticamente por el nombre normalizado', () => {
    const apps = toInstalledApps([link('World of Warcraft'), link('Antigravity'), link('Discord')]);

    expect(apps.map((app) => app.name)).toEqual(['Antigravity', 'Discord', 'World of Warcraft']);
  });

  it('ignora accesos con nombre vacío', () => {
    expect(toInstalledApps([link('   '), link('Steam')])).toHaveLength(1);
  });
});

describe('toInstalledIndex', () => {
  const game = (appid: number, name: string): SteamGame => ({ appid, name });

  it('junta accesos y juegos en una sola lista, alfabética', () => {
    const apps = toInstalledIndex(
      [link('Discord')],
      [game(70, 'Half-Life'), game(10, 'Counter-Strike')],
    );

    expect(apps.map((app) => app.name)).toEqual(['Counter-Strike', 'Discord', 'Half-Life']);
  });

  it('marca el juego como destino de Steam, no como ruta', () => {
    const [only] = toInstalledIndex([], [game(813780, 'Age of Empires II')]);

    expect(only.launch).toEqual({ kind: 'steam', appid: 813780 });
  });

  it('deja ganar al acceso directo cuando se llaman igual', () => {
    // Pasa de verdad: «Counter-Strike» está en el menú Inicio y además es un
    // juego de Steam. El acceso abre sin depender de Steam, así que se queda él.
    const apps = toInstalledIndex([link('Counter-Strike')], [game(10, 'Counter-Strike')]);

    expect(apps).toHaveLength(1);
    expect(apps[0].launch.kind).toBe('app');
  });

  it('no repite un juego aunque el índice lo traiga dos veces', () => {
    const apps = toInstalledIndex([], [game(10, 'Counter-Strike'), game(10, 'counter strike')]);

    expect(apps).toHaveLength(1);
  });

  it('encuentra un juego cuyo nombre lleva número romano', () => {
    // Steam escribe «Age of Empires II» y nadie dicta «dos» como «ii»: sin la
    // equivalencia de números, media biblioteca no se puede pedir por voz.
    const apps = toInstalledIndex([], [game(813780, 'Age of Empires II: Definitive Edition')]);

    expect(rankInstalled('age of empires 2', apps).map((app) => app.name)).toEqual([
      'Age of Empires II: Definitive Edition',
    ]);
  });
});

describe('rankInstalled', () => {
  /**
   * Los tres «World of Warcraft» de este equipo: es el caso que el usuario
   * describió para el corte 2, y el que decide el orden de la lista.
   */
  const apps = toInstalledApps([
    link('World of Warcraft'),
    link('World of Warcraft Classic'),
    link('World of Warcraft Public Test'),
    link('Discord'),
  ]);

  it('pone primero el exacto y luego los que empiezan por lo dictado, alfabético', () => {
    const ranked = rankInstalled('world of warcraft', apps);

    expect(ranked.map((app) => app.name)).toEqual([
      'World of Warcraft',
      'World of Warcraft Classic',
      'World of Warcraft Public Test',
    ]);
  });

  it('prefiere el nombre que empieza por lo dictado sobre el que se le parece', () => {
    // «counter» no está a tres ediciones de «Counter-Strike»: sin la regla del
    // prefijo, dictar el nombre corto no ofrecería el juego.
    const ranked = rankInstalled('counter', toInstalledApps([link('Counter-Strike')]));

    expect(ranked.map((app) => app.name)).toEqual(['Counter-Strike']);
  });

  it('no ofrece nada cuando nada se parece', () => {
    expect(rankInstalled('spotify', toInstalledApps([link('Steam'), link('Discord')]))).toEqual([]);
  });

  it('ordena por parecido antes que por alfabeto', () => {
    const ranked = rankInstalled(
      'steam',
      toInstalledApps([link('Stian'), link('Steem'), link('Stean'), link('Steam')]),
    );

    // El exacto manda; los que están a una letra quedan alfabéticos entre sí.
    expect(ranked.map((app) => app.name)).toEqual(['Steam', 'Stean', 'Steem', 'Stian']);
  });

  it('encuentra una palabra que está dentro del nombre', () => {
    // Lo dictado puede ser solo una parte: «warcraft» está dentro de los tres.
    const ranked = rankInstalled('warcraft', apps);

    expect(ranked.map((app) => app.name)).toEqual([
      'World of Warcraft',
      'World of Warcraft Classic',
      'World of Warcraft Public Test',
    ]);
  });

  it('no ofrece medio menú por una palabra de dos letras', () => {
    expect(rankInstalled('of', apps)).toEqual([]);
  });
});
