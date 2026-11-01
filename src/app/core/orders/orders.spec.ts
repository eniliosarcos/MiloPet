import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';

import type { MiloAction } from '../../../shared/actions';
import type { MiloBridge } from '../../../shared/ipc';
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
