import { execFile } from 'node:child_process';
import { isAbsolute, join } from 'node:path';

import type { ActionResult } from '../src/shared/ipc';

/**
 * Apagar el equipo y cancelarlo (5.3g).
 *
 * Es la única pieza del proyecto que pide energía al sistema, y por eso repite
 * dos reglas que ya estaban: **nada de shell** —`shutdown.exe` recibe un array
 * de argumentos fijos, así que ni una letra de lo dictado puede convertirse en
 * una opción— y **fallar cerrado**, contando el código de salida en vez de dar
 * por hecho que se hizo.
 *
 * El apagado lleva **al menos** un minuto de gracia —el mínimo que valida el
 * catálogo— y **nunca `/f`**. Forzar el cierre se lleva por delante lo que las
 * apps tengan sin guardar; sin `/f`, Windows avisa a cada app y puede negarse,
 * que es exactamente lo que queremos que pase. La cuenta atrás no es un adorno:
 * es la ventana en la que «cancela el apagado» todavía sirve.
 */

/** 1116 de Windows: no hay ningún apagado programado que cancelar. */
const NO_SHUTDOWN_IN_PROGRESS = 1116;

/** Tope de espera: `shutdown.exe` vuelve enseguida; colgarse sería peor. */
const TIMEOUT_MS = 8000;

/**
 * Programa el apagado dentro de `minutes` minutos.
 *
 * `minutes` ya pasó por `parseAction`: entero de 1 a 1440. Aquí solo se multiplica
 * por sesenta y se pasa como argumento del array; ni una letra del usuario entra
 * en la línea de comandos.
 */
export async function requestShutdown(minutes: number): Promise<ActionResult> {
  const code = await runShutdown(['/s', '/t', String(minutes * 60)]);
  return code === 0 ? { ok: true } : { ok: false, failure: 'power' };
}

/** Cancela el apagado programado, si lo hay. */
export async function cancelShutdown(): Promise<ActionResult> {
  const code = await runShutdown(['/a']);

  if (code === 0) return { ok: true };

  // El 1116 no es un fallo del puente: es la respuesta honesta a «cancela» cuando
  // no había nada que cancelar. Se distingue para poder decirlo así.
  return {
    ok: false,
    failure: code === NO_SHUTDOWN_IN_PROGRESS ? 'not-scheduled' : 'power',
  };
}

/**
 * Ejecuta `shutdown.exe` por ruta absoluta y devuelve su código de salida.
 *
 * La ruta se compone desde `SystemRoot` en vez de dejar que Windows busque en el
 * PATH: un `shutdown.exe` suelto en el directorio de trabajo se ejecutaría antes
 * que el del sistema. Si el proceso no llega a arrancar, el código es `undefined`
 * y quien llama lo cuenta como fallo.
 */
function runShutdown(args: readonly string[]): Promise<number | undefined> {
  return new Promise((resolve) => {
    execFile(shutdownExe(), [...args], { timeout: TIMEOUT_MS, windowsHide: true }, (error) => {
      if (error === null) {
        resolve(0);
        return;
      }

      // En un error de ejecución, `code` puede ser un número (código de salida) o
      // un texto (`ENOENT`). Solo el número sirve para distinguir el 1116.
      const code = (error as { code?: unknown }).code;
      resolve(typeof code === 'number' ? code : undefined);
    });
  });
}

/**
 * `%SystemRoot%\System32\shutdown.exe`, con `C:\Windows` como último recurso.
 *
 * `SystemRoot` puede faltar **o estar vacío**: con `??` un vacío pasaba y `join`
 * devolvía `System32\shutdown.exe`, una ruta relativa que Windows buscaría en el
 * directorio de trabajo antes que en el del sistema. Se exige que sea absoluta, y
 * si no lo es se usa la ruta de siempre.
 */
function shutdownExe(): string {
  const root = process.env['SystemRoot'];
  const base = root !== undefined && isAbsolute(root) ? root : 'C:\\Windows';
  return join(base, 'System32', 'shutdown.exe');
}
