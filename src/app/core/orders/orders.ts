import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';

import type { MiloAction } from '../../../shared/actions';
import {
  SEED_DESTINATIONS,
  type Destination,
  type DestinationMap,
} from '../../../shared/destinations';
import type { ParsedCommand } from '../../../shared/grammar';
import {
  actionForDestination,
  matchTarget,
  nearestName,
  normalizePhrase,
  parseCommand,
} from '../../../shared/grammar';
import type { InstalledApp } from '../../../shared/installed';
import type { ActionResult } from '../../../shared/ipc';
import type { LearnReceipt, LexiconEntry } from '../../../shared/lexicon';
import { canonicalOf, toDestinationMap } from '../../../shared/lexicon';
import { MILO } from '../milo/milo-bridge';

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
  readonly confirm?: Question;

  /**
   * Lo que se aprendió al confirmar, para que la burbuja pueda deshacerlo.
   *
   * Aprender sin poder desaprender deja al usuario con un alias equivocado que
   * abre lo incorrecto y sin rastro de cuándo se aprendió.
   */
  readonly learned?: LearnReceipt;
}

/**
 * Lo que una pregunta lleva consigo.
 *
 * `learn` es el alias que se guardará si el usuario dice que sí: `alias` es lo que
 * dijo y `canonical` el nombre real. Sin canónico, guardar «stiim» haría que la
 * siguiente pregunta ofreciera la variante en vez del programa.
 */
export interface Question {
  readonly action: MiloAction;
  readonly learn?: { readonly alias: string; readonly canonical?: string };
}

/** Lo que no llegó a ser una acción. */
type Miss = Exclude<ParsedCommand, { kind: 'action' }>;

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
   * Lo que hay instalado en el equipo, con el nombre como clave.
   *
   * Es un índice aparte del léxico (D17): no se persiste y se pregunta al main.
   * Se carga al arrancar para que la primera orden no espere, y se vuelve a
   * pedir cuando una búsqueda falla, para que instalar algo con Milo abierto no
   * obligue a reiniciar.
   */
  private readonly installedApps = signal<readonly InstalledApp[]>([]);
  private readonly installed = computed<DestinationMap>(() => toInstalledMap(this.installedApps()));

  constructor() {
    void this.milo.getLexicon().then((entries) => this.learned.set(entries));
    void this.refreshInstalled();

    // Sin esta baja, cada ventana que se destruya deja un listener vivo en el main.
    this.destroyRef.onDestroy(this.milo.onLexiconChanged((entries) => this.learned.set(entries)));
  }

  /** Interpreta la frase, ejecuta lo que entendió y devuelve qué decir. */
  async run(heard: string): Promise<OrderReport> {
    const destinations = this.destinations();
    const parsed = parseCommand(heard, destinations);

    // Lo que no se convierte en acción no se ejecuta: se contesta. Y en ese
    // camino el eco de lo oído no es un adorno, es el único diagnóstico que le
    // queda al usuario para saber qué transcribió el proveedor.
    if (parsed.kind !== 'action') {
      // Solo hay pregunta si hay una pista que abrir: un "¿era spotify?" sin
      // destino detrás sería una pregunta que no se puede contestar con un sí.
      const target = parsed.kind === 'unknown-target' ? parsed.target : undefined;
      const suggestion = parsed.kind === 'unknown-target' ? parsed.suggestion : undefined;
      const destination = suggestion === undefined ? undefined : destinations[suggestion];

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
            action: actionForDestination(destination),
            learn: { alias: target, canonical },
          },
        };
      }

      // Segunda oportunidad: quizá el destino no está en el léxico porque nunca
      // se aprendió, pero el programa sí está instalado (D18 de la fase 4).
      if (target !== undefined) {
        const found = await this.findInstalled(target);
        if (found) return this.suggestInstalled(found, target);
      }

      return { message: describeMiss(parsed, heard), state: 'failed' };
    }

    return this.act(parsed.action);
  }

  /**
   * Busca lo dictado en lo instalado, y solo vale la pena preguntar si hay un
   * candidato claro.
   *
   * El primer intento usa el índice que ya hay; si no aparece nada se vuelve a
   * pedir al main, porque el usuario pudo instalar el programa con Milo abierto.
   * Es el único camino que paga una lectura extra, y solo cuando ya iba a fallar.
   */
  private async findInstalled(target: string): Promise<InstalledApp | undefined> {
    const first = this.matchInstalled(target);
    if (first) return first;

    await this.refreshInstalled();
    return this.matchInstalled(target);
  }

  private matchInstalled(target: string): InstalledApp | undefined {
    const map = this.installed();
    // Misma regla que la gramática: el nombre exacto o el recorte manda; si no,
    // una pista por parecido. En ambos casos se pregunta, nunca se ejecuta solo.
    const name = matchTarget(target, map) ?? nearestName(target, map);
    if (name === undefined) return undefined;

    return this.installedApps().find((app) => normalizePhrase(app.name) === name);
  }

  private async refreshInstalled(): Promise<void> {
    const apps = await this.milo.getInstalledApps();
    this.installedApps.set(apps);
  }

  /**
   * La pregunta de lo encontrado.
   *
   * Se guarda el alias que dictó el usuario **y** el nombre real como canónico
   * (D25): así la próxima vez coincide exacto, pero la pregunta y Ajustes siguen
   * hablando del programa y no de lo que escribió el STT.
   */
  private suggestInstalled(app: InstalledApp, heardTarget: string): OrderReport {
    return {
      message: `Tengo ${app.name} instalado. ¿Lo abro?`,
      state: 'asking',
      confirm: {
        action: { kind: 'openApp', path: app.path },
        learn: { alias: heardTarget, canonical: normalizePhrase(app.name) },
      },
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
   */
  async confirm(decision: Question): Promise<OrderReport> {
    const { action } = decision;

    const learned =
      decision.learn && action.kind !== 'moveMilo'
        ? await this.learn(
            decision.learn,
            action.kind === 'openUrl'
              ? { kind: 'url', url: action.url }
              : { kind: 'app', path: action.path },
          )
        : undefined;

    const report = await this.act(action);
    return learned ? { ...report, learned } : report;
  }

  /**
   * Guarda el alias con su nombre canónico.
   *
   * Recibe el destino ya validado del catálogo, no un texto suelto: lo que se
   * escribe en disco pasó por `parseAction` igual que lo que se abre. Un fallo al
   * guardar no impide abrir (el usuario dijo que sí a abrir), pero tampoco se
   * anuncia: sin recibo no hay nada que deshacer.
   */
  private async learn(
    learn: { readonly alias: string; readonly canonical?: string },
    target: Destination,
  ): Promise<LearnReceipt | undefined> {
    const draft = target.kind === 'url' ? { url: target.url } : { path: target.path };
    const result = await this.milo.addLexiconEntry({ ...learn, ...draft });

    return result.ok ? result.receipt : undefined;
  }

  private async act(action: MiloAction): Promise<OrderReport> {
    const result = await this.milo.execute(action);

    return result.ok
      ? { message: describeDone(action, result), state: 'done' }
      : { message: describeFailure(result), state: 'failed' };
  }
}

/** Convierte el índice de lo instalado en destinos, con el nombre normalizado por clave. */
function toInstalledMap(apps: readonly InstalledApp[]): DestinationMap {
  const map: Record<string, Destination> = {};

  for (const app of apps) {
    map[normalizePhrase(app.name)] = { kind: 'app', path: app.path };
  }

  return map;
}

function describeMiss(parsed: Miss, heard: string, canonical?: string): string {
  switch (parsed.kind) {
    case 'unknown-target':
      // Con una pista, la pregunta es útil y no hace falta abrir nada; sin ella,
      // lo único honesto es decir que no lo conoce y dónde se añade.
      return parsed.suggestion
        ? `No conozco «${parsed.target}». ¿Era ${canonical ?? parsed.suggestion}?`
        : `No conozco «${parsed.target}». Añádelo en Ajustes.`;

    case 'missing-target':
      return parsed.verb === 'move' ? '¿A qué pantalla?' : '¿Qué abro?';

    case 'unsupported-verb':
      return parsed.verb === 'shutdown'
        ? 'Apagar el equipo no lo hago.'
        : 'Cerrar programas todavía no lo hago.';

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

    case 'moveMilo':
      // El número solo significa algo si Milo lo dice: es el que definimos
      // nosotros, no el que enseña Windows.
      return result.placement
        ? `Estoy en la pantalla ${result.placement.screen} de ${result.placement.total}.`
        : 'Movido.';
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

    case 'unknown':
      return 'No pude abrirlo.';
  }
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
