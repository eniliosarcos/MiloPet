import { access } from 'node:fs/promises';

import { shell } from 'electron';

import type { ActionResult } from '../src/shared/ipc';
import type { MiloAction } from '../src/shared/actions';

/**
 * El ejecutor: lo único del proyecto que toca el sistema operativo para abrir
 * cosas.
 *
 * Recibe una acción **ya validada** por `parseAction`. La validación no se
 * repite aquí a propósito: una sola puerta, un solo sitio donde equivocarse. Y
 * como no hay shell de por medio —`openExternal` y `openPath` hablan con el
 * sistema, no con `cmd`—, una ruta no se puede convertir en un comando.
 */

export async function executeAction(action: MiloAction): Promise<ActionResult> {
  switch (action.kind) {
    case 'openUrl':
      return openUrl(action.url);

    case 'openApp':
      return openApp(action.path);

    case 'moveMilo':
      // El catálogo acepta esta acción antes de que exista quien la cumpla.
      // Decirlo es mejor que fingir que se movió: un no-op silencioso se
      // confunde con un fallo de la ventana.
      return { ok: false, failure: 'unsupported' };

    default: {
      // Exhaustividad comprobada por el compilador: el día que el catálogo
      // crezca, este `never` deja de compilar y obliga a decidir qué hace Milo
      // con el caso nuevo, en vez de caer en un no-op silencioso.
      const unreachable: never = action;
      void unreachable;
      return { ok: false, failure: 'unsupported' };
    }
  }
}

async function openUrl(url: string): Promise<ActionResult> {
  // Abrir una web es todo lo que hace falta: el navegador es del sistema, no
  // nuestro. Si no hay navegador asociado, `openExternal` rechaza.
  try {
    await shell.openExternal(url);
    return { ok: true };
  } catch {
    return { ok: false, failure: 'unknown' };
  }
}

async function openApp(path: string): Promise<ActionResult> {
  if (!(await exists(path))) return { ok: false, failure: 'missing' };

  try {
    // Trampa: `openPath` NO rechaza cuando falla. Resuelve con el mensaje de
    // error, y con cadena vacía cuando abrió. Tratarlo como una promesa normal
    // deja el fallo invisible y la app "abre" sin abrir nada.
    const error = await shell.openPath(path);

    return error.length === 0 ? { ok: true } : { ok: false, failure: 'unknown' };
  } catch {
    return { ok: false, failure: 'unknown' };
  }
}

/** Comprobación de existencia sin traer `fs` entero: aquí solo importa "¿está?". */
async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}
