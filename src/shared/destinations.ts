/**
 * Adónde puede mandar Milo: una web o un programa, con un nombre que se pueda
 * decir en voz alta.
 *
 * El destino es un tipo y no un string porque hay dos formas de abrir algo y
 * tratarlas igual es cómo se acaba pasando una ruta a `openExternal`. Quien
 * construye la acción mira el `kind` y no adivina.
 */

/** Abrir una web, lanzar un programa instalado o un juego de Steam. */
export type Destination =
  | { readonly kind: 'url'; readonly url: string }
  | { readonly kind: 'app'; readonly path: string }
  | { readonly kind: 'steam'; readonly appid: number };

/** Los nombres que Milo reconoce, en minúsculas y sin acentos. */
export type DestinationMap = Readonly<Record<string, Destination>>;

/**
 * Los destinos que Milo conoce sin haber aprendido nada.
 *
 * Son solo webs, y no es pereza: la ruta de un programa instalado cambia de un
 * equipo a otro y averiguarla obliga a leer el registro de Windows. Sembrar rutas
 * sería sembrar "no encuentro ese programa" en la mitad de las máquinas. Los
 * programas entran por el léxico, que es del equipo donde corre Milo.
 *
 * Los alias van en singular y sin acentos porque es lo que llega después de
 * normalizar la frase.
 */
export const SEED_DESTINATIONS: DestinationMap = {
  youtube: { kind: 'url', url: 'https://youtube.com' },
  google: { kind: 'url', url: 'https://google.com' },
  gmail: { kind: 'url', url: 'https://mail.google.com' },
  drive: { kind: 'url', url: 'https://drive.google.com' },
  maps: { kind: 'url', url: 'https://maps.google.com' },
  github: { kind: 'url', url: 'https://github.com' },
  chatgpt: { kind: 'url', url: 'https://chatgpt.com' },
  whatsapp: { kind: 'url', url: 'https://web.whatsapp.com' },
  linkedin: { kind: 'url', url: 'https://linkedin.com' },
  wikipedia: { kind: 'url', url: 'https://es.wikipedia.org' },
};
