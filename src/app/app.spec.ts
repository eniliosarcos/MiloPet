import { ComponentFixture, TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import type { MiloAction } from '../shared/actions';
import type { DiagnosticRecord } from '../shared/diagnostics';
import type {
  ActionFailure,
  HotkeyRegistration,
  MediaAppPreference,
  MediaAppState,
  MiloBridge,
  SpeechClip,
  SttFailure,
  TranscribeResult,
} from '../shared/ipc';
import type { InstalledApp } from '../shared/installed';
import type { LexiconEntry } from '../shared/lexicon';
import { applyEntry, checkEntry, undoLearn } from '../shared/lexicon';
import type { MediaSessionSnapshot } from '../shared/media';
import type { WindowSnapshot } from '../shared/accessibility';
import { App } from './app';
import {
  VOICE,
  type CaptureResult,
  type ListenOptions,
  type VoiceCapture,
} from './core/audio/capture';
import { MILO } from './core/milo/milo-bridge';

/** Un acceso del menú Inicio, ya con la forma que entrega el índice. */
const installedApp = (name: string, path: string): InstalledApp => ({
  name,
  launch: { kind: 'app', path },
});

/** La ruta de un acceso, para comparar contra lo que se ejecutó. */
const pathOf = (app: InstalledApp): string => (app.launch.kind === 'app' ? app.launch.path : '');

/**
 * Sustituto mínimo del puente de Electron, para poder probar la máquina de
 * estados sin abrir una ventana real.
 *
 * La transcripción es una promesa que el test resuelve a mano: así se puede
 * comprobar que `thinking` dura lo que dura el proveedor y no un temporizador.
 */
function createFakeBridge() {
  let press: (() => void) | null = null;
  /** Pasos del arrastre en orden: `start`, `move`, `end`. */
  const drag: string[] = [];
  let settingsOpened = 0;
  /** Acciones que el bucle mandó ejecutar, en orden. */
  const executed: MiloAction[] = [];
  /** Fallo que devolverá la próxima ejecución; `null` es «salió bien». */
  let executeFailure: ActionFailure | null = null;
  /** Transcripción pendiente: la resuelve el test con `respond` o `reject`. */
  /**
   * Transcripciones pendientes, en orden.
   *
   * Es una cola y no un hueco: la segunda pasada del STT (D39) pide otra
   * transcripción del mismo audio, y el test tiene que poder contestar a las dos.
   */
  const pendingAnswers: ((result: TranscribeResult) => void)[] = [];
  /** Cuántas veces se pidió transcribir: la segunda pasada se ve aquí. */
  let transcriptionCount = 0;
  /** Los audios que se mandaron a transcribir, en orden: interesa qué vocabulario llevan. */
  const clips: SpeechClip[] = [];
  /** Si la segunda pasada se cierra sola (tests que no la prueban). */
  let autoEmptyRetries = true;
  /** Cómo quedó el atajo de arranque; `null` es "se registró bien". */
  let startupHotkey: HotkeyRegistration | null = null;
  /** Lo que el equipo tiene instalado según el menú Inicio. */
  let installed: InstalledApp[] = [];
  /** Lo que se guardó en el léxico, en orden. */
  const learned: { alias: string; canonical?: string; path?: string; url?: string }[] = [];
  /** El léxico en memoria del falso, con su forma v2. */
  let lexicon: LexiconEntry[] = [];
  /** Lo que el léxico tiene al arrancar, para probar dudas entre dos programas. */
  let lexiconSeed: LexiconEntry[] = [];
  /** Lo que el renderer mandó al archivo de diagnóstico, en orden. */
  const diagnosed: DiagnosticRecord[] = [];
  /** Las sesiones de medios que el falso dice que existen. */
  let media: MediaSessionSnapshot[] = [];
  /** Las preferencias de apps de medios guardadas. */
  let mediaPrefs: MediaAppPreference[] = [];
  /** Las ventanas que el falso dice que existen. */
  let windows: WindowSnapshot[] = [];

  const bridge: MiloBridge = {
    onHotkey(handler) {
      press = handler;
      return () => {
        press = null;
      };
    },
    onHotkeyFailed() {
      return () => undefined;
    },
    setInteractive() {
      /* sin efecto */
    },
    async getConfig() {
      return { hotkey: 'CommandOrControl+Shift+Space' };
    },
    async setMicCalibration(calibration) {
      return { hotkey: 'CommandOrControl+Shift+Space', micCalibration: calibration };
    },
    onMicCalibrationChanged() {
      return () => undefined;
    },
    async setHotkey(accelerator) {
      return { ok: true, accelerator };
    },
    async getStartupHotkey() {
      return startupHotkey;
    },
    async getInstalledApps() {
      return installed;
    },
    async listWindows() {
      // Sin ventanas por defecto: los tests de esta capa no miran el escritorio.
      // La lectura por accesibilidad se prueba en `accessibility.spec.ts` y en la
      // ventana; quien la necesite, la pone con `setWindows`.
      return windows;
    },
    async listMediaSessions() {
      // Como el main: cada sesión sale anotada con la decisión guardada. Sin
      // decisión, queda con el `pref` que traiga (ausente = sin decidir).
      return media.map((session) => {
        const decided = mediaPrefs.find((entry) => entry.appId === session.appId);
        return decided ? { ...session, pref: decided.state } : session;
      });
    },
    async setMediaAppPreference(appId, name, state) {
      mediaPrefs = [...mediaPrefs.filter((entry) => entry.appId !== appId), { appId, name, state }];
      return { hotkey: 'CommandOrControl+Shift+Space', mediaApps: mediaPrefs };
    },
    async diagnose(record) {
      diagnosed.push(record);
      return true;
    },
    startDrag() {
      drag.push('start');
    },
    moveDrag() {
      drag.push('move');
    },
    endDrag() {
      drag.push('end');
    },
    setState() {
      /* sin efecto */
    },
    async execute(action) {
      executed.push(action);
      return executeFailure === null
        ? { ok: true }
        : { ok: false as const, failure: executeFailure };
    },
    transcribe(clip) {
      transcriptionCount += 1;
      clips.push(clip);

      // La segunda pasada (D39) se cierra vacía salvo que el test la controle:
      // los tests que no la prueban así siguen viendo el resultado de la primera.
      if (clip?.retry === true && autoEmptyRetries) {
        return Promise.resolve({ ok: true as const, text: '' });
      }

      return new Promise<TranscribeResult>((resolve) => {
        pendingAnswers.push(resolve);
      });
    },
    async getSttStatus() {
      return { configured: true, provider: 'deepgram' };
    },
    async setSttKey() {
      return { ok: true, status: { configured: true, provider: 'deepgram' } };
    },
    async clearSttKey() {
      return { configured: false, provider: null };
    },
    async getLexicon() {
      return lexiconSeed;
    },
    async addLexiconEntry(draft) {
      learned.push(draft);

      const check = checkEntry(draft);
      if (!check.ok) return { ok: false as const, failure: check.failure };

      const applied = applyEntry(lexicon, check.entry);
      if (!applied.ok) return { ok: false as const, failure: applied.failure };

      lexicon = [...applied.entries];
      return { ok: true as const, entries: lexicon, receipt: applied.receipt };
    },
    async undoLearn(receipt) {
      lexicon = undoLearn(lexicon, receipt);
      return { ok: true as const, entries: lexicon };
    },
    async removeLexiconEntry() {
      return { ok: true, entries: [] };
    },
    onLexiconChanged() {
      return () => undefined;
    },
    async pickApp() {
      return null;
    },
    async getLexiconLocation() {
      return { file: 'C:\\Documents\\Milo\\lexicon.json', usable: true };
    },
    async setLexiconLocation() {
      return { ok: false, failure: 'same' };
    },
    async pickFolder() {
      return null;
    },
    openSettings() {
      settingsOpened += 1;
    },
    quit() {
      /* sin efecto */
    },
  };

  return {
    bridge,
    drag,
    executed,
    diagnosed,
    pressHotkey: () => press?.(),
    /** La próxima ejecución del puente devuelve este fallo una vez. */
    failNextExecute(failure: ActionFailure) {
      executeFailure = failure;
    },
    setStartupHotkey(failure: HotkeyRegistration | null) {
      startupHotkey = failure;
    },
    setInstalledApps(apps: InstalledApp[]) {
      installed = apps;
    },
    setLexiconSeed(entries: LexiconEntry[]) {
      lexiconSeed = entries;
      lexicon = entries;
    },
    learned,
    get lexicon() {
      return lexicon;
    },
    get settingsOpened() {
      return settingsOpened;
    },
    get transcribing() {
      return pendingAnswers.length > 0;
    },
    get transcriptions() {
      return transcriptionCount;
    },
    get clips() {
      return clips;
    },
    respond(text: string) {
      pendingAnswers.shift()?.({ ok: true, text });
    },
    /** Contesta solo a la transcripción pendiente y deja controlar la segunda pasada. */
    respondOnce(text: string) {
      autoEmptyRetries = false;
      pendingAnswers.shift()?.({ ok: true, text });
    },
    reject(failure: SttFailure) {
      pendingAnswers.shift()?.({ ok: false, failure });
    },
    setMediaSessions(sessions: MediaSessionSnapshot[]) {
      // Sin `pref` se asume activo: es el estado que tenían las sesiones antes
      // de la configuración por app, y así los tests de medios siguen pasando.
      media = sessions.map((session) =>
        session.pref === undefined ? { ...session, pref: 'active' as const } : session,
      );
    },
    /** Igual que `setMediaSessions`, pero deja el `pref` tal cual (para lo no decidido). */
    setMediaSessionsRaw(sessions: MediaSessionSnapshot[]) {
      media = sessions;
    },
    setWindows(list: WindowSnapshot[]) {
      windows = list;
    },
    get mediaPrefs() {
      return mediaPrefs;
    },
  };
}

/**
 * Micrófono de mentira.
 *
 * jsdom no tiene `getUserMedia`, y aunque lo tuviera no queremos un dispositivo
 * real en CI. El test decide cuándo termina la frase (`heard`), cuándo no se dijo
 * nada (`silent`) y cuándo el permiso falla (`broken`).
 */
function createFakeVoice() {
  let settle: ((result: CaptureResult) => void) | null = null;
  let reject: ((error: Error) => void) | null = null;
  let listening = false;
  /** Lo que el bucle pidió al micro: interesa el tope de una respuesta. */
  let options: ListenOptions | undefined;

  /** Muestras de relleno: el VAD no se prueba aquí, solo el cableado. */
  const clip = (heardSpeech: boolean, durationMs: number): CaptureResult => ({
    heardSpeech,
    durationMs,
    pcm: new Float32Array(16),
    sampleRate: 48_000,
    // Pico bajo cuando no se oyó nada: es lo que el test espera distinguir.
    peak: heardSpeech ? 0.08 : 0.002,
    // Sin calibración no hay recorte: ×1, el comportamiento de siempre.
    gain: 1,
    // Un umbral de manual: el test no juzga el VAD, solo el cableado.
    floor: 0.003,
    threshold: 0.012,
    // El nivel más alto medido acompaña a lo oído: sin voz no hay nivel que medir,
    // y con voz hay margen sobre el umbral. Antes decía 0.08 siempre, así que el
    // falso afirmaba «nadie habló» con nivel de sobra.
    loudest: heardSpeech ? 0.08 : 0.002,
    closeReason: 'silence',
  });

  const capture: VoiceCapture = {
    listen(config) {
      listening = true;
      options = config;
      return new Promise<CaptureResult>((resolve, fail) => {
        settle = (result) => {
          listening = false;
          settle = null;
          reject = null;
          resolve(result);
        };
        reject = (error) => {
          listening = false;
          settle = null;
          reject = null;
          fail(error);
        };
      });
    },
    dispose() {
      listening = false;
      settle = null;
      reject = null;
    },
  };

  return {
    capture,
    get listening() {
      return listening;
    },
    get lastOptions() {
      return options;
    },
    heard(durationMs = 1200) {
      settle?.(clip(true, durationMs));
    },
    silent(loudest = 0.002) {
      // El nivel más alto medido decide si la escucha falló por falta de señal o
      // porque el VAD no se sostuvo: el test elige cuál de las dos.
      settle?.({ ...clip(false, 6000), loudest });
    },
    /** Simula que el VAD dio la frase por empezada, sin terminar la escucha. */
    speaking() {
      options?.onSpeech?.();
    },
    broken(message = 'No tengo permiso para usar el micrófono.') {
      reject?.(new Error(message));
    },
  };
}

/**
 * Deja correr las microtareas.
 *
 * Cada `await` de la cadena cuesta una vuelta, y la cadena tiene varios
 * eslabones (captura → transcripción → órdenes → ejecución). Se dan de sobra en
 * vez de contar eslabones: contar acopla el test a cómo esté troceada la
 * implementación, y el test debe fallar por lo que hace, no por cuántos `await`
 * tenga por dentro.
 */
async function flush(): Promise<void> {
  for (let tick = 0; tick < 8; tick += 1) await Promise.resolve();
}

/**
 * jsdom no implementa la captura de puntero. El componente la usa para no
 * perder el gesto cuando el cursor sale de la ventana, así que aquí se simula:
 * lo que se prueba es la máquina de estados, no la implementación del navegador.
 */
function stubPointerCapture(): void {
  Object.defineProperty(HTMLElement.prototype, 'setPointerCapture', {
    value: () => undefined,
    writable: true,
    configurable: true,
  });
}

/**
 * jsdom tampoco tiene `PointerEvent`. Un `MouseEvent` con `pointerId` añadido
 * basta: Angular solo escucha el nombre del evento y el código lee `button`,
 * `buttons` y `currentTarget`.
 */
function pointer(type: string, init: MouseEventInit = {}, pointerId = 1): MouseEvent {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, ...init });
  Object.defineProperty(event, 'pointerId', { value: pointerId });
  return event;
}

/**
 * Tiempos del bucle, repetidos aquí a propósito: si cambian en
 * `core/interaction/interaction.ts`, el test falla.
 *
 * `thinking` ya no está: su duración la decide el proveedor de voz.
 */
const BUBBLE_VISIBLE_MS = 4000;
const BUBBLE_FADE_MS = 420;
const ERROR_MS = 4200;
const DRAG_MAX_MS = 30_000;
/** Tope duro de la escucha de una respuesta (D6). */
const ANSWER_MS = 8000;
/** Tope de cada página de la lista: leer tres nombres no cabe en cuatro segundos (D23). */
const LIST_ANSWER_MS = 10_000;

const findBubble = (fixture: ComponentFixture<App>) =>
  fixture.nativeElement.querySelector('.bubble') as HTMLElement | null;

const stateOf = (fixture: ComponentFixture<App>) =>
  (fixture.nativeElement.querySelector('.stage') as HTMLElement).getAttribute('data-state');

describe('App', () => {
  let fake: ReturnType<typeof createFakeBridge>;
  let voice: ReturnType<typeof createFakeVoice>;

  beforeEach(async () => {
    fake = createFakeBridge();
    voice = createFakeVoice();
    stubPointerCapture();

    await TestBed.configureTestingModule({
      imports: [App],
      // El token MILO se reemplaza por el falso: la app no sabe que no hay
      // Electron detrás. Lo mismo con el micrófono, que en jsdom no existe.
      providers: [
        { provide: MILO, useValue: fake.bridge },
        { provide: VOICE, useValue: voice.capture },
      ],
    }).compileComponents();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /**
   * Deja a Milo esperando una respuesta.
   *
   * «goooogle» está a dos letras de «google»: no se atreve a abrirlo, pero sabe
   * qué preguntar. Es el único camino que hoy deja una pregunta abierta.
   */
  async function waitForQuestion(fixture: ComponentFixture<App>): Promise<void> {
    fake.pressHotkey();
    fixture.detectChanges();
    voice.heard();
    await flush();
    fixture.detectChanges();
    fake.respond('abre goooogle');
    await flush();
    fixture.detectChanges();
  }

  it('dibuja al personaje en estado idle', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    expect(stateOf(fixture)).toBe('idle');
    expect(fixture.nativeElement.querySelector('app-mascot')).toBeTruthy();
  });

  it('empieza a escuchar cuando se dispara el atajo', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    fake.pressHotkey();
    fixture.detectChanges();

    // `listening` significa "micrófono abierto", no "esperando 1,5 s".
    expect(stateOf(fixture)).toBe('listening');
    expect(voice.listening).toBe(true);
  });

  it('sigue escuchando hasta que el VAD cierra la frase', async () => {
    vi.useFakeTimers();
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    fake.pressHotkey();
    fixture.detectChanges();

    // El reloj avanza y el estado no cambia: no hay constante que lo apague.
    vi.advanceTimersByTime(5000);
    fixture.detectChanges();
    expect(stateOf(fixture)).toBe('listening');

    voice.heard();
    await flush();
    fixture.detectChanges();
    expect(stateOf(fixture)).toBe('thinking');
  });

  it('piensa mientras el proveedor transcribe, no un tiempo fijo', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    fake.pressHotkey();
    fixture.detectChanges();
    voice.heard();
    await flush();
    fixture.detectChanges();

    // La transcripción está en vuelo: nadie la ha resuelto todavía.
    expect(stateOf(fixture)).toBe('thinking');
    expect(fake.transcribing).toBe(true);

    fake.respond('abre youtube');
    await flush();
    fixture.detectChanges();

    // Abrir algo tarda milisegundos: no hay `acting` fingiendo esfuerzo.
    expect(stateOf(fixture)).toBe('idle');
    expect(findBubble(fixture)?.textContent?.trim()).toBe('Abriendo youtube.com.');
    expect(fake.executed).toEqual([{ kind: 'openUrl', url: 'https://youtube.com' }]);
  });

  it('muestra el resultado de la orden y lo desvanece solo', async () => {
    vi.useFakeTimers();
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    fake.pressHotkey();
    fixture.detectChanges();
    voice.heard();
    await flush();
    fixture.detectChanges();
    fake.respond('abre youtube');
    await flush();
    fixture.detectChanges();

    expect(stateOf(fixture)).toBe('idle');
    expect(findBubble(fixture)?.textContent?.trim()).toBe('Abriendo youtube.com.');

    // Un segundo antes del límite el mensaje sigue entero.
    vi.advanceTimersByTime(BUBBLE_VISIBLE_MS - 1000);
    fixture.detectChanges();
    expect(findBubble(fixture)?.classList.contains('bubble-wrap--leaving')).toBe(false);

    // Al cumplirse el tiempo entra en desvanecido, pero aún se lee.
    vi.advanceTimersByTime(1000);
    fixture.detectChanges();
    expect(findBubble(fixture)?.closest('.bubble-wrap--leaving')).not.toBeNull();

    // Terminado el desvanecido, desaparece del DOM.
    vi.advanceTimersByTime(BUBBLE_FADE_MS);
    fixture.detectChanges();
    expect(findBubble(fixture)).toBeNull();
  });

  it('cuando no entiende, devuelve lo que oyó para poder corregirlo', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    fake.pressHotkey();
    fixture.detectChanges();
    voice.heard();
    await flush();
    fixture.detectChanges();
    fake.respond('Hola Milo');
    await flush();
    fixture.detectChanges();

    // El eco es el único diagnóstico que queda al quitar la transcripción de la
    // burbuja: sin él, un fallo de reconocimiento es invisible.
    const bubble = findBubble(fixture);
    expect(bubble?.getAttribute('data-tone')).toBe('error');
    expect(bubble?.textContent).toContain('No te entendí');
    expect(bubble?.textContent).toContain('Hola Milo');
    expect(fake.executed).toEqual([]);
  });

  it('un verbo pegado que solo encaja a una letra no inventa un objeto', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    fake.pressHotkey();
    fixture.detectChanges();
    voice.heard();
    await flush();
    fixture.detectChanges();
    fake.respond('adrenalin');
    await flush();
    await flush();
    fixture.detectChanges();

    // «adre» está a una letra de «abre», así que el separador partía la palabra y
    // el mensaje nombraba «nalin»: algo que nadie dijo. Se busca igual —el objeto
    // puede ser un nombre instalado— pero se nombra lo que se dictó.
    const bubble = findBubble(fixture);
    expect(bubble?.textContent).toContain('adrenalin');
    expect(bubble?.textContent).not.toContain('«nalin»');
    expect(fake.executed).toEqual([]);
  });

  it('no responde si no se oyó nada', async () => {
    vi.useFakeTimers();
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    fake.pressHotkey();
    fixture.detectChanges();
    voice.silent();
    await flush();
    fixture.detectChanges();

    // Pulsar y callarse no es un error: se vuelve a idle sin mensaje.
    expect(stateOf(fixture)).toBe('idle');
    expect(findBubble(fixture)).toBeNull();

    // Pero deja rastro: sin esta línea, «pulsé y no pasó nada» no se puede
    // distinguir de «el VAD no abrió aunque estaba hablando».
    expect(fake.diagnosed).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ event: 'speech', failure: 'timeout', gain: 1 }),
      ]),
    );

    // Y el bucle queda libre para la siguiente pulsación.
    fake.pressHotkey();
    fixture.detectChanges();
    expect(stateOf(fixture)).toBe('listening');
  });

  it('explica el micrófono sin calibrar cuando no te oyó, y solo una vez por micro', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    const razer = { deviceLabel: 'Microphone (Razer Barracuda X)' };

    fake.pressHotkey();
    fixture.detectChanges();
    // La captura avisa de que el recorte no se aplicó: este micro no es el calibrado.
    voice.lastOptions?.onGainMiss?.(razer);
    voice.heard();
    await flush();
    fixture.detectChanges();
    // Hubo voz pero el proveedor no devolvió texto: «no te oí bien».
    fake.respond('');

    await flush();
    fixture.detectChanges();

    // El aviso explica el fallo en vez de dejarlo en un «prueba otra vez».
    expect(findBubble(fixture)?.textContent).toContain('no está calibrado');
    // Y el registro guarda lo que se dijo de verdad: si guardara el mensaje sin el
    // aviso, el log mentiría sobre lo que vio el usuario.
    expect(fake.diagnosed.at(-1)).toMatchObject({
      event: 'speech',
      failure: 'empty',
      message: expect.stringContaining('no está calibrado'),
    });

    // Mismo micrófono y mismo fallo: el aviso se repite, porque callarse deja al
    // usuario repitiendo una orden que no puede funcionar.
    fake.pressHotkey();
    fixture.detectChanges();
    voice.lastOptions?.onGainMiss?.(razer);
    voice.heard();
    await flush();
    fixture.detectChanges();
    fake.respond('');
    await flush();
    fixture.detectChanges();

    expect(findBubble(fixture)?.textContent).toContain('no está calibrado');
    expect(fake.diagnosed.at(-1)).toMatchObject({
      event: 'speech',
      failure: 'empty',
      message: expect.stringContaining('no está calibrado'),
    });
  });

  it('avisa también cuando la escucha no abre con nivel de sobra', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    fake.pressHotkey();
    fixture.detectChanges();
    // El ajuste no se aplica y hubo voz de sobra (0.08 contra un umbral de 0.012),
    // pero el VAD no la sostuvo: la escucha muere por `maxWait`.
    voice.lastOptions?.onGainMiss?.({ deviceLabel: 'Microphone (Razer Barracuda X)' });
    voice.silent(0.08);
    await flush();
    fixture.detectChanges();

    // Callarse aquí se parece demasiado a que Milo esté roto.
    expect(findBubble(fixture)?.textContent).toContain('no está calibrado');
    expect(fake.diagnosed.at(-1)).toMatchObject({
      event: 'speech',
      failure: 'timeout',
      message: expect.stringContaining('no está calibrado'),
    });
  });

  it('con el ajuste aplicado, un timeout con nivel avisa de que la voz no aguantó', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    fake.pressHotkey();
    fixture.detectChanges();
    // Aquí el recorte SÍ se aplicó: nunca se llama a `onGainMiss`.
    voice.silent(0.08);
    await flush();
    fixture.detectChanges();

    // No puede culpar a la calibración, pero tampoco puede callarse: el consejo es
    // hablar más alto o más cerca.
    const bubble = findBubble(fixture);
    expect(bubble?.textContent).toContain('No llegué a oírte');
    expect(bubble?.textContent).not.toContain('no está calibrado');
    expect(fake.diagnosed.at(-1)).toMatchObject({ event: 'speech', failure: 'timeout' });
  });

  it('se queda mudo cuando de verdad no hubo señal', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    fake.pressHotkey();
    fixture.detectChanges();
    // Ajuste sin aplicar, pero el nivel ni se acercó al umbral: pulsaste y callaste.
    voice.lastOptions?.onGainMiss?.({ deviceLabel: 'Microphone (Razer Barracuda X)' });
    voice.silent(0.002);
    await flush();
    fixture.detectChanges();

    expect(stateOf(fixture)).toBe('idle');
    expect(findBubble(fixture)).toBeNull();
  });

  it('pregunta en vez de enfadarse cuando solo tiene una pista', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    fake.pressHotkey();
    fixture.detectChanges();
    voice.heard();
    await flush();
    fixture.detectChanges();
    // "goooogle" está a dos letras de "google": no se atreve a abrirlo, pero
    // sabe qué preguntar.
    fake.respond('abre goooogle');
    await flush();
    fixture.detectChanges();

    const bubble = findBubble(fixture);
    expect(stateOf(fixture)).toBe('asking');
    expect(bubble?.getAttribute('data-tone')).toBe('neutral');
    expect(bubble?.textContent).toContain('¿Era google?');
    expect(fake.executed).toEqual([]);
  });

  it('abre lo sugerido cuando se contesta que sí, sin volver a pulsar nada', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    await waitForQuestion(fixture);
    expect(stateOf(fixture)).toBe('asking');

    // El micrófono se abrió solo y con el tope duro de cuatro segundos (D6):
    // nadie pidió esta escucha, así que no puede alargarse.
    expect(voice.listening).toBe(true);
    expect(voice.lastOptions?.maxTotalMs).toBe(ANSWER_MS);

    // Y con menos tiempo sordo que una orden: un «sí» dicho enseguida caía
    // entero en los 300 ms de calibración más los 150 ms de inicio, y Milo no
    // oía nada.
    expect(voice.lastOptions?.calibrationFrames).toBe(3);
    expect(voice.lastOptions?.onsetMs).toBe(50);
    // Y el umbral es el mínimo audible: la calibración de una respuesta es la voz
    // de quien contesta, no la sala. Medido: con 0.12 se perdió un «otros» y con
    // 0.03 un «sí» más corto que «el dos», que sí abrió.
    expect(voice.lastOptions?.threshold).toBe(0.012);

    voice.heard(400);
    await flush();
    fixture.detectChanges();
    fake.respond('sí');
    await flush();
    fixture.detectChanges();

    expect(fake.executed).toEqual([{ kind: 'openUrl', url: 'https://google.com' }]);
    // Se guarda la variante con su canónico: «goooogle» pasa a responder, pero la
    // pregunta y Ajustes siguen hablando de google.
    expect(fake.learned).toEqual([
      { alias: 'goooogle', canonical: 'google', url: 'https://google.com' },
    ]);
    // Y el registro guarda lo que se dijo, no la etiqueta del destino: con la
    // etiqueta, un «sí» aparecía en el log como «google» y parecía que la persona
    // había repetido el nombre (medido el 2026-11-19).
    expect(fake.diagnosed.at(-1)).toMatchObject({ event: 'answer', heard: 'sí' });
    expect(stateOf(fixture)).toBe('idle');
    expect(findBubble(fixture)?.textContent).toContain('Abriendo google.com.');
  });

  it('la respuesta a una pregunta no se transcribe con el vocabulario de los nombres', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    await waitForQuestion(fixture);

    // La orden sí lo lleva: es donde el modelo destroza un título en inglés (D37).
    expect(fake.clips[0]?.answer).toBeUndefined();

    voice.heard(400);
    await flush();
    fixture.detectChanges();
    fake.respond('sí');
    await flush();

    // La respuesta es una palabra de una tabla cerrada (D6). Reforzar nombres ahí
    // no ayuda a oírla: medido en la ventana real, un «sí» con señal (peak 0.09)
    // volvió como texto vacío y la pregunta tuvo que repetirse.
    expect(fake.clips[1]?.answer).toBe(true);
  });

  it('con un no no ejecuta nada y lo dice', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    await waitForQuestion(fixture);
    voice.heard(400);
    await flush();
    fixture.detectChanges();
    fake.respond('no');
    await flush();
    fixture.detectChanges();

    expect(fake.executed).toEqual([]);
    expect(stateOf(fixture)).toBe('idle');
    expect(findBubble(fixture)?.textContent).toContain('Vale, lo dejo.');
  });

  it('un no deja constancia en el registro', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    await waitForQuestion(fixture);
    voice.heard(400);
    await flush();
    fixture.detectChanges();
    fake.respond('no');
    await flush();
    fixture.detectChanges();

    // Sin esta línea, un «no» que funcionó es indistinguible de un «no» que
    // nunca se dijo: el registro solo hablaba de lo que fallaba. Se midió el
    // 2026-11-19 buscando el «no» en el archivo y no había ni uno.
    expect(fake.diagnosed.at(-1)).toMatchObject({
      event: 'answer',
      outcome: 'dismissed',
      heard: 'no',
    });
  });

  it('«cancela» suelta la pregunta sin ejecutar nada', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    await waitForQuestion(fixture);
    voice.heard(400);
    await flush();
    fixture.detectChanges();
    fake.respond('cancela');
    await flush();
    fixture.detectChanges();

    expect(fake.executed).toEqual([]);
    expect(stateOf(fixture)).toBe('idle');
    expect(findBubble(fixture)?.textContent).toContain('Cancelado.');
  });

  it('no gasta intento cuando la respuesta vuelve vacía', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    await waitForQuestion(fixture);

    // Dos escuchas seguidas que abren con el ruido de la habitación y devuelven
    // texto vacío. Antes gastaban los dos intentos y la pregunta se abandonaba sin
    // que el usuario hubiera contestado nada mal (medido el 2026-11-19: cinco de
    // nueve respuestas fueron `silent`).
    for (let attempt = 0; attempt < 2; attempt += 1) {
      voice.heard(400);
      await flush();
      fixture.detectChanges();
      fake.respond('');
      await flush();
      fixture.detectChanges();
    }

    expect(stateOf(fixture)).toBe('asking');
    expect(findBubble(fixture)?.textContent).toContain('No te oí');

    // Y la tercera, dicha de verdad, sí abre.
    voice.heard(400);
    await flush();
    fixture.detectChanges();
    fake.respond('sí');
    await flush();
    fixture.detectChanges();

    expect(fake.executed).toEqual([{ kind: 'openUrl', url: 'https://google.com' }]);
  });

  it('reintenta una vez y abandona si la respuesta no es ninguna de las tres', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    await waitForQuestion(fixture);
    voice.heard(400);
    await flush();
    fixture.detectChanges();
    fake.respond('mmm');
    await flush();
    fixture.detectChanges();

    // La pregunta se acorta y se vuelve a escuchar: un reintento, no dos.
    expect(stateOf(fixture)).toBe('asking');
    expect(findBubble(fixture)?.textContent).toContain('¿Sí o no?');
    expect(voice.listening).toBe(true);

    voice.heard(400);
    await flush();
    fixture.detectChanges();
    fake.respond('pues no sé');
    await flush();
    fixture.detectChanges();

    expect(fake.executed).toEqual([]);
    expect(stateOf(fixture)).toBe('idle');
    // Aquí sí hubo voz: callarse sería indistinguible de un fallo (D15).
    expect(findBubble(fixture)?.textContent).toContain('Lo dejo.');
  });

  it('la pregunta no se desvanece mientras espera la respuesta', async () => {
    vi.useFakeTimers();
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    await waitForQuestion(fixture);

    // El desvanecido se programaba al preguntar, y a los cuatro segundos se
    // llevaba por delante la pregunta justo cuando empezaba la escucha.
    vi.advanceTimersByTime(BUBBLE_VISIBLE_MS + 1000);
    fixture.detectChanges();

    expect(findBubble(fixture)).not.toBeNull();
    expect(findBubble(fixture)?.closest('.bubble-wrap--leaving')).toBeNull();
  });

  it('una orden nueva mata la pregunta pendiente', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    await waitForQuestion(fixture);
    expect(voice.listening).toBe(true);

    // Durante una pregunta el atajo no es un botón muerto: la pregunta muere y
    // empieza otra interacción (D6.5).
    fake.pressHotkey();
    fixture.detectChanges();
    expect(stateOf(fixture)).toBe('listening');
    expect(findBubble(fixture)).toBeNull();

    voice.heard();
    await flush();
    fixture.detectChanges();
    fake.respond('abre github');
    await flush();
    fixture.detectChanges();

    // El sí de la pregunta vieja ya no puede abrir google.
    expect(fake.executed).toEqual([{ kind: 'openUrl', url: 'https://github.com' }]);
  });

  it('la (x) cierra la pregunta y suelta el micrófono', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    await waitForQuestion(fixture);
    const close = fixture.nativeElement.querySelector('.bubble__close') as HTMLButtonElement;
    close.click();
    fixture.detectChanges();

    // Cerrar la pregunta es responderla: nada que ejecutar y el micro cerrado.
    expect(voice.listening).toBe(false);
    expect(fake.executed).toEqual([]);
    expect(stateOf(fixture)).toBe('idle');
  });

  it('la burbuja enseña que está escuchando la respuesta', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    await waitForQuestion(fixture);
    const bubble = findBubble(fixture);

    // Sin esta pista, una burbuja quieta con una pregunta parece un mensaje ya
    // terminado y nadie contesta (D6).
    expect(bubble?.getAttribute('data-awaiting')).toBe('true');
    expect(bubble?.textContent).toContain('Escuchando');
  });

  it('avisa cuando hablaste y no se transcribió nada', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    fake.pressHotkey();
    fixture.detectChanges();
    // El VAD abrió: sí hubo voz. El proveedor devuelve vacío.
    voice.heard();
    await flush();
    fixture.detectChanges();
    fake.respond('   ');
    await flush();
    fixture.detectChanges();

    // Callarse aquí sería indistinguible de que la app se haya roto.
    expect(stateOf(fixture)).toBe('error');
    expect(findBubble(fixture)?.textContent).toContain('No te oí bien');

    // Y sin la línea del registro, «no me oíste» y «se rompió» son lo mismo al
    // día siguiente. Con el pico y el recorte al lado, el fallo se puede leer.
    expect(fake.diagnosed).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ event: 'speech', failure: 'empty', gain: 1 }),
      ]),
    );
  });

  it('reintenta el audio vacío antes de pedir que lo repitas', async () => {
    // Medido el 2026-12-04: 7 de 17 intentos volvieron vacíos con audio bueno.
    // El audio ya está capturado, así que se reintenta una vez.
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    fake.pressHotkey();
    fixture.detectChanges();
    voice.heard();
    await flush();
    fixture.detectChanges();

    // Primera pasada vacía; la segunda —la que ya existía para D39— sí oye.
    fake.respondOnce('   ');
    await flush();
    fake.respond('abre youtube');
    await flush();
    fixture.detectChanges();

    expect(fake.transcriptions).toBe(2);
    expect(fake.executed).toEqual([{ kind: 'openUrl', url: 'https://youtube.com' }]);
    expect(findBubble(fixture)?.textContent).not.toContain('No te oí bien');
  });

  it('elige la fila de la lista por su nombre, no solo por el número', async () => {
    // Medido el 2026-12-04: se dijo «spotify» en vez de «el 2» y la lista no
    // supo qué hacer. Con la etiqueta diciendo el programa, el nombre es natural.
    fake.setMediaSessions([
      {
        appId: '308046B0AF4A39CB',
        appName: 'Firefox',
        title: '(1) WhatsApp',
        artist: '',
        album: '',
        status: 'playing',
        canPlay: false,
        canPause: true,
        canNext: false,
        canPrevious: false,
      },
      {
        appId: 'Spotify.exe',
        appName: 'Spotify',
        title: 'Believe',
        artist: 'Trivecta',
        album: '',
        status: 'playing',
        canPlay: false,
        canPause: true,
        canNext: true,
        canPrevious: true,
      },
    ]);

    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    fake.pressHotkey();
    fixture.detectChanges();
    voice.heard();
    await flush();
    fake.respond('pausa la canción');
    await flush();
    fixture.detectChanges();

    expect(rowsOf(fixture)).toHaveLength(2);

    voice.heard();
    await flush();
    fake.respond('spotify');
    await flush();
    fixture.detectChanges();

    expect(fake.executed).toEqual([{ kind: 'mediaControl', session: 1, command: 'pause' }]);
    expect(findBubble(fixture)?.textContent).toContain('Pausado');
  });

  it('avisa en la burbuja en cuanto empieza a oír, sin esperar a transcribir', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    fake.pressHotkey();
    fixture.detectChanges();

    // La captura avisa de que hay voz. Sin esto, la persona no sabe si la están
    // oyendo y repite la orden dentro de la misma escucha (medido el 2026-11-16).
    voice.speaking?.();
    fixture.detectChanges();

    expect(findBubble(fixture)?.textContent).toContain('Te escucho');

    voice.heard();
    await flush();
  });

  it('no borra la pregunta con «Te escucho…» mientras se contesta', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    // Una pregunta de una sola pista: el texto que hay que leer para contestar.
    await waitForQuestion(fixture);
    const asking = findBubble(fixture)?.textContent;
    expect(asking).toContain('¿Era google?');

    // Al empezar a hablar llega el aviso de la captura, y no puede llevarse por
    // delante la pregunta: medido el 2026-11-19, la lista se quedaba con «Te
    // escucho…» encima y parecía que la pregunta había vuelto a salir.
    voice.speaking?.();
    fixture.detectChanges();

    expect(findBubble(fixture)?.textContent).toContain('¿Era google?');
    expect(findBubble(fixture)?.textContent).not.toContain('Te escucho');

    voice.heard(400);
    await flush();
    fixture.detectChanges();
    fake.respond('no');
    await flush();
  });

  it('cuenta el fallo del micrófono y aparta el mensaje solo', async () => {
    vi.useFakeTimers();
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    fake.pressHotkey();
    fixture.detectChanges();
    voice.broken();
    await flush();
    fixture.detectChanges();

    expect(stateOf(fixture)).toBe('error');
    expect(findBubble(fixture)?.getAttribute('data-tone')).toBe('error');
    expect(findBubble(fixture)?.textContent?.trim()).toContain('permiso');

    // Un mensaje de error no puede quedarse en pantalla para siempre: ese era
    // el defecto de la primera versión.
    vi.advanceTimersByTime(ERROR_MS);
    fixture.detectChanges();
    expect(stateOf(fixture)).toBe('idle');
    expect(findBubble(fixture)).not.toBeNull();

    vi.advanceTimersByTime(BUBBLE_VISIBLE_MS + BUBBLE_FADE_MS);
    fixture.detectChanges();
    expect(findBubble(fixture)).toBeNull();
  });

  it('explica que falta la clave en vez de quedarse callado', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    fake.pressHotkey();
    fixture.detectChanges();
    voice.heard();
    await flush();
    fixture.detectChanges();
    fake.reject('no-key');
    await flush();
    fixture.detectChanges();

    expect(stateOf(fixture)).toBe('error');
    expect(findBubble(fixture)?.textContent?.trim()).toContain('clave');
  });

  it('avisa de un atajo ocupado aunque el fallo ocurra antes de que exista la ventana', async () => {
    // El main registra el atajo antes de crear la ventana, así que el push de
    // `hotkeyFailed` cae en el vacío: el arranque tiene que preguntarse.
    fake.setStartupHotkey({
      ok: false,
      accelerator: 'CommandOrControl+Shift+Space',
      reason: 'already-taken',
    });
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await flush();
    fixture.detectChanges();

    expect(stateOf(fixture)).toBe('error');
    expect(findBubble(fixture)?.getAttribute('data-tone')).toBe('error');
    expect(findBubble(fixture)?.textContent).toContain('No puedo registrar');
  });

  it('encuentra lo instalado y solo lo aprende si contestas que sí', async () => {
    const steam = installedApp('Steam', 'C:\\Program Files (x86)\\Steam\\steam.exe');
    fake.setInstalledApps([steam]);
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await flush();

    // «stiim» es lo que devuelve un dictado real de «steam»: dos letras de
    // distancia. Se encuentra en lo instalado aunque no esté en el léxico.
    fake.pressHotkey();
    fixture.detectChanges();
    voice.heard();
    await flush();
    fixture.detectChanges();
    fake.respond('abre stiim');
    await flush();
    fixture.detectChanges();

    expect(stateOf(fixture)).toBe('asking');
    expect(findBubble(fixture)?.textContent).toContain('Tengo Steam instalado');
    // Preguntar no es hacer: no se abrió ni se guardó nada todavía.
    expect(fake.executed).toHaveLength(0);
    expect(fake.learned).toHaveLength(0);

    voice.heard();
    await flush();
    fixture.detectChanges();
    fake.respond('sí');
    await flush();
    fixture.detectChanges();

    expect(fake.executed).toEqual([{ kind: 'openApp', path: pathOf(steam) }]);
    // Se guarda lo dictado **con** su nombre canónico: la próxima vez «stiim»
    // coincide exacto, pero la pregunta y Ajustes siguen diciendo «steam».
    expect(fake.learned).toEqual([
      { alias: 'stiim', canonical: 'steam', path: 'C:\\Program Files (x86)\\Steam\\steam.exe' },
    ]);
  });

  it('un juego de Steam se anuncia como juego, se abre por su appid y se aprende igual', async () => {
    fake.setInstalledApps([{ name: 'Counter-Strike', launch: { kind: 'steam', appid: 10 } }]);
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await flush();

    fake.pressHotkey();
    fixture.detectChanges();
    voice.heard();
    await flush();
    fixture.detectChanges();
    fake.respond('abre counter');
    await flush();
    fixture.detectChanges();

    // D28: «Tengo Counter-Strike instalado» no dice si abre el juego o una
    // carpeta. Una palabra evita la duda.
    expect(stateOf(fixture)).toBe('asking');
    expect(findBubble(fixture)?.textContent).toContain('Tengo el juego de Steam Counter-Strike');
    expect(fake.executed).toHaveLength(0);

    voice.heard();
    await flush();
    fixture.detectChanges();
    fake.respond('sí');
    await flush();
    fixture.detectChanges();

    // Abrir un juego no compone una URI en el renderer: manda el número (D26).
    expect(fake.executed).toEqual([{ kind: 'openSteamGame', appid: 10 }]);
    // Y se aprende con el appid, así que la próxima vez no pregunta.
    expect(fake.learned).toEqual([{ alias: 'counter', canonical: 'counter strike', appid: 10 }]);
  });

  it('reintenta la transcripción con más vocabulario cuando no entiende nada', async () => {
    fake.setInstalledApps([
      { name: 'Age of Mythology: Retold', launch: { kind: 'steam', appid: 1934680 } },
    ]);

    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await flush();

    fake.pressHotkey();
    fixture.detectChanges();
    voice.heard();
    await flush();
    fixture.detectChanges();

    // Primera pasada: el proveedor escribe el nombre con fonética española y no
    // se parece a nada.
    fake.respondOnce('y for espimos guantes');
    await flush();
    fixture.detectChanges();

    // Segunda pasada del mismo audio: se entiende y ofrece el juego.
    fake.respondOnce('abre age of mythology retold');
    await flush();
    fixture.detectChanges();

    expect(fake.transcriptions).toBe(2);
    expect(stateOf(fixture)).toBe('asking');
    expect(findBubble(fixture)?.textContent).toContain('Age of Mythology');
  });

  it('el reintento conserva el verbo que ya se entendió', async () => {
    fake.setInstalledApps([installedApp('Vampire Survivors', 'C:\\Juegos\\Vampire Survivors.lnk')]);

    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await flush();

    fake.pressHotkey();
    fixture.detectChanges();
    voice.heard();
    await flush();
    fixture.detectChanges();

    // Primera pasada: el verbo se entiende y el nombre llega destrozado.
    fake.respondOnce('abre vampire su divorcio');
    await flush();
    fixture.detectChanges();

    // La segunda pasada se pide cuando la primera ya falló: hay que esperar a que
    // esté pendiente antes de contestarla.
    for (let tick = 0; tick < 20 && !fake.transcribing; tick += 1) await flush();
    expect(fake.transcribing).toBe(true);

    // Segunda pasada, en otro idioma: el nombre llega entero y el verbo se pierde.
    // El verbo ya se entendió en la primera, así que no hay que volver a pedirlo.
    fake.respondOnce('vampire survivors');
    await flush();
    fixture.detectChanges();

    expect(fake.transcriptions).toBe(2);
    expect(stateOf(fixture)).toBe('asking');
    expect(findBubble(fixture)?.textContent).toContain('Vampire Survivors');
  });

  it('dice que no te oyó en vez de reprochar la respuesta', async () => {
    fake.setInstalledApps([installedApp('Steam', 'C:\\Program Files (x86)\\Steam\\steam.exe')]);
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await flush();

    fake.pressHotkey();
    fixture.detectChanges();
    voice.heard();
    await flush();
    fixture.detectChanges();
    fake.respond('abre stiim');
    await flush();
    fixture.detectChanges();

    expect(stateOf(fixture)).toBe('asking');

    // El VAD abrió con un clic y el proveedor devolvió texto vacío: no hubo
    // respuesta, y decir «¿Sí o no?» sería reprochar algo que no pasó.
    voice.heard();
    await flush();
    fixture.detectChanges();
    fake.respond('');
    await flush();
    fixture.detectChanges();

    // Lo que importa es que el texto empiece reconociendo el fallo del micro, no
    // que empiece reprochando la respuesta.
    expect(findBubble(fixture)?.textContent).toContain('No te oí');
    expect(findBubble(fixture)?.textContent?.trimStart().startsWith('¿Sí o no?')).toBe(false);
    expect(fake.executed).toHaveLength(0);

    voice.heard();
    await flush();
    fixture.detectChanges();
    fake.respond('sí');
    await flush();
    fixture.detectChanges();

    expect(fake.executed).toEqual([
      { kind: 'openApp', path: 'C:\\Program Files (x86)\\Steam\\steam.exe' },
    ]);
  });

  it('deja constancia cuando la pregunta se cierra sin respuesta', async () => {
    fake.setInstalledApps([installedApp('Steam', 'C:\\Program Files (x86)\\Steam\\steam.exe')]);
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await flush();

    fake.pressHotkey();
    fixture.detectChanges();
    voice.heard();
    await flush();
    fixture.detectChanges();
    fake.respond('abre stiim');
    await flush();
    fixture.detectChanges();

    expect(stateOf(fixture)).toBe('asking');

    // Nadie contesta: la escucha termina sin voz y la pregunta se va sola.
    voice.silent();
    await flush();
    fixture.detectChanges();

    // Sin esta línea, una pregunta que se cierra sola es indistinguible de una
    // que nunca se hizo (log real del 2026-11-02 06:41: dos preguntas sin rastro).
    const answers = fake.diagnosed.filter((record) => record.event === 'answer');

    expect(answers.at(-1)).toMatchObject({ outcome: 'unrecognized', failure: 'timeout' });
  });

  it('no vuelve a idle mientras escucha aunque un error anterior siga en el aire', async () => {
    vi.useFakeTimers();

    try {
      const fixture = TestBed.createComponent(App);
      fixture.detectChanges();

      // Un fallo deja programado un `idle` a los 4,2 s.
      fake.pressHotkey();
      fixture.detectChanges();
      voice.heard();
      await flush();
      fixture.detectChanges();
      fake.respond('frase que no entiende');
      await flush();
      fixture.detectChanges();

      expect(stateOf(fixture)).toBe('error');

      // Antes de que venza, se pulsa otra vez.
      vi.advanceTimersByTime(3000);
      fake.pressHotkey();
      fixture.detectChanges();

      expect(stateOf(fixture)).toBe('listening');

      // El temporizador del error anterior vence aquí: no puede apagar la escucha.
      vi.advanceTimersByTime(2000);
      expect(stateOf(fixture)).toBe('listening');
    } finally {
      vi.useRealTimers();
    }
  });

  it('pregunta antes de abrir cuando el recorte apunta a otro juego parecido', async () => {
    // El caso real del 2026-11-02: el alias corto «need for speed» resolvía a
    // Most Wanted aunque se pidiera Unbound, y abría el juego equivocado.
    fake.setLexiconSeed([
      {
        canonical: 'need for speed most wanted',
        target: { kind: 'app', path: 'F:\\Juegos\\Crackeados\\speed.exe' },
        aliases: ['need for speed'],
      },
    ]);
    fake.setInstalledApps([
      { name: 'Need for Speed™ Unbound', launch: { kind: 'steam', appid: 1846380 } },
    ]);

    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await flush();

    fake.pressHotkey();
    fixture.detectChanges();
    voice.heard();
    await flush();
    fixture.detectChanges();
    fake.respond('abre need for speed unbauund');
    await flush();
    fixture.detectChanges();

    // No se abre nada: se pregunta por el que la frase completa señala.
    expect(fake.executed).toHaveLength(0);
    expect(stateOf(fixture)).toBe('asking');
    expect(findBubble(fixture)?.textContent).toContain('Need for Speed™ Unbound');
  });

  it('no reevalúa la segunda pasada cuando devuelve el mismo texto', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await flush();

    fake.pressHotkey();
    fixture.detectChanges();
    voice.heard();
    await flush();
    fixture.detectChanges();

    // Los dos intentos oyen lo mismo: se deja constancia y no se juzga otra vez.
    fake.respondOnce('y for espimos guantes');
    await flush();
    fixture.detectChanges();

    fake.respondOnce('y for espimos guantes');
    await flush();
    fixture.detectChanges();

    const orders = fake.diagnosed.filter((record) => record.event === 'order');
    const retries = fake.diagnosed.filter((record) => record.event === 'retry');

    expect(orders).toHaveLength(1);
    expect(retries.at(-1)).toMatchObject({ event: 'retry', failure: 'same' });
    expect(stateOf(fixture)).toBe('error');
  });

  it('deja constancia de lo que oyó y de lo que buscó cuando no entiende', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await flush();

    fake.pressHotkey();
    fixture.detectChanges();
    voice.heard();
    await flush();
    fixture.detectChanges();
    fake.respond('abre ayon dos');
    await flush();
    fixture.detectChanges();

    // Sin esta línea, el diagnóstico de «no funcionó» depende de que el usuario
    // recuerde qué dijo a las once de la noche.
    const orders = fake.diagnosed.filter((record) => record.event === 'order');

    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({
      event: 'order',
      outcome: 'failed',
      heard: 'abre ayon dos',
      parsed: 'unknown-target',
      target: 'ayon dos',
      // Los nombres de fábrica: diez semillas. Si fuera 0, el mapa llegó vacío.
      known: 10,
    });
  });

  it('deshacer el aprendizaje quita el alias en el mismo momento', async () => {
    const steam = installedApp('Steam', 'C:\\Program Files (x86)\\Steam\\steam.exe');
    fake.setInstalledApps([steam]);
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await flush();

    fake.pressHotkey();
    fixture.detectChanges();
    voice.heard();
    await flush();
    fixture.detectChanges();
    fake.respond('abre stiim');
    await flush();
    fixture.detectChanges();

    voice.heard();
    await flush();
    fixture.detectChanges();
    fake.respond('sí');
    await flush();
    fixture.detectChanges();

    // Enseñar lo aprendido no es opcional: es lo único que hace reversible un
    // aprendizaje equivocado.
    expect(fixture.nativeElement.querySelector('.bubble__learned').textContent).toContain('steam');
    const undo = fixture.nativeElement.querySelector('.bubble__undo') as HTMLButtonElement;

    undo.click();
    await flush();
    fixture.detectChanges();

    expect(fake.lexicon).toEqual([]);
    expect(findBubble(fixture)?.textContent).toContain('Olvidado');
  });

  /** Los tres «World of Warcraft» de este equipo: el caso real del corte 2. */
  const warcrafts: InstalledApp[] = [
    installedApp('World of Warcraft', 'C:\\Juegos\\World of Warcraft.lnk'),
    installedApp('World of Warcraft Beta', 'C:\\Juegos\\World of Warcraft Beta.lnk'),
    installedApp('World of Warcraft Classic', 'C:\\Juegos\\World of Warcraft Classic.lnk'),
    installedApp('World of Warcraft Public Test', 'C:\\Juegos\\World of Warcraft PTR.lnk'),
  ];

  /** Deja a Milo con la lista de candidatos abierta. */
  async function openList(fixture: ComponentFixture<App>, heard = 'abre world of warcraft') {
    fake.pressHotkey();
    fixture.detectChanges();
    voice.heard();
    await flush();
    fixture.detectChanges();
    fake.respond(heard);
    await flush();
    fixture.detectChanges();
  }

  /** Contesta a la pregunta abierta con lo que se dice. */
  async function answerList(fixture: ComponentFixture<App>, said: string) {
    voice.heard();
    await flush();
    fixture.detectChanges();
    fake.respond(said);
    await flush();
    fixture.detectChanges();
  }

  const rowsOf = (fixture: ComponentFixture<App>) =>
    [...(fixture.nativeElement.querySelectorAll('.bubble__label') as NodeListOf<HTMLElement>)].map(
      (row) => row.textContent?.trim(),
    );

  it('ofrece una lista cuando varios programas encajan con lo dictado', async () => {
    fake.setInstalledApps(warcrafts);
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await flush();

    await openList(fixture);

    // Se pregunta, no se adivina: elegir uno de tres «World of Warcraft» en
    // silencio sería abrir lo que el usuario no pidió.
    expect(stateOf(fixture)).toBe('asking');
    expect(findBubble(fixture)?.textContent).toContain('Tengo 4 parecidos');
    expect(rowsOf(fixture)).toEqual([
      'World of Warcraft',
      'World of Warcraft Beta',
      'World of Warcraft Classic',
    ]);
    expect(fixture.nativeElement.querySelector('.bubble__more')?.textContent).toContain('y 1 más');
    // Ofrecer no es hacer: ni se abrió ni se guardó nada.
    expect(fake.executed).toHaveLength(0);
    expect(fake.learned).toHaveLength(0);
  });

  it('un no ante la lista también queda en el registro', async () => {
    fake.setInstalledApps(warcrafts);
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await flush();

    await openList(fixture);
    await answerList(fixture, 'no');

    // Las dos ramas que cierran una pregunta —el sí o no y la lista— tienen que
    // contar lo mismo: si solo lo hiciera una, el registro seguiría mintiendo
    // según por dónde llegó la pregunta.
    expect(fake.diagnosed.at(-1)).toMatchObject({
      event: 'answer',
      outcome: 'dismissed',
      heard: 'no',
    });
    expect(fake.executed).toHaveLength(0);
  });

  it('con una sola página, «otros» no gasta el intento ni promete más', async () => {
    // Dos candidatos caben en una página: «otros» no tiene adónde ir.
    fake.setInstalledApps([
      installedApp('World of Warcraft Beta', 'C:\\Juegos\\World of Warcraft Beta.lnk'),
      installedApp('World of Warcraft Classic', 'C:\\Juegos\\World of Warcraft Classic.lnk'),
    ]);
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await flush();

    await openList(fixture);
    expect(rowsOf(fixture)).toHaveLength(2);
    expect(fixture.nativeElement.querySelector('.bubble__more')).toBeNull();
    // La pista de la burbuja tampoco puede ofrecer lo que no existe.
    expect(fixture.nativeElement.querySelector('.bubble__hint')?.textContent).not.toContain(
      'otros',
    );

    // Sin segunda página, la petición de repetir no puede ofrecer «otros».
    await answerList(fixture, 'mmm');
    expect(findBubble(fixture)?.textContent).toContain('Di un número.');

    // Y si lo dice igual, se dice la verdad: entendió, no había más. No es un
    // fallo del usuario, así que no gasta intento y las filas siguen en pie.
    await answerList(fixture, 'otros');
    expect(findBubble(fixture)?.textContent).toContain('No hay más');
    expect(stateOf(fixture)).toBe('asking');
    expect(rowsOf(fixture)).toHaveLength(2);

    await answerList(fixture, 'el dos');
    expect(fake.executed).toHaveLength(1);
  });

  it('abre el segundo con «el dos» y no aprende la palabra ambigua', async () => {
    fake.setInstalledApps(warcrafts);
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await flush();

    await openList(fixture);
    await answerList(fixture, 'el dos');

    expect(fake.executed).toEqual([{ kind: 'openApp', path: pathOf(warcrafts[1]) }]);
    // Elegir de una lista decide esta vez, no define el nombre: «world of warcraft»
    // nombra cuatro programas, y guardarlo convertiría una pregunta en un dato que
    // mañana abriría el equivocado (D25c, D45).
    expect(fake.learned).toEqual([]);
  });

  it('pagina con «otros» y estrena reloj en cada página', async () => {
    fake.setInstalledApps(warcrafts);
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await flush();

    await openList(fixture);
    // Diez segundos, no los cuatro de un sí o no: hay tres nombres que leer.
    expect(voice.lastOptions?.maxTotalMs).toBe(LIST_ANSWER_MS);

    await answerList(fixture, 'otros');

    // Segunda página con el cuarto, y ya no queda nada detrás.
    expect(rowsOf(fixture)).toEqual(['World of Warcraft Public Test']);
    expect(fixture.nativeElement.querySelector('.bubble__more')).toBeNull();
    // La página nueva no se escucha con el reloj de la anterior.
    expect(voice.lastOptions?.maxTotalMs).toBe(LIST_ANSWER_MS);

    await answerList(fixture, 'el uno');
    expect(fake.executed).toEqual([{ kind: 'openApp', path: pathOf(warcrafts[3]) }]);
  });

  it('un número fuera de rango dice cuáles hay y no abre nada', async () => {
    fake.setInstalledApps(warcrafts);
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await flush();

    await openList(fixture);
    await answerList(fixture, 'el cuatro');

    expect(fake.executed).toHaveLength(0);
    expect(findBubble(fixture)?.textContent).toContain(
      'Solo hay 3. Di «el uno» o «el dos» o «el tres».',
    );
    // Sigue preguntando: la lista está ahí y la respuesta se puede repetir.
    expect(stateOf(fixture)).toBe('asking');
    expect(rowsOf(fixture)).toHaveLength(3);
  });

  it('pregunta con lista cuando dos programas del léxico encajan', async () => {
    // El empate que antes se quedaba en «no conozco»: las dos entradas contienen
    // «warcraft» y ninguna es más probable que la otra.
    fake.setLexiconSeed([
      { canonical: 'world of warcraft', target: { kind: 'app', path: 'A' }, aliases: [] },
      {
        canonical: 'world of warcraft classic',
        target: { kind: 'app', path: 'B' },
        aliases: [],
      },
    ]);
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await flush();

    await openList(fixture, 'abre warcraft');

    expect(stateOf(fixture)).toBe('asking');
    expect(findBubble(fixture)?.textContent).toContain('Tengo 2 parecidos');
    expect(rowsOf(fixture)).toEqual(['world of warcraft', 'world of warcraft classic']);
    expect(fake.executed).toHaveLength(0);

    await answerList(fixture, 'el dos');

    expect(fake.executed).toEqual([{ kind: 'openApp', path: 'B' }]);
    // Y no aprende: «warcraft» sigue significando dos cosas (D45).
    expect(fake.learned).toEqual([]);
  });

  it('un alias repetido a mano en dos programas pide la lista', async () => {
    // El archivo es editable: alguien puede dejar «warcraft» en dos entradas.
    // Antes ganaba la última en silencio; ahora se pregunta y se abre lo elegido.
    fake.setLexiconSeed([
      {
        canonical: 'world of warcraft',
        target: { kind: 'app', path: 'A' },
        aliases: ['warcraft'],
      },
      {
        canonical: 'world of warcraft classic',
        target: { kind: 'app', path: 'B' },
        aliases: ['warcraft'],
      },
    ]);
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await flush();

    await openList(fixture, 'abre warcraft');

    expect(stateOf(fixture)).toBe('asking');
    expect(rowsOf(fixture)).toEqual(['world of warcraft', 'world of warcraft classic']);
    expect(fake.executed).toHaveLength(0);

    await answerList(fixture, 'el uno');

    expect(fake.executed).toEqual([{ kind: 'openApp', path: 'A' }]);
  });

  it('el clic derecho sobre Milo abre los ajustes', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    const hotspot = fixture.nativeElement.querySelector('.hotspot') as HTMLElement;
    hotspot.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));

    expect(fake.settingsOpened).toBe(1);
  });

  it('una segunda pulsación mientras escucha no abre otra captura', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    fake.pressHotkey();
    fixture.detectChanges();
    expect(stateOf(fixture)).toBe('listening');

    fake.pressHotkey();
    fixture.detectChanges();

    // Dos capturas simultáneas se pelearían por el micrófono y una de las dos
    // se quedaría esperando para siempre.
    voice.heard();
    await flush();
    fixture.detectChanges();
    expect(stateOf(fixture)).toBe('thinking');
  });

  it('deja que la (x) cierre el mensaje antes de tiempo', async () => {
    vi.useFakeTimers();
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    fake.pressHotkey();
    fixture.detectChanges();
    voice.heard();
    await flush();
    fixture.detectChanges();
    fake.respond('abre youtube');
    await flush();
    fixture.detectChanges();

    const close = fixture.nativeElement.querySelector('.bubble__close') as HTMLButtonElement;
    expect(close).toBeTruthy();

    close.click();
    // La (x) no borra el texto de golpe: dispara el mismo desvanecido.
    fixture.detectChanges();
    expect(findBubble(fixture)?.closest('.bubble-wrap--leaving')).not.toBeNull();

    vi.advanceTimersByTime(BUBBLE_FADE_MS);
    fixture.detectChanges();
    expect(findBubble(fixture)).toBeNull();
  });

  it('la (x) vive dentro de una zona interactiva o sería un botón muerto en Electron', async () => {
    vi.useFakeTimers();
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    fake.pressHotkey();
    fixture.detectChanges();
    voice.heard();
    await flush();
    fixture.detectChanges();
    fake.respond('abre youtube');
    await flush();
    fixture.detectChanges();

    // `app.ts` desbloquea los clics de la ventana solo donde `elementFromPoint`
    // encuentra `[data-interactive]`. El hotspot del personaje está abajo, así
    // que la burbuja debe traer el suyo o la (x) no recibe ni un clic.
    const wrapper = fixture.nativeElement.querySelector('.bubble-wrap') as HTMLElement;
    expect(wrapper.hasAttribute('data-interactive')).toBe(true);
    expect(wrapper.contains(fixture.nativeElement.querySelector('.bubble__close'))).toBe(true);
  });

  it('una pulsación nueva descarta el mensaje que estaba desvaneciéndose', async () => {
    vi.useFakeTimers();
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    fake.pressHotkey();
    fixture.detectChanges();
    voice.heard();
    await flush();
    fixture.detectChanges();
    fake.respond('abre youtube');
    await flush();
    fixture.detectChanges();

    const close = fixture.nativeElement.querySelector('.bubble__close') as HTMLButtonElement;
    close.click();
    fixture.detectChanges();
    expect(findBubble(fixture)?.closest('.bubble-wrap--leaving')).not.toBeNull();

    // Llega otra interacción en mitad del desvanecido: debe ganar la nueva y no
    // quedar un timer viejo que borre el mensaje recién creado.
    fake.pressHotkey();
    fixture.detectChanges();
    expect(findBubble(fixture)).toBeNull();

    voice.heard();
    await flush();
    fixture.detectChanges();
    fake.respond('abre github');
    await flush();
    fixture.detectChanges();

    expect(findBubble(fixture)?.textContent?.trim()).toBe('Abriendo github.com.');
  });

  it('arrastra la ventana por IPC: pointerdown, pasos y pointerup', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    const hotspot = fixture.nativeElement.querySelector('.hotspot') as HTMLElement;
    // El hotspot es la única superficie de arrastre. Si alguien quita
    // `data-interactive`, la ventana nunca se vuelve interactiva y el
    // `pointerdown` se va al escritorio: el gesto deja de arrancar sin error.
    expect(hotspot.hasAttribute('data-interactive')).toBe(true);

    hotspot.dispatchEvent(pointer('pointerdown', { button: 0, buttons: 1 }));
    expect(fake.drag).toEqual(['start']);

    hotspot.dispatchEvent(pointer('pointermove', { buttons: 1 }));
    hotspot.dispatchEvent(pointer('pointermove', { buttons: 1 }));
    expect(fake.drag).toEqual(['start', 'move', 'move']);

    hotspot.dispatchEvent(pointer('pointerup', { buttons: 0 }));
    expect(fake.drag).toEqual(['start', 'move', 'move', 'end']);
  });

  it('ignora los pasos de arrastre si no hay gesto en curso', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    const hotspot = fixture.nativeElement.querySelector('.hotspot') as HTMLElement;
    hotspot.dispatchEvent(pointer('pointermove', { buttons: 1 }));
    hotspot.dispatchEvent(pointer('pointerup', { buttons: 0 }));

    // Sin `pointerdown` previo, el main no tiene origen de arrastre: mover sería
    // un salto de la ventana a un punto arbitrario.
    expect(fake.drag).toEqual([]);
  });

  it('un pointermove sin botón pulsado cierra el arrastre perdido', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    const hotspot = fixture.nativeElement.querySelector('.hotspot') as HTMLElement;
    hotspot.dispatchEvent(pointer('pointerdown', { button: 0, buttons: 1 }));
    expect(fake.drag).toEqual(['start']);

    // El `pointerup` ocurrió fuera de la ventana y no llegó: el siguiente
    // movimiento lo delata porque `buttons` ya vale 0.
    hotspot.dispatchEvent(pointer('pointermove', { buttons: 0 }));
    expect(fake.drag).toEqual(['start', 'end']);

    // Y no sigue mandando pasos.
    hotspot.dispatchEvent(pointer('pointermove', { buttons: 1 }));
    expect(fake.drag).toEqual(['start', 'end']);
  });

  it('perder el foco cierra el arrastre aunque no llegue el pointerup', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    const hotspot = fixture.nativeElement.querySelector('.hotspot') as HTMLElement;
    hotspot.dispatchEvent(pointer('pointerdown', { button: 0, buttons: 1 }));

    window.dispatchEvent(new Event('blur'));
    expect(fake.drag).toEqual(['start', 'end']);
  });

  it('el tope de tiempo cierra un arrastre que se quedó pegado', () => {
    vi.useFakeTimers();
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    const hotspot = fixture.nativeElement.querySelector('.hotspot') as HTMLElement;
    hotspot.dispatchEvent(pointer('pointerdown', { button: 0, buttons: 1 }));
    expect(fake.drag).toEqual(['start']);

    vi.advanceTimersByTime(DRAG_MAX_MS - 1);
    expect(fake.drag).toEqual(['start']);

    vi.advanceTimersByTime(1);
    expect(fake.drag).toEqual(['start', 'end']);
  });

  it('el modo dev de zonas se enciende solo con ?zones=1', () => {
    // El overlay no puede aparecer por accidente en la ventana real: se pinta
    // encima del personaje y confundiría cualquier captura.
    const plain = TestBed.createComponent(App);
    plain.detectChanges();
    expect(plain.nativeElement.querySelector('.mascot__zones')).toBeNull();
    expect(plain.nativeElement.querySelector('.stage__frame')).toBeNull();

    history.replaceState({}, '', '/?zones=1');
    try {
      const debug = TestBed.createComponent(App);
      debug.detectChanges();

      const stage = debug.nativeElement.querySelector('.stage') as HTMLElement;
      expect(stage.classList.contains('stage--zones')).toBe(true);
      expect(debug.nativeElement.querySelector('.mascot__zones')).not.toBeNull();

      // El marco dice el tamaño del mundo en la misma unidad que el CSS: sin
      // eso, el borde violeta es un adorno que no se puede convertir a medidas.
      const frame = debug.nativeElement.querySelector('.stage__frame');
      expect(frame).not.toBeNull();
      expect(frame.querySelector('.stage__frame-size').textContent).toContain(`${innerWidth}`);
    } finally {
      history.replaceState({}, '', '/');
    }
  });

  describe('Apagar el equipo', () => {
    /** Pulsa el atajo, suelta y dicta una orden: el camino completo del bucle. */
    async function order(fixture: ComponentFixture<App>, text: string): Promise<void> {
      fake.pressHotkey();
      fixture.detectChanges();
      voice.heard();
      await flush();
      fixture.detectChanges();
      fake.respond(text);
      await flush();
      fixture.detectChanges();
      // El camino de medios tiene un `await` más (la foto de sesiones): se drena
      // de nuevo para que el mensaje de `show()` llegue al DOM antes de asertar.
      await flush();
      fixture.detectChanges();
    }

    /** Contesta a la pregunta abierta: se oye la respuesta y se transcribe. */
    async function answer(fixture: ComponentFixture<App>, text: string): Promise<void> {
      voice.heard(400);
      await flush();
      fixture.detectChanges();
      fake.respond(text);
      await flush();
      fixture.detectChanges();
      await flush();
      fixture.detectChanges();
    }

    it('pregunta antes de apagar y no programa nada sin un sí', async () => {
      const fixture = TestBed.createComponent(App);
      fixture.detectChanges();

      await order(fixture, 'apaga el ordenador');

      expect(stateOf(fixture)).toBe('asking');
      expect(findBubble(fixture)?.textContent).toContain('¿Apago el equipo?');
      expect(fake.executed).toEqual([]);
    });

    it('un «apaga» sin objeto pregunta por el equipo y no ejecuta nada', async () => {
      const fixture = TestBed.createComponent(App);
      fixture.detectChanges();

      await order(fixture, 'apaga');

      expect(stateOf(fixture)).toBe('asking');
      expect(findBubble(fixture)?.textContent).toContain('¿Apago el equipo?');
      expect(fake.executed).toEqual([]);
    });

    it('«apaga la música» pausa la reproducción y no pregunta por el equipo', async () => {
      fake.setMediaSessions([
        {
          appId: 'Spotify.exe',
          appName: 'Spotify',
          title: 'Believe',
          artist: 'Trivecta',
          album: '',
          status: 'playing',
          canPlay: false,
          canPause: true,
          canNext: true,
          canPrevious: true,
        },
      ]);

      const fixture = TestBed.createComponent(App);
      fixture.detectChanges();

      await order(fixture, 'apaga la música');

      expect(fake.executed).toEqual([{ kind: 'mediaControl', session: 0, command: 'pause' }]);
      expect(findBubble(fixture)?.textContent).not.toContain('¿Apago el equipo?');
    });

    it('«apaga spotify» pausa Spotify si está sonando', async () => {
      fake.setMediaSessions([
        {
          appId: 'Spotify.exe',
          appName: 'Spotify',
          title: 'Believe',
          artist: 'Trivecta',
          album: '',
          status: 'playing',
          canPlay: false,
          canPause: true,
          canNext: true,
          canPrevious: true,
        },
      ]);

      const fixture = TestBed.createComponent(App);
      fixture.detectChanges();

      await order(fixture, 'apaga spotify');

      expect(fake.executed).toEqual([{ kind: 'mediaControl', session: 0, command: 'pause' }]);
    });

    it('«apaga spotify» con nada sonando lo dice y no apaga el equipo', async () => {
      const fixture = TestBed.createComponent(App);
      fixture.detectChanges();

      await order(fixture, 'apaga spotify');

      expect(findBubble(fixture)?.textContent).toContain('No tengo nada sonando en «spotify».');
      expect(fake.executed).toEqual([]);
    });

    it('«apaga el equipo de música» no apaga: tiene dos lecturas', async () => {
      const fixture = TestBed.createComponent(App);
      fixture.detectChanges();

      await order(fixture, 'apaga el equipo de música');

      expect(findBubble(fixture)?.textContent).toContain('Eso no lo apago.');
      expect(fake.executed).toEqual([]);
    });

    it('programa el apagado con un sí y anuncia cómo deshacerlo', async () => {
      const fixture = TestBed.createComponent(App);
      fixture.detectChanges();

      await order(fixture, 'apaga el equipo');
      await answer(fixture, 'sí');

      expect(fake.executed).toEqual([{ kind: 'powerOff', minutes: 1 }]);
      expect(findBubble(fixture)?.textContent).toContain('Se apagará en un minuto.');
      expect(findBubble(fixture)?.textContent).toContain('cancela el apagado');
    });

    it('pregunta con el tiempo pedido y lo programa al confirmar', async () => {
      const fixture = TestBed.createComponent(App);
      fixture.detectChanges();

      await order(fixture, 'apaga el equipo en 10 minutos');

      expect(stateOf(fixture)).toBe('asking');
      expect(findBubble(fixture)?.textContent).toContain('¿Apago el equipo en 10 minutos?');
      expect(fake.executed).toEqual([]);

      await answer(fixture, 'sí');

      expect(fake.executed).toEqual([{ kind: 'powerOff', minutes: 10 }]);
      expect(findBubble(fixture)?.textContent).toContain('Se apagará en 10 minutos.');
    });

    it('«en media hora» se pregunta y se programa como treinta minutos', async () => {
      const fixture = TestBed.createComponent(App);
      fixture.detectChanges();

      await order(fixture, 'apaga el equipo en media hora');
      await answer(fixture, 'sí');

      expect(fake.executed).toEqual([{ kind: 'powerOff', minutes: 30 }]);
      expect(findBubble(fixture)?.textContent).toContain('Se apagará en 30 minutos.');
    });

    it('un tiempo fuera de rango no apaga: pide que se diga de nuevo', async () => {
      const fixture = TestBed.createComponent(App);
      fixture.detectChanges();

      await order(fixture, 'apaga el equipo en 25 horas');

      expect(findBubble(fixture)?.textContent).toContain('No entendí en cuánto tiempo.');
      expect(fake.executed).toEqual([]);
    });

    it('un no no programa ningún apagado', async () => {
      const fixture = TestBed.createComponent(App);
      fixture.detectChanges();

      await order(fixture, 'apaga el ordenador');
      await answer(fixture, 'no');

      expect(fake.executed).toEqual([]);
    });

    it('cancela el apagado sin preguntar', async () => {
      const fixture = TestBed.createComponent(App);
      fixture.detectChanges();

      await order(fixture, 'cancela el apagado');

      expect(fake.executed).toEqual([{ kind: 'cancelPowerOff' }]);
      expect(findBubble(fixture)?.textContent).toContain('Cancelado. El equipo no se apagará.');
    });

    it('dice la verdad cuando no había nada programado', async () => {
      const fixture = TestBed.createComponent(App);
      fixture.detectChanges();

      fake.failNextExecute('not-scheduled');
      await order(fixture, 'cancelar el apagado');

      expect(findBubble(fixture)?.textContent).toContain('No había ningún apagado programado.');
    });
  });

  it('«El siguiente.» con el artículo delante salta de canción', async () => {
    fake.setMediaSessions([
      {
        appId: 'Spotify.exe',
        appName: 'Spotify',
        title: 'Believe',
        artist: 'Trivecta',
        album: '',
        status: 'playing',
        canPlay: false,
        canPause: true,
        canNext: true,
        canPrevious: true,
      },
    ]);

    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    fake.pressHotkey();
    fixture.detectChanges();
    voice.heard();
    await flush();
    fixture.detectChanges();
    fake.respond('El siguiente.');
    await flush();
    fixture.detectChanges();

    expect(fake.executed).toEqual([{ kind: 'mediaControl', session: 0, command: 'next' }]);
  });

  describe('Cerrar', () => {
    /** Una ventana de navegador con las pestañas que se le pasen. */
    const firefox = (tabs: readonly string[]): WindowSnapshot => ({
      title: '(1) WhatsApp — Mozilla Firefox',
      processId: 1,
      className: 'MozillaWindowClass',
      tabs,
    });

    async function speak(fixture: ComponentFixture<App>, text: string): Promise<void> {
      fake.pressHotkey();
      fixture.detectChanges();
      voice.heard();
      await flush();
      fixture.detectChanges();
      fake.respond(text);
      await flush();
      fixture.detectChanges();
    }

    it('una ventana con varias pestañas dice cuántas se llevó', async () => {
      fake.setWindows([firefox(['(1) WhatsApp', 'YouTube', 'Docs', 'Correo'])]);
      const fixture = TestBed.createComponent(App);
      fixture.detectChanges();

      await speak(fixture, 'cierra firefox');

      expect(fake.executed).toEqual([{ kind: 'closeElement', window: 0 }]);
      expect(findBubble(fixture)?.textContent).toContain('con sus 4 pestañas');
    });

    it('una pestaña concreta sigue diciendo solo «Cerrado.»', async () => {
      fake.setWindows([firefox(['(1) WhatsApp', 'YouTube'])]);
      const fixture = TestBed.createComponent(App);
      fixture.detectChanges();

      await speak(fixture, 'cierra la pestaña de YouTube');

      expect(fake.executed).toEqual([{ kind: 'closeElement', window: 0, tab: 1 }]);
      expect(findBubble(fixture)?.textContent?.trim()).toBe('Cerrado.');
    });
  });

  describe('Reproductores', () => {
    const spotify = (pref?: MediaAppState): MediaSessionSnapshot => ({
      appId: 'Spotify.exe',
      appName: 'Spotify',
      title: 'Believe',
      artist: 'Trivecta',
      album: '',
      status: 'playing',
      canPlay: false,
      canPause: true,
      canNext: true,
      canPrevious: true,
      pref,
    });

    async function speak(fixture: ComponentFixture<App>, text: string): Promise<void> {
      fake.pressHotkey();
      fixture.detectChanges();
      voice.heard();
      await flush();
      fixture.detectChanges();
      fake.respond(text);
      await flush();
      fixture.detectChanges();
      await flush();
      fixture.detectChanges();
    }

    async function reply(fixture: ComponentFixture<App>, text: string): Promise<void> {
      voice.heard(400);
      await flush();
      fixture.detectChanges();
      fake.respond(text);
      await flush();
      fixture.detectChanges();
      await flush();
      fixture.detectChanges();
    }

    it('pregunta la primera vez y un sí activa y controla', async () => {
      fake.setMediaSessionsRaw([spotify(undefined)]);
      const fixture = TestBed.createComponent(App);
      fixture.detectChanges();

      await speak(fixture, 'pausa');

      expect(stateOf(fixture)).toBe('asking');
      expect(findBubble(fixture)?.textContent).toContain('¿Lo controlo?');
      expect(fake.executed).toEqual([]);

      await reply(fixture, 'sí');

      expect(fake.executed).toEqual([{ kind: 'mediaControl', session: 0, command: 'pause' }]);
      expect(fake.mediaPrefs).toEqual([{ appId: 'Spotify.exe', name: 'Spotify', state: 'active' }]);
    });

    it('un no bloquea y no vuelve a preguntar', async () => {
      fake.setMediaSessionsRaw([spotify(undefined)]);
      const fixture = TestBed.createComponent(App);
      fixture.detectChanges();

      await speak(fixture, 'pausa');
      await reply(fixture, 'no');

      expect(fake.executed).toEqual([]);
      expect(fake.mediaPrefs).toEqual([
        { appId: 'Spotify.exe', name: 'Spotify', state: 'blocked' },
      ]);
      expect(findBubble(fixture)?.textContent).toContain('Puedes activarlo en Ajustes.');

      await speak(fixture, 'pausa');
      expect(findBubble(fixture)?.textContent).toContain('bloqueado en Ajustes');
      expect(fake.executed).toEqual([]);
    });

    it('un cancela no guarda nada y la próxima vuelve a preguntar', async () => {
      fake.setMediaSessionsRaw([spotify(undefined)]);
      const fixture = TestBed.createComponent(App);
      fixture.detectChanges();

      await speak(fixture, 'pausa');
      await reply(fixture, 'cancela');

      expect(fake.mediaPrefs).toEqual([]);

      await speak(fixture, 'pausa');
      expect(stateOf(fixture)).toBe('asking');
      expect(findBubble(fixture)?.textContent).toContain('¿Lo controlo?');
    });
  });
});
