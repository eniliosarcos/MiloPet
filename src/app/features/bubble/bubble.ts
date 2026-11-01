import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

import type { MessageTone } from '../../core/interaction/interaction';

/**
 * La única salida de Milo: una burbuja de texto. Sin voz, por decisión.
 */
@Component({
  selector: 'app-bubble',
  templateUrl: './bubble.html',
  styleUrl: './bubble.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Bubble {
  /** `required`: no existe una burbuja vacía. Quien la usa debe pasar texto. */
  readonly text = input.required<string>();
  /** El tono es semántico: lo decide el bucle, la burbuja solo lo pinta. */
  readonly tone = input<MessageTone>('neutral');
  /** Mientras es true, la burbuja se está desvaneciendo. El padre la retira al acabar. */
  readonly leaving = input(false);
  /**
   * Milo tiene el micrófono abierto esperando un sí o un no.
   *
   * Sin esta pista, una burbuja quieta con una pregunta parece un mensaje ya
   * terminado y nadie contesta (D6).
   */
  readonly awaiting = input(false);
  /**
   * Las filas de la lista, ya recortadas a la página que se está viendo.
   *
   * Llegan como etiquetas y no como acciones: la burbuja no ejecuta nada, solo
   * numera lo que el bucle ya decidió ofrecer (D22).
   */
  readonly options = input<readonly string[]>([]);
  /** Cuántos candidatos quedan detrás, para el «y N más». */
  readonly more = input(0);
  /**
   * Lo que Milo acaba de aprender, si esta interacción enseñó algo.
   *
   * La burbuja lo enseña con un «Deshacer»: aprender sin poder desaprender deja
   * un alias equivocado que abre lo incorrecto y sin rastro de cuándo se aprendió.
   */
  readonly learning = input<{ readonly alias: string; readonly canonical: string } | null>(null);
  /** El usuario puso cerrarla antes de que se desvanezca sola. */
  readonly dismiss = output<void>();
  /** El usuario pulsó deshacer sobre lo aprendido. */
  readonly undo = output<void>();
}
