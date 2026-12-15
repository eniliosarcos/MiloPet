import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';

import type { CloseTarget, MediaCommand, MiloAction } from '../../../shared/actions';
import type { DiagnosticRecord } from '../../../shared/diagnostics';
import { describeAction } from '../../../shared/diagnostics';
import {
  SEED_DESTINATIONS,
  type Destination,
  type DestinationMap,
} from '../../../shared/destinations';
import type { ParsedCommand, CloseLevel } from '../../../shared/grammar';
import {
  actionForDestination,
  includesWords,
  nameScore,
  normalizePhrase,
  parseCommand,
} from '../../../shared/grammar';
import type { WindowSnapshot } from '../../../shared/accessibility';
import type { InstalledApp } from '../../../shared/installed';
import {
  displayAppName,
  mediaLabel,
  type MediaAppState,
  type MediaSessionSnapshot,
} from '../../../shared/media';
import { rankInstalled } from '../../../shared/installed';
import type { ActionResult } from '../../../shared/ipc';
import type { LearnReceipt, LexiconEntry } from '../../../shared/lexicon';
import { canonicalOf, namesOf, toDestinationMap } from '../../../shared/lexicon';
import { MILO } from '../milo/milo-bridge';
import type { CaptureResult } from '../audio/capture';

/**
 * De una frase dictada a algo que pasó en el equipo.
 *
 * Es el pegamento de tres piezas que ya se prueban solas: la gramática interpreta,
 * el catálogo valida y el proceso main ejecuta. Aquí solo se decide el orden y se
 * traduce el resultado a una frase para la burbuja.
 *
 * Vive en un servicio y no dentro del bucle por lo mismo que la captura de audio:
 * el bucle ya coordina micrófono, estados y timers, y esto se puede probar con un
 * puente de mentira.
 */

/** Lo que el bucle necesita para hablar: el texto y cómo se pintó. */
export interface OrderReport {
  readonly message: string;
  /**
   * `asking` no es un fallo ni un éxito: es Milo esperando una respuesta. El
   * estado existe para que el personaje no pinte la cara de error mientras hace
   * una pregunta.
   */
  readonly state: 'done' | 'asking' | 'failed';
  /**
   * La acción que un «sí» ejecutaría, ya resuelta.
   *
   * Viaja con la pregunta y no se recalcula después: entre pregunta y respuesta
   * el léxico puede cambiar (otra ventana añade un alias), y un sí no puede
   * confirmar algo que ya no es lo que se preguntó (D6).
   */
  readonly confirm?: Option;

  /**
   * Lo que Milo ofrece cuando varios programas encajan con lo dictado (D22).
   *
   * Viaja entera, sin paginar: la página es asunto del bucle, que es quien sabe
   * cuántas filas caben y cuándo el usuario pidió «otros». Aquí solo está el
   * orden decidido por parecido.
   */
  readonly options?: readonly Option[];

  /**
   * Lo que se aprendió al confirmar, para que la burbuja pueda deshacerlo.
   *
   * Aprender sin poder desaprender deja al usuario con un alias equivocado que
   * abre lo incorrecto y sin rastro de cuándo se aprendió.
   */
  readonly learned?: LearnReceipt;

  /**
   * La frase no se entendió: ni acción, ni pista, ni lista.
   *
   * Lo usa el bucle para pedir una segunda transcripción del mismo audio (D39).
   * No se deduce de `state === 'failed'` porque una acción que falla al ejecutarse
   * también es `failed`, y volver a transcribir un fallo de ejecución sería
   * repetir por gusto.
   */
  readonly missed?: boolean;
}

/**
 * Una cosa que Milo puede hacer, con el nombre que se le enseña al usuario.
 *
 * Es la misma forma para el «¿Era steam?» de una sola pista y para cada fila de
 * la lista: elegir un número y contestar que sí acaban en la misma puerta, así
 * que no hay dos maneras de ejecutar lo confirmado.
 *
 * `learn` es el alias que se guardará: `alias` es lo que dijo el usuario y
 * `canonical` el nombre real. Sin canónico, guardar «stiim» haría que la
 * siguiente pregunta ofreciera la variante en vez del programa.
 */
export interface Option {
  readonly label: string;
  readonly action: MiloAction;
  /**
   * La app de medios que un «sí» activa (5.3).
   *
   * Viaja con la pregunta porque el «sí» hace dos cosas: guarda la decisión y
   * ejecuta el control. Sin esto, el renderer tendría que reconstruir de qué app
   * hablaba la pregunta, que es justo lo que D6 prohíbe para el léxico.
   */
  readonly mediaApp?: { readonly appId: string; readonly name: string };
  readonly learn?: {
    readonly alias: string;
    readonly canonical?: string;
    /**
     * Adónde lleva el nombre que se va a guardar.
     *
     * Viaja con la opción en vez de deducirse de la acción: un juego de Steam se
     * aprende con su `appid`, y adivinarlo desde la acción era el único sitio
     * donde dos destinos distintos se escribían igual.
     */
    readonly target: Destination;
  };
}

/**
 * Un candidato y de dónde salió.
 *
 * La procedencia no es decoración: decide el texto de la pregunta («Tengo X
 * instalado» solo tiene sentido para lo que se acaba de encontrar en el equipo)
 * y deja claro que el léxico se ofrece antes que el índice.
 */
interface Candidate {
  readonly option: Option;
  readonly from: 'lexicon' | 'installed';
}

/** Lo que devuelve el guardado: recibo, conflicto, o ninguno de los dos. */
interface LearnOutcome {
  readonly receipt?: LearnReceipt;
  readonly conflict?: boolean;
}

/**
 * Tope de la lista.
 *
 * Doce es lo que se puede leer hojeando; más allá, el usuario no elige, abandona.
 * Se aplica antes de paginar: el «y N más» cuenta lo que de verdad hay.
 */
const MAX_CANDIDATES = 12;

/** El mejor parecido de lo dictado contra cualquiera de los nombres de una entrada. */
function bestScore(target: string, names: readonly string[]): number | undefined {
  let best: number | undefined;

  for (const name of names) {
    const score = nameScore(target, name);
    if (score !== undefined && (best === undefined || score < best)) best = score;
  }

  return best;
}

/** Los destinos de fábrica, con la misma forma que una entrada aprendida. */
function seedEntries(): readonly LexiconEntry[] {
  return Object.entries(SEED_DESTINATIONS).map(([canonical, target]) => ({
    canonical,
    target,
    aliases: [],
  }));
}

/** La identidad de un destino, para no ofrecer dos veces lo mismo. */
function destinationKey(action: MiloAction): string {
  switch (action.kind) {
    case 'openUrl':
      return `url:${action.url}`;
    case 'openApp':
      return `app:${action.path}`;
    case 'openSteamGame':
      return `steam:${action.appid}`;
    default:
      return action.kind;
  }
}

/** Lo que no llegó a ser una acción. */
type Miss = Exclude<
  ParsedCommand,
  { kind: 'action' } | { kind: 'powerOff' } | { kind: 'cancelPowerOff' }
>;

/** Lo que se va anotando por el camino, para poder reconstruir la orden. */
interface Detail {
  parsed?: string;
  target?: string;
  suggestion?: string;
  candidates?: readonly string[];
  action?: string;
  failure?: string;
  /** El aviso que impidió cerrar, para el registro: pregunta y botones. */
  dialog?: string;
  known?: number;
  entries?: number;
}

@Injectable({ providedIn: 'root' })
export class Orders {
  private readonly milo = inject(MILO);
  private readonly destroyRef = inject(DestroyRef);

  /** Lo aprendido en este equipo. Empieza vacío hasta que el main contesta. */
  private readonly learned = signal<readonly LexiconEntry[]>([]);

  /**
   * Los destinos que Milo conoce: la semilla más lo aprendido.
   *
   * Es `computed` y no un signal que se rellena a mano porque son dos fuentes con
   * una regla —lo aprendido gana— y tenerla en un solo sitio evita que la ventana
   * de ajustes y la de Milo resuelvan distinto.
   */
  readonly destinations = computed<DestinationMap>(() =>
    toDestinationMap(this.learned(), SEED_DESTINATIONS),
  );

  /**
   * Lo que hay instalado en el equipo.
   *
   * Es un índice aparte del léxico (D17): no se persiste y se pregunta al main.
   * Se carga al arrancar para que la primera orden no espere, y se vuelve a
   * pedir cuando una búsqueda falla, para que instalar algo con Milo abierto no
   * obligue a reiniciar. Se guarda como lista y no como mapa porque una lista es
   * justo lo que la búsqueda devuelve: varios parecidos, ordenados.
   */
  private readonly installedApps = signal<readonly InstalledApp[]>([]);

  /**
   * La primera lectura del léxico, que no puede perderse.
   *
   * Antes se pedía sin esperar, y una orden dictada en ese hueco se evaluaba con
   * el mapa vacío: el nombre estaba en disco y Milo preguntaba igual. Medido en
   * la ventana real (log del 2026-11-01 19:48): la misma frase resolvió a las
   * 19:48:00 y preguntó a las 19:48:58. Ahora la orden espera a saber lo que ya
   * estaba guardado antes de decidir nada.
   */
  private readonly ready: Promise<void>;

  constructor() {
    this.ready = this.milo
      .getLexicon()
      .then((entries) => this.learned.set(entries))
      // Si el léxico no se puede leer, se sigue con la semilla: esperar para
      // siempre sería peor que arrancar sin lo aprendido.
      .catch(() => undefined);

    void this.refreshInstalled();

    // Sin esta baja, cada ventana que se destruya deja un listener vivo en el main.
    this.destroyRef.onDestroy(this.milo.onLexiconChanged((entries) => this.learned.set(entries)));
  }

  /**
   * Interpreta la frase, ejecuta lo que entendió y devuelve qué decir.
   *
   * `audio` es el pico y el recorte de la captura que produjo la frase. Se anotan
   * en la misma línea que el texto porque el pico se mide **después** del recorte:
   * sin el factor al lado, 0.32 con ×4 y 0.08 con ×1 parecen cosas distintas y
   * significan lo mismo.
   */
  async run(heard: string, verbFrom?: string, audio?: CaptureResult): Promise<OrderReport> {
    await this.ready;

    const detail: Detail = {};
    const report = await this.decide(heard, detail, verbFrom);

    await this.diagnose({
      event: 'order',
      heard,
      outcome: report.state,
      ...detail,
      message: report.message,
      peak: audio?.peak,
      gain: audio?.gain,
      normalization: audio?.normalization,
      floor: audio?.floor,
      threshold: audio?.threshold,
      loudest: audio?.loudest,
      durationMs: audio?.durationMs,
      closeReason: audio?.closeReason ?? undefined,
    });

    // La frase no se entendió: no hubo acción **ni** pregunta que ofrecer.
    // Cerrar no entra aquí: «no tengo abierto eso» es una respuesta, no un fallo
    // de oído, y volver a transcribir no la mejora.
    const missed =
      detail.parsed !== undefined &&
      detail.parsed !== 'action' &&
      detail.parsed !== 'close' &&
      detail.parsed !== 'media' &&
      detail.parsed !== 'nowPlaying' &&
      detail.parsed !== 'powerOff' &&
      detail.parsed !== 'cancelPowerOff' &&
      report.state === 'failed';

    return missed ? { ...report, missed: true } : report;
  }

  /** El camino de siempre, anotando por dónde pasó para el diagnóstico. */
  private async decide(heard: string, detail: Detail, verbFrom?: string): Promise<OrderReport> {
    const destinations = this.destinations();
    // El reintento cambia de idioma para acertar el nombre y puede perder el
    // verbo; el de la pasada anterior ya se entendió (D48).
    const parsed = parseCommand(heard, destinations, verbFrom);
    detail.parsed = parsed.kind;
    detail.known = Object.keys(destinations).length;
    detail.entries = this.learned().length;

    if (parsed.kind === 'close') return this.close(parsed, detail);

    if (parsed.kind === 'media') return this.media(parsed.command, parsed.target, detail);

    if (parsed.kind === 'nowPlaying') return this.nowPlaying(detail);

    if (parsed.kind === 'powerOff') return this.powerOff(parsed.minutes, detail);

    if (parsed.kind === 'cancelPowerOff') return this.cancelPowerOff(detail);

    // Lo que no se convierte en acción no se ejecuta: se contesta. Y en ese
    // camino el eco de lo oído no es un adorno, es el único diagnóstico que le
    // queda al usuario para saber qué transcribió el proveedor.
    if (parsed.kind !== 'action') {
      const target = parsed.kind === 'unknown-target' ? parsed.target : undefined;
      const suggestion = parsed.kind === 'unknown-target' ? parsed.suggestion : undefined;
      const destination = suggestion === undefined ? undefined : destinations[suggestion];
      detail.target = target;
      detail.suggestion = suggestion;

      if (destination && target !== undefined) {
        // Se pregunta con el nombre canónico, nunca con el alias: si ya existe
        // «steam» con el alias «stiim», la pregunta dice «¿Era steam?».
        const canonical = canonicalOf(suggestion ?? target, this.learned()) ?? suggestion ?? target;

        return {
          message: describeMiss(parsed, heard, canonical),
          // Con una pista clara es una pregunta, no un fallo: cambia el estado del
          // personaje, no solo el texto.
          state: 'asking',
          confirm: {
            label: canonical,
            action: actionForDestination(destination),
            learn: { alias: target, canonical, target: destination },
          },
        };
      }

      // Varias pistas posibles: el léxico también puede tener dos programas que
      // encajen, y ahí `nearestName` se calla por empate. Callarse no es una
      // respuesta: se juntan las dos fuentes y se pregunta con la lista (D25c).
      if (target !== undefined) {
        // Antes de preguntar, una lectura fresca: el léxico vive en disco y se
        // puede editar a mano, así que la copia en memoria puede estar vieja. Es
        // el caso medido el 2026-11-01: la entrada estaba en el archivo y el
        // renderer tenía cinco entradas de seis, así que preguntaba de más.
        if (await this.refreshLexicon()) {
          const again = parseCommand(heard, this.destinations());
          detail.entries = this.learned().length;
          detail.known = Object.keys(this.destinations()).length;

          if (again.kind === 'action') {
            detail.parsed = again.kind;
            return this.act(again.action, detail);
          }
        }

        const candidates = await this.candidatesFor(target);
        detail.candidates = candidates.map((candidate) => candidate.option.label);

        // Una sola pista es una pregunta; varias son una lista (D22). Elegir por
        // el usuario cuando hay tres «World of Warcraft» sería adivinar.
        if (candidates.length === 1) {
          const [only] = candidates;
          return only.from === 'installed'
            ? this.suggestInstalled(only.option, target)
            : {
                // Un candidato que solo está en el léxico también es una pregunta,
                // así que no puede anunciarse como un fallo. Antes se usaba
                // `describeMiss`, y con una pista que venía de la búsqueda y no de la
                // gramática decía «No conozco «battle». Añádelo en Ajustes» y luego
                // pedía confirmación para abrirlo (medido el 2026-11-19).
                message: `Conozco ${only.option.label}. ¿Lo abro?`,
                state: 'asking',
                confirm: only.option,
              };
        }

        if (candidates.length > 1) return this.suggestList(candidates);
      }

      return { message: describeMiss(parsed, heard), state: 'failed' };
    }

    // El nombre encajó recortando el final: puede que la frase completa fuera de
    // OTRA cosa parecida. Antes de abrir, se contrasta con el índice del equipo;
    // si hay algo instalado que no es lo que se resolvió, se pregunta.
    if (parsed.trimmed && parsed.target !== undefined) {
      const candidates = await this.candidatesFor(parsed.target);
      const own = destinationKey(parsed.action);
      const others = candidates.filter(
        (candidate) => destinationKey(candidate.option.action) !== own,
      );

      if (others.length > 0) {
        detail.candidates = others.map((candidate) => candidate.option.label);

        if (others.length === 1) return this.suggestInstalled(others[0].option, parsed.target);

        return this.suggestList(others);
      }
    }

    return this.act(parsed.action, detail);
  }

  /**
   * Todo lo que podría ser lo dictado, del léxico y de lo instalado.
   *
   * Dos fuentes y un solo orden: primero lo que el usuario ya nombró (léxico),
   * después lo que hay en el equipo. Se deduplica por destino para que un
   * programa aprendido y además instalado no salga dos veces, y se recorta a
   * doce: una lista más larga no se lee, se abandona.
   */
  private async candidatesFor(target: string): Promise<readonly Candidate[]> {
    const known = this.lexiconCandidates(target);
    let installed: readonly InstalledApp[] = rankInstalled(target, this.installedApps());

    // Solo se paga otra lectura del índice cuando no hay nada que ofrecer: el
    // usuario pudo instalar el programa con Milo abierto.
    if (installed.length === 0 && known.length === 0) {
      await this.refreshInstalled();
      installed = rankInstalled(target, this.installedApps());
    }

    const seen = new Set(known.map((candidate) => destinationKey(candidate.option.action)));
    const merged: Candidate[] = [...known];

    for (const app of installed) {
      const option: Option = {
        label: app.name,
        action: actionForDestination(app.launch),
        learn: { alias: target, canonical: normalizePhrase(app.name), target: app.launch },
      };

      const key = destinationKey(option.action);
      if (seen.has(key)) continue;

      seen.add(key);
      merged.push({ from: 'installed', option });
    }

    return merged.slice(0, MAX_CANDIDATES);
  }

  /** Los destinos del léxico que se parecen a lo dictado, del más al menos. */
  private lexiconCandidates(target: string): readonly Candidate[] {
    const scored: { readonly candidate: Candidate; readonly score: number }[] = [];

    // Se recorre lo aprendido y no el mapa: un nombre que dos entradas se
    // disputan se queda fuera del mapa (para no resolver en silencio) y aun así
    // tiene que aparecer aquí, que es donde se pregunta.
    const owned = new Set(this.learned().flatMap((entry) => namesOf(entry)));
    const sources = [
      ...this.learned(),
      ...seedEntries().filter((entry) => !owned.has(entry.canonical)),
    ];

    for (const entry of sources) {
      const score = bestScore(target, namesOf(entry));
      if (score === undefined) continue;

      scored.push({
        score,
        candidate: {
          from: 'lexicon',
          option: {
            label: entry.canonical,
            action: actionForDestination(entry.target),
            learn: { alias: target, canonical: entry.canonical, target: entry.target },
          },
        },
      });
    }

    scored.sort((left, right) => left.score - right.score);
    return scored.slice(0, MAX_CANDIDATES).map((entry) => entry.candidate);
  }

  private async refreshInstalled(): Promise<void> {
    const apps = await this.milo.getInstalledApps();
    this.installedApps.set(apps);
  }

  /**
   * Relee el léxico de disco. Devuelve si trajo algo distinto.
   *
   * El archivo se puede editar a mano y otra ventana puede cambiarlo, así que la
   * copia en memoria no es de fiar cuando una orden no resuelve: se relee una vez
   * y se re-evalúa. Si no cambió nada, no se paga segunda lectura.
   */
  private async refreshLexicon(): Promise<boolean> {
    let entries;

    try {
      entries = await this.milo.getLexicon();
    } catch {
      return false;
    }

    const before = this.learned();
    const changed =
      entries.length !== before.length ||
      entries.some((entry, index) => entry.canonical !== before[index]?.canonical);

    if (changed) this.learned.set(entries);

    return changed;
  }

  /**
   * La pregunta de lo encontrado.
   *
   * Se guarda el alias que dictó el usuario **y** el nombre real como canónico
   * (D25): así la próxima vez coincide exacto, pero la pregunta y Ajustes siguen
   * hablando del programa y no de lo que escribió el STT.
   */
  /**
   * «Cierra …»: localizar lo que se quiere cerrar y cerrarlo (5.3).
   *
   * Se baja al nivel más fino que encaje —pestaña antes que ventana— porque
   * cerrar una ventana entera cuando bastaba una pestaña es un daño que no se
   * deshace. Con varias coincidencias se pregunta; nunca se elige por parecido.
   *
   * Y no se dice «cerrado» porque se pidió: el main comprueba después y contesta
   * `blocked` si la app sigue ahí pidiendo confirmación.
   */
  private async close(
    command: { readonly target: string; readonly level?: CloseLevel },
    detail: Detail,
  ): Promise<OrderReport> {
    let windows: readonly WindowSnapshot[];

    try {
      windows = await this.milo.listWindows();
    } catch {
      // Mirar y no poder se dice. Devolver una lista vacía sería contestar «no
      // tengo nada abierto» cuando lo que pasó es que no se pudo mirar.
      return { message: 'No pude mirar las ventanas.', state: 'failed' };
    }

    const candidates = closeCandidates(windows, command.target, command.level);
    detail.target = command.target;
    detail.candidates = candidates.map((candidate) => candidate.label);

    if (candidates.length === 0) {
      return { message: `No tengo abierto «${command.target}».`, state: 'failed' };
    }

    if (candidates.length > 1) {
      const options = [...candidates];
      const all = closingOf(candidates, windows);

      // «Todas» solo cuando son lo mismo: tres ventanas del mismo programa, o
      // pestañas del mismo. Ofrecer «todas» mezclando un navegador y un juego
      // sería ofrecer un cierre que nadie pidió.
      if (all !== undefined) {
        options.push({
          label: `Todas las ${candidates.length}`,
          action: { kind: 'closeElements', elements: all },
        });
      }

      return {
        message: `Tengo ${candidates.length} abiertas. ¿Cuál cierro?`,
        state: 'asking',
        options,
      };
    }

    const [only] = candidates;
    detail.action = describeAction(only.action);

    let result: ActionResult;
    try {
      result = await this.milo.execute(only.action);
    } catch {
      // Un rechazo del puente no es una respuesta. Si escapara, el bucle del
      // renderer se quedaría esperando y Milo seguiría «escuchando» para siempre
      // (medido el 2026-11-19).
      return { message: `No pude cerrar «${only.label}».`, state: 'failed' };
    }

    if (!result.ok) detail.failure = result.failure;
    if (!result.ok && result.dialog !== undefined) {
      detail.dialog = `${result.dialog.question} [${result.dialog.buttons.join('|')}]`;
    }

    if (result.ok) return { message: closedMessage(only.action, windows), state: 'done' };

    // No se pudo ni pedir el cierre de esa pestaña: se ofrece la ventana, con su
    // cuenta, y solo se cierra si el usuario dice que sí. Decidido el 2026-11-19.
    if (
      result.failure === 'no-tab' &&
      only.action.kind === 'closeElement' &&
      only.action.tab !== undefined
    ) {
      const window = windows[only.action.window];

      if (window !== undefined) {
        return {
          message: `No puedo cerrar solo esa pestaña. ¿Cierro la ventana con sus ${window.tabs.length} pestañas?`,
          state: 'asking',
          confirm: {
            label: `La ventana entera: ${window.title}`,
            action: { kind: 'closeElement', window: only.action.window },
          },
        };
      }
    }

    // Se quedó pidiendo algo: se dice en general —el aviso puede ser de guardar,
    // de permisos o de lo que la app quiera— y se ofrece mostrarla. Traerla sin
    // preguntar sería brusco; el usuario decide.
    if (result.failure === 'blocked' && only.action.kind === 'closeElement') {
      const window = windows[only.action.window];

      if (window !== undefined) {
        return {
          message: `${describeBlocked(result)} ¿Quieres que te muestre la ventana?`,
          state: 'asking',
          confirm: {
            label: `Ver ${window.title}`,
            action: { kind: 'showWindow', window: only.action.window },
          },
        };
      }
    }

    return {
      message:
        result.failure === 'blocked'
          ? describeBlocked(result)
          : result.failure === 'changed'
            ? 'El escritorio cambió. No cerré nada.'
            : `No pude cerrar «${only.label}».`,
      state: 'failed',
    };
  }

  /**
   * «Pausa», «siguiente», «vuelve» (5.3f): mover la sesión de medios del sistema.
   *
   * La sesión no se dicta: se mira lo que suena. Con una sola que pueda atender el
   * control se actúa; con varias se pregunta, igual que al cerrar. Lo que se manda
   * al main es un **índice**, y el main comprueba que esa sesión sigue siendo la
   * misma antes de tocarla.
   */
  private async media(
    command: MediaCommand,
    target: string | undefined,
    detail: Detail,
  ): Promise<OrderReport> {
    let sessions: readonly MediaSessionSnapshot[];

    try {
      sessions = await this.milo.listMediaSessions();
    } catch {
      // Mirar y no poder se dice: una lista vacía sería «nada suena».
      return { message: 'No pude mirar lo que suena.', state: 'failed' };
    }

    detail.target = target;

    // Cada sesión viaja con **su** índice en la foto completa, y se filtra sobre
    // esa pareja (medido el 2026-12-04: filtrar y renumerar mandaba el índice
    // equivocado). El `pref` decide quién entra: las activas se controlan, las
    // sin decidir se preguntan y las bloqueadas se ignoran pero se dicen.
    const entries = sessions.map((session, index) => ({ session, index }));
    const named = (pref: MediaAppState | undefined) =>
      entries.filter(
        (candidate) =>
          candidate.session.pref === pref &&
          (target === undefined || mediaNamed(candidate.session, target)),
      );

    const active = named('active');
    const undecided = named(undefined);
    const blocked = named('blocked');

    if (
      target !== undefined &&
      active.length === 0 &&
      undecided.length === 0 &&
      blocked.length === 0
    ) {
      return { message: `No tengo nada sonando en «${target}».`, state: 'failed' };
    }

    if (sessions.length === 0) return { message: 'No hay nada sonando.', state: 'failed' };

    // Lo que hay que hacer va antes que lo ya cumplido: con Spotify activo y en
    // pausa y Firefox (sin decidir) sonando, «pausa» no puede contestar «Ya
    // estaba en pausa» mirando solo a Spotify (medido el 2026-12-15). Se separan
    // los candidatos con trabajo pendiente de los que ya están en el estado pedido.
    const activeCandidates = mediaCandidates(active, command);
    const undecidedCandidates = mediaCandidates(undecided, command);

    const activePending = activeCandidates.filter(
      (candidate) => !mediaSatisfied(candidate.session, command),
    );

    if (activePending.length > 0) {
      detail.candidates = activePending.map((candidate) => mediaLabel(candidate.session));

      if (activePending.length > 1) {
        return {
          message: '¿Cuál controlo?',
          state: 'asking',
          options: activePending.map((candidate) => ({
            label: mediaLabel(candidate.session),
            action: { kind: 'mediaControl' as const, session: candidate.index, command },
          })),
        };
      }

      const [only] = activePending;
      if (only === undefined) return { message: 'No hay nada sonando.', state: 'failed' };

      const report = await this.control(only.session, only.index, command, detail);
      return withBlockedNote(report, command, blocked);
    }

    // Nada activo con trabajo pendiente: si hay algo sin decidir que sí lo
    // necesita, se pregunta antes de tocar.
    const undecidedPending = undecidedCandidates.filter(
      (candidate) => !mediaSatisfied(candidate.session, command),
    );

    if (undecidedPending.length > 0) {
      detail.candidates = undecidedPending.map((candidate) => mediaLabel(candidate.session));

      if (undecidedPending.length === 1) {
        const [only] = undecidedPending;
        if (only === undefined) return { message: 'No hay nada sonando.', state: 'failed' };

        return {
          message: `Suena ${promptName(only.session)}. ¿Lo controlo?`,
          state: 'asking',
          confirm: mediaPrompt(only, command),
        };
      }

      return {
        message: `Hay ${undecidedPending.length} reproductores sin decidir. ¿Cuál activo y controlo?`,
        state: 'asking',
        options: undecidedPending.map((candidate) => mediaPrompt(candidate, command)),
      };
    }

    // Lo bloqueado que sí necesita acción va antes que el «ya estaba»: con
    // Spotify activo en pausa y Firefox sonando, bloquearlo no puede esconderse
    // detrás de que Spotify ya esté pausado.
    const blockedCandidates = mediaCandidates(blocked, command);
    const blockedPending = blockedCandidates.filter(
      (candidate) => !mediaSatisfied(candidate.session, command),
    );

    if (blockedPending.length > 0) {
      return { message: blockedMessage(blockedPending), state: 'failed' };
    }

    // Todo lo que admite el control ya está en el estado pedido.
    if (activeCandidates.length > 0 || undecidedCandidates.length > 0) {
      return { message: mediaAlready(command), state: 'done' };
    }

    if (blocked.length > 0) return { message: blockedMessage(blocked), state: 'failed' };

    // Queda algo activo que no deja hacer esto, o nada utilizable.
    return { message: mediaRefusal(command), state: 'failed' };
  }

  /** Ejecuta un control sobre la sesión indicada y traduce el resultado. */
  private async control(
    session: MediaSessionSnapshot,
    index: number,
    command: MediaCommand,
    detail: Detail,
  ): Promise<OrderReport> {
    const action: MiloAction = { kind: 'mediaControl', session: index, command };
    detail.action = describeAction(action);

    let result: ActionResult;
    try {
      result = await this.milo.execute(action);
    } catch {
      // Un rechazo del puente no es una respuesta: sin esto el bucle se quedaría
      // «escuchando» para siempre (medido el 2026-11-19 con el cierre).
      return { message: `No pude controlar ${mediaLabel(session)}.`, state: 'failed' };
    }

    if (!result.ok) detail.failure = result.failure;

    if (result.ok) return { message: mediaDone(command), state: 'done' };

    if (result.failure === 'changed') {
      return { message: 'Lo que sonaba cambió. No toqué nada.', state: 'failed' };
    }

    return { message: mediaRefusal(command), state: 'failed' };
  }

  /**
   * «¿Qué suena?» (5.3f): contar la sesión, no controlarla.
   *
   * Solo cuenta lo que está **reproduciendo**: una sesión cerrada, parada o en
   * pausa no «suena», y decir «En pausa: X» a la pregunta «¿qué suena?» era
   * contestar otra cosa (decidido el 2026-12-15). Si todo está en pausa, no hay
   * nada sonando.
   */
  private async nowPlaying(detail: Detail): Promise<OrderReport> {
    let sessions: readonly MediaSessionSnapshot[];

    try {
      sessions = await this.milo.listMediaSessions();
    } catch {
      return { message: 'No pude mirar lo que suena.', state: 'failed' };
    }

    const playing = sessions.filter((session) => session.status === 'playing');
    const visible = playing.filter((session) => session.pref !== 'blocked');
    const hidden = playing.filter((session) => session.pref === 'blocked');

    if (visible.length > 0) {
      detail.candidates = visible.map(mediaLabel);

      const visibleReport = describeAudible(visible);
      if (hidden.length === 0) return visibleReport;

      // Si además suena algo bloqueado, también se dice: la pregunta es por todo
      // lo que se oye, no solo por lo que Milo puede controlar.
      const note =
        hidden.length === 1 && hidden[0] !== undefined
          ? `${promptName(hidden[0])} también suena, pero está bloqueado en Ajustes.`
          : 'Y hay algo más sonando, bloqueado en Ajustes.';

      return { ...visibleReport, message: `${visibleReport.message} ${note}` };
    }

    if (hidden.length > 0) {
      return { message: hiddenPlayingMessage(hidden), state: 'done' };
    }

    detail.candidates = [];
    return { message: 'No hay nada sonando.', state: 'failed' };
  }

  private suggestInstalled(option: Option, heardTarget: string): OrderReport {
    // Un juego se anuncia como juego (D28): «¿Abro Counter-Strike?» no dice si
    // abre el juego o una carpeta, y esa duda cuesta más que una palabra.
    const message =
      option.action.kind === 'openSteamGame'
        ? `Tengo el juego de Steam ${option.label}. ¿Lo abro?`
        : `Tengo ${option.label} instalado. ¿Lo abro?`;

    return {
      message,
      state: 'asking',
      confirm: {
        ...option,
        learn: option.learn
          ? { ...option.learn, alias: heardTarget, canonical: normalizePhrase(option.label) }
          : undefined,
      },
    };
  }

  /**
   * La lista de candidatos (D22).
   *
   * Igual que la pregunta de una sola pista, no abre nada: devuelve la lista y
   * el bucle espera un número o un «otros». Se guarda el alias dictado con el
   * canónico del elegido, así que aprender sirve para esa variante y no para
   * las otras dos.
   */
  /**
   * «Apaga el equipo» (5.3g): preguntar y **no** ejecutar.
   *
   * Es lo único del catálogo sin vuelta atrás, así que la acción viaja ya
   * resuelta dentro de la pregunta —misma regla que D6: un sí confirma lo que se
   * preguntó, no lo que se recalcule después—. El minuto de gracia no se anuncia
   * aquí, sino cuando ya está programado, junto a la frase que lo cancela.
   */
  private powerOff(minutes: number, detail: Detail): OrderReport {
    const action: MiloAction = { kind: 'powerOff', minutes };
    detail.action = describeAction(action);
    const delay = formatDelay(minutes);

    return {
      message:
        minutes === 1
          ? '¿Apago el equipo? Te dejaré un minuto para arrepentirte.'
          : `¿Apago el equipo en ${delay}? Podrás cancelarlo con «cancela el apagado».`,
      state: 'asking',
      confirm: {
        label: minutes === 1 ? 'Apagar el equipo' : `Apagar el equipo en ${delay}`,
        action,
      },
    };
  }

  /**
   * «Cancela el apagado» (5.3g): deshacer sin preguntar.
   *
   * No hay confirmación porque no hay nada que confirmar: el usuario acaba de
   * pedir que no se apague, y una pregunta extra sería frenar la única orden que
   * corre contra el reloj. Si no había nada programado se dice, en vez de fingir
   * una cancelación que no ocurrió.
   */
  private async cancelPowerOff(detail: Detail): Promise<OrderReport> {
    const action: MiloAction = { kind: 'cancelPowerOff' };
    detail.action = describeAction(action);

    let result: ActionResult;
    try {
      result = await this.milo.execute(action);
    } catch {
      return { message: 'No pude cancelar el apagado.', state: 'failed' };
    }

    if (result.ok) return { message: 'Cancelado. El equipo no se apagará.', state: 'done' };

    detail.failure = result.failure;
    return {
      message:
        result.failure === 'not-scheduled'
          ? 'No había ningún apagado programado.'
          : 'No pude cancelar el apagado.',
      state: 'failed',
    };
  }

  private suggestList(candidates: readonly Candidate[]): OrderReport {
    return {
      message: `Tengo ${candidates.length} parecidos. ¿Cuál abro?`,
      state: 'asking',
      // Elegir de una lista decide esta vez, no define el nombre (D45). La palabra
      // que se buscó era ambigua por definición —«world of warcraft» nombra cuatro
      // programas— y guardarla convierte una pregunta en un dato que mañana abre el
      // equivocado. Es D25c aplicada a lo que ya sabíamos: un nombre que significa
      // dos cosas es una pregunta, no un dato. Se sigue aprendiendo con el «sí» de
      // una pregunta de una sola pista, que es cuando se dijo un nombre y se
      // confirmó.
      options: candidates.map((candidate) => ({ ...candidate.option, learn: undefined })),
    };
  }

  /**
   * Ejecuta lo que un «sí» confirmó.
   *
   * Es la misma puerta que usa `run()`: la confirmación no salta la validación
   * del catálogo ni la ejecución del main, solo decide **cuándo** se ejecuta.
   *
   * Lo que sí cambia: si la pregunta salió de lo instalado, el sí enseña (D25).
   * Se guarda antes de abrir para que un fallo al abrir no deje el aprendizaje a
   * medias, y un fallo al guardar no impide abrir: el usuario dijo que sí a
   * abrir, no a un trámite. Si se guarda mal, la próxima vez vuelve a preguntar,
   * que es exactamente el estado anterior.
   *
   * El único fallo que se cuenta es `conflict` (D25c): el nombre ya es de otro
   * programa y no se pisa en silencio. Se abre lo elegido y se dice que no se
   * guardó, porque callarlo dejaría al usuario creyendo que Milo aprendió.
   */
  async confirm(decision: Option, heard?: string): Promise<OrderReport> {
    await this.ready;

    const { action } = decision;
    const detail: Detail = { action: describeAction(action) };

    const outcome =
      decision.learn && action.kind !== 'moveMilo'
        ? await this.learn(decision.learn, decision.learn.target)
        : {};

    // Un «sí» a un reproductor sin decidir lo activa antes de controlarlo (5.3):
    // guardar la decisión y ejecutar son la misma respuesta, no dos pasos.
    if (decision.mediaApp) {
      await this.milo.setMediaAppPreference(
        decision.mediaApp.appId,
        decision.mediaApp.name,
        'active',
      );
    }

    const report = await this.act(action, detail);

    await this.diagnose({
      event: 'answer',
      // Lo que se transcribió, no la etiqueta del destino. Antes esto era
      // `decision.learn?.alias ?? decision.label`, así que el registro decía
      // «visual studio code» cuando la persona había dicho «sí» — y leer el log
      // llevaba a concluir que había repetido el nombre (medido el 2026-11-19).
      heard: heard ?? detail.action ?? decision.learn?.alias ?? decision.label,
      outcome: report.state,
      ...detail,
      message: report.message,
    });

    if (outcome.conflict && decision.learn) {
      return {
        ...report,
        message: `${report.message} No lo guardé: «${decision.learn.alias}» ya es de otro programa.`,
      };
    }

    return outcome.receipt ? { ...report, learned: outcome.receipt } : report;
  }

  /**
   * La respuesta que no fue un «sí» a una pregunta (5.3).
   *
   * Un «no» a un reproductor sin decidir lo bloquea para que no vuelva a
   * preguntar; un «cancela» no guarda nada y la próxima vez vuelve a preguntar.
   * Se vive aquí y no en el bucle porque solo `Orders` sabe qué significaba la
   * pregunta que se está contestando.
   */
  async dismiss(decision: Option, answer: 'no' | 'cancel'): Promise<void> {
    if (answer === 'no' && decision.mediaApp) {
      await this.milo.setMediaAppPreference(
        decision.mediaApp.appId,
        decision.mediaApp.name,
        'blocked',
      );
    }
  }

  /**
   * Guarda el alias con su nombre canónico.
   *
   * Recibe el destino ya validado del catálogo, no un texto suelto: lo que se
   * escribe en disco pasó por `parseAction` igual que lo que se abre. Un fallo al
   * guardar no impide abrir (el usuario dijo que sí a abrir), y solo el
   * `conflict` se cuenta: es el caso en que el nombre ya significa otro programa
   * y callarlo dejaría al usuario creyendo que Milo aprendió (D25c).
   */
  private async learn(
    learn: { readonly alias: string; readonly canonical?: string },
    target: Destination,
  ): Promise<LearnOutcome> {
    const draft =
      target.kind === 'url'
        ? { url: target.url }
        : target.kind === 'app'
          ? { path: target.path }
          : { appid: target.appid };
    // Se envía el borrador del léxico, no la opción: el `target` es de quien
    // decide qué aprender, no del formato del archivo.
    const result = await this.milo.addLexiconEntry({
      alias: learn.alias,
      canonical: learn.canonical,
      ...draft,
    });

    if (result.ok) return { receipt: result.receipt };
    return result.failure === 'conflict' ? { conflict: true } : {};
  }

  private async act(action: MiloAction, detail: Detail = {}): Promise<OrderReport> {
    detail.action = describeAction(action);

    let result: ActionResult;
    try {
      result = await this.milo.execute(action);
    } catch {
      // Igual que al cerrar: un puente que rechaza tiene que convertirse en un
      // mensaje, no en una promesa que nadie atrapa.
      return { message: describeFailure({ ok: false, failure: 'unknown' }), state: 'failed' };
    }

    if (!result.ok) detail.failure = result.failure;

    return result.ok
      ? { message: describeDone(action, result), state: 'done' }
      : { message: describeFailure(result), state: 'failed' };
  }

  /**
   * Deja constancia de una orden en el archivo de diagnóstico.
   *
   * Nunca lanza y nunca espera de más: el diagnóstico es una ayuda, y una orden
   * no puede fallar porque el registro falle.
   */
  private async diagnose(record: Omit<DiagnosticRecord, 'at'>): Promise<void> {
    try {
      await this.milo.diagnose({ ...record, at: new Date().toISOString() });
    } catch {
      // Silencio a propósito: si no se puede escribir el log, el usuario no
      // tiene por qué enterarse a mitad de una orden.
    }
  }
}

/**
 * Los objetivos de un «todas», o nada si no son lo mismo.
 *
 * «Todas» significa «todas las de esta app»: tres ventanas del Bloc de notas, o
 * las pestañas de una. Mezclar un navegador y un juego no es una lista de lo
 * mismo, y cerrarla entera no lo pidió nadie.
 */
function closingOf(
  candidates: readonly Option[],
  windows: readonly WindowSnapshot[],
): readonly CloseTarget[] | undefined {
  const targets: CloseTarget[] = [];
  const classes = new Set<string>();

  for (const candidate of candidates) {
    if (candidate.action.kind !== 'closeElement') return undefined;

    const window = windows[candidate.action.window];
    if (window === undefined) return undefined;

    classes.add(window.className);
    targets.push(
      candidate.action.tab === undefined
        ? { window: candidate.action.window }
        : { window: candidate.action.window, tab: candidate.action.tab },
    );
  }

  return classes.size === 1 ? targets : undefined;
}

/**
 * Qué se puede cerrar con lo dictado, del nivel más fino al más grueso (5.3).
 *
 * Si una pestaña encaja, la ventana que la contiene **no** se ofrece: proponer el
 * daño mayor como alternativa al menor empuja a cerrar de más con una respuesta
 * que ya era precisa.
 */
function closeCandidates(
  windows: readonly WindowSnapshot[],
  target: string,
  level: CloseLevel | undefined,
): readonly Option[] {
  const wanted = normalizePhrase(target).split(' ').filter(Boolean);
  if (wanted.length === 0) return [];

  const candidates: Option[] = [];

  windows.forEach((window, index) => {
    if (level !== 'window') {
      const tabs = window.tabs.flatMap((tab, tabIndex) =>
        includesWords(tab, wanted)
          ? [
              {
                label: tab,
                action: { kind: 'closeElement' as const, window: index, tab: tabIndex },
              },
            ]
          : [],
      );

      if (tabs.length > 0) {
        candidates.push(...tabs);

        // Varias pestañas de la misma ventana: se ofrece también la ventana
        // entera, con nombre explícito. Es la decisión del 2026-11-19 —cerrar
        // una pestaña no puede obligar a cerrarlas de una en una si lo que se
        // quería era la ventana— y no es «subir de nivel en silencio»: la opción
        // lo dice en su etiqueta.
        if (tabs.length > 1) {
          candidates.push({
            label: `La ventana entera: ${window.title}`,
            action: { kind: 'closeElement', window: index },
          });
        }

        return;
      }
    }

    if (level !== 'tab' && includesWords(window.title, wanted)) {
      // Con varias pestañas se dice cuántas: dos títulos iguales de aspecto no
      // son lo mismo si uno esconde cinco pestañas y el otro una (medido el
      // 2026-11-19 con tres ventanas del Bloc de notas abiertas a la vez).
      candidates.push({
        label:
          window.tabs.length > 1
            ? `${window.title} (${window.tabs.length} pestañas)`
            : window.title,
        action: { kind: 'closeElement', window: index },
      });
    }
  });

  return candidates.slice(0, MAX_CANDIDATES);
}

/**
 * Una sesión de medios y su posición en la foto que se le ofreció al usuario.
 *
 * El índice no es adorno: la acción que viaja al main lleva **esa** posición, y
 * con la lista filtrada sería otra. Ordenar y filtrar sin perder el original es
 * lo que evita controlar la sesión equivocada.
 */
interface MediaCandidate {
  readonly session: MediaSessionSnapshot;
  readonly index: number;
}

/**
 * Qué sesiones pueden atender un control, en el orden en que se ofrecen.
 *
 * Se prefiere la que está en el estado que importa —la que suena para pausar, la
 * pausada para reanudar—: entre cinco sesiones abiertas, la que está sonando es
 * la que la persona quiere. Si ninguna está en ese estado, se ofrecen todas las
 * que admitan el control.
 */
function mediaCandidates(
  entries: readonly MediaCandidate[],
  command: MediaCommand,
): readonly MediaCandidate[] {
  const applicable = entries.filter((candidate) => mediaCanHandle(candidate.session, command));

  const relevant = applicable.filter(
    (candidate) => candidate.session.status === mediaRelevantStatus(command),
  );

  return relevant.length > 0 ? relevant : applicable;
}

/** El estado en el que una sesión es la candidata obvia para este control. */
function mediaRelevantStatus(command: MediaCommand): MediaSessionSnapshot['status'] {
  return command === 'play' ? 'paused' : 'playing';
}

/**
 * ¿Admite esa sesión el control, o ya está en el estado pedido?
 *
 * Lo segundo cuenta: pausar algo ya pausado no es un fallo de la app, es que no
 * hay nada que hacer, y eso se dice en vez de pedirle a la API que lo niegue.
 */
function mediaCanHandle(session: MediaSessionSnapshot, command: MediaCommand): boolean {
  switch (command) {
    case 'play':
      return session.canPlay || session.status === 'playing';
    case 'pause':
      return session.canPause || session.status === 'paused';
    case 'next':
      return session.canNext;
    case 'previous':
      return session.canPrevious;
  }
}

/** ¿La petición ya está cumplida? Solo tiene sentido para play y pause. */
function mediaSatisfied(session: MediaSessionSnapshot, command: MediaCommand): boolean {
  if (command === 'play') return session.status === 'playing';
  if (command === 'pause') return session.status === 'paused';
  return false;
}

function mediaDone(command: MediaCommand): string {
  switch (command) {
    case 'play':
      return 'Reanudado.';
    case 'pause':
      return 'Pausado.';
    case 'next':
      return 'Siguiente.';
    case 'previous':
      return 'Anterior.';
  }
}

function mediaAlready(command: MediaCommand): string {
  switch (command) {
    case 'play':
      return 'No hay nada que reanudar: ya estaba sonando.';
    case 'pause':
      return 'No hay nada que pausar: ya estaba en pausa.';
    case 'next':
    case 'previous':
      return 'No hay nada que cambiar.';
  }
}

function mediaRefusal(command: MediaCommand): string {
  switch (command) {
    case 'play':
      return 'Esa app no deja reanudar.';
    case 'pause':
      return 'Esa app no deja pausar.';
    case 'next':
    case 'previous':
      return 'Esa app no deja cambiar de canción.';
  }
}

/** Recorta un título para la burbuja: 40 caracteres y puntos suspensivos. */
function shortTitle(title: string): string {
  const limit = 40;
  return title.length <= limit ? title : `${title.slice(0, limit - 1).trimEnd()}…`;
}

/** La canción, con artista si lo hay. Sin título, el nombre de la app. */
function mediaMention(session: MediaSessionSnapshot): string {
  if (session.title.length === 0) return displayAppName(session) ?? 'algo';

  const title = shortTitle(session.title);
  return session.artist.length > 0 ? `«${title}», de ${session.artist}` : `«${title}»`;
}

/** La frase de «qué suena» para una sola sesión, con la app cuando se puede leer. */
/**
 * Qué se contesta cuando el cierre salió bien.
 *
 * Una pestaña o una ventana sin pestañas se cerró por lo que su nombre decía:
 * «Cerrado.». Una ventana con varias pestañas se llevó todas por delante al
 * cerrarse, y eso se cuenta: decir solo «Cerrado.» deja al usuario sin saber qué
 * alcance tuvo el cierre (medido el 2026-12-15: «cierra Firefox» con cuatro
 * pestañas). No se pregunta nada: se dice lo que pasó.
 */
function closedMessage(action: MiloAction, windows: readonly WindowSnapshot[]): string {
  if (action.kind !== 'closeElement' || action.tab !== undefined) return 'Cerrado.';

  const window = windows[action.window];
  if (window === undefined || window.tabs.length <= 1) return 'Cerrado.';

  return `Cerrado: ${window.title}, con sus ${window.tabs.length} pestañas.`;
}

/** Las sesiones que se enseñan en «qué suena»: una se describe, varias se cuentan. */
function describeAudible(audible: readonly MediaSessionSnapshot[]): OrderReport {
  if (audible.length === 1) {
    const [only] = audible;
    return {
      message: only === undefined ? 'No hay nada sonando.' : mediaDescription(only),
      state: 'done',
    };
  }

  const parts = audible.map(mediaMention);
  return { message: `Suenan ${audible.length}: ${parts.join(' y ')}.`, state: 'done' };
}

/** Algo está sonando pero bloqueado: se dice cuál si es uno, y nunca se pregunta. */
function hiddenPlayingMessage(playing: readonly MediaSessionSnapshot[]): string {
  if (playing.length === 1) {
    const only = playing[0];
    if (only !== undefined) return `Suena ${promptName(only)}, pero está bloqueado en Ajustes.`;
  }

  return 'Suena algo, pero está bloqueado en Ajustes.';
}

function mediaDescription(session: MediaSessionSnapshot): string {
  const mention = mediaMention(session);
  const app = session.title.length > 0 ? displayAppName(session) : undefined;
  const withApp = app === undefined ? mention : `${mention}, en ${app}`;

  return session.status === 'paused' ? `En pausa: ${withApp}.` : `Suena ${withApp}.`;
}

/**
 * ¿La sesión responde a lo dictado? Mira app, título y artista, porque «reanuda
 * Spotify» nombra la app y «reanuda Believe» nombra la canción.
 */
/**
 * Añade a la respuesta de un control la nota de que algo bloqueado sigue
 * sonando (5.3).
 *
 * Solo para `pausa`: es el único control en el que la persona espera que el
 * sonido deje de oírse. Si además de la app activa hay otra bloqueada sonando,
 * «Pausado.» a secas haría pensar que se calló todo; se dice cuál sigue sonando
 * y dónde se activa. Para el resto de controles no hace falta: la otra app iba a
 * seguir sonando igual.
 */
function withBlockedNote(
  report: OrderReport,
  command: MediaCommand,
  blocked: readonly { readonly session: MediaSessionSnapshot; readonly index: number }[],
): OrderReport {
  if (command !== 'pause' || report.state !== 'done') return report;

  const playing = blocked.filter((candidate) => candidate.session.status === 'playing');
  if (playing.length === 0) return report;

  const note =
    playing.length === 1
      ? `${promptName(playing[0]!.session)} sigue sonando, pero está bloqueado en Ajustes.`
      : 'Hay algo más sonando, pero está bloqueado en Ajustes.';

  return { ...report, message: `${report.message} ${note}` };
}

/**
 * El nombre para la pregunta de una app sin decidir: la app, no el título del
 * video.
 *
 * «Suena El nuevo programador: Aprende a programar con IA desde cero en 2026 —
 * MoureDev by Brais Moure (Google Chrome). ¿Lo controlo?» llenaba la burbuja
 * (medido el 2026-12-15). Para decidir si confías en la app basta su nombre; sin
 * nombre, el título recortado.
 */
function promptName(session: MediaSessionSnapshot): string {
  const app = displayAppName(session);
  if (app !== undefined) return app;
  if (session.title.length > 0) return shortTitle(session.title);
  return 'algo';
}

/**
 * La opción que activa una app sin decidir y, de paso, la controla (5.3).
 *
 * El «sí» hace dos cosas —guardar la decisión y ejecutar el control—, así que la
 * opción lleva ambos datos: `mediaApp` para el guardado y `action` para el control.
 */
function mediaPrompt(
  candidate: { readonly session: MediaSessionSnapshot; readonly index: number },
  command: MediaCommand,
): Option {
  return {
    label: mediaLabel(candidate.session),
    action: { kind: 'mediaControl', session: candidate.index, command },
    mediaApp: {
      appId: candidate.session.appId,
      name: displayAppName(candidate.session) ?? candidate.session.appName,
    },
  };
}

/** Lo que se dice cuando lo único relevante está bloqueado en Ajustes (5.3). */
function blockedMessage(
  blocked: readonly { readonly session: MediaSessionSnapshot; readonly index: number }[],
): string {
  if (blocked.length === 1) {
    const name = displayAppName(blocked[0]?.session) ?? 'Esa app';
    return `${name} está bloqueado en Ajustes.`;
  }

  return 'Esas apps están bloqueadas en Ajustes.';
}

function mediaNamed(session: MediaSessionSnapshot, target: string): boolean {
  const haystack = [displayAppName(session), session.title, session.artist]
    .filter((part): part is string => part !== undefined && part.length > 0)
    .join(' ');

  return includesWords(haystack, normalizePhrase(target).split(' ').filter(Boolean));
}

/**
 * El tiempo de una cuenta atrás en palabras: «un minuto», «10 minutos», «una
 * hora», «una hora y media», «2 horas y 15 minutos».
 *
 * Los redondos se dicen redondos: si son 90 minutos, «una hora y media» se lee
 * mejor que el número en segundos.
 */
function formatDelay(minutes: number): string {
  if (minutes < 60) return minutes === 1 ? 'un minuto' : `${minutes} minutos`;

  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const hourPart = hours === 1 ? 'una hora' : `${hours} horas`;

  if (rest === 0) return hourPart;
  if (rest === 30) return `${hourPart} y media`;
  return `${hourPart} y ${rest} minutos`;
}

function describeMiss(parsed: Miss, heard: string, canonical?: string): string {
  switch (parsed.kind) {
    case 'unknown-target':
      // Con una pista, la pregunta es útil y no hace falta abrir nada; sin ella,
      // lo único honesto es decir que no lo conoce y dónde se añade. Se nombra lo
      // dictado y no el trozo que quedó al partir un verbo pegado: «nalin» no lo
      // dijo nadie (D43).
      return parsed.suggestion
        ? `No conozco «${parsed.spoken ?? parsed.target}». ¿Era ${canonical ?? parsed.suggestion}?`
        : `No conozco «${parsed.spoken ?? parsed.target}». Añádelo en Ajustes.`;

    case 'missing-target':
      return parsed.verb === 'move'
        ? '¿A qué pantalla?'
        : parsed.verb === 'close'
          ? '¿Qué cierro?'
          : parsed.verb === 'cancel'
            ? '¿Qué cancelo?'
            : '¿Qué abro?';

    case 'close':
      // No se llega aquí: cerrar resuelve antes. Se contesta algo honesto por si
      // el día de mañana un camino nuevo lo deja caer en el mensaje genérico.
      return '¿Qué cierro?';

    case 'media':
      // No se llega aquí: los controles resuelven antes.
      return '¿Qué controlo?';

    case 'nowPlaying':
      // Tampoco se llega: la pregunta resuelve antes.
      return 'No pude mirar lo que suena.';

    case 'unsupported-verb':
      // «Apaga el equipo de música»: dos lecturas a la vez, no se apaga.
      return parsed.verb === 'shutdown' ? 'Eso no lo apago.' : 'Eso todavía no lo hago.';

    case 'unknown-time':
      // Se pidió un apagado con tiempo y el tiempo no se entendió o se sale de
      // un día. No se apaga en un minuto por defecto: se dice.
      return 'No entendí en cuánto tiempo. Dime minutos u horas.';

    case 'unknown-verb':
      return `No te entendí: «${heard.trim()}».`;
  }
}

function describeDone(action: MiloAction, result: Extract<ActionResult, { ok: true }>): string {
  switch (action.kind) {
    case 'openUrl':
      return `Abriendo ${hostOf(action.url)}.`;

    case 'openApp':
      return `Abriendo ${nameOf(action.path)}.`;

    case 'openSteamGame':
      // La acción lleva el número, no el nombre: decirlo sería inventarse el
      // nombre del juego en el único sitio donde ya no lo hay.
      return 'Abriendo el juego de Steam.';

    case 'moveMilo':
      // El número solo significa algo si Milo lo dice: es el que definimos
      // nosotros, no el que enseña Windows.
      return result.placement
        ? `Estoy en la pantalla ${result.placement.screen} de ${result.placement.total}.`
        : 'Movido.';

    case 'closeElement':
      return 'Cerrado.';

    case 'closeElements':
      return action.elements.length === 1 ? 'Cerrado.' : `Cerradas ${action.elements.length}.`;

    case 'showWindow':
      return 'Ahí la tienes.';

    case 'mediaControl':
      // Mismo texto que el camino de medios: un solo sitio donde decidir qué
      // dice Milo cuando el control salió bien.
      return mediaDone(action.command);

    case 'powerOff':
      // El tiempo y la frase que lo deshace, juntos: el aviso de Windows llega
      // aparte y no siempre se lee.
      return `Se apagará en ${formatDelay(action.minutes)}. Di «cancela el apagado» para cancelarlo.`;

    case 'cancelPowerOff':
      return 'Cancelado. El equipo no se apagará.';
  }
}

function describeFailure(result: Extract<ActionResult, { ok: false }>): string {
  switch (result.failure) {
    case 'invalid':
      return 'Eso no puedo abrirlo.';

    case 'missing':
      return 'No encuentro ese programa en este equipo.';

    case 'no-screen':
      return result.screens === 1
        ? 'Solo tengo una pantalla.'
        : `Solo tengo ${result.screens ?? 0} pantallas.`;

    case 'unsupported':
      return 'Eso todavía no sé hacerlo.';

    case 'changed':
      return 'El escritorio cambió. No cerré nada.';

    case 'blocked':
      return describeBlocked(result);

    case 'no-tab':
      return 'No puedo cerrar solo esa pestaña desde aquí.';

    case 'power':
      return 'No pude programarlo.';

    case 'not-scheduled':
      return 'No había ningún apagado programado.';

    case 'unknown':
      return 'No pude abrirlo.';
  }
}

/**
 * "No se cerró" no distingue el motivo, a propósito (decidido el 2026-11-19): el
 * aviso puede ser de guardar, de permisos o de lo que la app quiera, y una frase
 * que acierte en todos es mejor que tres que fallen en dos. Lo que sí se ofrece
 * es verlo: la ventana se trae al frente **solo** si el usuario dice que sí.
 */
function describeBlocked(result: Extract<ActionResult, { ok: false }>): string {
  if (result.closed !== undefined && result.closed > 0) {
    return `Se cerraron ${result.closed}; el resto está pidiendo confirmación.`;
  }

  return 'No se cerró: está pidiendo confirmación o esperando algo de ti.';
}

/** El nombre corto de una web: `www.youtube.com` se lee mejor como `youtube.com`. */
function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/** El nombre de un programa sin carpeta ni extensión. */
function nameOf(path: string): string {
  const name = path.slice(Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/')) + 1);
  return name.replace(/\.(exe|lnk)$/i, '');
}
