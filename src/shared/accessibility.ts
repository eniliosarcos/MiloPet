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

/**
 * Un aviso que la app puso encima y no deja cerrar (5.3e).
 *
 * Se lee para **contarlo**: qué pregunta y qué botones tiene. Nunca se pulsa
 * ninguno — «Guardar» y «No guardar» son la decisión del usuario, no de Milo.
 */
export interface DialogSnapshot {
  /** La pregunta, tal como la titula la app: «¿Quieres guardar tu trabajo?». */
  readonly question: string;
  /** Los botones que ofrece, en el orden en que los pintó la app. */
  readonly buttons: readonly string[];
}

/**
 * Convierte la salida del puente en un aviso utilizable, o nada.
 *
 * Es defensiva como `parseWindows`: sin pregunta no hay nada que contar, y una
 * lista de botones vacía convertiría «no pude leer el aviso» en «no tiene
 * botones», que son cosas distintas.
 */
export function parseDialog(raw: string): DialogSnapshot | undefined {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return undefined;
  }

  if (typeof value !== 'object' || value === null) return undefined;

  const record = value as Record<string, unknown>;
  const question = record['question'];
  const buttons = record['buttons'];
  if (typeof question !== 'string' || question.trim().length === 0) return undefined;
  if (!Array.isArray(buttons)) return undefined;

  const names = buttons.filter(
    (button): button is string => typeof button === 'string' && button.trim().length > 0,
  );
  if (names.length === 0) return undefined;

  return { question, buttons: names };
}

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
