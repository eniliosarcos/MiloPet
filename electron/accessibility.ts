import { execFile } from 'node:child_process';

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
 * El guion, escrito una vez y nunca generado.
 *
 * Fija la codificación de salida a UTF-8: sin esto, PowerShell escribe en la
 * página de códigos de Windows y los acentos llegan partidos —«Creación» se
 * convierte en otra cosa—, con lo que el emparejamiento de nombres mentiría
 * justo en los títulos que llevan tilde.
 */
const LIST_WINDOWS = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$root = [System.Windows.Automation.AutomationElement]::RootElement
$wins = $root.FindAll(
  [System.Windows.Automation.TreeScope]::Children,
  [System.Windows.Automation.Condition]::TrueCondition
)
$out = @()
foreach ($w in $wins) {
  if ($w.Current.IsOffscreen) { continue }
  $title = $w.Current.Name
  if ([string]::IsNullOrWhiteSpace($title)) { continue }
  $tabs = @()
  $cond = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::TabItem
  )
  foreach ($t in $w.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)) {
    $tabs += $t.Current.Name
  }
  $out += [pscustomobject]@{
    title = $title
    processId = $w.Current.ProcessId
    className = $w.Current.ClassName
    tabs = $tabs
  }
}
ConvertTo-Json -InputObject @($out) -Depth 4 -Compress
`;

/** Tope de espera: el recorrido medido tarda medio segundo; ocho es holgura de sobra. */
const TIMEOUT_MS = 8000;

/**
 * Las ventanas que hay ahora mismo, con sus pestañas.
 *
 * Rechaza si el puente no responde en plazo o el proceso falla: quien llama tiene
 * que poder decir «no pude mirar» en vez de recibir una lista vacía que parece
 * «no hay nada abierto». Una lista vacía es un dato; un fallo, otro.
 */
export async function listWindows(): Promise<readonly WindowSnapshot[]> {
  const stdout = await runScript(LIST_WINDOWS);
  return parseWindows(stdout);
}

/**
 * Ejecuta un guion fijo y devuelve su salida.
 *
 * Sin `shell: true` a propósito: los argumentos van como array, así que nada se
 * interpreta como una línea de comandos. Es la misma regla que el ejecutor de
 * acciones: aquí no hay una cáscara donde una ruta se convierta en comando.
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
