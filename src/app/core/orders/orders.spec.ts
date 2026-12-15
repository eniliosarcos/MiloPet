import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';

import type { MiloAction } from '../../../shared/actions';
import type { WindowSnapshot } from '../../../shared/accessibility';
import type { MediaSessionSnapshot } from '../../../shared/media';
import type { ActionResult, MiloBridge } from '../../../shared/ipc';
import type { LexiconEntry } from '../../../shared/lexicon';
import { MILO } from '../milo/milo-bridge';
import { Orders } from './orders';

/** Deja correr las microtareas del constructor (léxico e índice). */
async function flush(): Promise<void> {
  for (let tick = 0; tick < 6; tick += 1) await Promise.resolve();
}

/**
 * Puente mínimo para probar `Orders` sin ventana.
 *
 * Solo se implementan los métodos que `Orders` usa: el resto del puente son
 * canales de la ventana (atajo, arrastre, ajustes) que aquí no existen. Copiarlo
 * entero sería duplicar cien líneas para no usarlas.
 */
function bridgeWith(executed: MiloAction[]): MiloBridge {
  return {
    async getLexicon() {
      return [
        {
          canonical: 'world of warcraft public test',
          target: { kind: 'app', path: 'C:\\Viejo\\World of Warcraft.lnk' },
          aliases: [],
        },
      ];
    },
    async getInstalledApps() {
      return [];
    },
    async addLexiconEntry() {
      return { ok: false, failure: 'conflict' };
    },
    async execute(action: MiloAction) {
      executed.push(action);
      return { ok: true };
    },
    onLexiconChanged() {
      return () => undefined;
    },
  } as unknown as MiloBridge;
}

describe('Orders.run con el léxico en camino', () => {
  it('espera la primera lectura del léxico antes de decidir', async () => {
    const executed: MiloAction[] = [];
    let deliver!: (entries: LexiconEntry[]) => void;

    const bridge = {
      ...bridgeWith(executed),
      // El léxico llega tarde, como en un arranque real: la promesa está en el
      // aire cuando el usuario ya está hablando.
      getLexicon: () =>
        new Promise<LexiconEntry[]>((resolve) => {
          deliver = resolve;
        }),
    } as unknown as MiloBridge;

    TestBed.configureTestingModule({ providers: [{ provide: MILO, useValue: bridge }] });
    const orders = TestBed.inject(Orders);

    const pending = orders.run('abre world of warcraft public test');

    deliver([
      {
        canonical: 'world of warcraft public test',
        target: { kind: 'app', path: 'C:\\Viejo\\World of Warcraft.lnk' },
        aliases: [],
      },
    ]);

    // Sin la espera, esta orden se decidía con el mapa vacío: preguntaba por un
    // programa que ya estaba guardado (log real del 2026-11-01 19:48).
    const report = await pending;

    expect(report.state).toBe('done');
    expect(executed).toEqual([{ kind: 'openApp', path: 'C:\\Viejo\\World of Warcraft.lnk' }]);
  });
});

describe('Orders.run con el léxico en disco más nuevo', () => {
  it('relee antes de preguntar cuando la copia en memoria no tiene la entrada', async () => {
    const executed: MiloAction[] = [];
    let reads = 0;

    const bridge = {
      ...bridgeWith(executed),
      // La lectura del arranque llega sin la entrada; la de disco ya la tiene.
      // Es el caso real: el renderer con cinco entradas y el archivo con seis.
      async getLexicon() {
        reads += 1;

        return reads === 1
          ? []
          : [
              {
                canonical: 'aion 2',
                target: { kind: 'steam' as const, appid: 3393110 },
                aliases: ['ion 2'],
              },
            ];
      },
    } as unknown as MiloBridge;

    TestBed.configureTestingModule({ providers: [{ provide: MILO, useValue: bridge }] });
    const orders = TestBed.inject(Orders);

    const report = await orders.run('abre ion 2');

    // Sin la relectura, esto preguntaba «¿Lo abro?» por algo que ya estaba
    // guardado (log real del 2026-11-01 20:05, `entries: 5`).
    expect(report.state).toBe('done');
    expect(executed).toEqual([{ kind: 'openSteamGame', appid: 3393110 }]);
  });
});

describe('Orders.confirm', () => {
  it('abre lo elegido y avisa cuando el nombre ya es de otro programa', async () => {
    const executed: MiloAction[] = [];
    TestBed.configureTestingModule({
      providers: [{ provide: MILO, useValue: bridgeWith(executed) }],
    });

    const orders = TestBed.inject(Orders);
    await flush();

    // El guardado dirá `conflict`: el canónico ya pertenece a la entrada que
    // apunta al otro programa. D25c: no se pisa en silencio y se dice.
    const report = await orders.confirm({
      label: 'World of Warcraft Public Test',
      action: { kind: 'openApp', path: 'F:\\Juegos\\World of Warcraft.lnk' },
      learn: {
        alias: 'world of warcraft',
        canonical: 'world of warcraft public test',
        target: { kind: 'app', path: 'F:\\Juegos\\World of Warcraft.lnk' },
      },
    });

    expect(executed).toEqual([{ kind: 'openApp', path: 'F:\\Juegos\\World of Warcraft.lnk' }]);
    expect(report.state).toBe('done');
    expect(report.message).toContain('No lo guardé');
    // Sin recibo no hay nada que deshacer, y la próxima vez vuelve a preguntar.
    expect(report.learned).toBeUndefined();
  });
});

describe('Orders.run al cerrar', () => {
  const chromeWindow = (title: string, tabs: readonly string[] = []): WindowSnapshot => ({
    title,
    processId: 14480,
    className: 'Chrome_WidgetWin_1',
    tabs,
  });

  function bridgeWithWindows(
    executed: MiloAction[],
    windows: readonly WindowSnapshot[],
    reply: ActionResult = { ok: true },
  ): MiloBridge {
    return {
      ...bridgeWith(executed),
      async listWindows() {
        return windows;
      },
      async execute(action: MiloAction) {
        executed.push(action);
        return reply;
      },
    } as unknown as MiloBridge;
  }

  function testbed(bridge: MiloBridge): void {
    TestBed.configureTestingModule({ providers: [{ provide: MILO, useValue: bridge }] });
  }

  it('cierra la pestaña cuando una sola encaja', async () => {
    const executed: MiloAction[] = [];
    testbed(
      bridgeWithWindows(executed, [
        chromeWindow('Tablero - JIRA - Google Chrome', ['Figma', 'Tablero - JIRA', 'Bitbucket']),
      ]),
    );

    const report = await TestBed.inject(Orders).run('cierra la pestaña de jira');

    // La pestaña, no la ventana: se baja al nivel más fino que encaja.
    expect(executed).toEqual([{ kind: 'closeElement', window: 0, tab: 1 }]);
    expect(report.state).toBe('done');
    expect(report.message).toBe('Cerrado.');
  });

  it('pregunta cuál cerrar cuando varias ventanas coinciden', async () => {
    const executed: MiloAction[] = [];
    testbed(
      bridgeWithWindows(executed, [
        chromeWindow('Discord - Google Chrome', ['Discord']),
        chromeWindow('#las-que-rinden - Google Chrome'),
        chromeWindow('Spotify Free - Google Chrome'),
      ]),
    );

    const report = await TestBed.inject(Orders).run('cierra chrome');

    // Cerrar todas de un golpe sería el daño que el plural explícito evita…
    // salvo que se pida: por eso la lista ofrece «Todas las 3» como fila aparte.
    expect(executed).toHaveLength(0);
    expect(report.state).toBe('asking');
    expect(report.message).toBe('Tengo 3 abiertas. ¿Cuál cierro?');
    expect(report.options?.map((option) => option.label)).toEqual([
      'Discord - Google Chrome',
      '#las-que-rinden - Google Chrome',
      'Spotify Free - Google Chrome',
      'Todas las 3',
    ]);
    expect(report.options?.[3]?.action).toEqual({
      kind: 'closeElements',
      elements: [{ window: 0 }, { window: 1 }, { window: 2 }],
    });
  });

  it('no dice «cerrado» cuando la app está pidiendo confirmación', async () => {
    const executed: MiloAction[] = [];
    testbed(
      bridgeWithWindows(executed, [chromeWindow('Spotify Free')], {
        ok: false,
        failure: 'blocked',
      }),
    );

    const report = await TestBed.inject(Orders).run('cierra spotify');

    expect(executed).toHaveLength(1);
    expect(report.message).toContain('pidiendo confirmación');
    expect(report.message).not.toBe('Cerrado.');
  });

  it('tolera una letra en el nombre: «block» cierra el «Bloc»', async () => {
    // Medido en la ventana real el 2026-11-19: se dictó «cierra el block de
    // notas», el parser entendió `close` y el parecido exacto dijo que no había
    // nada abierto. Una letra no puede dejarte sin cerrar lo que estás viendo.
    const executed: MiloAction[] = [];
    testbed(bridgeWithWindows(executed, [chromeWindow('milo prueba.txt: Bloc de notas')]));

    const report = await TestBed.inject(Orders).run('cierra el block de notas');

    expect(executed).toEqual([{ kind: 'closeElement', window: 0 }]);
    expect(report.message).toBe('Cerrado.');
  });

  it('ofrece la ventana entera cuando varias pestañas encajan', async () => {
    // El Bloc de notas es el caso del navegador: una ventana, varias pestañas.
    // Si se pidió el nombre a secas, cerrar una no puede ser la única salida.
    const executed: MiloAction[] = [];
    testbed(
      bridgeWithWindows(executed, [
        chromeWindow('cosas.txt: Bloc de notas', ['alfa prueba', 'beta prueba']),
      ]),
    );

    const report = await TestBed.inject(Orders).run('cierra prueba');

    expect(executed).toHaveLength(0);
    expect(report.state).toBe('asking');
    expect(report.options?.map((option) => option.label)).toEqual([
      'alfa prueba',
      'beta prueba',
      'La ventana entera: cosas.txt: Bloc de notas',
      'Todas las 3',
    ]);
  });

  it('dice cuántas pestañas tiene cada ventana cuando se listan', async () => {
    // Tres ventanas del Bloc a la vez: dos de una pestaña y una de cinco. Sin el
    // número, la lista ofrece tres títulos que parecen lo mismo.
    const executed: MiloAction[] = [];
    testbed(
      bridgeWithWindows(executed, [
        chromeWindow('gamma.txt: Bloc de notas', ['a', 'b', 'c', 'd', 'e']),
        chromeWindow('prueba dos.txt: Bloc de notas'),
        chromeWindow('prueba uno.txt: Bloc de notas'),
      ]),
    );

    const report = await TestBed.inject(Orders).run('cierra bloc de notas');

    expect(report.options?.map((option) => option.label)).toEqual([
      'gamma.txt: Bloc de notas (5 pestañas)',
      'prueba dos.txt: Bloc de notas',
      'prueba uno.txt: Bloc de notas',
      'Todas las 3',
    ]);
  });

  it('compara los números por valor: «prueba 2» encuentra «prueba dos»', async () => {
    // Medido en la ventana real el 2026-11-19: se dictó «cierra prueba 2» y el
    // registro quedó en `candidates: []` porque comparaba «2» con «dos» como
    // letras, y porque el punto de `dos.txt` pegaba el nombre en un solo token.
    const executed: MiloAction[] = [];
    testbed(bridgeWithWindows(executed, [chromeWindow('*prueba dos.txt: Bloc de notas')]));

    const report = await TestBed.inject(Orders).run('cierra prueba 2');

    expect(executed).toEqual([{ kind: 'closeElement', window: 0 }]);
    expect(report.message).toBe('Cerrado.');
  });

  it('si no puede cerrar una pestaña, ofrece la ventana con su cuenta', async () => {
    // El Bloc de notas solo expone el botón de una pestaña si el cursor está
    // encima. Milo no mueve el cursor, así que en vez de fallar en silencio
    // ofrece la ventana entera — y el número va dicho antes de tocar nada.
    const executed: MiloAction[] = [];
    testbed(
      bridgeWithWindows(
        executed,
        [chromeWindow('gamma.txt: Bloc de notas', ['alfa.txt', 'beta.txt', 'gamma.txt'])],
        { ok: false, failure: 'no-tab' },
      ),
    );

    const report = await TestBed.inject(Orders).run('cierra la pestaña de gamma');

    expect(report.state).toBe('asking');
    expect(report.message).toBe(
      'No puedo cerrar solo esa pestaña. ¿Cierro la ventana con sus 3 pestañas?',
    );
    expect(report.confirm?.action).toEqual({ kind: 'closeElement', window: 0 });
  });

  it('cuenta que pide confirmación y ofrece mostrar la ventana', async () => {
    // El mensaje es general a propósito: el aviso puede ser de guardar, de
    // permisos o de lo que la app quiera. Lo que se ofrece es verlo, no adivinar.
    const executed: MiloAction[] = [];
    testbed(
      bridgeWithWindows(executed, [chromeWindow('Sin título - Paint')], {
        ok: false,
        failure: 'blocked',
        dialog: {
          question: '¿Quieres guardar tu trabajo?',
          buttons: ['Guardar', 'No guardar', 'Cancelar'],
        },
      }),
    );

    const report = await TestBed.inject(Orders).run('cierra paint');

    expect(report.state).toBe('asking');
    expect(report.message).toBe(
      'No se cerró: está pidiendo confirmación o esperando algo de ti. ¿Quieres que te muestre la ventana?',
    );
    expect(report.confirm?.action).toEqual({ kind: 'showWindow', window: 0 });
    expect(executed).toHaveLength(1);
  });

  it('dice que no lo tiene abierto y no lo cuenta como fallo de oído', async () => {
    const executed: MiloAction[] = [];
    testbed(bridgeWithWindows(executed, []));

    const report = await TestBed.inject(Orders).run('cierra jira');

    expect(executed).toHaveLength(0);
    expect(report.message).toBe('No tengo abierto «jira».');
    // Volver a transcribir no mejora un «no está abierto».
    expect(report.missed).toBeUndefined();
  });
});

describe('Orders.run con reproducción', () => {
  const session = (over: Partial<MediaSessionSnapshot> = {}): MediaSessionSnapshot => ({
    appId: 'Spotify.exe',
    appName: '',
    title: 'Timber',
    artist: 'Pitbull',
    album: 'Global Warming',
    status: 'playing',
    canPlay: false,
    canPause: true,
    canNext: true,
    canPrevious: true,
    pref: 'active',
    ...over,
  });

  function bridgeWithMedia(
    executed: MiloAction[],
    sessions: readonly MediaSessionSnapshot[],
    reply: ActionResult = { ok: true },
  ): MiloBridge {
    return {
      ...bridgeWith(executed),
      async listMediaSessions() {
        return sessions;
      },
      async execute(action: MiloAction) {
        executed.push(action);
        return reply;
      },
    } as unknown as MiloBridge;
  }

  function testbed(bridge: MiloBridge): void {
    TestBed.configureTestingModule({ providers: [{ provide: MILO, useValue: bridge }] });
  }

  it('pausa la única sesión, por índice y no por nombre', async () => {
    const executed: MiloAction[] = [];
    testbed(bridgeWithMedia(executed, [session()]));

    const report = await TestBed.inject(Orders).run('pausa la musica');

    expect(executed).toEqual([{ kind: 'mediaControl', session: 0, command: 'pause' }]);
    expect(report.message).toBe('Pausado.');
    expect(report.state).toBe('done');
  });

  it('no alterna: si ya está en pausa, lo dice y no toca nada', async () => {
    const executed: MiloAction[] = [];
    testbed(
      bridgeWithMedia(executed, [session({ status: 'paused', canPlay: true, canPause: false })]),
    );

    const report = await TestBed.inject(Orders).run('pausa');

    expect(executed).toHaveLength(0);
    expect(report.message).toBe('No hay nada que pausar: ya estaba en pausa.');
  });

  it('pregunta cuál cuando hay dos reproduciendo', async () => {
    const executed: MiloAction[] = [];
    testbed(
      bridgeWithMedia(executed, [
        session(),
        session({ appId: '308046B0AF4A39CB', title: 'Otra cosa', artist: '' }),
      ]),
    );

    const report = await TestBed.inject(Orders).run('siguiente cancion');

    expect(executed).toHaveLength(0);
    expect(report.state).toBe('asking');
    expect(report.message).toBe('¿Cuál controlo?');
    expect(report.options?.map((option) => option.label)).toEqual([
      'Timber — Pitbull (Spotify)',
      'Otra cosa',
    ]);
  });

  it('no se esconde detrás de una activa ya pausada: pregunta por la que está sonando', async () => {
    // Medido el 2026-12-15: Spotify activo y en pausa, Firefox sonando (sin
    // decidir); «pausa» contestaba «Ya estaba en pausa» y no miraba a Firefox.
    const executed: MiloAction[] = [];
    testbed(
      bridgeWithMedia(executed, [
        session({ status: 'paused', canPause: false, canPlay: true }),
        session({
          appId: '308046B0AF4A39CB',
          appName: 'Firefox',
          title: 'Video',
          artist: '',
          pref: undefined,
          canPlay: false,
          canPause: true,
        }),
      ]),
    );

    const report = await TestBed.inject(Orders).run('pausa');

    expect(executed).toHaveLength(0);
    expect(report.state).toBe('asking');
    expect(report.message).toContain('¿Lo controlo?');
    expect(report.message).toContain('Firefox');
  });

  it('entre una activa que suena y una sin decidir que suena, actúa la activa', async () => {
    const executed: MiloAction[] = [];
    testbed(
      bridgeWithMedia(executed, [
        session(),
        session({
          appId: '308046B0AF4A39CB',
          appName: 'Firefox',
          title: 'Video',
          artist: '',
          pref: undefined,
          canPlay: false,
          canPause: true,
        }),
      ]),
    );

    const report = await TestBed.inject(Orders).run('pausa');

    expect(executed).toEqual([{ kind: 'mediaControl', session: 0, command: 'pause' }]);
    expect(report.message).toBe('Pausado.');
  });

  it('si nombras la app, no pregunta y conserva su índice real', async () => {
    const executed: MiloAction[] = [];
    testbed(
      bridgeWithMedia(executed, [
        // Firefox va PRIMERO, como en la ventana real: filtrar por nombre no puede
        // renumerar, o «reanuda Spotify» acabaría tocando el 0, que es Firefox.
        session({
          appId: '308046B0AF4A39CB',
          appName: 'Firefox',
          title: '(1) WhatsApp',
          artist: '',
          album: '',
          status: 'playing',
        }),
        session({ status: 'paused', canPlay: true, canPause: false }),
      ]),
    );

    const report = await TestBed.inject(Orders).run('reanuda spotify');

    // Sin pregunta, y con el índice de la foto completa.
    expect(executed).toEqual([{ kind: 'mediaControl', session: 1, command: 'play' }]);
    expect(report.message).toBe('Reanudado.');
  });

  it('si nombras algo que no suena, lo dice en vez de preguntar', async () => {
    const executed: MiloAction[] = [];
    testbed(bridgeWithMedia(executed, [session()]));

    const report = await TestBed.inject(Orders).run('reanuda netflix');

    expect(executed).toHaveLength(0);
    expect(report.message).toBe('No tengo nada sonando en «netflix».');
  });

  it('dice que no hay nada sonando', async () => {
    const executed: MiloAction[] = [];
    testbed(bridgeWithMedia(executed, []));

    const report = await TestBed.inject(Orders).run('pausa');

    expect(executed).toHaveLength(0);
    expect(report.message).toBe('No hay nada sonando.');
    expect(report.missed).toBeUndefined();
  });

  it('dice la verdad cuando la app no deja cambiar de canción', async () => {
    const executed: MiloAction[] = [];
    testbed(bridgeWithMedia(executed, [session({ canNext: false })]));

    const report = await TestBed.inject(Orders).run('siguiente');

    expect(executed).toHaveLength(0);
    expect(report.message).toBe('Esa app no deja cambiar de canción.');
  });

  it('cuenta lo que suena con título, artista y app', async () => {
    const executed: MiloAction[] = [];
    testbed(bridgeWithMedia(executed, [session()]));

    const report = await TestBed.inject(Orders).run('que suena');

    expect(executed).toHaveLength(0);
    expect(report.state).toBe('done');
    expect(report.message).toBe('Suena «Timber», de Pitbull, en Spotify.');
  });

  it('si todo está en pausa, «qué suena» dice que no hay nada sonando', async () => {
    const executed: MiloAction[] = [];
    testbed(bridgeWithMedia(executed, [session({ status: 'paused' })]));

    const report = await TestBed.inject(Orders).run('que esta sonando');

    expect(report.message).toBe('No hay nada sonando.');
  });

  it('cuenta todas cuando suenan varias', async () => {
    const executed: MiloAction[] = [];
    testbed(
      bridgeWithMedia(executed, [
        session(),
        session({ appId: '308046B0AF4A39CB', title: 'Otra cosa', artist: '' }),
      ]),
    );

    const report = await TestBed.inject(Orders).run('que suena');

    expect(report.message).toBe('Suenan 2: «Timber», de Pitbull y «Otra cosa».');
  });

  it('no toca nada si la sesión cambió entre la oferta y el sí', async () => {
    const executed: MiloAction[] = [];
    testbed(bridgeWithMedia(executed, [session()], { ok: false, failure: 'changed' }));

    const report = await TestBed.inject(Orders).run('pausa');

    expect(report.message).toBe('Lo que sonaba cambió. No toqué nada.');
  });

  it('la pregunta de una app sin decidir dice la app, no el título entero', async () => {
    const executed: MiloAction[] = [];
    testbed(
      bridgeWithMedia(executed, [
        session({
          appId: 'Chrome',
          appName: 'Google Chrome',
          title: 'El nuevo programador: Aprende a programar con IA desde cero en 2026',
          artist: 'MoureDev by Brais Moure',
          pref: undefined,
        }),
      ]),
    );

    const report = await TestBed.inject(Orders).run('pausa');

    expect(report.state).toBe('asking');
    expect(report.message).toBe('Suena Google Chrome. ¿Lo controlo?');
  });

  it('con una activa en pausa y una bloqueada sonando, «pausa» dice que está bloqueada', async () => {
    const executed: MiloAction[] = [];
    testbed(
      bridgeWithMedia(executed, [
        session({ status: 'paused', canPause: false, canPlay: true }),
        session({
          appId: '308046B0AF4A39CB',
          appName: 'Firefox',
          title: 'Video',
          artist: '',
          pref: 'blocked',
          canPause: true,
        }),
      ]),
    );

    const report = await TestBed.inject(Orders).run('pausa');

    expect(executed).toHaveLength(0);
    expect(report.message).toBe('Firefox está bloqueado en Ajustes.');
  });

  it('al pausar la activa avisa de la bloqueada que sigue sonando', async () => {
    const executed: MiloAction[] = [];
    testbed(
      bridgeWithMedia(executed, [
        session(),
        session({
          appId: '308046B0AF4A39CB',
          appName: 'Firefox',
          title: 'Video',
          artist: '',
          pref: 'blocked',
          canPause: true,
        }),
      ]),
    );

    const report = await TestBed.inject(Orders).run('pausa');

    expect(executed).toEqual([{ kind: 'mediaControl', session: 0, command: 'pause' }]);
    expect(report.message).toBe('Pausado. Firefox sigue sonando, pero está bloqueado en Ajustes.');
  });

  it('«qué suena» nombra también lo bloqueado que suena junto a lo controlable', async () => {
    const executed: MiloAction[] = [];
    testbed(
      bridgeWithMedia(executed, [
        session(),
        session({
          appId: '308046B0AF4A39CB',
          appName: 'Firefox',
          title: 'Video',
          artist: '',
          pref: 'blocked',
        }),
      ]),
    );

    const report = await TestBed.inject(Orders).run('que suena');

    expect(report.message).toBe(
      'Suena «Timber», de Pitbull, en Spotify. Firefox también suena, pero está bloqueado en Ajustes.',
    );
  });

  it('«qué suena» no deja que una activa en pausa tape a una bloqueada que suena', async () => {
    // Medido el 2026-12-15: con Spotify en pausa y Firefox sonando pero
    // bloqueado, «¿Qué suena?» contestaba «En pausa: … Spotify.»
    const executed: MiloAction[] = [];
    testbed(
      bridgeWithMedia(executed, [
        session({ status: 'paused', canPause: false, canPlay: true }),
        session({
          appId: '308046B0AF4A39CB',
          appName: 'Firefox',
          title: 'Video',
          artist: '',
          pref: 'blocked',
        }),
      ]),
    );

    const report = await TestBed.inject(Orders).run('que suena');

    expect(report.message).toBe('Suena Firefox, pero está bloqueado en Ajustes.');
  });

  it('«qué suena» no menciona lo bloqueado que está en pausa: no está sonando', async () => {
    const executed: MiloAction[] = [];
    testbed(
      bridgeWithMedia(executed, [
        session({ status: 'paused', canPause: false, canPlay: true, pref: 'blocked' }),
      ]),
    );

    const report = await TestBed.inject(Orders).run('que suena');

    expect(report.message).toBe('No hay nada sonando.');
  });

  it('«qué suena» recorta un título larguísimo para que quepa en la burbuja', async () => {
    const executed: MiloAction[] = [];
    testbed(
      bridgeWithMedia(executed, [
        session({
          title: 'El nuevo programador: Aprende a programar con IA desde cero en 2026',
          artist: '',
        }),
      ]),
    );

    const report = await TestBed.inject(Orders).run('que suena');

    expect(report.message).toContain('…');
    expect(report.message).not.toContain('desde cero en 2026');
  });
});
