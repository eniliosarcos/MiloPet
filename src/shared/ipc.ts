/**
 * El contrato entre el proceso main de Electron y el renderer de Angular.
 *
 * Este archivo se compila dos veces: una dentro de la app de Angular y otra
 * dentro del build de Electron (ver tsconfig.electron.json). Por eso debe
 * quedarse sin dependencias y contener solo tipos y constantes simples.
 */

import type { MiloAction } from './actions';
import type { DialogSnapshot, WindowSnapshot } from './accessibility';
import type { DiagnosticRecord } from './diagnostics';
import type { InstalledApp } from './installed';
import type { MediaSessionSnapshot, MediaAppState } from './media';

export type { MediaAppState } from './media';
import type {
  LearnReceipt,
  LexiconConflict,
  LexiconDraft,
  LexiconEntry,
  LexiconFailure,
} from './lexicon';

/** Nombres de los canales IPC. Fuente única de verdad: un error de tipeo no compila. */
export const CHANNELS = {
  /** main -> renderer: se pulsó el atajo global de push-to-talk. */
  hotkey: 'milo:hotkey',
  /** main -> renderer: no se pudo registrar el atajo pedido. */
  hotkeyFailed: 'milo:hotkey-failed',
  /** renderer -> main: permite o bloquea los eventos de ratón en la ventana. */
  setInteractive: 'milo:set-interactive',
  /** renderer -> main: pide la configuración guardada. */
  getConfig: 'milo:get-config',
  /** renderer -> main: guarda la calibración del micrófono y avisa a las ventanas. */
  setMicCalibration: 'milo:set-mic-calibration',
  /** main -> renderer: la calibración cambió; se manda a todas las ventanas. */
  micCalibrationChanged: 'milo:mic-calibration-changed',
  /** renderer -> main: guarda un atajo nuevo y lo vuelve a registrar. */
  setHotkey: 'milo:set-hotkey',
  /** renderer -> main: cómo quedó el atajo que se registró al arrancar. */
  hotkeyStatus: 'milo:hotkey-status',
  /** renderer -> main: los programas instalados que hay en el equipo. */
  installedApps: 'milo:installed-apps',
  /** renderer -> main: las ventanas abiertas ahora, con sus pestañas (UI Automation). */
  windows: 'milo:windows',
  /** renderer -> main: las sesiones de medios del sistema (SMTC). */
  mediaSessions: 'milo:media-sessions',
  /** renderer -> main: decide si una app de medios está activa o bloqueada. */
  setMediaAppPreference:
    'milo:set-media-app-preference' /** renderer -> main: empieza un arrastre; el main fija el punto de origen. */,
  dragStart: 'milo:drag-start',
  /** renderer -> main: ha habido movimiento; el main relee el cursor y mueve. */
  dragMove: 'milo:drag-move',
  /** renderer -> main: fin del arrastre; el main guarda la posición. */
  dragEnd: 'milo:drag-end',
  /** renderer -> main: informa el estado actual (se usa para trazas y logs). */
  state: 'milo:state',
  /** renderer -> main: ejecuta una acción del catálogo (respuesta asíncrona). */
  execute: 'milo:execute',
  /** renderer -> main: deja constancia de lo que pasó, para el archivo de diagnóstico. */
  diagnose: 'milo:diagnose',
  /** renderer -> main: transcribe el audio de una frase (respuesta asíncrona). */
  transcribe: 'milo:transcribe',
  /** renderer -> main: ¿hay clave de voz guardada? */
  getSttStatus: 'milo:stt-status',
  /** renderer -> main: valida y guarda la clave del proveedor de voz. */
  setSttKey: 'milo:set-stt-key',
  /** renderer -> main: borra la clave guardada. */
  clearSttKey: 'milo:clear-stt-key',
  /** renderer -> main: pide el léxico aprendido. */
  getLexicon: 'milo:get-lexicon',
  /** renderer -> main: añade o reemplaza un nombre y su destino. */
  addLexiconEntry: 'milo:add-lexicon-entry',
  /** renderer -> main: borra un nombre del léxico. */
  removeLexiconEntry: 'milo:remove-lexicon-entry',
  /** renderer -> main: deshace un aprendizaje concreto (lo que dijo «Aprendí»). */
  undoLearn: 'milo:undo-learn',
  /** renderer -> main: abre el selector de archivos para elegir un programa. */
  pickApp: 'milo:pick-app',
  /** renderer -> main: abre el selector de carpetas para elegir dónde vive el léxico. */
  pickFolder: 'milo:pick-folder',
  /** renderer -> main: dónde vive el archivo del léxico. */
  getLexiconLocation: 'milo:lexicon-location',
  /** renderer -> main: mueve el léxico a otra carpeta y borra el anterior. */
  setLexiconLocation: 'milo:set-lexicon-location',
  /** main -> renderer: el léxico cambió; se manda a todas las ventanas. */
  lexiconChanged: 'milo:lexicon-changed',
  /** renderer -> main: abre la ventana de ajustes. */
  openSettings: 'milo:open-settings',
  /** renderer -> main: cierra la aplicación. */
  quit: 'milo:quit',
} as const;

/** Qué está haciendo Milo en este momento. Mueve la animación y la burbuja. */
export type MascotState = 'idle' | 'listening' | 'thinking' | 'acting' | 'asking' | 'error';

/** Ajustes que se guardan en `app.getPath('userData')/config.json`. */
export interface MiloConfig {
  hotkey: string;
  /**
   * Última posición de la ventana, en coordenadas de pantalla. La escribe el
   * proceso main al soltar el arrastre; el renderer solo la recibe de vuelta.
   */
  position?: { x: number; y: number };
  /**
   * Ruta absoluta del archivo del léxico.
   *
   * Ausente significa "el sitio por defecto" (Documentos\Milo\lexicon.json). El
   * puntero vive aquí, y no junto al archivo, porque si viviera al lado, mover
   * el archivo se llevaría el puntero consigo y no habría forma de encontrarlo.
   */
  lexiconPath?: string;
  /**
   * Calibración del micrófono. **Ausente significa «nunca se calibró»**, que es
   * justo la señal que necesitará el aviso del primer arranque —todavía no
   * existe—: por eso no lleva valor en `DEFAULTS`. El número no vive suelto
   * porque lleva dentro el micro que lo midió; ver `MicCalibration`.
   */
  micCalibration?: MicCalibration;

  /**
   * Qué apps cuentan como reproductores (5.3).
   *
   * Lista blanca: solo lo declarado se ofrece y se controla. `blocked` es un
   * «no» dicho una vez, para que no vuelva a preguntar. Ausente significa «nunca
   * se decidió nada»: la primera vez se pregunta.
   */
  mediaApps?: MediaAppPreference[];
}

/**
 * La decisión de la persona sobre una app de medios.
 *
 * `appId` es el AUMID (`SourceAppUserModelId`), lo estable entre sesiones; el
 * `name` es solo para enseñarlo en Ajustes y puede quedarse vacío cuando no se
 * supo leer.
 */
export interface MediaAppPreference {
  appId: string;
  name: string;
  state: MediaAppState;
}

/**
 * La calibración del micrófono, guardada junto al dispositivo que la midió.
 *
 * Lleva el `deviceId` dentro a propósito: un recorte medido en un micro flojo,
 * aplicado a ciegas sobre uno potente, satura la señal — y durante un dictado
 * nadie está mirando la barra. Si el micro activo no es el calibrado, el recorte
 * no se aplica.
 */
export interface MicCalibration {
  /** Factor que se aplica a la señal antes de mandarla al proveedor. */
  gain: number;
  /** Estable por origen entre sesiones: es la clave para saber si el micro cambió. */
  deviceId?: string;
  /** Nombre legible del dispositivo, para poder nombrarlo en la pantalla. */
  deviceLabel?: string;
  /** ISO de cuándo se midió, para saber si el número es viejo. */
  calibratedAt: string;
  /**
   * ISO de cuándo se avisó en este micro: existe para que el aviso del primer
   * arranque no se repita cada vez que Milo abre. Hoy se guarda y nadie lo lee
   * todavía — el aviso es la pieza siguiente del corte 5.1.
   */
  promptedAt?: string;
  /**
   * Ruido de fondo medido con la persona en silencio, **en unidades crudas**.
   *
   * Crudas y no después del recorte: el VAD mide la señal sin recortar, y mezclar
   * las dos unidades pondría el umbral en otra escala que la señal.
   */
  floor?: number;
  /** Nivel de voz medido mientras leía el párrafo, también en unidades crudas. */
  voice?: number;
}

/**
 * Resultado de registrar un atajo global. `register()` devuelve false cuando
 * otro proceso ya tiene esa combinación, que es la causa más común del reporte
 * "el asistente no hace nada".
 */
export interface HotkeyRegistration {
  ok: boolean;
  accelerator: string;
  reason?: 'already-taken' | 'invalid';
}

/**
 * Proveedores de voz a texto.
 *
 * Hoy hay uno. La unión existe para que añadir otro no obligue a adivinar de
 * dónde salió la clave guardada.
 */
export type SttProvider = 'deepgram';

/**
 * Estado de la clave del proveedor de voz.
 *
 * El renderer nunca recibe la clave, solo si está puesta: para la ventana de
 * ajustes basta con saber si hay que pedirla.
 */
export interface SttStatus {
  configured: boolean;
  provider: SttProvider | null;
}

/** Los motivos por los que una transcripción puede fallar, ya clasificados. */
export type SttFailure = 'no-key' | 'auth' | 'quota' | 'blocked' | 'network' | 'audio' | 'unknown';

/**
 * Audio de una frase listo para transcribir.
 *
 * Se manda como muestras y no como archivo a propósito: el contenedor (WAV) lo
 * decide el proceso main, que es quien habla con el proveedor.
 */
export interface SpeechClip {
  /** Muestras mono normalizadas a -1..1. */
  pcm: Float32Array;
  /** Frecuencia real de captura; no se remuestrea. */
  sampleRate: number;
  /**
   * Segunda pasada sobre el mismo audio (D39).
   *
   * El renderer la pide cuando la primera transcripción no se entendió: el main
   * cambia el vocabulario —léxico **y** lo instalado, con más refuerzo— pero el
   * audio es el mismo. No se vuelve a hablar.
   */
  /**
   * Lo que se transcribió en la primera pasada.
   *
   * Viaja en el reintento para no reforzar nombres que no tienen nada que ver con
   * lo que se dijo: sin esto, pedir «un juego de velocidad» llegó a reforzar
   * «Adrenalin» —el panel de AMD del menú Inicio— y el modelo lo escribió.
   */
  heard?: string;
  retry?: boolean;
  /**
   * La transcripción es una respuesta, no una orden (D41).
   *
   * Vale para el sí/no y para el número de una lista: las dos son tablas
   * cerradas. El main lo usa para **no** mandar el vocabulario de los nombres,
   * porque en una respuesta no hay nada que reforzar y el refuerzo sesga el
   * decodificador hacia otro sitio. Medido en la ventana real: un «sí» con señal
   * (peak 0.09) volvió como texto vacío y la pregunta tuvo que repetirse.
   */
  answer?: boolean;
}

/** Resultado de una transcripción. El fallo viaja, no se lanza. */
export type TranscribeResult = { ok: true; text: string } | { ok: false; failure: SttFailure };

/** Resultado de guardar una clave: valida antes de aceptarla. */
export type SetKeyResult = { ok: true; status: SttStatus } | { ok: false; failure: SttFailure };

/**
 * Los motivos por los que una acción no llegó a ejecutarse.
 *
 * `invalid` es el catálogo diciendo que no: la URL o la ruta no cumplen sus
 * reglas. `missing` es una ruta que no existe en este equipo. `no-screen` es
 * pedir una pantalla que no hay. `unsupported` es una acción que el catálogo
 * acepta pero para la que todavía no hay ejecutor.
 */
export type ActionFailure =
  | 'invalid'
  | 'missing'
  | 'no-screen'
  | 'unsupported'
  | 'unknown'
  /** El escritorio cambió entre la foto y el cierre: no se tocó nada. */
  | 'changed'
  /** Se pidió cerrar y el elemento sigue ahí: la app está pidiendo confirmación. */
  | 'blocked'
  /** Esa app no expone el cierre de una pestaña suelta: no se pudo ni pedir. */
  | 'no-tab'
  /** El sistema no aceptó programar o cancelar el apagado. */
  | 'power'
  /** Se pidió cancelar el apagado y no había ninguno programado (5.3g). */
  | 'not-scheduled';

/** Dónde quedó Milo al moverse: su número de pantalla y cuántas hay en total. */
export interface ScreenPlacement {
  readonly screen: number;
  readonly total: number;
}

/**
 * Resultado de ejecutar una acción. El fallo viaja, no se lanza.
 *
 * `placement` solo lo devuelve `moveMilo`: es lo que la burbuja necesita para
 * decir "estoy en la pantalla 2 de 3" y que el número signifique lo mismo para
 * los dos. `screens` viene en el fallo `no-screen`, para poder responder cuántas
 * hay en vez de callarse.
 */
export type ActionResult =
  | { readonly ok: true; readonly placement?: ScreenPlacement }
  | {
      readonly ok: false;
      readonly failure: ActionFailure;
      readonly screens?: number;
      /** En un cierre en serie, cuántos se cerraron antes de atascarse. */
      readonly closed?: number;
      /** Lo que pregunta el aviso que impidió cerrar, si se pudo leer. */
      readonly dialog?: DialogSnapshot;
    };

/**
 * Por qué no se guardó un nombre en el léxico.
 *
 * Suma a los fallos del borrador dos que solo se saben en el proceso main:
 * `missing` es una ruta que no existe en este equipo, y `unknown` es un fallo al
 * escribir el archivo.
 */
export type LexiconEditFailure =
  LexiconFailure | LexiconConflict | 'missing' | 'unreachable' | 'unknown';

/**
 * Resultado de tocar el léxico: si salió bien, la lista entera para repintar.
 *
 * `receipt` solo viene cuando hubo aprendizaje: es lo que la burbuja necesita
 * para poder deshacerlo.
 */
export type LexiconResult =
  | { readonly ok: true; readonly entries: LexiconEntry[]; readonly receipt?: LearnReceipt }
  | { readonly ok: false; readonly failure: LexiconEditFailure };

/** Dónde vive el léxico y si Milo puede leerlo y escribirlo ahora mismo. */
export interface LexiconLocation {
  /** Ruta absoluta del archivo, no de la carpeta. */
  readonly file: string;
  /** La carpeta existe y admite escritura. En un disco desconectado, false. */
  readonly usable: boolean;
}

/** Por qué no se movió el léxico. Ver `checkMove` en `shared/lexicon.ts`. */
export type LexiconLocationFailure = 'same' | 'exists' | 'unreachable' | 'unknown';

/** Resultado de mover el léxico: si salió bien, dónde quedó. */
export type LexiconLocationResult =
  | { readonly ok: true; readonly location: LexiconLocation }
  | { readonly ok: false; readonly failure: LexiconLocationFailure };

/** La superficie que el preload expone al renderer. */
export interface MiloBridge {
  /** Se suscribe a las pulsaciones del atajo. Devuelve la función para desuscribirse. */
  onHotkey(handler: () => void): () => void;

  /** Se suscribe a los fallos de registro del atajo. */
  onHotkeyFailed(handler: (failure: HotkeyRegistration) => void): () => void;

  /**
   * Con false, los eventos de ratón atraviesan la ventana hacia lo que hay
   * detrás. Evita que el personaje se robe los clics del trabajo real.
   */
  setInteractive(interactive: boolean): void;

  getConfig(): Promise<MiloConfig>;
  setHotkey(accelerator: string): Promise<HotkeyRegistration>;

  /**
   * Guarda la calibración del micrófono y devuelve la configuración resultante.
   *
   * Devuelve el valor guardado, no el enviado, porque el main lo recorta al rango
   * utilizable: quien llama se queda con lo que de verdad se aplicó. El aviso a
   * las demás ventanas va aparte (`onMicCalibrationChanged`), porque la que dicta
   * y la de ajustes son procesos de render distintos.
   */
  setMicCalibration(calibration: MicCalibration): Promise<MiloConfig>;

  /**
   * Avisa cuando la calibración cambia, venga de la ventana que venga.
   *
   * Es el mismo mecanismo que el léxico (`onLexiconChanged`): sin esto, calibrar
   * en Ajustes no cambiaría cómo dicta el personaje hasta reiniciar.
   */
  onMicCalibrationChanged(handler: (calibration: MicCalibration | undefined) => void): () => void;

  /**
   * Los programas instalados en este equipo, leídos del menú Inicio.
   *
   * No es el léxico (D17): esto es «lo que hay» y se pide cuando hace falta; el
   * léxico es «cómo lo llama el usuario» y vive en disco. Se vuelve a pedir
   * cuando una búsqueda no encuentra nada, para que instalar algo con Milo
   * abierto no obligue a reiniciar.
   */
  getInstalledApps(): Promise<InstalledApp[]>;

  /**
   * Las ventanas abiertas ahora mismo, con sus pestañas.
   *
   * Las lee el proceso main por UI Automation (D52); el renderer no puede mirar
   * el escritorio, solo emparejar nombres con esta foto. Si el puente falla, la
   * promesa rechaza: una lista vacía significa «no hay ventanas», y confundir
   * eso con «no pude mirar» convertiría un error en una respuesta.
   */
  listWindows(): Promise<readonly WindowSnapshot[]>;

  /**
   * Las sesiones de medios del sistema, ahora mismo (5.3f).
   *
   * Las lee el proceso main por SMTC; el renderer solo empareja y decide. Igual
   * que `listWindows`: si el puente falla la promesa rechaza, porque una lista
   * vacía significa «nada suena» y confundir eso con «no pude mirar» sería
   * contestar una cosa por otra.
   */
  listMediaSessions(): Promise<readonly MediaSessionSnapshot[]>;

  /**
   * Guarda la decisión sobre una app de medios (5.3): activa o bloqueada.
   *
   * Devuelve la configuración resultante, igual que `setMicCalibration`. `appId`
   * es el AUMID; `name` es solo para enseñarlo y puede venir vacío.
   */
  setMediaAppPreference(appId: string, name: string, state: MediaAppState): Promise<MiloConfig>;

  /**
   * Cómo quedó el atajo de arranque. `null` significa "registrado bien".
   *
   * El main registra el atajo antes de crear la ventana, así que el aviso de
   * "esa combinación ya está ocupada" no puede llegar por push: se perdería en
   * el vacío. La ventana lo pregunta al cargar. El push sigue existiendo para
   * los cambios hechos desde Ajustes, que ocurren con la ventana abierta.
   */
  getStartupHotkey(): Promise<HotkeyRegistration | null>;

  /**
   * Arrastre de la ventana. El renderer solo avisa de que el gesto empieza,
   * avanza y termina: no manda coordenadas.
   *
   * La geometría vive en el proceso main a propósito. `clientX` es relativo a
   * una ventana que se está moviendo (se realimenta y tiembla), así que el main
   * lee `screen.getCursorScreenPoint()` y mueve con un delta desde el origen.
   * Ambos extremos hablan en DIP, la unidad de las ventanas de Electron, y por
   * eso no hay `scaleFactor` que aplicar.
   */
  startDrag(): void;
  moveDrag(): void;
  endDrag(): void;

  setState(state: MascotState): void;

  /**
   * Ejecuta una acción del catálogo cerrado.
   *
   * El payload viaja tal cual y el proceso main lo vuelve a validar con
   * `parseAction`: que el renderer sea nuestro no lo hace de fiar, y la misma
   * puerta sirve el día que el que proponga la acción sea un modelo. Un rechazo
   * llega como `{ ok: false }` en vez de como excepción, para que la burbuja
   * pueda decir por qué.
   */
  execute(action: MiloAction): Promise<ActionResult>;

  /**
   * Deja constancia de una orden en el archivo de diagnóstico.
   *
   * El renderer es quien sabe qué se oyó, qué se entendió y qué se contestó; el
   * main es el único que puede escribir al lado del léxico. Devuelve `false` si
   * el registro se ignoró a propósito (un acierto en la app instalada), no si
   * falló el disco: el diagnóstico nunca debe romper una orden.
   */
  diagnose(record: DiagnosticRecord): Promise<boolean>;

  /**
   * Transcribe el audio de una frase.
   *
   * El renderer manda muestras, no un archivo, y el proceso main decide el
   * contenedor y el proveedor. Un fallo llega como `{ ok: false }` en vez de
   * como excepción: el bucle necesita distinguir "sin clave" de "sin red" para
   * poder decírselo al usuario.
   */
  transcribe(clip: SpeechClip): Promise<TranscribeResult>;

  /** ¿Hay una clave de voz guardada? Nunca devuelve la clave. */
  getSttStatus(): Promise<SttStatus>;

  /** Valida la clave contra el proveedor y solo la guarda si responde. */
  setSttKey(key: string): Promise<SetKeyResult>;

  /** Borra la clave guardada. No toca nada más. */
  clearSttKey(): Promise<SttStatus>;

  /** Abre (o enfoca) la ventana de ajustes. */
  openSettings(): void;

  /**
   * El léxico aprendido en este equipo.
   *
   * El renderer lo pide al arrancar y se queda escuchando los cambios: son dos
   * ventanas (Milo y ajustes) y sin el aviso la una no se enteraría de lo que hizo
   * la otra hasta reiniciar.
   */
  getLexicon(): Promise<LexiconEntry[]>;

  /** Añade o amplía una entrada. Devuelve la lista entera y qué se aprendió. */
  addLexiconEntry(draft: LexiconDraft): Promise<LexiconResult>;

  /** Borra un nombre. Devuelve la lista entera. */
  removeLexiconEntry(alias: string): Promise<LexiconResult>;

  /**
   * Deshace un aprendizaje concreto.
   *
   * Existe porque aprender sin desaprender es enseñar mal para siempre: un alias
   * equivocado abre lo incorrecto y nadie sabe cuándo se aprendió.
   */
  undoLearn(receipt: LearnReceipt): Promise<LexiconResult>;

  /** Avisa cuando el léxico cambia, venga el cambio de la ventana que venga. */
  onLexiconChanged(handler: (entries: LexiconEntry[]) => void): () => void;

  /**
   * Abre el selector de archivos del sistema y devuelve la ruta elegida.
   *
   * Existe porque una ruta de Windows no se escribe a mano: `C:\Program
   * Files\...` es largo, cambia entre equipos y un carácter mal tecleado da un
   * "no encuentro ese programa" que no enseña nada. Devuelve `null` si se
   * cancela, y no valida: quien guarda (`addLexiconEntry`) vuelve a comprobar
   * extensión y existencia, que es la única puerta.
   */
  pickApp(): Promise<string | null>;

  /** Dónde vive el léxico ahora mismo. */
  getLexiconLocation(): Promise<LexiconLocation>;

  /**
   * Mueve el léxico a otra carpeta y borra el anterior.
   *
   * La carpeta la elige el usuario; el nombre del archivo no. Si algo falla, el
   * léxico se queda donde estaba: la operación nunca deja al usuario sin sus
   * nombres.
   */
  setLexiconLocation(folder: string): Promise<LexiconLocationResult>;

  /** Selector de carpetas del sistema. `null` si se cancela. */
  pickFolder(): Promise<string | null>;

  quit(): void;
}

/** Atajo por defecto. Elegido para no chocar con apps comunes de Windows. */
export const DEFAULT_HOTKEY = 'CommandOrControl+Shift+Space';
