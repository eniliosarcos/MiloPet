import { InjectionToken } from '@angular/core';

import {
  DEFAULT_HOTKEY,
  type HotkeyRegistration,
  type MicCalibration,
  type MiloBridge,
  type MiloConfig,
} from '../../../shared/ipc';
import type { LexiconEntry } from '../../../shared/lexicon';
import { applyEntry, checkEntry, removeName, undoLearn } from '../../../shared/lexicon';

/**
 * Sustituto que se usa cuando la app corre en un navegador normal
 * (`ng serve` en Chrome).
 *
 * No es un lujo: permite iterar el diseño del personaje y la máquina de estados
 * con hot reload completo, sin arrancar Electron en cada ajuste.
 *
 * Aquí no hay ventana que hacer click-through, ni proceso main al que reportar,
 * ni app que cerrar: esos métodos quedan vacíos a propósito.
 */
function createBrowserBridge(): MiloBridge {
  const hotkeyHandlers = new Set<() => void>();
  const failureHandlers = new Set<(failure: HotkeyRegistration) => void>();
  const lexiconHandlers = new Set<(entries: LexiconEntry[]) => void>();
  const calibrationHandlers = new Set<(calibration: MicCalibration | undefined) => void>();
  let config: MiloConfig = { hotkey: DEFAULT_HOTKEY };
  /** El léxico del navegador: en memoria, se pierde al recargar. */
  let learned: LexiconEntry[] = [];

  // Equivalente en navegador del atajo global: aquí sí se puede escuchar el
  // teclado directamente sobre la página.
  window.addEventListener('keydown', (event) => {
    if (event.ctrlKey && event.shiftKey && event.code === 'Space') {
      event.preventDefault();
      hotkeyHandlers.forEach((handler) => handler());
    }
  });

  return {
    onHotkey(handler) {
      hotkeyHandlers.add(handler);
      return () => {
        hotkeyHandlers.delete(handler);
      };
    },
    onHotkeyFailed(handler) {
      failureHandlers.add(handler);
      return () => {
        failureHandlers.delete(handler);
      };
    },
    setInteractive() {
      // En un navegador no hay ventana que hacer click-through.
    },
    async getConfig() {
      return config;
    },
    async setMicCalibration(calibration) {
      config = { ...config, micCalibration: calibration };
      for (const handler of calibrationHandlers) handler(config.micCalibration);
      return config;
    },
    onMicCalibrationChanged(handler) {
      calibrationHandlers.add(handler);
      return () => {
        calibrationHandlers.delete(handler);
      };
    },
    async setHotkey(accelerator) {
      config = { ...config, hotkey: accelerator };
      return { ok: true, accelerator };
    },
    async getStartupHotkey() {
      // En un navegador no hay atajo global que registrar, así que nunca falla.
      return null;
    },
    async getInstalledApps() {
      // En un navegador no hay menú Inicio que leer: el índice llega vacío y
      // Milo se comporta como antes, solo con el léxico.
      return [];
    },
    async listWindows() {
      // En un navegador no hay escritorio que mirar. Se devuelve una lista vacía
      // —«no hay ventanas»— y no un fallo: aquí no existe el puente, no está roto.
      return [];
    },
    async listMediaSessions() {
      // Aquí no hay sesión de medios del sistema: la lista vacía dice «nada
      // suena», que es la verdad del navegador, no un error del puente.
      return [];
    },
    async setMediaAppPreference(appId, name, state) {
      // En el navegador la preferencia vive en memoria, como el léxico.
      config = {
        ...config,
        mediaApps: [
          ...(config.mediaApps ?? []).filter((entry) => entry.appId !== appId),
          { appId, name, state },
        ],
      };
      return config;
    },
    async diagnose() {
      // Sin proceso main no hay archivo al que escribir. Se contesta `false`
      // (no se guardó) en vez de fingir que sí.
      return false;
    },
    startDrag() {
      // En un navegador no hay ventana de Electron que mover. El gesto sigue
      // funcionando en la página (captura de puntero incluida), solo que sin
      // efecto visible.
    },
    moveDrag() {
      // Ver `startDrag`: no hay proceso main al que pedir el movimiento.
    },
    endDrag() {
      // Ver `startDrag`: no hay posición que guardar.
    },
    setState() {
      // No hay proceso main al que informar.
    },
    async execute(action) {
      // En un navegador solo se puede abrir una pestaña: sirve para probar la
      // gramática en `dev:web`. Lanzar un programa no está en nuestra mano.
      if (action.kind !== 'openUrl') return { ok: false, failure: 'unsupported' };

      const opened = window.open(action.url, '_blank');

      // El navegador devuelve null cuando bloquea la pestaña, que es la forma
      // que tiene de decir "esto no lo abrí".
      if (!opened) return { ok: false, failure: 'unknown' };

      opened.opener = null;
      return { ok: true };
    },
    async transcribe() {
      // Sin proceso main no hay proveedor ni clave: el navegador sirve para
      // pulir el personaje, no para hablarle.
      return { ok: false, failure: 'no-key' };
    },
    async getSttStatus() {
      return { configured: false, provider: null };
    },
    async setSttKey() {
      // La clave viaja cifrada por el proceso main; aquí no hay dónde guardarla.
      return { ok: false, failure: 'unknown' };
    },
    async clearSttKey() {
      return { configured: false, provider: null };
    },
    async getLexicon() {
      // En el navegador el léxico vive en memoria y se pierde al recargar: sirve
      // para probar la gramática, no para guardar nada.
      return [...learned];
    },
    async addLexiconEntry(draft) {
      const check = checkEntry(draft);
      if (!check.ok) return { ok: false, failure: check.failure };

      const applied = applyEntry(learned, check.entry);
      if (!applied.ok) return { ok: false, failure: applied.failure };

      learned = [...applied.entries];
      lexiconHandlers.forEach((handler) => handler(learned));
      return { ok: true, entries: learned, receipt: applied.receipt };
    },
    async removeLexiconEntry(alias) {
      learned = removeName(learned, alias);
      lexiconHandlers.forEach((handler) => handler(learned));
      return { ok: true, entries: learned };
    },
    async undoLearn(receipt) {
      learned = undoLearn(learned, receipt);
      lexiconHandlers.forEach((handler) => handler(learned));
      return { ok: true, entries: learned };
    },
    onLexiconChanged(handler) {
      lexiconHandlers.add(handler);
      return () => {
        lexiconHandlers.delete(handler);
      };
    },
    async pickApp() {
      // En el navegador no hay diálogo del sistema. Se devuelve null, que es lo
      // mismo que cancelar, y la pantalla de ajustes sigue siendo maquetable.
      return null;
    },
    async getLexiconLocation() {
      return { file: 'En memoria: solo en el navegador', usable: true };
    },
    async setLexiconLocation() {
      // Sin proceso main no hay archivo que mover; el léxico del navegador se
      // pierde al recargar de todos modos.
      return { ok: false, failure: 'unknown' };
    },
    async pickFolder() {
      return null;
    },
    openSettings() {
      // En el navegador la pantalla de ajustes es la misma página con otra
      // query, así que basta con recargar: útil para maquetarla.
      window.location.assign('?settings=1');
    },
    quit() {
      // No hay app que cerrar.
    },
  };
}

/**
 * El puente que expone el preload de Electron, o su sustituto de navegador.
 *
 * `inject(MILO)` en cualquier componente o servicio devuelve `window.milo` si
 * existe. Así el mismo código de la app funciona en los dos entornos sin un
 * solo `if (window.milo)` repartido por el código.
 */
export const MILO = new InjectionToken<MiloBridge>('MILO', {
  providedIn: 'root',
  factory: () => (window as Window & { milo?: MiloBridge }).milo ?? createBrowserBridge(),
});
