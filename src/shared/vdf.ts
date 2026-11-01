/**
 * Un lector mínimo del formato KeyValues de Valve (`.vdf`, `.acf`).
 *
 * Existe por una razón concreta: el índice de bibliotecas y los manifiestos de
 * Steam son **texto con llaves y comillas**, y son lo único que dice qué juegos
 * hay instalados (D27). La alternativa —leer el registro o usar un módulo nativo—
 * pide permisos y dependencias para sacar la misma información.
 *
 * No es un parser de KeyValues completo: no conserva claves repetidas (gana la
 * última), no distingue mayúsculas de minúsculas al buscar y no interpreta tipos.
 * Las tres cosas sobran para leer `libraryfolders.vdf` y `appmanifest_*.acf`, y
 * cada una que no se escribe es una que no se puede equivocar.
 *
 * Vive en `shared/` porque es lógica pura: se prueba con textos escritos a mano,
 * sin tocar el disco ni Electron.
 */

/** Un objeto del árbol: pares de clave y valor, donde el valor puede ser otro objeto. */
export interface VdfObject {
  readonly [key: string]: VdfValue;
}

export type VdfValue = string | VdfObject;

/** ¿Es un nodo o una hoja? */
export function isVdfObject(value: VdfValue | undefined): value is VdfObject {
  return typeof value === 'object' && value !== null;
}

/**
 * Un hijo de un nodo, buscando la clave sin distinguir mayúsculas.
 *
 * Los archivos reales mezclan los dos estilos: `libraryfolders` en minúscula y
 * `AppState` / `StateFlags` en camello. Obligar a quien llama a saberse el estilo
 * exacto de cada archivo es cómo se rompe la lectura el día que Valve cambia uno.
 */
export function child(node: VdfObject, key: string): VdfValue | undefined {
  const wanted = key.toLowerCase();

  for (const [name, value] of Object.entries(node)) {
    if (name.toLowerCase() === wanted) return value;
  }

  return undefined;
}

/**
 * Lee un texto KeyValues y devuelve su árbol, o `null` si no está bien formado.
 *
 * Devuelve `null` en vez de lanzar porque quien llama son dos lecturas de disco
 * en cadena: un manifiesto a medio escribir por una actualización de Steam no
 * puede dejar sin lista al usuario. Se ignora ese archivo y siguen los demás.
 */
export function parseVdf(text: string): VdfObject | null {
  // El nivel 0 del árbol es la raíz: siempre existe, y cada `{` empuja uno nuevo.
  // Tenerlo en la pila evita el caso raro de la primera clave del archivo.
  const root: Record<string, VdfValue> = {};
  const stack: Record<string, VdfValue>[] = [root];
  let pendingKey: string | null = null;
  let index = 0;

  const current = (): Record<string, VdfValue> => stack[stack.length - 1];

  while (index < text.length) {
    const char = text[index];

    if (char === ' ' || char === '\t' || char === '\r' || char === '\n') {
      index += 1;
      continue;
    }

    if (char === '/' && text[index + 1] === '/') {
      const lineEnd = text.indexOf('\n', index);
      index = lineEnd === -1 ? text.length : lineEnd + 1;
      continue;
    }

    if (char === '{') {
      // Un bloque necesita dueño: `{` suelto o dos bloques seguidos no son VDF.
      if (pendingKey === null) return null;

      const node: Record<string, VdfValue> = {};
      current()[pendingKey] = node;
      stack.push(node);
      pendingKey = null;
      index += 1;
      continue;
    }

    if (char === '}') {
      // Cerrar sin abrir, o cerrar con una clave sin valor, deja el árbol cojo.
      if (stack.length === 1 || pendingKey !== null) return null;

      stack.pop();
      index += 1;
      continue;
    }

    const token = char === '"' ? readQuoted(text, index) : readBare(text, index);
    if (token === null) return null;

    index = token.next;

    if (pendingKey === null) {
      pendingKey = token.value;
      continue;
    }

    // Una clave con valor: se guarda y el siguiente token vuelve a ser clave.
    current()[pendingKey] = token.value;
    pendingKey = null;
  }

  if (stack.length !== 1 || pendingKey !== null) return null;

  return root;
}

interface Token {
  readonly value: string;
  readonly next: number;
}

/**
 * Una cadena entre comillas, con sus escapes deshechos.
 *
 * Los escapes son los que hacen falta de verdad: `\\` en las rutas de Windows y
 * `\"` porque un nombre de juego puede llevarlas. `\n` y `\t` aparecen en algunos
 * archivos, y cualquier otro `\x` se queda en `x`, que es lo que hace Valve.
 */
function readQuoted(text: string, start: number): Token | null {
  let value = '';
  let index = start + 1;

  while (index < text.length) {
    const char = text[index];

    if (char === '"') return { value, next: index + 1 };

    if (char !== '\\') {
      value += char;
      index += 1;
      continue;
    }

    const escaped = text[index + 1];
    if (escaped === undefined) return null;

    value += escaped === 'n' ? '\n' : escaped === 't' ? '\t' : escaped === 'r' ? '\r' : escaped;
    index += 2;
  }

  // Comilla sin cerrar: el archivo está a medias.
  return null;
}

/** Un valor sin comillas, que el formato permite y ningún archivo nuestro usa. */
function readBare(text: string, start: number): Token | null {
  let index = start;

  while (index < text.length && !' \t\r\n"{}'.includes(text[index])) index += 1;

  return index === start ? null : { value: text.slice(start, index), next: index };
}
