/**
 * El vocabulario que se le da al proveedor de voz para que no destroce nombres.
 *
 * Medido en la ventana real: «need for speed most wanted» llegaba como «y for
 * espimos guantes», y ningún alias lo arreglaba porque la variante cambia en cada
 * intento. La causa es que el modelo transcribe en español y aplica fonética
 * española a un nombre inglés.
 *
 * Las reglas salen de la documentación de Deepgram, que es quien recibe esto:
 * palabras sueltas y no frases, sin números, sin palabras corrientes —las
 * comunes no se refuerzan— y sin repetir. Un refuerzo alto haría que el modelo
 * «oiga» un nombre que nadie dijo, y eso en Milo abre un juego que no se pidió.
 */

/** Por debajo de tres letras no hay nombre, hay ruido. */
const MIN_LENGTH = 3;

/**
 * Palabras que no se mandan.
 *
 * Son artículos, preposiciones y comodines de los dos idiomas: el proveedor no
 * refuerza las palabras corrientes, así que mandarlas solo engorda la petición.
 */
const STOP_WORDS = new Set([
  'the',
  'for',
  'and',
  'of',
  'most',
  'de',
  'del',
  'la',
  'las',
  'el',
  'los',
  'un',
  'una',
  'con',
  'por',
  'para',
]);

/**
 * Tope de términos.
 *
 * Deepgram admite cien; se manda una fracción porque el refuerzo cuesta precisión
 * en el resto de la frase. Con el léxico de un equipo sobra de largo.
 */
const MAX_TERMS = 30;

/**
 * Los términos que se le pasan al proveedor, a partir de los nombres conocidos.
 *
 * Se parte cada nombre en palabras porque la documentación pide términos
 * individuales: «wanted» se refuerza, «most wanted» no.
 */
export function sttKeywords(names: readonly string[]): string[] {
  const terms: string[] = [];
  const seen = new Set<string>();

  for (const name of names) {
    for (const raw of name.split(/[^a-zA-Z0-9]+/)) {
      const word = raw.trim();
      if (word.length < MIN_LENGTH) continue;

      // Sin números ni mezclas: el proveedor avisa de que no sirven como pista.
      if (!/^[a-zA-Z]+$/.test(word)) continue;
      if (STOP_WORDS.has(word.toLowerCase())) continue;

      const key = word.toLowerCase();
      if (seen.has(key)) continue;

      seen.add(key);
      terms.push(word);

      if (terms.length === MAX_TERMS) return terms;
    }
  }

  return terms;
}

/**
 * Qué nombres merecen reforzarse en la segunda pasada.
 *
 * Solo los que comparten alguna palabra con lo que ya se transcribió. Medido: el
 * reintento de «y for speed» llegó a reforzar «Adrenalin» —el panel de AMD del
 * menú Inicio— y el modelo lo escribió, así que el mensaje hablaba de un nombre
 * que nadie dijo. El refuerzo útil se queda: «Need for Speed» comparte «speed».
 *
 * Las palabras de menos de cuatro letras no cuentan: «for», «the» o «of» las
 * comparte medio equipo y no dicen nada.
 */
export function sttSimilarNames(heard: string, names: readonly string[]): string[] {
  const words = new Set(
    heard
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((word) => word.length >= 4),
  );

  if (words.size === 0) return [];

  return names.filter((name) =>
    name
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .some((word) => words.has(word)),
  );
}
