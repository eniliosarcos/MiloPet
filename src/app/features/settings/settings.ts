import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';

import type { Destination } from '../../../shared/destinations';
import { SEED_DESTINATIONS } from '../../../shared/destinations';
import type { LexiconDraft, LexiconEntry } from '../../../shared/lexicon';
import { normalizeAlias, normalizePhrase } from '../../../shared/grammar';
import type {
  LexiconEditFailure,
  LexiconLocation,
  LexiconLocationFailure,
  SttStatus,
} from '../../../shared/ipc';
import { MILO } from '../../core/milo/milo-bridge';
import { settingsMessage } from '../../core/stt/failure';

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
type Tab = 'voz' | 'lexico' | 'lugar';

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
  protected readonly locationNote = signal<Note | null>(null);

  constructor() {
    void this.milo.getSttStatus().then((status) => this.status.set(status));
    void this.milo.getLexicon().then((entries) => this.entries.set(entries));
    void this.milo.getLexiconLocation().then((location) => this.location.set(location));

    // Sin esta baja, cada ventana que se destruya deja un listener vivo en el
    // main. Y el aviso no sobra: el léxico lo puede tocar la otra ventana (D12).
    this.destroyRef.onDestroy(this.milo.onLexiconChanged((entries) => this.entries.set(entries)));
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
      text: 'El léxico se movió. Milo sigue con los mismos nombres.',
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
    this.tab.set(tab);
    this.confirming.set(null);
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
