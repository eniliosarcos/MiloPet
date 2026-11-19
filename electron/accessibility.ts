import { execFile } from 'node:child_process';

import type { ActionResult } from '../src/shared/ipc';
import { parseWindows, type WindowSnapshot } from '../src/shared/accessibility';

/**
 * El puente con UI Automation: la API de accesibilidad de Windows.
 *
 * Medido el 2026-11-19 en la ventana real: enumera ventanas y pestañas en unos
 * 500 ms, incluyendo el arranque de PowerShell. No queda nada residente —el
 * proceso nace, contesta y muere—, así que no hay demonio leyendo el escritorio
 * cada segundo: se lee cuando hay una orden, y solo entonces.
 *
 * **Por qué existe esto y no una llamada nativa.** UI Automation es COM y Node no
 * habla COM. Las dos salidas son un complemento nativo con node-gyp o un proceso
 * del sistema con un guion fijo. Se eligió el guion: cero dependencias, cero
 * binarios por arquitectura y ningún punto donde el build se rompa. La
 * contrapartida está escrita en `docs/ARQUITECTURA.md` (D52): el proceso main
 * lanza PowerShell, y eso solo se acepta porque **el guion es una constante y
 * los argumentos son números**, nunca texto del usuario.
 *
 * El guion viaja como `-EncodedCommand` en vez de como archivo: dentro del
 * instalador el código vive en un asar, que PowerShell no puede leer como si
 * fuera un `.ps1`.
 */

/**
 * Cabecera común: codificación y ensamblados.
 *
 * Fija la salida a UTF-8: sin esto, PowerShell escribe en la página de códigos de
 * Windows y los acentos llegan partidos —«Creación» se convierte en otra cosa—,
 * con lo que el emparejamiento de nombres mentiría justo en los títulos que
 * llevan tilde.
 */
const PREAMBLE = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
`;

/**
 * Las ventanas visibles, en el orden en que las ve el sistema.
 *
 * Descarta las que están fuera de pantalla y las que no tienen título: ni se
 * pueden nombrar ni se pueden ofrecer. Es la misma lista que después usan los
 * guiones de cierre, así que un índice significa lo mismo en los dos.
 */
const WINDOWS = String.raw`
$root = [System.Windows.Automation.AutomationElement]::RootElement
$wins = $root.FindAll(
  [System.Windows.Automation.TreeScope]::Children,
  [System.Windows.Automation.Condition]::TrueCondition
)
$list = @()
foreach ($w in $wins) {
  if ($w.Current.IsOffscreen) { continue }
  if ([string]::IsNullOrWhiteSpace($w.Current.Name)) { continue }
  $list += $w
}
`;

const LIST_WINDOWS = String.raw`
${PREAMBLE}
${WINDOWS}
$out = @()
foreach ($w in $list) {
  $tabs = @()
  $cond = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::TabItem
  )
  foreach ($t in $w.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)) {
    $tabs += $t.Current.Name
  }
  $out += [pscustomobject]@{
    title = $w.Current.Name
    processId = $w.Current.ProcessId
    className = $w.Current.ClassName
    tabs = $tabs
  }
}
ConvertTo-Json -InputObject @($out) -Depth 4 -Compress
`;

/**
 * Cierra la ventana de la posición indicada.
 *
 * `WindowPattern.Close()` es la misma petición que el botón de cerrar: la app
 * decide y puede preguntar antes. Aquí no se mata nada.
 */
const CLOSE_WINDOW = String.raw`
${PREAMBLE}
${WINDOWS}
try {
  $target = $list[__WINDOW__]
  $window = [System.Windows.Automation.WindowPattern]$target.GetCurrentPattern(
    [System.Windows.Automation.WindowPattern]::Pattern
  )
  $window.Close()
  '{"ok":true}'
} catch {
  '{"ok":false,"reason":"unsupported"}'
}
`;

/**
 * Cierra la pestaña indicada invocando su botón «Cerrar».
 *
 * Se busca por tipo de control y no por nombre: el botón se llama «Cerrar» en
 * español, «Close» en inglés, y el idioma de la app no es asunto nuestro.
 */
const CLOSE_TAB = String.raw`
${PREAMBLE}
${WINDOWS}
try {
  $tabCond = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::TabItem
  )
  $buttonCond = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::Button
  )
  $tab = $list[__WINDOW__].FindAll(
    [System.Windows.Automation.TreeScope]::Descendants,
    $tabCond
  ).Item(__TAB__)
  $button = $tab.FindAll([System.Windows.Automation.TreeScope]::Descendants, $buttonCond).Item(0)
  $invoke = [System.Windows.Automation.InvokePattern]$button.GetCurrentPattern(
    [System.Windows.Automation.InvokePattern]::Pattern
  )
  $invoke.Invoke()
  '{"ok":true}'
} catch {
  '{"ok":false,"reason":"unsupported"}'
}
`;

/** Tope de espera: el recorrido medido tarda medio segundo; ocho es holgura de sobra. */
const TIMEOUT_MS = 8000;

/**
 * Lo que se dejó ver la última vez, para poder contrastarlo antes de cerrar.
 *
 * Sin esto, un índice podría referirse a otra ventana: entre que se ofrece el
 * cierre y se confirma, el escritorio puede cambiar. El main no cierra «lo que
 * haya en la posición 2»: cierra lo que estaba en la posición 2 **y sigue
 * estando**, o no cierra nada.
 */
let lastSnapshot: readonly WindowSnapshot[] = [];

/**
 * Las ventanas que hay ahora mismo, con sus pestañas.
 *
 * Rechaza si el puente no responde en plazo o el proceso falla: quien llama tiene
 * que poder decir «no pude mirar» en vez de recibir una lista vacía que parece
 * «no hay nada abierto». Una lista vacía es un dato; un fallo, otro.
 */
export async function listWindows(): Promise<readonly WindowSnapshot[]> {
  const windows = await readWindows();
  lastSnapshot = windows;
  return windows;
}

/** Cuánto se espera antes de comprobar que el cierre surtió efecto. */
const CLOSE_GRACE_MS = 600;

/**
 * Cierra una ventana o una pestaña, y comprueba que se cerró.
 *
 * Tres pasos, y ninguno se salta:
 *
 * 1. Se relee el escritorio y se compara **por título** con la foto que se le
 *    ofreció al usuario. Si algo se movió, se rechaza con `changed`: cerrar la
 *    ventana que ocupó el sitio sería el peor fallo posible.
 * 2. Se invoca el cierre. Es una petición: la app puede preguntar antes.
 * 3. Se vuelve a leer. Si el elemento sigue ahí, es que no se cerró —lo más
 *    probable, una confirmación esperando—, y se contesta `blocked` en vez de
 *    decir «cerrado».
 */
export async function closeElement(element: {
  readonly window: number;
  readonly tab?: number;
}): Promise<ActionResult> {
  const expected = lastSnapshot[element.window];
  if (expected === undefined) return { ok: false, failure: 'changed' };

  if (element.tab !== undefined && expected.tabs[element.tab] === undefined) {
    return { ok: false, failure: 'changed' };
  }

  const now = await readWindows();
  if (!sameElement(expected, now[element.window], element.tab)) {
    return { ok: false, failure: 'changed' };
  }

  const script =
    element.tab === undefined
      ? CLOSE_WINDOW.replace('__WINDOW__', String(element.window))
      : CLOSE_TAB.replace('__WINDOW__', String(element.window)).replace(
          '__TAB__',
          String(element.tab),
        );

  const outcome = JSON.parse(await runScript(script)) as { ok?: boolean };
  if (outcome.ok !== true) return { ok: false, failure: 'unsupported' };

  await delay(CLOSE_GRACE_MS);

  const after = await readWindows();
  lastSnapshot = after;
  if (sameElement(expected, after[element.window], element.tab)) {
    return { ok: false, failure: 'blocked' };
  }

  return { ok: true };
}

/** ¿Sigue siendo el mismo elemento? Se compara por título: es lo que se ofreció. */
function sameElement(
  before: WindowSnapshot,
  after: WindowSnapshot | undefined,
  tab: number | undefined,
): boolean {
  if (after === undefined) return false;
  if (after.title !== before.title) return false;
  if (tab === undefined) return true;

  return after.tabs[tab] === before.tabs[tab];
}

async function readWindows(): Promise<readonly WindowSnapshot[]> {
  return parseWindows(await runScript(LIST_WINDOWS));
}

/**
 * Ejecuta un guion fijo y devuelve su salida.
 *
 * Sin `shell: true` a propósito: los argumentos van como array, así que nada se
 * interpreta como una línea de comandos. Es la misma regla que el ejecutor de
 * acciones: aquí no hay una cáscara donde una ruta se convierta en comando.
 *
 * Los `replace` de los guiones de cierre solo meten números ya validados por
 * `parseAction` y por los índices de esta foto: ni una letra del usuario llega
 * al guion.
 */
function runScript(script: string): Promise<string> {
  const encoded = Buffer.from(script, 'utf16le').toString('base64');

  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { timeout: TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
      (error, stdout) => {
        if (error) {
          reject(new Error(`El puente de accesibilidad falló: ${error.message}`));
          return;
        }

        resolve(stdout);
      },
    );
  });
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
