import { DestroyRef, Injectable, inject, signal } from '@angular/core';

import type { HotkeyRegistration, MascotState } from '../../../shared/ipc';
import { parseAnswer } from '../../../shared/grammar';
import { VOICE, type CaptureResult } from '../audio/capture';
import { MILO } from '../milo/milo-bridge';
import type { OrderReport, Question } from '../orders/orders';
import { Orders } from '../orders/orders';
import type { LearnReceipt } from '../../../shared/lexicon';
import { bubbleMessage } from '../stt/failure';

/**
 * El bucle de interacción: qué hace Milo desde que pulsas el atajo hasta que se
 * calla.
 *
 * Vive en un servicio y no en `App` porque ahora depende de algo que no es un
 * `setTimeout`: la captura de voz. Un componente que además de dibujar y
 * arrastrar tuviera que esperar al micrófono sería tres cosas a la vez y ninguna
 * se podría probar sola.
 */

/**
 * El tono del mensaje. Es semántico, no estético: la burbuja decide cómo se
 * pinta, el bucle solo dice si lo que pasó fue normal o un error.
 */
export type MessageTone = 'neutral' | 'error';

/** Cuánto tiempo de lectura tiene el mensaje después de volver a `idle`. */
const BUBBLE_VISIBLE_MS = 4000;

/**
 * Duración del desvanecido. Debe coincidir con la animación `bubble-out` de
 * `features/bubble/bubble.scss`: si cambias una, cambia la otra.
 */
const BUBBLE_FADE_MS = 420;

/**
 * Cuánto se queda un error en pantalla antes de apartarse.
 */
const ERROR_MS = 4200;

/**
 * Tope duro de la escucha de una respuesta (D6).
 *
 * Cuatro segundos porque una respuesta son dos palabras: si en cuatro segundos
 * no salió un «sí», no va a salir. Es el único caso en que el micrófono se abre
 * sin que se pulse el atajo, y por eso el tope no se negocia con la actividad de
 * la persona: nadie pidió esta escucha.
 */
const ANSWER_MS = 4000;

/** Silencio que cierra un «sí». Más corto que el de una orden: no hay frase que dictar. */
const ANSWER_HANGOVER_MS = 600;

/** Tope de la respuesta hablada, por si alguien se enrolla después del sí. */
const ANSWER_MAX_SPEECH_MS = 3000;

/** Intentos antes de abandonar la pregunta: uno, y el reintento (D6.4). */
const ANSWER_ATTEMPTS = 2;

/**
 * El reintento, más corto que la pregunta.
 *
 * Repetir «No conozco “goooogle”. ¿Era google?» alarga la lectura justo cuando
 * ya falló una vez; lo que falta ya no es información, es la respuesta.
 */
const RETRY_QUESTION = '¿Sí o no?';

/** Lo que se le pide al micrófono para una respuesta de una palabra. */
const ANSWER_LISTEN = {
  maxTotalMs: ANSWER_MS,
  hangoverMs: ANSWER_HANGOVER_MS,
  maxSpeechMs: ANSWER_MAX_SPEECH_MS,
  // Medido en la ventana real: con los 300 ms de calibración y los 150 ms de
  // inicio de una orden, un «sí» dicho enseguida cabía entero en el tiempo
  // sordo y Milo no oía nada. Para una respuesta se calibra 150 ms y un solo
  // frame de voz abre la frase. Abrir de más es barato aquí: lo que decide es la
  // tabla cerrada, no el VAD, así que un ruido que abra la frase no confirma.
  calibrationFrames: 3,
  onsetMs: 50,
} as const;

@Injectable({ providedIn: 'root' })
export class Interaction {
  private readonly milo = inject(MILO);
  private readonly voice = inject(VOICE);
  private readonly orders = inject(Orders);
  private readonly destroyRef = inject(DestroyRef);

  /** Timers pendientes, para poder cancelarlos si el servicio se destruye. */
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  /** Timer del desvanecido en curso, para poder cancelarlo si el usuario cierra antes. */
  private fadeTimer: ReturnType<typeof setTimeout> | undefined;
  /** Evita que una segunda pulsación del atajo pise una interacción en curso. */
  private busy = false;
  /** Una escucha en vuelo no debe seguir escribiendo estados después de morir. */
  private alive = true;
  /**
   * Número de interacción. Cada pulsación del atajo lo incrementa, y lo que
   * venía de la anterior se descarta al volver de su siguiente `await`.
   *
   * Sin esto, una pregunta pendiente y una orden nueva escribirían estados y
   * mensajes a la vez sobre el mismo micrófono.
   */
  private round = 0;

  readonly state = signal<MascotState>('idle');
  readonly message = signal('');
  readonly tone = signal<MessageTone>('neutral');
  readonly leaving = signal(false);
  /** Hay una pregunta abierta y el micrófono esperando la respuesta. */
  readonly awaiting = signal(false);
  /**
   * Lo aprendido en la última interacción, mientras se puede deshacer.
   *
   * Vive poco: la burbuja lo enseña junto al resultado y desaparece con ella. Es
   * la única forma de que el usuario vea lo que Milo guardó **en el momento** en
   * que lo guardó, que es cuando un error todavía tiene arreglo.
   */
  readonly learning = signal<LearnReceipt | null>(null);

  constructor() {
    this.destroyRef.onDestroy(() => this.dispose());
  }

  /**
   * Una interacción completa: escuchar, transcribir y **hacer lo que se pidió**.
   *
   * La duración de `listening` la decide el VAD y la de `thinking` el proveedor.
   * El texto transcrito ya no es la respuesta: es una orden, y quien la cumple o
   * la rechaza es `Orders`. Si la orden deja una duda con una pista concreta,
   * Milo pregunta y escucha el sí o el no.
   */
  async start(): Promise<void> {
    // Una orden nueva manda sobre una pregunta pendiente (D6.5): un «sí» no
    // puede confirmar algo que ya no es lo que se preguntó. Por eso una pregunta
    // abierta no bloquea el atajo; una escucha normal, sí.
    if (this.busy && !this.awaiting()) return;

    const round = ++this.round;
    this.busy = true;
    this.awaiting.set(false);
    // Lo aprendido de la interacción anterior ya no se puede deshacer: la
    // burbuja que lo enseñaba se va con el mensaje nuevo.
    this.learning.set(null);

    // Una interacción nueva manda: se lleva por delante el mensaje anterior
    // aunque estuviera a medio desvanecer.
    this.cancelFade();
    this.message.set('');
    this.leaving.set(false);
    this.tone.set('neutral');
    this.state.set('listening');

    let capture: CaptureResult;
    try {
      // Si había una pregunta abierta, este `listen()` suelta su micrófono.
      capture = await this.voice.listen();
    } catch (error) {
      if (round !== this.round) return;
      this.busy = false;
      this.fail(error instanceof Error ? error.message : 'No pude escucharte.');
      return;
    }

    // El servicio murió o llegó otra interacción mientras el micro estaba
    // abierto: esta ya no cuenta nada.
    if (!this.alive || round !== this.round) return;

    if (!capture.heardSpeech) {
      // Pulsaste y no dijiste nada. No es un error: no hay nada que pensar ni
      // que responder, así que se vuelve a `idle` sin mensaje.
      this.state.set('idle');
      this.busy = false;
      return;
    }

    this.state.set('thinking');

    // `thinking` ya no es un temporizador: dura lo que tarde el proveedor. A
    // partir de aquí, la latencia es la del mundo real.
    const result = await this.milo.transcribe({
      pcm: capture.pcm,
      sampleRate: capture.sampleRate,
    });

    if (!this.alive || round !== this.round) return;

    if (!result.ok) {
      this.busy = false;
      this.fail(bubbleMessage(result.failure));
      return;
    }

    // Silencio con algo de energía, o un modelo que no oyó nada: no hay frase.
    // El proveedor ya recorta, pero un texto en blanco no debe abrir la boca.
    const text = result.text.trim();
    if (!text) {
      // Hubo voz (el caso "pulsaste y no hablaste" salió antes) y el proveedor no
      // devolvió nada. Callarse aquí es indistinguible de que Milo se haya roto.
      this.busy = false;
      this.fail('No te oí bien. Inténtalo otra vez.');
      return;
    }

    // Ya hay una frase. Se interpreta y se ejecuta; abrir algo tarda
    // milisegundos, así que no pasa por `acting` (decisión 7 del backlog): la
    // burbuja cuenta qué pasó y Milo vuelve a `idle`.
    const report = await this.orders.run(text);

    if (!this.alive || round !== this.round) return;

    this.busy = false;

    if (report.state === 'asking' && report.confirm) {
      await this.ask(report.message, report.confirm, round);
      return;
    }

    this.show(report);
  }

  /**
   * Hace la pregunta y espera un sí, un no o un «cancela» (D6).
   *
   * El micrófono se abre aquí, y solo aquí, sin que se pulse el atajo: como
   * consecuencia de una pregunta que Milo acaba de hacer, con tope duro y con un
   * conjunto cerrado de respuestas. Cualquier otra cosa no confirma nada.
   */
  private async ask(question: string, confirm: Question, round: number): Promise<void> {
    this.busy = true;
    this.awaiting.set(true);
    this.tone.set('neutral');
    this.message.set(question);
    this.state.set('asking');

    for (let attempt = 1; attempt <= ANSWER_ATTEMPTS; attempt += 1) {
      if (attempt > 1) this.message.set(RETRY_QUESTION);

      let capture: CaptureResult;
      try {
        capture = await this.voice.listen(ANSWER_LISTEN);
      } catch (error) {
        if (!this.alive || round !== this.round) return;
        this.endQuestion();
        this.fail(error instanceof Error ? error.message : 'No pude escucharte.');
        return;
      }

      if (!this.alive || round !== this.round) return;

      // Ni una palabra en el tope: se abandona en silencio (D6.2). La pregunta
      // se desvanece sola; un error aquí culparía al usuario de no contestar
      // algo que quizá ni quiso.
      if (!capture.heardSpeech) {
        this.endQuestion();
        this.startFade();
        return;
      }

      const result = await this.milo.transcribe({
        pcm: capture.pcm,
        sampleRate: capture.sampleRate,
      });

      if (!this.alive || round !== this.round) return;

      if (!result.ok) {
        // El fallo del proveedor no es una respuesta: se cuenta, porque callarse
        // con el micro abierto parece que Milo se rompió (D15).
        this.endQuestion();
        this.fail(bubbleMessage(result.failure));
        return;
      }

      const answer = parseAnswer(result.text);

      if (answer?.kind === 'yes') {
        // El cerrojo del atajo sigue echado hasta que la acción termina: entre
        // el sí y el resultado no hay nada que una pulsación nueva mejore.
        this.awaiting.set(false);
        const report = await this.orders.confirm(confirm);
        if (!this.alive || round !== this.round) return;
        this.busy = false;
        this.show(report);
        return;
      }

      if (answer?.kind === 'no' || answer?.kind === 'cancel') {
        this.endQuestion();
        this.settle(answer.kind === 'no' ? 'Vale, lo dejo.' : 'Cancelado.');
        return;
      }

      // Ninguna de las tres palabras: se repite una vez y se abandona.
    }

    // Dos respuestas que no se entienden. Se dice: aquí sí hubo voz, y callarse
    // después de oír algo es indistinguible de un fallo (D15).
    this.endQuestion();
    this.settle('Lo dejo.');
  }

  /** Pinta el resultado de una acción ya ejecutada. */
  private show(report: OrderReport): void {
    if (report.state === 'failed') {
      this.fail(report.message);
      return;
    }

    this.tone.set('neutral');
    this.message.set(report.message);
    this.state.set(report.state === 'asking' ? 'asking' : 'idle');
    // Si esta interacción enseñó algo, la burbuja lo dice y ofrece deshacerlo. Es
    // lo único que convierte un aprendizaje equivocado en algo reversible.
    this.learning.set(report.learned ?? null);
    this.scheduleDismiss();
  }

  /**
   * Deshace lo último aprendido.
   *
   * Se llama desde la burbuja, no por voz: es el gesto que el usuario acaba de
   * ver, con el ratón ya encima, y no depende de que el STT acierte otra frase.
   */
  async undoLearning(): Promise<void> {
    const receipt = this.learning();
    if (!receipt) return;

    const result = await this.milo.undoLearn(receipt);
    if (!this.alive) return;

    this.learning.set(null);
    this.message.set(result.ok ? `Olvidado: «${receipt.alias}».` : 'No pude deshacerlo.');
    this.tone.set(result.ok ? 'neutral' : 'error');
    this.state.set(result.ok ? 'idle' : 'error');
    this.cancelFade();
    this.scheduleDismiss();
  }

  /** Cierra la pregunta: se suelta el micrófono y el cerrojo del atajo. */
  private endQuestion(): void {
    this.awaiting.set(false);
    this.busy = false;
  }

  /** Deja un mensaje neutro con su tiempo de lectura. */
  private settle(message: string): void {
    this.tone.set('neutral');
    this.message.set(message);
    this.state.set('idle');
    this.cancelFade();
    this.scheduleDismiss();
  }

  /**
   * Un fallo del atajo global, contado con el nombre de la combinación.
   *
   * Hay dos causas y no se pueden confundir: "otra aplicación ya la usa" pide
   * elegir otra; "no es una combinación válida" (un `config.json` roto) no
   * acusa a nadie y decir lo contrario manda al usuario a buscar un culpable
   * que no existe.
   */
  failHotkey(failure: HotkeyRegistration): void {
    this.fail(
      failure.reason === 'invalid'
        ? `No entiendo la combinación ${failure.accelerator}. Elige otra en Ajustes.`
        : `No puedo registrar ${failure.accelerator}. Otra aplicación ya lo está usando; elige otra combinación.`,
    );
  }

  /**
   * El usuario pulsó la (x): no esperamos los cuatro segundos de cortesía.
   *
   * Vale igual para un mensaje normal y para uno de error: el error también se
   * puede apartar a mano. Si lo que había era una pregunta, cerrarla es
   * responderla: se suelta el micrófono y no se ejecuta nada.
   */
  closeBubble(): void {
    // Si ya se está desvaneciendo, dejamos que termine: reiniciar el timer
    // dejaría el mensaje huérfano en pantalla.
    if (this.leaving()) return;

    if (this.awaiting()) {
      this.endQuestion();
      this.voice.dispose();
      // La escucha en vuelo ya no puede contar su respuesta: el número de
      // interacción la invalida antes de que escriba nada.
      this.round += 1;
    }

    this.cancelFade();
    this.startFade();
  }

  /** Muestra un error y vuelve a `idle` solo. */
  private fail(message: string): void {
    this.tone.set('error');
    this.message.set(message);
    this.state.set('error');
    this.after(ERROR_MS, () => {
      this.state.set('idle');
      // Sin esto la burbuja se queda en pantalla para siempre. Los mensajes
      // normales se apartan al volver a `idle`; los de error, también.
      this.scheduleDismiss();
    });
  }

  /**
   * Da unos segundos de lectura y luego desvanece la burbuja.
   *
   * El reloj arranca al volver a `idle`, no al aparecer el texto: así el usuario
   * siempre tiene el mismo tiempo de lectura, sin importar cuánto dure la
   * animación de `acting`. Cuando la fase 3 devuelva respuestas largas, este es
   * el sitio para calcular el tiempo según la longitud del texto.
   */
  private scheduleDismiss(): void {
    this.fadeTimer = this.after(BUBBLE_VISIBLE_MS, () => this.startFade());
  }

  private startFade(): void {
    if (!this.message() || this.leaving()) return;

    // La postura de duda dura lo que dura la pregunta: al empezar a desvanecerse
    // el texto, el cuerpo vuelve a su sitio. Si no, Milo se queda inclinado
    // mirando a la nada.
    this.state.set('idle');

    this.leaving.set(true);
    this.fadeTimer = this.after(BUBBLE_FADE_MS, () => {
      this.message.set('');
      this.leaving.set(false);
      this.fadeTimer = undefined;
    });
  }

  private cancelFade(): void {
    if (this.fadeTimer === undefined) return;
    clearTimeout(this.fadeTimer);
    this.timers.delete(this.fadeTimer);
    this.fadeTimer = undefined;
  }

  /**
   * `setTimeout` con registro: guarda el id para poder cancelarlo al destruir el
   * servicio y se olvida de él cuando ya se ejecutó, para que el Set no crezca.
   */
  private after(delay: number, action: () => void): ReturnType<typeof setTimeout> {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      action();
    }, delay);

    this.timers.add(timer);
    return timer;
  }

  private dispose(): void {
    this.alive = false;
    // Si el micro estaba abierto, se suelta aquí: nadie más lo va a cerrar.
    this.voice.dispose();
    this.timers.forEach((timer) => clearTimeout(timer));
    this.timers.clear();
    this.fadeTimer = undefined;
  }
}
