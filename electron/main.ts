import { app, BrowserWindow, dialog, ipcMain, Menu, type OpenDialogOptions } from 'electron';
import * as path from 'node:path';

import { parseAction } from '../src/shared/actions';
import { sanitizeMicCalibration } from '../src/shared/audio';
import type { DiagnosticRecord } from '../src/shared/diagnostics';
import type { LearnReceipt, LexiconDraft, LexiconEntry } from '../src/shared/lexicon';
import { checkEntry } from '../src/shared/lexicon';
import { sttKeywords, sttSimilarNames } from '../src/shared/stt-hints';
import {
  CHANNELS,
  type ActionResult,
  type HotkeyRegistration,
  type LexiconLocationResult,
  type LexiconResult,
  type MascotState,
  type MediaAppPreference,
  type MediaAppState,
  type MicCalibration,
  type MiloConfig,
  type SetKeyResult,
  type SpeechClip,
  type SttStatus,
  type TranscribeResult,
} from '../src/shared/ipc';
import { discoverInstalledApps } from './app-index';
import { listWindows } from './accessibility';
import { listMediaSessions } from './media';
import { readConfig, resetConfigCache, writeConfig } from './config';
import { carryDataFiles, ensureDataRoot, setDataRoot } from './data-root';
import { carryDiagnostics, recordDiagnostic } from './diagnostics';
import { executeAction } from './executor';
import { disposeHotkeys, registerHotkey } from './hotkey';
import {
  existsFile,
  lexiconLocation,
  prepareLexicon,
  readLexicon,
  removeEntry,
  setLexiconFolder,
  undoLearning,
  upsertEntry,
} from './lexicon-store';
import { canStoreSecrets, clearSecret, readSecret, writeSecret } from './secrets';
import { getSettingsWindow, openSettingsWindow } from './settings';
import { DeepgramTranscriber, TranscriberError } from './stt/transcriber';
import {
  createMascotWindow,
  endWindowDrag,
  getMascotWindow,
  moveWindowDrag,
  sendToRenderer,
  startWindowDrag,
} from './window';

/** Último estado informado por el renderer. Lo usará la capa de bandeja y logs. */
let lastState: MascotState = 'idle';

/**
 * Cómo quedó el atajo que se registró al arrancar. `null` es "registrado bien".
 *
 * Se guarda porque la ventana se crea justo después y pregunta por él: cuando
 * esto era solo un push, el aviso caía antes de que hubiera a quién avisar.
 */
let startupHotkey: HotkeyRegistration | null = null;

/**
 * Nombre con el que se guarda la clave del proveedor de voz.
 *
 * Un nombre por proveedor y no uno genérico: el día que haya dos, cada clave
 * vive en su archivo y cambiar de proveedor no pisa la anterior.
 */
const STT_SECRET = 'deepgram';

/**
 * Refuerzo de la segunda pasada (D39).
 *
 * Sube solo cuando la primera transcripción no se entendió: el refuerzo es
 * exponencial y, aplicado siempre, haría que Milo «oiga» un nombre que nadie dijo.
 */
const RETRY_INTENSIFIER = 4;

/** Una instancia basta: no guarda estado entre peticiones. */
const transcriber = new DeepgramTranscriber();

/** Estado de la clave, sin revelarla nunca. */
async function sttStatus(): Promise<SttStatus> {
  const configured = (await readSecret(STT_SECRET)) !== null;
  return { configured, provider: configured ? transcriber.provider : null };
}

// Un compañero de escritorio debe ser una sola instancia: dos Milos peleando
// por el mismo atajo global garantizan el bug "a veces funciona".
if (!app.requestSingleInstanceLock()) {
  app.quit();
}

app.on('second-instance', () => {
  const win = getMascotWindow();
  if (win) {
    win.show();
    win.focus();
  }
});

/**
 * La decisión guardada sobre una app, o nada (sin decidir).
 *
 * El `appId` es el AUMID de la sesión; si la persona nunca decidió, devuelve
 * `undefined` y el renderer pregunta.
 */
function prefFor(apps: readonly MediaAppPreference[], appId: string): MediaAppState | undefined {
  return apps.find((app) => app.appId === appId)?.state;
}

function registerIpc(): void {
  ipcMain.handle(CHANNELS.getConfig, () => readConfig());

  // La calibración se valida otra vez aquí. El renderer es nuestro, pero eso no
  // lo hace de fiar, y este es el único sitio por donde un número nuevo entra al
  // `config.json`. Sin objeto usable no se escribe nada: mejor lo anterior que
  // basura.
  ipcMain.handle(CHANNELS.setMicCalibration, (_event, incoming: unknown) => {
    const calibration = sanitizeMicCalibration(incoming);
    if (!calibration) return readConfig();

    const saved = writeConfig({ micCalibration: calibration });
    broadcastMicCalibration(saved.micCalibration);
    return saved;
  });

  ipcMain.handle(CHANNELS.setHotkey, (_event, accelerator: string) => {
    const registration = registerHotkey(accelerator, notifyHotkeyPress);

    // Solo persistimos si el registro funcionó. Guardar un atajo que el sistema
    // rechazó deja la app arrancando sin atajo en el siguiente inicio.
    if (registration.ok) {
      writeConfig({ hotkey: accelerator });
    }

    return registration;
  });

  // La ventana pregunta cómo quedó el atajo de arranque. Por push no servía:
  // el registro ocurre antes de que exista ventana y el aviso se perdía.
  ipcMain.handle(CHANNELS.hotkeyStatus, () => startupHotkey);

  // Lo instalado se lee en cada llamada, sin caché: un índice guardado miente en
  // cuanto el usuario instala o desinstala algo (D20 de la fase 4).
  ipcMain.handle(CHANNELS.installedApps, () => discoverInstalledApps());

  // La foto del escritorio se pide por orden y no se cachea: una lista guardada
  // mentiría en cuanto se abre o cierra una ventana, que es justo lo que se va a
  // hacer con ella. Si el puente falla, el error viaja y el renderer lo dice.
  ipcMain.handle(CHANNELS.windows, () => listWindows());

  // Igual que las ventanas: rechaza si el puente falla, para que el renderer
  // distinga «nada suena» de «no pude mirar». Cada sesión sale anotada con la
  // decisión de la persona (`pref`): el renderer decide sobre eso, no sobre el
  // `config` crudo.
  ipcMain.handle(CHANNELS.mediaSessions, async () => {
    const sessions = await listMediaSessions();
    const apps = readConfig().mediaApps ?? [];
    return sessions.map((session) => ({ ...session, pref: prefFor(apps, session.appId) }));
  });

  // Decidir si una app es reproductor o no. `appId` y `state` se validan aquí,
  // que es la única puerta por la que entra un dato nuevo al config.
  ipcMain.handle(
    CHANNELS.setMediaAppPreference,
    (_event, appId: unknown, name: unknown, state: unknown): MiloConfig => {
      if (typeof appId !== 'string' || appId.trim().length === 0) return readConfig();
      if (typeof name !== 'string') return readConfig();
      if (state !== 'active' && state !== 'blocked') return readConfig();

      const previous = readConfig().mediaApps ?? [];
      const without = previous.filter((entry) => entry.appId !== appId);
      const mediaApps = [...without, { appId, name, state: state as MediaAppState }];
      return writeConfig({ mediaApps });
    },
  );

  // El diagnóstico se escribe al lado del léxico. Un fallo aquí no puede romper
  // una orden: se contesta `false` y la vida sigue.
  ipcMain.handle(CHANNELS.diagnose, async (_event, record: unknown): Promise<boolean> => {
    try {
      return await recordDiagnostic(record as DiagnosticRecord);
    } catch {
      return false;
    }
  });

  ipcMain.on(CHANNELS.setInteractive, (_event, interactive: boolean) => {
    const win = getMascotWindow();
    // `forward: true` sigue enviando mousemove al renderer mientras la ventana
    // es click-through; eso es lo que permite que el personaje "note" el cursor.
    win?.setIgnoreMouseEvents(!interactive, { forward: true });
  });

  // El renderer no manda coordenadas: solo dice cuándo empieza, avanza y
  // termina el gesto. La geometría y el cursor de pantalla viven aquí.
  ipcMain.on(CHANNELS.dragStart, () => startWindowDrag());
  ipcMain.on(CHANNELS.dragMove, () => moveWindowDrag());
  ipcMain.on(CHANNELS.dragEnd, () => endWindowDrag());

  ipcMain.on(CHANNELS.state, (_event, state: MascotState) => {
    lastState = state;
    // Traza solo en desarrollo: en producción no queremos ruido en la consola.
    if (process.env['MILOPET_DEV'] === '1') {
      console.debug('[milo] estado:', lastState);
    }
  });

  ipcMain.handle(CHANNELS.getSttStatus, () => sttStatus());

  ipcMain.handle(CHANNELS.setSttKey, async (_event, key: unknown): Promise<SetKeyResult> => {
    const clean = typeof key === 'string' ? key.trim() : '';
    if (!clean) return { ok: false, failure: 'auth' };

    // Sin cifrado disponible no se guarda nada: un archivo en claro es peor que
    // pedir la clave otra vez.
    if (!(await canStoreSecrets())) return { ok: false, failure: 'unknown' };

    // Se valida antes de guardar: si no, el usuario descubre que la clave está
    // mal a la tercera frase, cuando ya no se acuerda de lo que escribió.
    try {
      await transcriber.verifyKey(clean);
    } catch (error) {
      return {
        ok: false,
        failure: error instanceof TranscriberError ? error.failure : 'unknown',
      };
    }

    try {
      await writeSecret(STT_SECRET, clean);
    } catch {
      return { ok: false, failure: 'unknown' };
    }

    return { ok: true, status: await sttStatus() };
  });

  ipcMain.handle(CHANNELS.clearSttKey, async () => {
    clearSecret(STT_SECRET);
    return sttStatus();
  });

  ipcMain.handle(
    CHANNELS.transcribe,
    async (_event, clip: SpeechClip): Promise<TranscribeResult> => {
      const apiKey = await readSecret(STT_SECRET);
      if (!apiKey) return { ok: false, failure: 'no-key' };

      // El payload viene del renderer: se comprueba que sea lo que dice ser
      // antes de empaquetarlo. Un `Float32Array` vacío produce un WAV inválido.
      if (!(clip?.pcm instanceof Float32Array) || clip.pcm.length === 0) {
        return { ok: false, failure: 'audio' };
      }

      try {
        // El vocabulario sale del léxico: son los nombres que el usuario usa, y
        // son los que el modelo destroza cuando están en inglés. En la segunda
        // pasada se suma lo instalado —un juego que nunca se abrió no está en el
        // léxico— y el refuerzo sube, porque la primera ya falló (D39).
        const learned = (await readLexicon()).map((entry) => entry.canonical);
        // Una respuesta de una tabla cerrada no refuerza ningún nombre (D41):
        // no hay nada que el modelo pueda destrozar y el refuerzo sesga la
        // decodificación hacia otro sitio. Medido: un «sí» con señal volvió vacío.
        const names =
          clip.answer === true
            ? []
            : clip.retry
              ? [
                  ...learned,
                  ...sttSimilarNames(
                    clip.heard ?? '',
                    (await discoverInstalledApps()).map((app) => app.name),
                  ),
                ]
              : learned;

        return {
          ok: true,
          text: await transcriber.transcribe(clip, apiKey, {
            keywords: sttKeywords(names),
            intensifier: clip.retry ? RETRY_INTENSIFIER : 1.5,
          }),
        };
      } catch (error) {
        return {
          ok: false,
          failure: error instanceof TranscriberError ? error.failure : 'unknown',
        };
      }
    },
  );

  ipcMain.handle(CHANNELS.execute, async (_event, payload: unknown): Promise<ActionResult> => {
    // El payload viene del renderer y no se cree: se valida contra el catálogo
    // antes de tocar el sistema. Es la misma puerta que usará un modelo el día
    // que lo haya, así que no hay dos políticas de seguridad que mantener.
    const parsed = parseAction(payload);

    if (!parsed.ok) {
      if (process.env['MILOPET_DEV'] === '1') {
        console.debug('[milo] acción rechazada:', parsed.rejection);
      }
      return { ok: false, failure: 'invalid' };
    }

    return executeAction(parsed.action);
  });

  ipcMain.on(CHANNELS.openSettings, () => openSettingsWindow());

  registerLexiconIpc();

  ipcMain.on(CHANNELS.quit, () => app.quit());
}

/**
 * Avisa a las dos ventanas de que el léxico cambió.
 *
 * Son dos renderers distintos con su propia copia en memoria: la de Milo resuelve
 * órdenes y la de ajustes pinta la lista. Sin este aviso, añadir un nombre en
 * ajustes no lo vería Milo hasta reiniciar, y el usuario concluiría que no se
 * guardó.
 */
function broadcastLexicon(entries: LexiconEntry[]): void {
  for (const win of [getMascotWindow(), getSettingsWindow()]) {
    if (win && !win.isDestroyed()) win.webContents.send(CHANNELS.lexiconChanged, entries);
  }
}

/**
 * Avisa a las dos ventanas de que la calibración del micrófono cambió.
 *
 * Mismo motivo que en el léxico: la ventana que dicta y la de ajustes son
 * renderers distintos. Sin el aviso, calibrar no cambiaría cómo oye Milo hasta
 * reiniciar, y el usuario concluiría que el ajuste no sirve. Se manda también a
 * la que hizo el cambio: lleva el valor ya recortado por el main.
 */
function broadcastMicCalibration(calibration: MicCalibration | undefined): void {
  for (const win of [getMascotWindow(), getSettingsWindow()]) {
    if (win && !win.isDestroyed()) {
      win.webContents.send(CHANNELS.micCalibrationChanged, calibration);
    }
  }
}

function registerLexiconIpc(): void {
  ipcMain.handle(CHANNELS.getLexicon, () => readLexicon());

  ipcMain.handle(
    CHANNELS.addLexiconEntry,
    async (_event, draft: LexiconDraft): Promise<LexiconResult> => {
      // El renderer no se cree: se valida otra vez aquí, con la misma función que
      // usa la gramática al buscar.
      const check = checkEntry(draft);
      if (!check.ok) return { ok: false, failure: check.failure };

      // Con la ruta elegida por el usuario, la carpeta puede no estar: un disco
      // extraíble desconectado. Se dice, en vez de un "no pude guardarlo" genérico.
      if (!(await lexiconLocation()).usable) return { ok: false, failure: 'unreachable' };

      // La existencia del archivo es lo único que el módulo puro no puede saber.
      if (check.entry.target.kind === 'app' && !(await existsFile(check.entry.target.path))) {
        return { ok: false, failure: 'missing' };
      }

      try {
        const applied = await upsertEntry(draft);

        // Un alias que ya es de otro programa no se pisa: se dice, y en el corte 2
        // esto se convierte en la pregunta con la lista de candidatos.
        if (!applied.ok) return { ok: false, failure: applied.failure };

        broadcastLexicon(applied.entries);
        return { ok: true, entries: applied.entries, receipt: applied.receipt };
      } catch {
        return { ok: false, failure: 'unknown' };
      }
    },
  );

  ipcMain.handle(
    CHANNELS.undoLearn,
    async (_event, receipt: LearnReceipt): Promise<LexiconResult> => {
      try {
        const entries = await undoLearning(receipt);
        broadcastLexicon(entries);
        return { ok: true, entries };
      } catch {
        return { ok: false, failure: 'unknown' };
      }
    },
  );

  ipcMain.handle(
    CHANNELS.removeLexiconEntry,
    async (_event, alias: unknown): Promise<LexiconResult> => {
      try {
        const entries = await removeEntry(typeof alias === 'string' ? alias : '');
        broadcastLexicon(entries);
        return { ok: true, entries };
      } catch {
        return { ok: false, failure: 'unknown' };
      }
    },
  );

  // El selector de archivos: una ruta de Windows no se escribe a mano. El
  // diálogo lo maneja el usuario y aquí no se ejecuta nada; la ruta elegida
  // vuelve por `addLexiconEntry`, que es donde se valida de verdad.
  ipcMain.handle(CHANNELS.pickApp, async (event): Promise<string | null> => {
    const options: OpenDialogOptions = {
      title: 'Elige el programa que abre Milo',
      buttonLabel: 'Elegir',
      properties: ['openFile'],
      filters: [{ name: 'Programas', extensions: ['exe', 'lnk'] }],
    };

    const owner = BrowserWindow.fromWebContents(event.sender);
    const result = owner
      ? await dialog.showOpenDialog(owner, options)
      : await dialog.showOpenDialog(options);

    return result.canceled ? null : (result.filePaths[0] ?? null);
  });

  ipcMain.handle(CHANNELS.getLexiconLocation, () => lexiconLocation());

  ipcMain.handle(
    CHANNELS.setLexiconLocation,
    async (_event, folder: unknown): Promise<LexiconLocationResult> => {
      // Lo que llega del renderer no se cree: una ruta vacía no llega al disco.
      if (typeof folder !== 'string' || folder.trim().length === 0) {
        return { ok: false, failure: 'unreachable' };
      }

      // El registro de diagnóstico vive junto al léxico: se captura la carpeta de
      // antes para llevárselo, o la historia quedaría partida en dos.
      const before = await lexiconLocation();
      const result = await setLexiconFolder(folder.trim());

      if (result.ok) {
        const from = path.dirname(before.file);
        const to = path.dirname(result.location.file);
        // Con el léxico se muda todo lo demás: el config, la clave y el registro.
        // Si algo falla aquí, el puntero sigue apuntando a la carpeta vieja y Milo
        // arranca como si no se hubiera mudado nada.
        await carryDiagnostics(from, to);
        carryDataFiles(from, to);
        setDataRoot(to);
        resetConfigCache();
      }

      return result;
    },
  );

  // Mismo diálogo que el de los programas, pero de carpetas y con
  // `createDirectory`: el usuario puede estrenar una carpeta en el otro disco.
  ipcMain.handle(CHANNELS.pickFolder, async (event): Promise<string | null> => {
    const options: OpenDialogOptions = {
      title: 'Elige dónde guardar lo que Milo aprende',
      buttonLabel: 'Elegir carpeta',
      properties: ['openDirectory', 'createDirectory'],
    };

    const owner = BrowserWindow.fromWebContents(event.sender);
    const result = owner
      ? await dialog.showOpenDialog(owner, options)
      : await dialog.showOpenDialog(options);

    return result.canceled ? null : (result.filePaths[0] ?? null);
  });
}

function notifyHotkeyPress(): void {
  sendToRenderer(CHANNELS.hotkey);
}

function startHotkey(): void {
  const { hotkey } = readConfig();
  const registration = registerHotkey(hotkey, notifyHotkeyPress);

  // Se guarda en vez de avisarse: la ventana todavía no existe y el push se
  // perdía. El orden importa, por eso esto corre antes de `createMascotWindow`.
  startupHotkey = registration.ok ? null : registration;
}

void app.whenReady().then(async () => {
  // Necesario para las notificaciones toast de Windows más adelante.
  app.setAppUserModelId('com.milopet.app');
  Menu.setApplicationMenu(null);

  // Antes de abrir ventanas y antes de tocar el config: la carpeta de Milo tiene
  // que estar decidida, porque todo lo que sigue cuelga de ella. La mudanza desde
  // `AppData` solo ocurre aquí, la primera vez.
  const data = ensureDataRoot();
  if (data.moved.length > 0) {
    console.debug(`[milo] datos mudados a ${data.root}: ${data.moved.join(', ')}`);
  }
  for (const failure of data.failed) console.error(`[milo] mudanza incompleta: ${failure}`);

  // Antes de abrir ventanas: el renderer pregunta por el léxico en cuanto carga,
  // y la migración (y la carpeta por defecto) tienen que estar resueltas.
  await prepareLexicon();

  registerIpc();
  // Antes de la ventana: la ventana pregunta por el resultado en cuanto carga,
  // así que tiene que estar decidido cuando eso ocurra.
  startHotkey();
  createMascotWindow();

  app.on('activate', () => {
    if (!getMascotWindow()) createMascotWindow();
  });
});

app.on('window-all-closed', () => {
  app.quit();
});

app.on('will-quit', () => {
  // Sin esto, el atajo global sigue secuestrado después de cerrar la app.
  disposeHotkeys();
});
