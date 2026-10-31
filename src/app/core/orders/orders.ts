import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';

import type { MiloAction } from '../../../shared/actions';
import { SEED_DESTINATIONS, type DestinationMap } from '../../../shared/destinations';
import type { ParsedCommand } from '../../../shared/grammar';
import { actionForDestination, parseCommand } from '../../../shared/grammar';
import type { ActionResult } from '../../../shared/ipc';
import type { LexiconEntry } from '../../../shared/lexicon';
import { toDestinationMap } from '../../../shared/lexicon';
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
  readonly confirm?: MiloAction;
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

  constructor() {
    void this.milo.getLexicon().then((entries) => this.learned.set(entries));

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
      const suggestion = parsed.kind === 'unknown-target' ? parsed.suggestion : undefined;
      const destination = suggestion === undefined ? undefined : destinations[suggestion];

      return {
        message: describeMiss(parsed, heard),
        // Con una pista clara es una pregunta, no un fallo: cambia el estado del
        // personaje, no solo el texto.
        state: destination ? 'asking' : 'failed',
        ...(destination ? { confirm: actionForDestination(destination) } : {}),
      };
    }

    return this.act(parsed.action);
  }

  /**
   * Ejecuta lo que un «sí» confirmó.
   *
   * Es la misma puerta que usa `run()`: la confirmación no salta la validación
   * del catálogo ni la ejecución del main, solo decide **cuándo** se ejecuta.
   */
  async confirm(action: MiloAction): Promise<OrderReport> {
    return this.act(action);
  }

  private async act(action: MiloAction): Promise<OrderReport> {
    const result = await this.milo.execute(action);

    return result.ok
      ? { message: describeDone(action, result), state: 'done' }
      : { message: describeFailure(result), state: 'failed' };
  }
}

function describeMiss(parsed: Miss, heard: string): string {
  switch (parsed.kind) {
    case 'unknown-target':
      // Con una pista, la pregunta es útil y no hace falta abrir nada; sin ella,
      // lo único honesto es decir que no lo conoce y dónde se añade.
      return parsed.suggestion
        ? `No conozco «${parsed.target}». ¿Era ${parsed.suggestion}?`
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
