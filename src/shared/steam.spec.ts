import { describe, expect, it } from 'vitest';

import { isSteamGame, steamGameOf, steamLibraryPaths, toSteamGames } from './steam';

/**
 * Los textos de abajo están copiados del equipo donde corre Milo: mismo
 * tabulador, mismos escapes y mismos nombres. Un fixture inventado probaría el
 * parser contra mi idea del formato, no contra el formato.
 */

const LIBRARY_FOLDERS = `"libraryfolders"
{
	"0"
	{
		"path"		"C:\\\\Program Files (x86)\\\\Steam"
		"label"		""
		"contentid"		"4755033907887090206"
		"apps"
		{
			"228980"		"217858042"
		}
	}
	"1"
	{
		"path"		"E:\\\\Juegos\\\\Steam"
		"label"		""
		"apps"
		{
			"813780"		"47097652790"
		}
	}
	"2"
	{
		"path"		"F:\\\\Juegos\\\\Steam"
		"label"		""
		"apps"
		{
			"10"		"318799907"
		}
	}
}`;

const LEGACY_LIBRARY_FOLDERS = `"LibraryFolders"
{
	"TimeNextStatsReport"		"1234567890"
	"ContentStatsID"		"-1234567890123456789"
	"1"		"D:\\\\SteamLibrary"
}`;

const manifest = (appid: number, name: string, flags = 4): string => `"AppState"
{
	"appid"		"${appid}"
	"universe"		"1"
	"name"		"${name}"
	"StateFlags"		"${flags}"
	"installdir"		"Algo"
}`;

describe('steamLibraryPaths', () => {
  it('saca las tres bibliotecas del formato actual', () => {
    expect(steamLibraryPaths(LIBRARY_FOLDERS)).toEqual([
      'C:\\Program Files (x86)\\Steam',
      'E:\\Juegos\\Steam',
      'F:\\Juegos\\Steam',
    ]);
  });

  it('saca las rutas del formato viejo, donde el número es el valor', () => {
    expect(steamLibraryPaths(LEGACY_LIBRARY_FOLDERS)).toEqual(['D:\\SteamLibrary']);
  });

  it('devuelve vacío si el archivo no es lo que dice ser', () => {
    expect(steamLibraryPaths('"otra cosa" { }')).toEqual([]);
    expect(steamLibraryPaths('no es vdf')).toEqual([]);
  });

  it('ignora un nodo que no tiene ruta', () => {
    // `apps` también cuelga del nodo de una biblioteca; leerlo como ruta daría
    // una biblioteca llamada «apps» y una lectura de disco por cada juego.
    const text = '"libraryfolders" { "0" { "path" "C:\\\\Steam" } "apps" { "10" "1" } }';

    expect(steamLibraryPaths(text)).toEqual(['C:\\Steam']);
  });
});

describe('steamGameOf', () => {
  it('lee el appid y el nombre del manifiesto', () => {
    expect(steamGameOf(manifest(813780, 'Age of Empires II: Definitive Edition'))).toEqual({
      appid: 813780,
      name: 'Age of Empires II: Definitive Edition',
    });
  });

  it('conserva el nombre tal como lo escribe Steam', () => {
    // Con «™» y dos puntos incluidos: el parecido se calcula después, y borrar
    // aquí lo que Steam escribió haría que el nombre guardado no fuera el real.
    expect(steamGameOf(manifest(1846380, 'Need for Speed™ Unbound'))?.name).toBe(
      'Need for Speed™ Unbound',
    );
  });

  it('devuelve null si falta el nombre o el appid', () => {
    expect(steamGameOf('"AppState" { "appid" "10" }')).toBeNull();
    expect(steamGameOf('"AppState" { "name" "Algo" }')).toBeNull();
  });

  it('devuelve null si el appid no es un número', () => {
    expect(steamGameOf(manifest(0, 'Cero'))).toBeNull();
  });
});

describe('isSteamGame', () => {
  it.each([
    [228980, 'Steamworks Common Redistributables'],
    [228990, 'Steam Linux Runtime'],
    [1493710, 'Proton Experimental'],
    [1, 'Steamworks SDK Redist'],
  ])('descarta %i «%s»', (appid, name) => {
    // No son juegos: sin este filtro, «abre proton» ofrecería una herramienta.
    expect(isSteamGame(appid, name)).toBe(false);
  });

  it.each([
    [10, 'Counter-Strike'],
    [70, 'Half-Life'],
    [813780, 'Age of Empires II: Definitive Edition'],
    [4474710, 'FINAL FANTASY RESONANCE DEMO'],
  ])('acepta %i «%s»', (appid, name) => {
    expect(isSteamGame(appid, name)).toBe(true);
  });
});

describe('toSteamGames', () => {
  it('junta los manifiestos y descarta las herramientas', () => {
    const games = toSteamGames([
      manifest(228980, 'Steamworks Common Redistributables'),
      manifest(10, 'Counter-Strike'),
      manifest(70, 'Half-Life', 68),
    ]);

    expect(games.map((game) => game.name)).toEqual(['Counter-Strike', 'Half-Life']);
  });

  it('descarta un juego desinstalado, que es el que solo tiene el bit 1', () => {
    // `StateFlags` sin el bit 4 (instalado) es un manifiesto que sobrevivió a la
    // desinstalación; ofrecerlo sería prometer algo que ya no está.
    expect(toSteamGames([manifest(10, 'Counter-Strike', 1)])).toEqual([]);
  });

  it('acepta un juego que pide actualización o solo tiene depósitos compartidos', () => {
    // Medido en este equipo: Nova Roma llega con 6 y Half-Life con 68, y los dos
    // abren. Exigir exactamente 4 dejaría fuera juegos jugables.
    const games = toSteamGames([manifest(2426530, 'Nova Roma', 6), manifest(70, 'Half-Life', 68)]);

    expect(games.map((game) => game.name)).toEqual(['Half-Life', 'Nova Roma']);
  });

  it('acepta el manifiesto que no trae StateFlags', () => {
    const text = '"AppState" { "appid" "10" "name" "Counter-Strike" }';

    expect(toSteamGames([text]).map((game) => game.appid)).toEqual([10]);
  });

  it('no repite un appid que aparece en dos bibliotecas', () => {
    // Pasa de verdad con Steamworks: está en dos bibliotecas a la vez.
    const games = toSteamGames([manifest(10, 'Counter-Strike'), manifest(10, 'Counter-Strike')]);

    expect(games).toHaveLength(1);
  });

  it('ordena por nombre, como el resto del índice', () => {
    const games = toSteamGames([
      manifest(70, 'Half-Life'),
      manifest(10, 'Counter-Strike'),
      manifest(813780, 'Age of Empires II'),
    ]);

    expect(games.map((game) => game.name)).toEqual([
      'Age of Empires II',
      'Counter-Strike',
      'Half-Life',
    ]);
  });

  it('se salta sin ruido un manifiesto ilegible', () => {
    // Un `.acf` a medio escribir por una actualización no puede dejar sin lista al
    // usuario: se ignora ese y siguen los demás.
    expect(toSteamGames(['basura', manifest(10, 'Counter-Strike')])).toHaveLength(1);
  });
});
