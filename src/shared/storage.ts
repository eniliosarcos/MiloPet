/**
 * Dónde vive todo lo de Milo, decidido sin tocar el disco.
 *
 * Vive en `shared/` porque se compila en los dos mundos y así la decisión se puede
 * probar sin arrancar Electron ni tener una carpeta de usuario de verdad. Quien
 * escribe archivos es el proceso main (`electron/data-root.ts`).
 *
 * La regla: **una sola carpeta** con `config.json`, `secrets/`, el léxico y el
 * registro. Lo único que no puede vivir dentro de ella es el puntero que dice cuál
 * es, porque un config no puede decir dónde está el config.
 */

/** Lo que guarda `location.json`: la carpeta de Milo, y nada más. */
export interface DataRootPointer {
  /** Carpeta que contiene `config.json`, `secrets/`, el léxico y el registro. */
  dataRoot: string;
}

/** El nombre de la subcarpeta por defecto dentro de Documentos. */
export const DATA_ROOT_FOLDER = 'Milo';

/**
 * La carpeta que contiene un archivo, sin `node:path`: esto también corre en el
 * renderer, donde no hay módulos de Node.
 *
 * `D:\miloMemoriaTest\lexicon.json` → `D:\miloMemoriaTest`.
 */
export function dirName(file: string): string {
  const trimmed = file.replace(/[\\/]+$/, '');
  const cut = Math.max(trimmed.lastIndexOf('\\'), trimmed.lastIndexOf('/'));

  // Sin separador no hay carpeta que devolver: queda la cadena vacía, que quien
  // llama trata como «no sirve».
  return cut > 0 ? trimmed.slice(0, cut) : '';
}

/** Une carpeta y nombre respetando el separador que ya use la carpeta. */
export function joinPath(folder: string, name: string): string {
  const base = folder.replace(/[\\/]+$/, '');
  const separator = base.includes('\\') ? '\\' : '/';

  return `${base}${separator}${name}`;
}

/**
 * Valida el contenido de `location.json`.
 *
 * Un puntero sin carpeta utilizable es peor que no tener puntero: mandaría a Milo a
 * buscar su config a ningún sitio. Se descarta y se vuelve a decidir por defecto.
 */
export function sanitizeDataRootPointer(value: unknown): DataRootPointer | undefined {
  if (typeof value !== 'object' || value === null) return undefined;

  const dataRoot = (value as Record<string, unknown>)['dataRoot'];
  if (typeof dataRoot !== 'string') return undefined;

  const trimmed = dataRoot.trim();
  // Una ruta relativa depende del directorio de trabajo del proceso, y el de una
  // app empaquetada no es el que nadie espera.
  if (trimmed.length === 0 || !/[\\/]/.test(trimmed)) return undefined;

  return { dataRoot: trimmed };
}

/**
 * Qué carpeta usar cuando todavía no hay puntero.
 *
 * El orden importa y es la migración: la primera vez manda la carpeta donde ya
 * vivía el léxico —la eligió el usuario y ahí está lo aprendido—, y solo si no hay
 * ninguna se cae a `Documentos\Milo`.
 */
export function decideDataRoot(input: {
  readonly pointer?: DataRootPointer;
  /** `lexiconPath` del `config.json` anterior, si lo tenía. */
  readonly legacyLexiconPath?: string;
  readonly documentsDir: string;
}): string {
  if (input.pointer) return input.pointer.dataRoot;

  const legacyFolder = input.legacyLexiconPath?.trim();
  if (legacyFolder) {
    const folder = dirName(legacyFolder);
    if (folder.length > 0) return folder;
  }

  return joinPath(input.documentsDir, DATA_ROOT_FOLDER);
}
