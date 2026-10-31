/**
 * El orden de las pantallas y cómo se coloca una ventana en la nueva.
 *
 * Vive en `shared/` por la misma razón que el WAV: es la parte de "mover a Milo"
 * que se puede probar con números, sin Electron ni un segundo monitor.
 *
 * Windows no expone el número de pantalla que enseña en Configuración >
 * Pantalla, y `Display.label` suele venir vacío. Así que el número lo define
 * este archivo: **de izquierda a derecha, y de arriba abajo si dos comparten
 * columna**. La 1 es la más a la izquierda, no la principal.
 */

/** Lo mínimo de un rectángulo de pantalla para poder ordenarlo. */
export interface ScreenBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Las pantallas en el orden en que Milo las cuenta.
 *
 * Ordena por `x` y desempata por `y`: dos monitores apilados verticalmente
 * comparten coordenada horizontal, y sin el desempate el orden dependería de lo
 * que devolviera el sistema, que no promete nada.
 */
export function orderScreens<T extends ScreenBox>(screens: readonly T[]): T[] {
  return [...screens].sort((a, b) => a.x - b.x || a.y - b.y);
}

/**
 * La pantalla `number`, empezando en 1.
 *
 * Devuelve `undefined` si el número no existe: quien pregunta decide qué decir.
 * Un número fuera de rango no puede convertirse en "la primera" por accidente.
 */
export function screenByNumber<T extends ScreenBox>(
  screens: readonly T[],
  number: number,
): T | undefined {
  if (!Number.isInteger(number) || number < 1) return undefined;

  return orderScreens(screens)[number - 1];
}

/**
 * Dónde poner la ventana en `to` para que quede en el mismo sitio relativo que
 * ocupaba en `from`.
 *
 * La fracción se mide sobre el **recorrido disponible** (el área menos la
 * ventana), no sobre el área entera. Esa es la diferencia que hace que la regla
 * se pueda explicar en una frase: una ventana pegada a una esquina acaba pegada a
 * la misma esquina, y una centrada acaba centrada, aunque el monitor de destino
 * tenga otra resolución. Midiendo sobre el área entera, la esquina se alejaría
 * del borde en un monitor más grande.
 *
 * La fracción se recorta a 0..1 para que una ventana que ya estaba medio fuera
 * vuelva a entrar en lugar de salirse más.
 */
export function placeInArea(
  bounds: ScreenBox,
  from: ScreenBox,
  to: ScreenBox,
): { x: number; y: number } {
  // `Math.max(1, …)` cubre el monitor más pequeño que la propia ventana.
  const travelX = Math.max(1, from.width - bounds.width);
  const travelY = Math.max(1, from.height - bounds.height);

  const fractionX = clamp((bounds.x - from.x) / travelX, 0, 1);
  const fractionY = clamp((bounds.y - from.y) / travelY, 0, 1);

  return {
    x: Math.round(to.x + fractionX * Math.max(0, to.width - bounds.width)),
    y: Math.round(to.y + fractionY * Math.max(0, to.height - bounds.height)),
  };
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), high);
}
