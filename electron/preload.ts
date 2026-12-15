/**
 * Script de preload: la ÚNICA superficie a la que puede llegar el renderer.
 *
 * El renderer nunca ve Node, ni `ipcRenderer`, ni ninguna API key. Ve
 * exactamente el objeto `MiloBridge` de abajo, que es una lista blanca de
 * operaciones con nombre.
 *
 * Ojo: este archivo corre en un preload con sandbox, así que solo puede hacer
 * `require('electron')` y un par de módulos internos. Por eso los nombres de
 * canal están duplicados como literales: la cláusula `satisfies` convierte
 * cualquier desajuste con el contrato compartido en un error de compilación en
 * vez de un bug silencioso en ejecución.
 */
import { contextBridge, ipcRenderer } from 'electron';

import type { MiloAction } from '../src/shared/actions';
import type { WindowSnapshot } from '../src/shared/accessibility';
import type { InstalledApp } from '../src/shared/installed';
import type { MediaSessionSnapshot } from '../src/shared/media';
import type { LearnReceipt, LexiconDraft, LexiconEntry } from '../src/shared/lexicon';
import type {
  ActionResult,
  CHANNELS,
  HotkeyRegistration,
  LexiconLocation,
  LexiconLocationResult,
  LexiconResult,
  MascotState,
  MicCalibration,
  MiloBridge,
  MiloConfig,
  SetKeyResult,
  SpeechClip,
  SttStatus,
  TranscribeResult,
} from '../src/shared/ipc';

const CH = {
  hotkey: 'milo:hotkey',
  hotkeyFailed: 'milo:hotkey-failed',
  setInteractive: 'milo:set-interactive',
  getConfig: 'milo:get-config',
  setMicCalibration: 'milo:set-mic-calibration',
  micCalibrationChanged: 'milo:mic-calibration-changed',
  setHotkey: 'milo:set-hotkey',
  hotkeyStatus: 'milo:hotkey-status',
  installedApps: 'milo:installed-apps',
  windows: 'milo:windows',
  mediaSessions: 'milo:media-sessions',
  setMediaAppPreference: 'milo:set-media-app-preference',
  dragStart: 'milo:drag-start',
  dragMove: 'milo:drag-move',
  dragEnd: 'milo:drag-end',
  state: 'milo:state',
  execute: 'milo:execute',
  diagnose: 'milo:diagnose',
  transcribe: 'milo:transcribe',
  getSttStatus: 'milo:stt-status',
  setSttKey: 'milo:set-stt-key',
  clearSttKey: 'milo:clear-stt-key',
  getLexicon: 'milo:get-lexicon',
  addLexiconEntry: 'milo:add-lexicon-entry',
  removeLexiconEntry: 'milo:remove-lexicon-entry',
  undoLearn: 'milo:undo-learn',
  pickApp: 'milo:pick-app',
  pickFolder: 'milo:pick-folder',
  getLexiconLocation: 'milo:lexicon-location',
  setLexiconLocation: 'milo:set-lexicon-location',
  lexiconChanged: 'milo:lexicon-changed',
  openSettings: 'milo:open-settings',
  quit: 'milo:quit',
} as const satisfies { [K in keyof typeof CHANNELS]: (typeof CHANNELS)[K] };

/**
 * Envuelve `ipcRenderer.on` para que el renderer reciba solo el payload, sin el
 * `IpcRendererEvent` (que arrastra referencias internas de Electron), y para
 * devolver una función de baja. Sin esa baja, cada componente que se destruye
 * deja un listener vivo y el proceso main acumula envíos a la nada.
 */
function subscribe<T>(channel: string, handler: (payload: T) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, payload: T) => handler(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

const bridge: MiloBridge = {
  onHotkey: (handler) => subscribe<void>(CH.hotkey, () => handler()),

  onHotkeyFailed: (handler) => subscribe<HotkeyRegistration>(CH.hotkeyFailed, handler),

  setInteractive: (interactive) => ipcRenderer.send(CH.setInteractive, interactive),

  getConfig: () => ipcRenderer.invoke(CH.getConfig) as Promise<MiloConfig>,

  setMicCalibration: (calibration) =>
    ipcRenderer.invoke(CH.setMicCalibration, calibration) as Promise<MiloConfig>,

  onMicCalibrationChanged: (handler) =>
    subscribe<MicCalibration | undefined>(CH.micCalibrationChanged, handler),

  setHotkey: (accelerator) =>
    ipcRenderer.invoke(CH.setHotkey, accelerator) as Promise<HotkeyRegistration>,

  getStartupHotkey: () => ipcRenderer.invoke(CH.hotkeyStatus) as Promise<HotkeyRegistration | null>,

  getInstalledApps: () => ipcRenderer.invoke(CH.installedApps) as Promise<InstalledApp[]>,

  listWindows: () => ipcRenderer.invoke(CH.windows) as Promise<readonly WindowSnapshot[]>,

  listMediaSessions: () =>
    ipcRenderer.invoke(CH.mediaSessions) as Promise<readonly MediaSessionSnapshot[]>,

  setMediaAppPreference: (appId, name, state) =>
    ipcRenderer.invoke(CH.setMediaAppPreference, appId, name, state) as Promise<MiloConfig>,

  diagnose: (record) => ipcRenderer.invoke(CH.diagnose, record) as Promise<boolean>,

  startDrag: () => ipcRenderer.send(CH.dragStart),
  moveDrag: () => ipcRenderer.send(CH.dragMove),
  endDrag: () => ipcRenderer.send(CH.dragEnd),

  setState: (state: MascotState) => ipcRenderer.send(CH.state, state),

  execute: (action: MiloAction) => ipcRenderer.invoke(CH.execute, action) as Promise<ActionResult>,

  transcribe: (clip: SpeechClip) =>
    ipcRenderer.invoke(CH.transcribe, clip) as Promise<TranscribeResult>,

  getSttStatus: () => ipcRenderer.invoke(CH.getSttStatus) as Promise<SttStatus>,

  setSttKey: (key: string) => ipcRenderer.invoke(CH.setSttKey, key) as Promise<SetKeyResult>,

  clearSttKey: () => ipcRenderer.invoke(CH.clearSttKey) as Promise<SttStatus>,

  getLexicon: () => ipcRenderer.invoke(CH.getLexicon) as Promise<LexiconEntry[]>,

  addLexiconEntry: (draft: LexiconDraft) =>
    ipcRenderer.invoke(CH.addLexiconEntry, draft) as Promise<LexiconResult>,

  removeLexiconEntry: (alias: string) =>
    ipcRenderer.invoke(CH.removeLexiconEntry, alias) as Promise<LexiconResult>,

  undoLearn: (receipt: LearnReceipt) =>
    ipcRenderer.invoke(CH.undoLearn, receipt) as Promise<LexiconResult>,

  onLexiconChanged: (handler) => subscribe<LexiconEntry[]>(CH.lexiconChanged, handler),

  pickApp: () => ipcRenderer.invoke(CH.pickApp) as Promise<string | null>,

  getLexiconLocation: () => ipcRenderer.invoke(CH.getLexiconLocation) as Promise<LexiconLocation>,

  setLexiconLocation: (folder: string) =>
    ipcRenderer.invoke(CH.setLexiconLocation, folder) as Promise<LexiconLocationResult>,

  pickFolder: () => ipcRenderer.invoke(CH.pickFolder) as Promise<string | null>,

  openSettings: () => ipcRenderer.send(CH.openSettings),

  quit: () => ipcRenderer.send(CH.quit),
};

// `exposeInMainWorld` publica el objeto como `window.milo` dentro del renderer.
// Nada más cruza la frontera: ni `ipcRenderer`, ni `require`, ni `process`.
contextBridge.exposeInMainWorld('milo', bridge);
