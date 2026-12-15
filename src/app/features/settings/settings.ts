import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  signal,
} from '@angular/core';

import {
  MIC_GAIN_MAX,
  MIC_GAIN_MIN,
  MIC_LEVEL_HOT,
  MIC_LEVEL_LOW,
  clampMicGain,
  meterPercent,
  sameMicrophone,
} from '../../../shared/audio';
import type { Destination } from '../../../shared/destinations';
import { SEED_DESTINATIONS } from '../../../shared/destinations';
import { dirName } from '../../../shared/storage';
import type { LexiconDraft, LexiconEntry } from '../../../shared/lexicon';
import { normalizeAlias, normalizePhrase } from '../../../shared/grammar';
import type {
  LexiconEditFailure,
  LexiconLocation,
  LexiconLocationFailure,
  MediaAppPreference,
  MicCalibration,
  SttStatus,
} from '../../../shared/ipc';
import { displayAppName } from '../../../shared/media';
import { MicMonitor } from '../../core/audio/monitor';
import { MILO } from '../../core/milo/milo-bridge';
import { settingsMessage } from '../../core/stt/failure';

/** Una calibración con menos medidas que esto no mide ni el ruido ni la voz. */
const MIN_CALIBRATION_SAMPLES = 100;

/** Un aviso para el usuario: el tono decide el color, el texto qué pasó. */
interface Note {
  readonly tone: 'ok' | 'error';
  readonly text: string;
}

/** Cómo se da de alta un destino. La web se escribe; el programa se elige. */
type DraftKind = 'url' | 'app';

/**
 * Las categorías de ajustes.
 *
 * Son tres porque el contenido son tres: la clave, el léxico y dónde vive. La
 * ubicación estaba dentro del léxico y se comía la mitad de la pantalla antes de
 * llegar a la lista.
 */
type Tab = 'voz' | 'micro' | 'lexico' | 'lugar' | 'medios';

/**
 * La pantalla de ajustes.
 *
 * Es la primera superficie de configuración del proyecto y existe por una razón
 * concreta: la clave del proveedor la pone cada usuario, porque una clave dentro del
 * instalador es una clave regalada a quien sepa descomprimir el binario.
 *
 * Aquí se escribe, se valida y se borra la clave. Nunca se lee: el proceso main
 * no la devuelve, solo dice si está puesta.
 *
 * Y aquí vive el léxico (decisión D8 del backlog): la velocidad de un `sí`/`no`
 * no sirve para dictar una URL ni una ruta, así que el alta de destinos es lo
 * único que se hace con teclado.
 */
@Component({
  selector: 'app-settings',
  templateUrl: './settings.html',
  styleUrl: './settings.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Settings {
  private readonly milo = inject(MILO);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly status = signal<SttStatus | null>(null);
  protected readonly draft = signal('');
  protected readonly saving = signal(false);
  protected readonly feedback = signal<Note | null>(null);

  /**
   * La categoría visible.
   *
   * Antes todo iba en una columna y, con el léxico crecido, el alta quedaba por
   * debajo del pliegue. Cada categoría es corta y se llega sin scroll.
   */
  protected readonly tab = signal<Tab>('voz');
  /**
   * Qué programas están desplegados. Puede haber varios: no es un acordeón que
   * cierra el anterior, porque comparar dos programas con alias es legítimo.
   */
  protected readonly expanded = signal<ReadonlySet<string>>(new Set());
  /**
   * Qué programa espera la segunda pulsación de «Quitar».
   *
   * Borrar un programa se lleva sus alias, y ahora conviven en la misma fila: un
   * clic de más no puede costar el nombre bueno y las variantes a la vez.
   */
  protected readonly confirming = signal<string | null>(null);

  /** Lo aprendido en este equipo, tal como lo tiene el proceso main. */
  protected readonly entries = signal<readonly LexiconEntry[]>([]);
  /** Los nombres de fábrica, para que se vea qué funciona sin aprender nada. */
  protected readonly seeds = Object.entries(SEED_DESTINATIONS).map(([alias, target]) => ({
    alias,
    target,
  }));

  protected readonly alias = signal('');
  protected readonly destination = signal('');
  protected readonly kind = signal<DraftKind>('url');
  /** Una sola operación a la vez: el doble clic no puede añadir dos veces. */
  protected readonly editing = signal(false);
  protected readonly lexiconNote = signal<Note | null>(null);

  /** Dónde se guarda hoy, y si esa carpeta responde. */
  protected readonly location = signal<LexiconLocation | null>(null);

  /** Lo decidido sobre apps de medios, tal como lo tiene el main. */
  protected readonly mediaApps = signal<readonly MediaAppPreference[]>([]);
  /** Las apps de medios vistas ahora mismo, aunque no estén decididas. */
  protected readonly detectedMedia = signal<readonly { appId: string; name: string }[]>([]);
  /** La fila visible en la pestaña Reproductores: lo visto y lo decidido. */
  protected readonly mediaRows = computed(() => {
    const decided = new Map(this.mediaApps().map((entry) => [entry.appId, entry] as const));
    const seen = new Map<string, string>();

    for (const entry of this.mediaApps()) seen.set(entry.appId, entry.name || entry.appId);
    for (const app of this.detectedMedia()) seen.set(app.appId, app.name || app.appId);

    return [...seen.entries()].map(([appId, name]) => ({
      appId,
      name,
      state: (decided.get(appId)?.state ?? 'undecided') as 'active' | 'blocked' | 'undecided',
    }));
  });

  /**
   * La carpeta de Milo, sin el archivo.
   *
   * La tarjeta habla de una sola carpeta, así que enseña la carpeta: el nombre del
   * léxico era lo que importaba cuando lo único que se movía era el léxico.
   */
  protected readonly folder = computed(() => dirName(this.location()?.file ?? ''));
  protected readonly locationNote = signal<Note | null>(null);

  /**
   * El medidor del micrófono.
   *
   * Abre el micro solo cuando la pestaña está delante: esta ventana no toca el
   * micrófono por diseño (no instancia la máquina de estados del personaje), y
   * esta es la excepción, acotada a la pestaña. Ver `MicMonitor`.
   */
  protected readonly monitor = new MicMonitor();

  protected readonly gain = signal(MIC_GAIN_MIN);
  protected readonly microNote = signal<Note | null>(null);
  /**
   * Hay una prueba en curso: el micrófono está abierto midiendo.
   *
   * No se abre nunca solo. Abrir la pestaña mientras alguien entra a la habitación
   * no puede poner a Milo a medir una conversación: la prueba la empieza la
   * persona, y el micrófono se suelta al terminar.
   */
  protected readonly measuring = signal(false);
  /** La calibración guardada, para no perder el sello del aviso al regrabar. */
  private readonly calibration = signal<MicCalibration | null>(null);

  /**
   * El párrafo que se lee para calibrar.
   *
   * Es fijo a propósito: si cambiara, dos mediciones no se podrían comparar. Y
   * está elegido por los sonidos, no por el texto: sibilantes («jueves», «zinc»,
   * «cerramos»), números y vocales abiertas, que es donde el proveedor falla
   * primero cuando el nivel está bajo.
   */
  protected readonly paragraph =
    'Buenas, Milo. Hoy es jueves y el cielo de la esquina parece de zinc. Si llueve, ' +
    'cerramos la ventana; si no, salimos a correr tres vueltas al parque. Dime qué ves.';

  protected readonly gainMin = MIC_GAIN_MIN;
  protected readonly gainMax = MIC_GAIN_MAX;

  /**
   * La barra, en porcentaje del ancho.
   *
   * La escala es logarítmica (`meterPercent`): la voz vive entre 0.02 y 0.1, y
   * con una escala lineal todo eso se aplastaba contra el borde izquierdo.
   */
  protected readonly levelPercent = computed(() => meterPercent(this.monitor.level()));

  /** Dónde acaban las zonas, para pintarlas: el verde es el sitio al que apuntar. */
  protected readonly lowEnd = meterPercent(MIC_LEVEL_LOW);
  protected readonly goodEnd = meterPercent(MIC_LEVEL_HOT);
  protected readonly lowWidth = this.lowEnd;
  protected readonly goodWidth = this.goodEnd - this.lowEnd;
  protected readonly hotWidth = 100 - this.goodEnd;

  /**
   * Lo que hay guardado, en una línea, junto al botón.
   *
   * Sin esto, después de calibrar no queda a la vista qué se midió: la persona ve
   * un ×4 y no sabe si la prueba llegó a guardarse.
   */
  protected readonly summary = computed(() => {
    const saved = this.calibration();
    if (!saved) return null;

    const parts = [`×${saved.gain}`];
    if (saved.floor !== undefined && saved.voice !== undefined) {
      parts.push(`ruido ${saved.floor.toFixed(3)}`, `voz ${saved.voice.toFixed(3)}`);
    }

    return parts.join(' · ');
  });

  /** La barra en palabras, para quien no distinga el color. */
  protected readonly zoneText = computed(() => {
    switch (this.monitor.zone()) {
      case 'low':
        return 'Muy bajo: casi no llega. Sube el nivel.';
      case 'hot':
        return 'Saturado: así se oye peor. Baja el nivel.';
      default:
        return 'Bien: así te oye Milo. Puedes dejarlo donde esté la barra.';
    }
  });

  constructor() {
    void this.milo.getSttStatus().then((status) => this.status.set(status));
    void this.milo.getLexicon().then((entries) => this.entries.set(entries));
    void this.milo.getLexiconLocation().then((location) => this.location.set(location));

    // La calibración vive en la configuración, no en un almacén aparte: el
    // proceso main es el único que puede escribirla y el que avisa del cambio.
    void this.milo.getConfig().then((config) => {
      const saved = config.micCalibration ?? null;
      this.calibration.set(saved);
      if (saved) this.gain.set(clampMicGain(saved.gain));
      this.mediaApps.set(config.mediaApps ?? []);
    });

    // Reproductores: lo visto ahora y lo decidido. El puente puede rechazar si
    // no hay sesión que mirar; aquí eso solo deja la lista en lo decidido.
    void this.milo
      .listMediaSessions()
      .then((sessions) => {
        const seen = new Map<string, string>();
        for (const session of sessions) {
          if (!seen.has(session.appId)) {
            seen.set(session.appId, displayAppName(session) ?? session.appName);
          }
        }
        this.detectedMedia.set([...seen.entries()].map(([appId, name]) => ({ appId, name })));
      })
      .catch(() => undefined);
    this.destroyRef.onDestroy(
      this.milo.onMicCalibrationChanged((saved) => {
        this.calibration.set(saved ?? null);
        if (saved) this.gain.set(clampMicGain(saved.gain));
      }),
    );

    // Sin esta baja, cada ventana que se destruya deja un listener vivo en el
    // main. Y el aviso no sobra: el léxico lo puede tocar la otra ventana (D12).
    this.destroyRef.onDestroy(this.milo.onLexiconChanged((entries) => this.entries.set(entries)));

    // Y sin esta, el micrófono seguiría abierto después de cerrar la ventana: el
    // icono de Windows encendido sin nadie escuchando.
    this.destroyRef.onDestroy(() => this.stopMeasurement());
  }

  protected get configured(): boolean {
    return this.status()?.configured === true;
  }

  protected onInput(event: Event): void {
    this.draft.set((event.target as HTMLInputElement).value);
  }

  protected async save(): Promise<void> {
    const key = this.draft().trim();
    if (!key || this.saving()) return;

    this.saving.set(true);
    this.feedback.set(null);

    const result = await this.milo.setSttKey(key);

    this.saving.set(false);

    if (!result.ok) {
      this.feedback.set({ tone: 'error', text: settingsMessage(result.failure) });
      return;
    }

    // La clave se vacía del campo al guardarla: no hay motivo para dejarla a la
    // vista en una ventana que puede quedar abierta.
    this.draft.set('');
    this.status.set(result.status);
    this.feedback.set({ tone: 'ok', text: 'Clave guardada y verificada. Milo ya puede oírte.' });
  }

  protected async clear(): Promise<void> {
    if (this.saving()) return;

    this.saving.set(true);
    this.feedback.set(null);

    const status = await this.milo.clearSttKey();

    this.saving.set(false);
    this.status.set(status);
    this.feedback.set({
      tone: 'ok',
      text: 'Clave borrada. Milo pedirá una nueva para transcribir.',
    });
  }

  /** Cambiar de web a programa vacía el destino: no son la misma cosa. */
  protected selectKind(kind: DraftKind): void {
    if (this.kind() === kind) return;

    this.kind.set(kind);
    this.destination.set('');
    this.lexiconNote.set(null);
  }

  protected onAliasInput(event: Event): void {
    this.alias.set((event.target as HTMLInputElement).value);
  }

  protected onDestinationInput(event: Event): void {
    this.destination.set((event.target as HTMLInputElement).value);
  }

  /**
   * El selector del sistema.
   *
   * Si se cancela devuelve `null` y no se toca el campo: lo que hubiera escrito
   * sigue ahí en vez de quedar vacío por haber abierto el diálogo.
   */
  protected async chooseApp(): Promise<void> {
    const path = await this.milo.pickApp();
    if (path === null) return;

    this.destination.set(path);
    this.lexiconNote.set(null);
  }

  /**
   * Cambia la carpeta del léxico.
   *
   * El diálogo lo cierra el usuario, así que cancelar no es un fallo: `null` y
   * se volvió. Si el main rechaza el cambio, la nota dice por qué y el léxico
   * sigue donde estaba.
   */
  protected async chooseFolder(): Promise<void> {
    if (this.editing()) return;

    const folder = await this.milo.pickFolder();
    if (folder === null) return;

    this.editing.set(true);
    this.locationNote.set(null);

    const result = await this.milo.setLexiconLocation(folder);

    this.editing.set(false);

    if (!result.ok) {
      this.locationNote.set({ tone: 'error', text: locationMessage(result.failure) });
      return;
    }

    this.location.set(result.location);
    this.locationNote.set({
      tone: 'ok',
      text: 'Se movió todo: los ajustes, la clave, el léxico y el registro.',
    });
  }

  protected async addDestination(): Promise<void> {
    if (this.editing()) return;

    const alias = this.alias().trim();
    const destination = this.destination().trim();
    if (alias.length === 0 || destination.length === 0) return;

    const draft: LexiconDraft =
      this.kind() === 'url' ? { alias, url: destination } : { alias, path: destination };

    this.editing.set(true);
    this.lexiconNote.set(null);

    const result = await this.milo.addLexiconEntry(draft);

    this.editing.set(false);

    if (!result.ok) {
      this.lexiconNote.set({ tone: 'error', text: lexiconMessage(result.failure) });
      return;
    }

    this.entries.set(result.entries);
    this.alias.set('');
    this.destination.set('');

    // Se enseña el alias normalizado, no el escrito: es el que la gramática va a
    // buscar cuando se lo dictes, y verlo aquí evita sorpresas con tildes.
    this.lexiconNote.set({
      tone: 'ok',
      text: `Guardado como «${normalizeAlias(alias)}». Milo ya lo entiende.`,
    });
  }

  /** Cambia de categoría. Cerrar la confirmación es parte del cambio. */
  protected selectTab(tab: Tab): void {
    if (this.tab() === tab) return;
    this.tab.set(tab);
    this.confirming.set(null);
    this.syncMonitor();
  }

  /**
   * Pone una app de medios como reproductor o la quita del medio (5.3).
   *
   * La casilla es el interruptor: marcada = activada, desmarcada = bloqueada o
   * sin decidir. Es el único sitio donde un bloqueo se puede revertir.
   */
  protected onMediaToggle(event: Event, appId: string, name: string): void {
    const active = (event.target as HTMLInputElement).checked;
    void this.setMediaApp(appId, name, active);
  }

  private async setMediaApp(appId: string, name: string, active: boolean): Promise<void> {
    const config = await this.milo.setMediaAppPreference(
      appId,
      name,
      active ? 'active' : 'blocked',
    );
    this.mediaApps.set(config.mediaApps ?? []);
  }

  /**
   * Qué pasa con el micrófono al cambiar de categoría.
   *
   * Al entrar **no se abre nada**: la prueba la empieza la persona con su botón.
   * Al salir se cierra como si hubiera pulsado «Detener», que es lo que habría
   * hecho. Un micrófono abierto que nadie mira enciende el icono del sistema, y
   * eso, con razón, parece que Milo está escuchando.
   */
  private syncMonitor(): void {
    if (this.tab() !== 'micro' && this.measuring()) void this.stopMeasurement();
  }

  /** El botón único: abre la prueba o la cierra. */
  protected toggleMeasurement(): void {
    if (this.measuring()) {
      void this.stopMeasurement();
      return;
    }

    void this.startMeasurement();
  }

  /** Empieza la prueba: abre el micrófono con el nivel que esté puesto. */
  private async startMeasurement(): Promise<void> {
    if (this.measuring()) return;

    this.microNote.set(null);

    try {
      await this.monitor.start(this.gain());
    } catch (error) {
      // `MicrophoneError` ya trae el mensaje escrito para la burbuja: permiso,
      // dispositivo ausente y dispositivo ocupado se arreglan distinto.
      this.microNote.set({
        tone: 'error',
        text: error instanceof Error ? error.message : 'No pude abrir el micrófono.',
      });
      return;
    }

    this.measuring.set(true);
    this.microNote.set({
      tone: 'ok',
      text: 'Te escucho. Lee el párrafo y pulsa Detener al terminar.',
    });
  }

  /**
   * Detener es el final de la prueba: suelta el micrófono y guarda lo medido.
   *
   * La persona decide hasta cuándo escucha Milo. Sin final automático no hay
   * forma de que la prueba se cierre a mitad de una frase y se pierda la lectura.
   */
  private async stopMeasurement(): Promise<void> {
    if (!this.measuring()) return;

    this.monitor.stop();
    this.measuring.set(false);

    await this.persist();
  }

  /** Mueve el nivel mientras se arrastra: el efecto se ve sin soltar. */
  protected onGainInput(event: Event): void {
    const value = clampMicGain(Number((event.target as HTMLInputElement).value));
    this.gain.set(value);
    this.monitor.setGain(value);
  }

  /**
   * ¿Hay ya con qué decidir un umbral?
   *
   * Tres condiciones: medidas suficientes, y una voz que doble al ruido. Si no,
   * lo guardado sería una puerta inventada, peor que la constante global.
   */
  private hasGoodMeasurement(): boolean {
    const floor = this.monitor.floorLevel;
    const voice = this.monitor.voiceLevel;

    return (
      this.monitor.measuredCount >= MIN_CALIBRATION_SAMPLES &&
      floor !== undefined &&
      voice !== undefined &&
      voice >= floor * 2
    );
  }

  /**
   * El deslizante guarda al soltarse, y solo el nivel.
   *
   * Mover el deslizante es una decisión de la persona, no una medida: se conserva
   * el micro que se calibró, cuándo se midió y lo que se midió. Si aquí se
   * escribiera lo que devuelve el medidor, que ya está cerrado, la calibración se
   * quedaría sin etiqueta — y `sameMicrophone` da por bueno cualquier micro
   * cuando no hay nada que comparar.
   */
  protected async onGainChange(): Promise<void> {
    await this.persist();
  }

  /**
   * Guarda lo medido en la prueba que acaba de terminar.
   *
   * No se guarda mientras se lee: la prueba la cierra la persona, y guardar por el
   * camino la cortaba a mitad de frase (medido en la ventana real el 2026-11-16).
   */
  private async persist(): Promise<void> {
    const gain = this.gain();
    const stored = this.calibration() ?? undefined;
    const measured = this.hasGoodMeasurement();

    // Sin prueba en curso el medidor no conoce dispositivo: se conserva el que
    // estaba guardado en vez de pisarlo con nada.
    const deviceId = this.monitor.calibratedDeviceId ?? stored?.deviceId;
    const deviceLabel = this.monitor.deviceLabel() || stored?.deviceLabel;

    // Lo medido en otro micro no vale: el suelo y la voz son de aquel equipo, y
    // arrastrarlos a este pondría el umbral donde el ruido de aquí no está.
    const carry =
      !measured && sameMicrophone(stored, { deviceId, deviceLabel }) ? stored : undefined;

    const floor = measured ? this.monitor.floorLevel : carry?.floor;
    const voice = measured ? this.monitor.voiceLevel : carry?.voice;

    const saved = await this.milo.setMicCalibration({
      gain,
      deviceId,
      deviceLabel,
      // `calibratedAt` es cuándo se midió, no cuándo se movió el deslizante. Sin
      // medición ni calibración previa solo queda la fecha en que se guardó el
      // nivel: no hay medición que fechar.
      calibratedAt: carry?.calibratedAt ?? new Date().toISOString(),
      promptedAt: stored?.promptedAt,
      floor,
      voice,
    });

    // Se guarda lo que devolvió el main, no lo enviado: es el valor ya recortado,
    // el que de verdad se va a aplicar al dictar.
    this.calibration.set(saved.micCalibration ?? null);

    if (!measured) {
      this.microNote.set({
        tone: 'ok',
        text: `Guardado ×${gain}. Lee el párrafo entero: aún no te he oído lo suficiente.`,
      });
      return;
    }

    this.microNote.set({
      tone: 'ok',
      text: `Listo. Ruido ${floor?.toFixed(3)} · voz ${voice?.toFixed(3)}: el umbral ya es el tuyo.`,
    });
  }

  /** Despliega o contrae un programa para ver sus alias. */
  protected toggleEntry(canonical: string): void {
    const next = new Set(this.expanded());

    if (next.has(canonical)) next.delete(canonical);
    else next.add(canonical);

    this.expanded.set(next);
  }

  protected isExpanded(canonical: string): boolean {
    return this.expanded().has(canonical);
  }

  /**
   * Cuántos alias tiene, sin abrirlo.
   *
   * Es la única pista de que una variante está guardada: con la fila contraída,
   * sin este número los alias serían invisibles y el «por qué abre esto» también.
   */
  protected aliasesLabel(entry: LexiconEntry): string {
    const count = entry.aliases.length;

    return count === 0 ? 'sin alias' : `${count} alias`;
  }

  /**
   * Borra un programa entero, y por eso pide dos pulsaciones.
   *
   * La fila ahora tiene el «Quitar» del programa y las «×» de cada alias: un
   * clic de más no puede llevarse el nombre bueno y sus variantes juntos.
   */
  protected askRemoveProgram(canonical: string): void {
    if (this.editing()) return;

    if (this.confirming() !== canonical) {
      this.confirming.set(canonical);
      return;
    }

    this.confirming.set(null);
    void this.remove(canonical);
  }

  protected async remove(alias: string): Promise<void> {
    if (this.editing()) return;

    this.editing.set(true);
    this.lexiconNote.set(null);

    const result = await this.milo.removeLexiconEntry(alias);

    this.editing.set(false);

    if (!result.ok) {
      this.lexiconNote.set({ tone: 'error', text: 'No pude borrarlo. Inténtalo otra vez.' });
      return;
    }

    this.entries.set(result.entries);
    this.lexiconNote.set({ tone: 'ok', text: `«${alias}» ya no está en la lista.` });
  }

  /**
   * El destino, solo si dice algo distinto del nombre.
   *
   * «spotify» con «Spotify» al lado es la misma palabra dos veces; en cambio
   * «mi banco» con «bancolombia.com» sí informa. Cuando no aporta, el destino
   * queda en el `title` de la fila.
   */
  protected targetLabel(entry: LexiconEntry): string | null {
    const description = this.describe(entry.target);

    return normalizePhrase(description) === entry.canonical ? null : description;
  }

  /** Cómo se lee un destino en la lista: el dominio, el programa o el juego. */
  protected describe(target: Destination): string {
    if (target.kind === 'url') {
      try {
        return new URL(target.url).hostname.replace(/^www\./, '');
      } catch {
        return target.url;
      }
    }

    // Un juego no tiene ruta que enseñar: el número no le dice nada al usuario.
    if (target.kind === 'steam') return 'juego de Steam';

    const name = target.path.slice(
      Math.max(target.path.lastIndexOf('\\'), target.path.lastIndexOf('/')) + 1,
    );
    return name.replace(/\.(exe|lnk)$/i, '');
  }
}

/**
 * Traduce el fallo del main a algo que se pueda accionar.
 *
 * Los cinco casos no son cosmética: `missing` significa "ese archivo no está en
 * este equipo", y `path` significa "eso que escribiste ni siquiera es una ruta".
 * El usuario puede arreglar los dos, pero no del mismo modo.
 */
function lexiconMessage(failure: LexiconEditFailure): string {
  switch (failure) {
    case 'alias':
      return 'El nombre no puede quedar vacío.';

    case 'url':
      return 'Esa dirección no es una web http o https.';

    case 'path':
      return 'Esa ruta no es un .exe o un .lnk con ruta absoluta.';

    case 'appid':
      return 'Ese juego no tiene un número de Steam válido.';

    case 'missing':
      return 'No encuentro ese archivo en este equipo.';

    case 'conflict':
      return 'Ese nombre ya es de otro programa. Quítalo allí primero.';

    case 'unreachable':
      return 'No encuentro la carpeta del léxico. ¿Está conectado el disco?';

    case 'unknown':
      return 'No pude guardarlo. Revisa los permisos de la carpeta de datos.';
  }
}

/**
 * Traduce el rechazo del movimiento.
 *
 * `exists` no es un fallo técnico, es una decisión: no se fusionan dos léxicos en
 * silencio, porque un alias pisado no se ve.
 */
function locationMessage(failure: LexiconLocationFailure): string {
  switch (failure) {
    case 'same':
      return 'Ya se guarda en esa carpeta.';

    case 'exists':
      return 'Esa carpeta ya tiene un lexicon.json. Elige otra, o borra el que hay allí.';

    case 'unreachable':
      return 'No puedo escribir en esa carpeta. ¿Está conectado el disco?';

    case 'unknown':
      return 'No pude moverlo. El léxico se queda donde estaba.';
  }
}
