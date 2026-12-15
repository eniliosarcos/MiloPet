import { access } from 'node:fs/promises';

import { shell } from 'electron';

import type { ActionResult } from '../src/shared/ipc';
import type { MiloAction } from '../src/shared/actions';
import { closeElement, closeElements, showWindow } from './accessibility';
import { controlMedia } from './media';
import { cancelShutdown, requestShutdown } from './power';
import { moveWindowToScreen } from './window';

/**
 * El ejecutor: lo único del proyecto que toca el sistema operativo para abrir
 * cosas y mover a Milo.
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

    case 'openSteamGame':
      return openSteamGame(action.appid);

    case 'closeElement':
      // El cierre se comprueba dentro: devuelve `blocked` si la app sigue ahí
      // pidiendo confirmación, en vez de dar por hecho que cerró.
      return closeElement(action);

    case 'closeElements':
      return closeElements(action.elements);

    case 'showWindow':
      return showWindow(action.window);

    case 'mediaControl':
      // Como el cierre: se comprueba dentro que la sesión sigue siendo la misma,
      // y una sesión que cambió se contesta `changed` en vez de tocar otra.
      return controlMedia(action.session, action.command);

    case 'powerOff':
      // El retardo y la ausencia de `/f` viven en `power.ts`: aquí solo se pide.
      return requestShutdown(action.minutes);

    case 'cancelPowerOff':
      return cancelShutdown();

    case 'moveMilo': {
      const outcome = moveWindowToScreen(action.screen);

      // Sin pantalla no hay movimiento, y callarse deja al usuario mirando una
      // ventana que no se movió. `screens` es lo que permite contestar "solo
      // tengo dos".
      if (!outcome.moved) return { ok: false, failure: 'no-screen', screens: outcome.total };

      return { ok: true, placement: { screen: action.screen, total: outcome.total } };
    }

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

/**
 * Abre un juego por la URI de Steam (D26).
 *
 * El `appid` ya pasó por `parseAction`: es un entero positivo. Aquí no se
 * interpola un texto libre, se concatena un número a un esquema fijo, así que el
 * modelo no puede inventarse una URI ni un `exec`. Si Steam no está instalado,
 * `openExternal` rechaza y eso se cuenta como fallo.
 */
async function openSteamGame(appid: number): Promise<ActionResult> {
  try {
    await shell.openExternal(`steam://rungameid/${appid}`);
    return { ok: true };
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
