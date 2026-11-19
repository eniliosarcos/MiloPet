/**
 * Lo que Milo puede ver de las ventanas del sistema, y la lectura de ese dato.
 *
 * Vive en `shared/` porque lo usan los dos mundos: el proceso main lo obtiene por
 * UI Automation —la API de accesibilidad de Windows— y el renderer solo necesita
 * entender la forma para poder emparejar nombres. Nada de lo que hay aquí ejecuta
 * nada: describe lo que existe.
 *
 * El vocabulario es el de Windows y no el de Milo: una **ventana** es un objeto
 * del sistema con título; una **pestaña** es un elemento dentro de ella. Un
 * programa abierto tres veces son tres ventanas —o tres procesos—, no tres
 * nombres.
 */

/** Una ventana de nivel superior, tal como la ve el sistema. */
export interface WindowSnapshot {
  /** Lo que se lee en la barra de título. Es lo único que el usuario puede nombrar. */
  readonly title: string;
  /** Proceso dueño de la ventana. Dos ventanas pueden compartirlo (pestañas de Chrome). */
  readonly processId: number;
  /** Clase de ventana de Windows: `Chrome_WidgetWin_1`, `MozillaWindowClass`… */
  readonly className: string;
  /** Nombres de las pestañas, si la ventana las expone. Vacío en ventanas sin pestañas. */
  readonly tabs: readonly string[];
}

/**
 * Convierte la salida del puente en ventanas utilizables, descartando lo que no
 * encaja.
 *
 * Es estricta por la misma razón que `parseAction`: lo que llega de fuera no es
 * de fiar. Un proceso externo puede devolver basura, un JSON a medias o un campo
 * que cambió de tipo. Una ventana sin título no se puede nombrar, así que no
 * sirve para emparejar nada: se descarta en vez de arrastrarla.
 */
export function parseWindows(raw: string): readonly WindowSnapshot[] {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return [];
  }

  // `ConvertTo-Json` desenvuelve los arrays de un solo elemento: se acepta tanto
  // la lista como el objeto suelto, en vez de perder la única ventana que había.
  const list = Array.isArray(value) ? value : [value];
  const windows: WindowSnapshot[] = [];

  for (const item of list) {
    if (typeof item !== 'object' || item === null) continue;

    const record = item as Record<string, unknown>;
    const title = record['title'];
    const processId = record['processId'];
    const className = record['className'];

    if (typeof title !== 'string' || title.trim().length === 0) continue;
    if (typeof processId !== 'number' || !Number.isInteger(processId) || processId <= 0) continue;
    if (typeof className !== 'string' || className.trim().length === 0) continue;

    windows.push({ title, processId, className, tabs: tabNames(record['tabs']) });
  }

  return windows;
}

/** Los nombres de pestaña, sin huecos ni valores que no sean texto. */
function tabNames(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return [];

  return value.filter((tab): tab is string => typeof tab === 'string' && tab.trim().length > 0);
}
