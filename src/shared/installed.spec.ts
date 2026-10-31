import { describe, expect, it } from 'vitest';

import { isNoiseShortcut, toInstalledApps, type Shortcut } from './installed';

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
    expect(apps[0].path).toBe(user.path);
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
