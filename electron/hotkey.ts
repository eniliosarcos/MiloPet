import { globalShortcut } from 'electron';

import type { HotkeyRegistration } from '../src/shared/ipc';

type HotkeyHandler = () => void;

/** Atajo registrado actualmente, para poder darlo de baja antes de registrar otro. */
let current: string | null = null;

/**
 * Registra el atajo de push-to-talk.
 *
 * Electron solo devuelve un booleano: `register()` da false tanto si la
 * combinación está mal escrita como si otro proceso ya la tiene. No podemos
 * distinguirlas, así que mostramos el mensaje accionable en ambos casos:
 * "esa combinación no está disponible, elige otra".
 *
 * Además, con una combinación que el sistema no sabe interpretar, `register()`
 * **lanza** en vez de devolver false. Un `config.json` editado a mano o roto
 * llegaría hasta aquí, así que la excepción se trata como registro inválido:
 * que un atajo mal escrito no pueda impedir que Milo abra.
 */
export function registerHotkey(accelerator: string, onPress: HotkeyHandler): HotkeyRegistration {
  // Primero liberamos el anterior: si no, registrar el nuevo lo dejaría vivo y
  // dos atajos dispararían la misma interacción.
  unregisterHotkey();

  if (!accelerator || !accelerator.includes('+')) {
    return { ok: false, accelerator, reason: 'invalid' };
  }

  let result: HotkeyRegistration;

  try {
    result = globalShortcut.register(accelerator, onPress)
      ? { ok: true, accelerator }
      : { ok: false, accelerator, reason: 'already-taken' };
  } catch {
    // La combinación no se puede ni interpretar: mismo final que un false.
    result = { ok: false, accelerator, reason: 'invalid' };
  }

  if (result.ok) current = accelerator;

  return result;
}

export function unregisterHotkey(): void {
  if (current) {
    globalShortcut.unregister(current);
    current = null;
  }
}

export function disposeHotkeys(): void {
  globalShortcut.unregisterAll();
  current = null;
}
