/**
 * Lo que Milo puede saber de la reproducción del sistema, y la lectura de ese dato.
 *
 * Vive en `shared/` porque lo usan los dos mundos: el proceso main lo obtiene por
 * SMTC —la sesión de medios de Windows, la misma que mueven las teclas
 * multimedia— y el renderer solo necesita la forma para decidir y para nombrar.
 *
 * Nada de lo que hay aquí ejecuta nada: describe lo que suena. Y el nombre de la
 * app **no** lo manda el renderer: manda un índice, igual que al cerrar ventanas.
 */

/** En qué estado está la sesión. `unknown` es lo que la API no supo decir. */
export type MediaPlaybackStatus = 'playing' | 'paused' | 'stopped' | 'closed' | 'unknown';

/**
 * Qué decidió la persona sobre la app dueña de la sesión (5.3).
 *
 * `active` se ofrece y se controla; `blocked` se oculta y no se toca. La
 * ausencia del campo significa «sin decidir»: la primera vez se pregunta antes
 * de tocar nada.
 */
export type MediaAppState = 'active' | 'blocked';

/**
 * Una sesión de medios del sistema.
 *
 * `appId` es el `SourceAppUserModelId` de Windows: a veces un ejecutable
 * (`Spotify.exe`), a veces un paquete (`...!Spotify`) y a veces un identificador
 * opaco que no se puede leer. Por eso el nombre legible es una ayuda y no una
 * certeza: `mediaAppName` devuelve `undefined` cuando no lo sabe, en vez de
 * inventarse una app.
 *
 * Los textos pueden venir vacíos: una app puede estar sonando sin decir qué. Esa
 * sesión se conserva, porque pausarla sigue siendo posible.
 */
export interface MediaSessionSnapshot {
  /** Identificador de la app dueña de la sesión (`SourceAppUserModelId`). */
  readonly appId: string;
  /**
   * Nombre legible de la app, resuelto en el proceso main contra el menú Inicio.
   *
   * El `appId` por sí solo no siempre se puede leer: Firefox publica un hash
   * (`308046B0AF4A39CB`). Medido el 2026-12-04: `Get-StartApps` lo mapea a
   * «Firefox», y es lo que permite decir en la lista qué programa es cuál.
   * Vacío significa «no se supo», no «no hay app».
   */
  readonly appName: string;
  /** Título de lo que suena, tal como lo publica la app. Puede estar vacío. */
  readonly title: string;
  /** Artista, si la app lo publica. */
  readonly artist: string;
  /** Álbum, si la app lo publica. */
  readonly album: string;
  readonly status: MediaPlaybackStatus;
  /** La app admite «reproducir» ahora mismo. */
  readonly canPlay: boolean;
  /** La app admite «pausar» ahora mismo. */
  readonly canPause: boolean;
  readonly canNext: boolean;
  readonly canPrevious: boolean;
  /**
   * La decisión de la persona sobre esta app. Ausente = sin decidir (5.3): se
   * pregunta antes de tocar. Lo anota el proceso main, que conoce la config.
   */
  readonly pref?: MediaAppState;
}

/** El estado tal como lo escribe Windows, traducido al vocabulario de Milo. */
const STATUS: Readonly<Record<string, MediaPlaybackStatus>> = {
  playing: 'playing',
  paused: 'paused',
  stopped: 'stopped',
  closed: 'closed',
};

/**
 * Convierte la salida del guion en sesiones utilizables, descartando lo que no encaja.
 *
 * Defensiva por la misma razón que `parseWindows`: lo que llega de otro proceso no
 * es de fiar. Una sesión sin `appId` no tiene a quién pedirle nada y se descarta;
 * una sin título se conserva, porque pausarla sigue teniendo sentido.
 */
export function parseMediaSessions(raw: string): readonly MediaSessionSnapshot[] {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return [];
  }

  // `ConvertTo-Json` desenvuelve los arrays de un solo elemento: se acepta tanto
  // la lista como el objeto suelto, en vez de perder la única sesión que había.
  const list = Array.isArray(value) ? value : [value];
  const sessions: MediaSessionSnapshot[] = [];

  for (const item of list) {
    if (typeof item !== 'object' || item === null) continue;

    const record = item as Record<string, unknown>;
    const appId = record['appId'];
    if (typeof appId !== 'string' || appId.trim().length === 0) continue;

    sessions.push({
      appId,
      appName: text(record['appName']),
      title: text(record['title']),
      artist: text(record['artist']),
      album: text(record['album']),
      status: STATUS[text(record['status']).toLowerCase()] ?? 'unknown',
      canPlay: record['canPlay'] === true,
      canPause: record['canPause'] === true,
      canNext: record['canNext'] === true,
      canPrevious: record['canPrevious'] === true,
    });
  }

  return sessions;
}

/** Un campo de texto, o vacío. No se inventan valores ni se aceptan números. */
function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/**
 * El nombre legible de la app, si se puede leer del `appId`.
 *
 * Tres formas conocidas y nada más: `Spotify.exe` pierde la extensión; un paquete
 * (`Familia!Spotify`) se queda con la parte de después de la admiración; y un
 * identificador opaco —Firefox publica un hash— se deja sin nombre. Adivinarlo
 * sería poner una app equivocada en la boca de Milo.
 */
export function mediaAppName(appId: string): string | undefined {
  const trimmed = appId.trim();
  if (trimmed.length === 0) return undefined;

  const bang = trimmed.lastIndexOf('!');
  if (bang !== -1) {
    const name = trimmed.slice(bang + 1).trim();
    return name.length > 0 ? name : undefined;
  }

  if (/\.exe$/i.test(trimmed)) {
    const name = trimmed.slice(0, -4).trim();
    return name.length > 0 ? name : undefined;
  }

  return undefined;
}

/**
 * El nombre de la app que se le enseña a la persona.
 *
 * Manda lo que resolvió el main contra el menú Inicio —`Firefox`, `Spotify`— y,
 * si no lo hubo, se intenta leer del `appId`. Devolver `undefined` es honesto:
 * no se inventa una app para rellenar una fila.
 */
export function displayAppName(session: MediaSessionSnapshot): string | undefined {
  const resolved = session.appName.trim();
  return resolved.length > 0 ? resolved : mediaAppName(session.appId);
}

/**
 * Cómo se nombra una sesión en una fila de la lista.
 *
 * Primero la canción, porque es lo que se reconoce; y detrás el programa, porque
 * con dos navegadores o un player de fondo el título solo no dice cuál es cuál
 * (pedido el 2026-12-04). Sin título se queda el nombre de la app, y sin app
 * legible, «una app».
 */
export function mediaLabel(session: MediaSessionSnapshot): string {
  const app = displayAppName(session);

  if (session.title.length === 0) return app ?? 'una app';

  const song = session.artist.length > 0 ? `${session.title} — ${session.artist}` : session.title;

  return app === undefined ? song : `${song} (${app})`;
}
