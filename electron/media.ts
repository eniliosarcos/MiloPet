import { execFile } from 'node:child_process';

import type { MediaCommand } from '../src/shared/actions';
import type { ActionResult } from '../src/shared/ipc';
import { parseMediaSessions, type MediaSessionSnapshot } from '../src/shared/media';

/**
 * El puente con SMTC: la sesión de medios del sistema.
 *
 * Es la misma API que mueven las teclas multimedia del teclado. Por eso no hay
 * cuenta, ni Premium, ni claves: Milo pide «pausa» a la sesión que el sistema ya
 * conoce, y la app decide si la atiende.
 *
 * **Por qué un guion y no una llamada nativa.** SMTC es WinRT y Node no habla
 * WinRT. Se repite la decisión de D52: un guion fijo, sin texto del usuario, por
 * `-EncodedCommand` —dentro del instalador el código vive en un asar, que
 * PowerShell no lee como `.ps1`— y con UTF-8 forzado para que los títulos con
 * tilde no lleguen partidos. Los argumentos son **números y nombres de método
 * nuestros**: ni una letra de lo dictado entra aquí.
 *
 * Medido el 2026-12-03: leer una sesión tarda ~15 ms de API más el arranque de
 * PowerShell; `TryPlayAsync`, `TryPauseAsync`, `TrySkipNextAsync` y
 * `TrySkipPreviousAsync` existen y devuelven un booleano.
 */

/**
 * Cabecera común: codificación, el puente de asincronía de WinRT y el gestor.
 *
 * `Await` es obligatorio en PowerShell 5.1: WinRT devuelve `IAsyncOperation`,
 * que no es una `Task` de .NET, y sin envolverla no hay forma de esperar el
 * resultado sin bloquear el hilo de forma incorrecta.
 */
const PREAMBLE = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and
  $_.GetParameters().Count -eq 1 -and
  $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1'
})[0]
function Await($operation, $type) {
  $asTask = $asTaskGeneric.MakeGenericMethod($type)
  $task = $asTask.Invoke($null, @($operation))
  $task.Wait(-1) | Out-Null
  $task.Result
}
function MediaManager {
  Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
}
`;

const LIST_SESSIONS = String.raw`
${PREAMBLE}
# El appId de un navegador es un hash que no se puede leer. Get-StartApps lo mapea
# (Firefox -> 308046B0AF4A39CB) y, para los ejecutables del menú Inicio, se compara
# por nombre de archivo (Spotify.exe -> Spotify). Sin menú Inicio se sigue leyendo
# igual, solo que sin nombre de app.
$apps = @{}
$byFile = @{}
try {
  foreach ($a in Get-StartApps) {
    $id = [string]$a.AppID
    if (-not $apps.ContainsKey($id)) { $apps[$id] = [string]$a.Name }
    $file = ($id -split '\\')[-1]
    if ($file -and -not $byFile.ContainsKey($file)) { $byFile[$file] = [string]$a.Name }
  }
} catch {
  # Sin menú Inicio no hay nombres: las sesiones se leen igual.
}
function AppName($aumid) {
  $id = [string]$aumid
  if ($apps.ContainsKey($id)) { return $apps[$id] }
  if ($byFile.ContainsKey($id)) { return $byFile[$id] }
  return ''
}
$out = @()
foreach ($s in @((MediaManager).GetSessions())) {
  $props = Await ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
  $info = $s.GetPlaybackInfo()
  $out += [pscustomobject]@{
    appId = $s.SourceAppUserModelId
    appName = (AppName $s.SourceAppUserModelId)
    title = $props.Title
    artist = $props.Artist
    album = $props.AlbumTitle
    status = [string]$info.PlaybackStatus
    canPlay = $info.Controls.IsPlayEnabled
    canPause = $info.Controls.IsPauseEnabled
    canNext = $info.Controls.IsNextEnabled
    canPrevious = $info.Controls.IsPreviousEnabled
  }
}
ConvertTo-Json -InputObject @($out) -Depth 4 -Compress
`;

/**
 * El método de SMTC que corresponde a cada comando del catálogo.
 *
 * Es una tabla nuestra, no texto de nadie: el guion solo recibe uno de estos
 * cuatro literales, y el compilador obliga a que no falte ninguno.
 */
const CONTROLS: Readonly<Record<MediaCommand, string>> = {
  play: 'TryPlayAsync',
  pause: 'TryPauseAsync',
  next: 'TrySkipNextAsync',
  previous: 'TrySkipPreviousAsync',
};

const CONTROL = String.raw`
${PREAMBLE}
try {
  $session = @((MediaManager).GetSessions())[__SESSION__]
  $operation = $session.__METHOD__()
  $done = Await $operation ([bool])
  if ($done) { '{"ok":true}' } else { '{"ok":false,"reason":"unsupported"}' }
} catch {
  '{"ok":false,"reason":"unsupported"}'
}
`;

/** Tope de espera: la API tarda milisegundos; el arranque de PowerShell es el grueso. */
const TIMEOUT_MS = 8000;

/**
 * Lo que sonaba la última vez, para poder contrastarlo antes de tocar nada.
 *
 * Mismo patrón que las ventanas: entre que se ofrece el control y el usuario
 * contesta, la canción puede cambiar sola. El main no controla «la sesión 0»:
 * controla la sesión 0 **si sigue siendo la misma** —app, título y artista—, o no
 * toca nada.
 */
let lastSessions: readonly MediaSessionSnapshot[] = [];

/**
 * Las sesiones de medios que hay ahora mismo.
 *
 * Rechaza si el puente no responde en plazo o el proceso falla: quien llama tiene
 * que poder decir «no pude mirar» en vez de recibir una lista vacía que parece
 * «no hay nada sonando».
 */
export async function listMediaSessions(): Promise<readonly MediaSessionSnapshot[]> {
  const sessions = await readSessions();
  lastSessions = sessions;
  return sessions;
}

/**
 * Pide un control a la sesión indicada, y comprueba que sigue siendo la misma.
 *
 * El resultado es lo que dijo la API: si la app devolvió `false`, no se hizo y se
 * contesta así. No se relee el estado después: el cambio de reproducción es
 * asincrónico en la app y comprobarlo justo después daría falsos negativos.
 */
export async function controlMedia(session: number, command: MediaCommand): Promise<ActionResult> {
  const expected = lastSessions[session];
  if (expected === undefined) return { ok: false, failure: 'changed' };

  let current: readonly MediaSessionSnapshot[];
  try {
    current = await readSessions();
  } catch {
    return { ok: false, failure: 'unsupported' };
  }

  const index = current.findIndex((candidate) => sameSession(candidate, expected));
  if (index === -1) return { ok: false, failure: 'changed' };

  lastSessions = current;

  // `replaceAll` y no `replace`: el marcador aparece una sola vez hoy, pero el
  // guion de cierre ya nos enseñó que la segunda aparición quedaba literal.
  const script = CONTROL.replaceAll('__SESSION__', String(index)).replaceAll(
    '__METHOD__',
    CONTROLS[command],
  );

  // Un fallo del puente no puede escapar: si la promesa rechaza, el bucle del
  // renderer se queda sin respuesta y Milo sigue «escuchando» para siempre.
  let raw: string;
  try {
    raw = await runScript(script);
  } catch {
    return { ok: false, failure: 'unsupported' };
  }

  const outcome = JSON.parse(raw) as { ok?: boolean };
  return outcome.ok === true ? { ok: true } : { ok: false, failure: 'unsupported' };
}

/** ¿Sigue siendo la misma sesión? La canción identifica tanto como la app. */
function sameSession(before: MediaSessionSnapshot, after: MediaSessionSnapshot): boolean {
  return (
    before.appId === after.appId && before.title === after.title && before.artist === after.artist
  );
}

async function readSessions(): Promise<readonly MediaSessionSnapshot[]> {
  return parseMediaSessions(await runScript(LIST_SESSIONS));
}

/**
 * Ejecuta un guion fijo y devuelve su salida.
 *
 * Sin `shell: true`: los argumentos van como array y nada se interpreta como línea
 * de comandos. Los marcadores solo se sustituyen por números y por nombres de
 * método de `CONTROLS`.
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
          reject(new Error(`El puente de medios falló: ${error.message}`));
          return;
        }

        resolve(stdout);
      },
    );
  });
}
