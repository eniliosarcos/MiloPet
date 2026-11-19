import { execFile } from 'node:child_process';

import type { ActionResult } from '../src/shared/ipc';
import {
  parseDialog,
  parseWindows,
  type DialogSnapshot,
  type WindowSnapshot,
} from '../src/shared/accessibility';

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
 * Descarta las que están fuera de pantalla, las que no tienen título —ni se
 * pueden nombrar ni se pueden ofrecer— y **las de Milo mismo**: su propia
 * ventana aparecía en la lista de lo que se puede cerrar, y decir «cierra milo»
 * ofrecía cerrar a Milo. Se compara por proceso, no por título: el título cambia
 * y el proceso no.
 *
 * Es la lista que usan todos los guiones —leer y cerrar—, así que un índice
 * significa lo mismo en los dos.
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
  if ($w.Current.ProcessId -eq __OWN_PID__) { continue }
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
 * Cierra la pestaña indicada.
 *
 * **Solo la pestaña activa expone su botón de cerrar** (medido el 2026-11-19 en
 * el Bloc de notas: las inactivas solo tienen su texto). Por eso se selecciona
 * primero y se vuelve a leer el árbol: invocar un botón que no está es lo que
 * devolvía `unsupported` y dejaba al usuario sin poder cerrar una pestaña.
 *
 * Se busca por tipo de control y no por nombre: el botón se llama «Cerrar
 * pestaña» en español, «Close tab» en inglés, y el idioma de la app no es asunto
 * nuestro.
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
  $win = $list[__WINDOW__]
  # @() fuerza un array de PowerShell: la colección de UIA se desenvuelve sola y
  # .Item(0) falla con «índice fuera de los límites» aunque Count valga 1
  # (medido el 2026-11-19, y el catch lo disfrazaba de unsupported).
  $tabs = @($win.FindAll([System.Windows.Automation.TreeScope]::Descendants, $tabCond))
  $tab = $tabs[__TAB__]
  try {
    $select = [System.Windows.Automation.SelectionItemPattern]$tab.GetCurrentPattern(
      [System.Windows.Automation.SelectionItemPattern]::Pattern
    )
    $select.Select()
  } catch {
    # Sin patrón de selección no hay botón que invocar; se cuenta abajo.
  }
  Start-Sleep -Milliseconds 150
  $tabs = @($win.FindAll([System.Windows.Automation.TreeScope]::Descendants, $tabCond))
  $button = @($tabs[__TAB__].FindAll(
    [System.Windows.Automation.TreeScope]::Descendants,
    $buttonCond
  )) | Select-Object -First 1
  if ($null -eq $button) {
    # Una pestaña modificada puede no exponer su botón (medido el 2026-11-19 en
    # el Bloc de notas). Si es la única de la ventana, cerrar la ventana es
    # cerrar esa pestaña, y la app pedirá guardar como debe. Si hay más, se dice:
    # cerrar las otras sin preguntar sería cerrar de más.
    if ($tabs.Count -ne 1) { '{"ok":false,"reason":"no-tab"}'; exit 0 }
    $window = [System.Windows.Automation.WindowPattern]$win.GetCurrentPattern(
      [System.Windows.Automation.WindowPattern]::Pattern
    )
    $window.Close()
  } else {
    $invoke = [System.Windows.Automation.InvokePattern]$button.GetCurrentPattern(
      [System.Windows.Automation.InvokePattern]::Pattern
    )
    $invoke.Invoke()
  }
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

/**
 * Lee el aviso que la app puso encima.
 *
 * Se busca un `Window` **dentro** de la ventana —Paint titula así el suyo— que
 * tenga botones. No basta con «tiene botones»: una barra de herramientas también
 * los tiene, así que se prefiere el que se anuncia como pregunta o trae un texto
 * además del título. Es heurística a propósito: si no hay nada claro, se
 * devuelve `null` y Milo dice solo que pide confirmación, sin inventar el qué.
 */
const READ_DIALOG = String.raw`
${PREAMBLE}
${WINDOWS}
try {
  $win = $list[__WINDOW__]
  $windowCond = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::Window
  )
  $buttonCond = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::Button
  )
  $textCond = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::Text
  )
  $best = $null
  $bestScore = 0
  foreach ($d in $win.FindAll([System.Windows.Automation.TreeScope]::Descendants, $windowCond)) {
    $name = $d.Current.Name
    if ([string]::IsNullOrWhiteSpace($name)) { continue }
    $buttons = @($d.FindAll([System.Windows.Automation.TreeScope]::Descendants, $buttonCond) |
      ForEach-Object { $_.Current.Name } |
      Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
    if ($buttons.Count -eq 0) { continue }
    $score = 0
    if ($name.Contains('?')) { $score = 2 }
    else {
      $texts = @($d.FindAll([System.Windows.Automation.TreeScope]::Descendants, $textCond) |
        ForEach-Object { $_.Current.Name } |
        Where-Object { -not [string]::IsNullOrWhiteSpace($_) -and $_ -ne $name })
      if ($texts.Count -gt 0) { $score = 1 }
    }
    if ($score -ge $bestScore -and $score -gt 0) {
      $bestScore = $score
      $best = [pscustomobject]@{ question = $name; buttons = $buttons }
    }
  }
  if ($null -eq $best) { 'null' } else { ConvertTo-Json -InputObject $best -Depth 3 -Compress }
} catch {
  'null'
}
`;

/**
 * Trae la ventana al frente.
 *
 * `SetFocus()` de UIA no sirve aquí: sobre una ventana de nivel superior contesta
 * «el elemento de destino no puede recibir el foco» (medido el 2026-11-19 en
 * Paint). Se usa `SetForegroundWindow` de Win32, que es la operación del sistema
 * para esto, precedida de `ShowWindow(SW_RESTORE)` por si estaba minimizada.
 */
const SHOW_WINDOW = String.raw`
${PREAMBLE}
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class MiloWin {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int command);
}
'@
${WINDOWS}
try {
  $handle = [IntPtr]$list[__WINDOW__].Current.NativeWindowHandle
  [MiloWin]::ShowWindow($handle, 9) | Out-Null
  $raised = [MiloWin]::SetForegroundWindow($handle)
  if ($raised) { '{"ok":true}' } else { '{"ok":false,"reason":"unsupported"}' }
} catch {
  '{"ok":false,"reason":"unsupported"}'
}
`;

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

  return closeAndVerify(element.window, element.tab, expected);
}

/**
 * Cierra varios elementos, uno por uno, y cuenta cuántos quedaron.
 *
 * Los índices de la lista se refieren a la foto que se ofreció, y cerrar cambia
 * el escritorio: cada elemento se busca **por título** en una lectura fresca antes
 * de tocarlo. Cerrar por índice acumulado sería cerrar la ventana que ocupó el
 * sitio — justo el fallo que este diseño existe para no cometer.
 *
 * Si uno se atasca, se para y se contesta cuántos se cerraron: seguir cerrando a
 * ciegas después de un atasco es cómo se cierra lo que no se pidió.
 */
export async function closeElements(
  elements: readonly { readonly window: number; readonly tab?: number }[],
): Promise<ActionResult> {
  const offered = lastSnapshot;
  const targets = elements
    .map((element) => ({ before: offered[element.window], tab: element.tab }))
    .filter(
      (target): target is { before: WindowSnapshot; tab: number | undefined } =>
        target.before !== undefined,
    );

  let closed = 0;

  for (const target of targets) {
    const current = await readWindows();
    const index = current.findIndex((window) => window.title === target.before.title);

    // Ya no está: se cerró entre la oferta y ahora, o alguien la cerró. Cuenta
    // como cerrada; volver a intentarlo sería pelear con el usuario.
    if (index === -1) {
      closed += 1;
      lastSnapshot = current;
      continue;
    }

    let tab = target.tab;
    if (tab !== undefined) {
      const name = target.before.tabs[tab];
      const fresh = current[index].tabs.indexOf(name);
      if (fresh === -1) {
        closed += 1;
        lastSnapshot = current;
        continue;
      }
      tab = fresh;
    }

    lastSnapshot = current;
    const result = await closeAndVerify(index, tab, current[index]);
    if (!result.ok) return { ...result, closed };
    closed += 1;
  }

  return { ok: true };
}

/**
 * Trae una ventana al frente, sin tocar nada dentro.
 *
 * No comprueba si el foco cambió: el sistema puede negarlo y no hay una lectura
 * fiable de «quedó delante». Se contesta que se pidió, que es lo que pasó.
 */
export async function showWindow(window: number): Promise<ActionResult> {
  // El índice se resuelve **ahora**, no cuando se ofreció: entre la oferta y el
  // «sí» pueden pasar segundos y abrirse o cerrarse ventanas. Apuntar al índice
  // viejo traería otra ventana al frente (medido el 2026-11-19).
  const expected = lastSnapshot[window];
  if (expected === undefined) return { ok: false, failure: 'changed' };

  const now = await readWindows();
  const index = now.findIndex((candidate) => candidate.title === expected.title);
  if (index === -1) return { ok: false, failure: 'changed' };

  lastSnapshot = now;

  try {
    const raw = await runScript(SHOW_WINDOW.replaceAll('__WINDOW__', String(index)));
    const outcome = JSON.parse(raw) as { ok?: boolean };
    return outcome.ok === true ? { ok: true } : { ok: false, failure: 'unsupported' };
  } catch {
    return { ok: false, failure: 'unsupported' };
  }
}

/**
 * Invoca el cierre y comprueba que surtió efecto.
 *
 * La comprobación es por **título y nombre de pestaña**, no por índice: al cerrar,
 * la lista se desplaza y el índice que era válido deja de serlo.
 */
async function closeAndVerify(
  window: number,
  tab: number | undefined,
  expected: WindowSnapshot,
): Promise<ActionResult> {
  // `replaceAll` y no `replace`: el guion usa cada marca más de una vez —el
  // índice de la pestaña se lee antes y después de seleccionarla— y la segunda
  // quedaba literal, con el guion sin parsear (medido el 2026-11-19).
  const script =
    tab === undefined
      ? CLOSE_WINDOW.replaceAll('__WINDOW__', String(window))
      : CLOSE_TAB.replaceAll('__WINDOW__', String(window)).replaceAll('__TAB__', String(tab));

  // Un fallo del puente no puede escapar de aquí: si la promesa rechaza, el bucle
  // del renderer se queda sin respuesta y Milo se queda «escuchando» para siempre
  // (medido el 2026-11-19). Se contesta que no se pudo, que es la verdad.
  let raw: string;
  try {
    raw = await runScript(script);
  } catch {
    return { ok: false, failure: 'unsupported' };
  }

  const outcome = JSON.parse(raw) as { ok?: boolean; reason?: string };
  if (outcome.ok !== true) {
    return { ok: false, failure: outcome.reason === 'no-tab' ? 'no-tab' : 'unsupported' };
  }

  await delay(CLOSE_GRACE_MS);

  const after = await readWindows();
  lastSnapshot = after;
  if (stillThere(after, expected, tab)) {
    // Se quedó: se intenta leer qué pregunta, y si no se puede, se dice solo que
    // pide confirmación. Nunca se pulsa un botón del aviso.
    const index = after.findIndex((candidate) => candidate.title === expected.title);
    const dialog = index === -1 ? undefined : await readDialog(index);

    return { ok: false, failure: 'blocked', ...(dialog === undefined ? {} : { dialog }) };
  }

  return { ok: true };
}

/** El aviso que hay encima de esa ventana, si se puede leer. */
async function readDialog(window: number): Promise<DialogSnapshot | undefined> {
  try {
    const raw = await runScript(READ_DIALOG.replaceAll('__WINDOW__', String(window)));
    return parseDialog(raw);
  } catch {
    return undefined;
  }
}

/** ¿Sigue ahí lo que se intentó cerrar? Se busca por nombre, no por posición. */
function stillThere(
  after: readonly WindowSnapshot[],
  before: WindowSnapshot,
  tab: number | undefined,
): boolean {
  const window = after.find((candidate) => candidate.title === before.title);
  if (window === undefined) return false;
  if (tab === undefined) return true;

  return window.tabs.includes(before.tabs[tab]);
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
  // El pid propio es un número más: se inyecta como número para que el guion no
  // dependa de nada del usuario y siga siendo la misma constante de siempre.
  const resolved = script.replaceAll('__OWN_PID__', String(process.pid));
  const encoded = Buffer.from(resolved, 'utf16le').toString('base64');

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
