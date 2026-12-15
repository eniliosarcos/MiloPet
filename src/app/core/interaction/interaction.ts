import { DestroyRef, Injectable, inject, signal } from '@angular/core';

import type { HotkeyRegistration, MascotState, MicCalibration } from '../../../shared/ipc';
import { matchesLabel, parseAnswer } from '../../../shared/grammar';
import type { MicIdentity } from '../../../shared/audio';
import { VOICE, type CaptureResult, type ListenOptions } from '../audio/capture';
import { MIN_THRESHOLD } from '../audio/vad';
import { MILO } from '../milo/milo-bridge';
import type { OrderReport, Option } from '../orders/orders';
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
 * Ocho segundos, y no cuatro: medido en la ventana real, cuatro no daban tiempo a
 * leer «Tengo el juego de Steam Age of Mythology: Retold. ¿Lo abro?» y contestar,
 * así que la pregunta se cerraba sola y el usuario se quedaba con la palabra en la
 * boca. Sigue siendo un tope: si en ocho segundos no salió un «sí», no va a salir,
 * y la escucha se abrió sin que nadie pulsara nada.
 */
const ANSWER_MS = 8000;

/**
 * Cuántas filas se enseñan de una vez (D22).
 *
 * La ventana mide 340 × 340, así que tres filas legibles es el techo real y no
 * una preferencia estética. El resto se pide con «otros».
 */
const LIST_PAGE_SIZE = 3;

/**
 * Tope duro de cada página de la lista (D23).
 *
 * Diez segundos, no los cuatro de un sí o no: leer tres nombres y decidir no
 * cabe ahí, y que la pregunta se cierre sola mientras se lee parece que Milo
 * ignoró al usuario. El reloj se estrena en cada página, también en las que
 * abre un «otros».
 */
const LIST_ANSWER_MS = 10_000;

/** Silencio que cierra una respuesta de una palabra. */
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

/** Repetición de una lista: aquí no vale «¿sí o no?», que no es lo que se pregunta. */
const RETRY_LIST = 'Di un número u «otros».';

/**
 * La misma repetición cuando todo cabe en una página.
 *
 * Ofrecer «otros» sin segunda página es mandar al usuario a decir una palabra que
 * Milo no va a aceptar (medido en la ventana real: pidió «otros», lo dijo, y se
 * rindió con «Lo dejo.»).
 */
const RETRY_LIST_ONE_PAGE = 'Di un número.';

/** «Otros» cuando no hay otra página: se dice la verdad y no se gasta intento. */
const NO_MORE_PAGES = 'No hay más. Di un número.';

/**
 * Cuando no se oyó nada, no se repite la pregunta: se dice la verdad.
 *
 * «¿Sí o no?» reprocha una respuesta equivocada, y aquí no hubo respuesta: el VAD
 * abrió con un clic o una respiración y el proveedor devolvió texto vacío. Medido
 * en la ventana real: `{"outcome":"unrecognized","heard":""}` seguido de un
 * «¿Sí o no?» que el usuario no podía leer como un fallo del micro.
 */
const NO_HEARD_QUESTION = 'No te oí. ¿Sí o no?';

/** Lo mismo para una lista. */
const NO_HEARD_LIST = 'No te oí. Di un número u «otros».';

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
  // Y el umbral no se mide: esos 150 ms de calibración son la propia voz de quien
  // contesta en el acto, así que el suelo sale de su voz y el umbral queda por
  // encima de lo que tenía que oír. Medido dos veces: con el techo general (0.12)
  // se perdió un «otros» con `peak` 0.2627, y con un techo de 0.03 se perdió un
  // «sí» —más corto y más flojo que «el dos», que sí abrió—. Se abre en el mínimo
  // audible y decide la tabla cerrada.
  threshold: MIN_THRESHOLD,
} as const;

/** La misma escucha, con el reloj de una página de la lista (D23). */
const LISTEN_PAGE = { ...ANSWER_LISTEN, maxTotalMs: LIST_ANSWER_MS } as const;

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
  /**
   * Timer que devuelve a `idle` tras un mensaje de error.
   *
   * Se guarda porque tiene que poder cancelarse: si el usuario pulsa el atajo
   * antes de que venza, este temporizador apagaría la escucha nueva (medido en la
   * ventana real: `listening` → `idle` de golpe a los pocos segundos de pulsar).
   */
  private errorTimer: ReturnType<typeof setTimeout> | null = null;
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
  /**
   * La calibración del micrófono, tal como está guardada.
   *
   * Se lee una vez al arrancar y se refresca con el aviso del main: pedir la
   * configuración en cada dictado añadiría un viaje por IPC a algo que ya se sabe.
   */
  private calibration: MicCalibration | undefined;
  /**
   * El micrófono de la escucha en curso, cuando su recorte **no** se aplicó.
   *
   * Se guarda aquí porque la captura lo sabe al abrir el stream y el mensaje hay que
   * darlo después, cuando queda claro que Milo no te oyó: es entonces cuando el dato
   * explica algo. Se limpia al empezar cada interacción.
   */
  private micMiss: MicIdentity | undefined;

  readonly state = signal<MascotState>('idle');
  readonly message = signal('');
  readonly tone = signal<MessageTone>('neutral');
  readonly leaving = signal(false);
  /** Hay una pregunta abierta y el micrófono esperando la respuesta. */
  readonly awaiting = signal(false);
  /**
   * Las filas visibles de la lista, en el orden en que se ofrecen.
   *
   * Es lo que la burbuja pinta y lo que el número dicho elige: si la burbuja y
   * el bucle calcularan la página por su cuenta, un «el dos» abriría una cosa y
   * señalaría otra.
   */
  readonly options = signal<readonly string[]>([]);
  /** Cuántos candidatos quedan detrás, para el «y N más» de la burbuja. */
  readonly more = signal(0);
  /**
   * Lo aprendido en la última interacción, mientras se puede deshacer.
   *
   * Vive poco: la burbuja lo enseña junto al resultado y desaparece con ella. Es
   * la única forma de que el usuario vea lo que Milo guardó **en el momento** en
   * que lo guardó, que es cuando un error todavía tiene arreglo.
   */
  readonly learning = signal<LearnReceipt | null>(null);

  constructor() {
    // La calibración se lee antes de la primera escucha y se refresca cuando se
    // guarda en Ajustes: es la única forma de que calibrar cambie cómo dicta Milo
    // sin reiniciar, y de que no haya un viaje al main por cada pulsación.
    void this.milo.getConfig().then((config) => {
      this.calibration = config.micCalibration;
    });
    this.destroyRef.onDestroy(
      this.milo.onMicCalibrationChanged((calibration) => {
        this.calibration = calibration;
      }),
    );

    this.destroyRef.onDestroy(() => this.dispose());
  }

  /**
   * El único sitio por el que se pide micrófono.
   *
   * Todas las escuchas pasan la calibración actual, incluidas las respuestas y la
   * paginación de la lista: si una sola se saltara el recorte, un «sí» se oiría
   * distinto que la orden que lo provocó.
   */
  private listen(options: ListenOptions = {}): Promise<CaptureResult> {
    return this.voice.listen({
      ...options,
      calibration: this.calibration,
      // La persona tiene que saber que la están oyendo. Medido el 2026-11-16: sin
      // esta señal, repitió la misma orden tres y cuatro veces dentro de una sola
      // escucha, y la transcripción llegó con las repeticiones pegadas.
      //
      // Pero **no durante una respuesta**: ahí la pantalla tiene que seguir
      // mostrando la pregunta, porque es lo que hay que contestar. Medido el
      // 2026-11-19: la burbuja enseñaba la lista y «Te escucho…» encima, así que
      // parecía que la pregunta había vuelto a salir.
      onSpeech: () => {
        if (!this.alive || this.awaiting()) return;

        this.message.set('Te escucho…');
      },
      // La captura ya sabe si el recorte se aplicó; aquí solo se apunta para poder
      // explicar el «no te oí» que viene después.
      onGainMiss: (identity) => {
        this.micMiss = identity;
      },
    });
  }

  /**
   * El mensaje de «no te oí», con el micrófono sin ajustar como explicación cuando
   * la hay.
   *
   * Este es el momento en que el dato sirve: el recorte no se aplicó **y** Milo no
   * entendió. Se dice **siempre** que ocurre, no una vez: la burbuja dura cuatro
   * segundos y el usuario puede no haberla leído, así que callarse después del primer
   * aviso le deja repitiendo una orden que no puede funcionar. Y no puede acusar a la
   * calibración de un fallo ajeno: este mensaje solo existe cuando el ajuste **no** se
   * aplicó, que es un hecho medido en la captura, no una sospecha.
   */
  private notHeardText(fallback: string): string {
    if (!this.micMiss) return fallback;

    return 'No te oí bien. Este micrófono no está calibrado: Ajustes → Micrófono.';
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
    // Y la lista anterior tampoco sigue en pie: su numeración era de otra pregunta.
    this.clearOptions();
    // El micrófono de la escucha anterior no dice nada de esta.
    this.micMiss = undefined;

    // Una interacción nueva manda: se lleva por delante el mensaje anterior
    // aunque estuviera a medio desvanecer. Y también el `idle` que un error
    // anterior tuviera programado: si venciera ahora, apagaría esta escucha.
    this.cancelFade();
    this.cancelErrorTimer();
    this.message.set('');
    this.leaving.set(false);
    this.tone.set('neutral');
    this.state.set('listening');

    let capture: CaptureResult;
    try {
      // Si había una pregunta abierta, este `listen()` suelta su micrófono.
      capture = await this.listen();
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
      //
      // Pero **sí se anota**. Medido el 2026-11-16: la persona repetía convencida
      // de que Milo no la oía, y el registro no tenía ni una línea. «Pulsaste y no
      // hablaste» y «el VAD no abrió aunque hablabas» se ven distintos desde
      // dentro: aquí queda el nivel más alto medido, y con eso se sabe cuál fue.
      //
      // La excepción es la que destapó el registro del 2026-11-18: el ajuste no se
      // aplicó **y** hubo nivel de sobra para abrir (1,8× el umbral) y aun así no
      // abrió. Callarse ahí es indistinguible de un Milo roto, así que se explica.
      // Sigue mudo cuando de verdad no hubo señal: eso es pulsar y callarse.
      const reached = capture.threshold > 0 && capture.loudest >= capture.threshold;
      // Con ajuste aplicado y nivel de sobra, el problema es otro: la voz no aguantó
      // lo que el VAD pide. Se dice igual, porque callarse es indistinguible de un
      // Milo roto — y el consejo («más alto o más cerca») es lo único accionable.
      const said = reached
        ? this.notHeardText(
            'No llegué a oírte: hubo voz, pero no la suficiente. Prueba a hablar un poco más alto o más cerca.',
          )
        : '';
      this.diagnoseSpeech('timeout', said, capture);
      this.busy = false;

      if (!said) {
        this.state.set('idle');
        return;
      }

      this.fail(said);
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
      // `audio` es «no entendí el sonido», y ahí el micrófono sin ajustar es la
      // explicación. Los demás fallos son del proveedor y dicen otra cosa: meter el
      // aviso ahí taparía el problema real. El mensaje se calcula una vez porque
      // avisar tiene efectos —deja la marca del micro— y el registro tiene que
      // guardar lo que de verdad se dijo, no lo que se habría dicho sin el aviso.
      const said =
        result.failure === 'audio' ? this.notHeardText(bubbleMessage(result.failure)) : undefined;
      this.diagnoseSpeech(result.failure, said ?? bubbleMessage(result.failure));
      this.fail(said ?? bubbleMessage(result.failure));
      return;
    }

    // Silencio con algo de energía, o un modelo que no oyó nada: no hay frase.
    // El proveedor ya recorta, pero un texto en blanco no debe abrir la boca.
    let text = result.text.trim();

    // El proveedor devuelve vacío con audio bueno de vez en cuando: medido el
    // 2026-12-04, 7 de 17 intentos en un rato. El audio ya está capturado, así
    // que se reintenta una vez —con la segunda pasada de D39— antes de mandar a
    // la persona a repetir lo que ya dijo.
    if (!text) {
      const second = await this.milo.transcribe({
        pcm: capture.pcm,
        sampleRate: capture.sampleRate,
        retry: true,
      });

      if (!this.alive || round !== this.round) return;

      text = second.ok ? second.text.trim() : '';
      if (text) this.diagnoseRetry(text);
      else this.diagnoseRetry('', second.ok ? 'empty' : 'provider');
    }

    if (!text) {
      // Hubo voz (el caso "pulsaste y no hablaste" salió antes) y el proveedor no
      // devolvió nada ni a la segunda. Callarse aquí es indistinguible de que Milo
      // se haya roto; y sin el registro tampoco se distingue del silencio de
      // verdad: medido el 2026-11-16, dos intentos con el micrófono muteado no
      // dejaron ni una línea.
      //
      // Una sola llamada a `notHeardText`: el registro guarda lo que se dijo, y si
      // se calculara dos veces el aviso se marcaría dos veces.
      const said = this.notHeardText('No te oí bien. Inténtalo otra vez.');
      this.diagnoseSpeech('empty', said, capture);
      this.busy = false;
      this.fail(said);
      return;
    }

    // Ya hay una frase. Se interpreta y se ejecuta; abrir algo tarda
    // milisegundos, así que no pasa por `acting` (decisión 7 del backlog): la
    // burbuja cuenta qué pasó y Milo vuelve a `idle`.
    let report = await this.orders.run(text, undefined, capture);

    if (!this.alive || round !== this.round) return;

    // Segunda pasada (D39): si la frase no se entendió, el audio sigue aquí y se
    // reintenta con más vocabulario. Solo cuesta cuando algo ya falló, y no
    // repite un fallo de ejecución porque `missed` es solo del parser.
    if (report.missed) {
      const second = await this.milo.transcribe({
        pcm: capture.pcm,
        sampleRate: capture.sampleRate,
        retry: true,
        // Lo que ya se oyó, para no reforzar nombres sin relación con la frase.
        heard: text,
      });

      if (!this.alive || round !== this.round) return;

      const retried = second.ok ? second.text.trim() : '';

      if (!second.ok) {
        this.diagnoseRetry('', 'provider');
      } else if (retried.length === 0) {
        this.diagnoseRetry('', 'empty');
      } else if (retried === text) {
        // El mismo audio da el mismo texto: no hay nada nuevo que juzgar, y
        // reevaluarlo sería pagar dos veces por la misma respuesta.
        this.diagnoseRetry(retried, 'same');
      } else {
        this.diagnoseRetry(retried);
        report = await this.orders.run(retried, text, capture);
      }

      if (!this.alive || round !== this.round) return;
    }

    this.busy = false;

    // Varios parecidos: la lista manda sobre la pregunta de sí o no (D22).
    if (report.state === 'asking' && report.options?.length) {
      await this.choose(report.message, report.options, round);
      return;
    }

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
  private async ask(question: string, confirm: Option, round: number): Promise<void> {
    this.busy = true;
    this.awaiting.set(true);
    this.tone.set('neutral');
    this.message.set(question);
    this.state.set('asking');

    // Qué decir si hay que repetir: no es lo mismo no haberte entendido que no
    // haberte oído, y el usuario merece saber cuál de las dos pasó.
    let fallbackMessage = RETRY_QUESTION;
    // Dos respuestas que no son sí / no / cancela, y se abandona. El silencio no
    // gasta intento: no es una respuesta equivocada, es no haber oído nada —y con
    // un micro amplificado el ruido de la habitación abre el VAD y el proveedor
    // devuelve vacío—. Medido el 2026-11-19: cinco de nueve respuestas fueron
    // `silent` y cada una se comía un intento, así que había que repetir el número.
    let wrong = 0;
    let noHeard = 0;

    while (wrong < ANSWER_ATTEMPTS && noHeard <= ANSWER_ATTEMPTS) {
      // Si la vuelta anterior quedó «pensando», la cara vuelve a la pregunta antes
      // de abrir el micrófono.
      this.state.set('asking');

      if (wrong > 0 || noHeard > 0) this.message.set(fallbackMessage);

      let capture: CaptureResult;
      try {
        capture = await this.listen(ANSWER_LISTEN);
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
        // Se deja constancia: sin esta línea, una pregunta que se cierra sola es
        // indistinguible de una que nunca se hizo.
        this.diagnoseAnswer('', 'timeout', capture.peak, capture.gain);
        this.endQuestion();
        this.startFade();
        return;
      }

      // Se oyó una respuesta: el personaje deja de preguntar y piensa mientras el
      // proveedor la transcribe.
      this.state.set('thinking');

      // Una respuesta no lleva el vocabulario de los nombres: es una tabla
      // cerrada (sí / no / cancela) y el refuerzo solo puede sesgar el
      // decodificador hacia otro sitio (D41).
      const result = await this.milo.transcribe({
        pcm: capture.pcm,
        sampleRate: capture.sampleRate,
        answer: true,
      });

      if (!this.alive || round !== this.round) return;

      if (!result.ok) {
        // El fallo del proveedor no es una respuesta: se cuenta, porque callarse
        // con el micro abierto parece que Milo se rompió (D15).
        this.endQuestion();
        this.diagnoseSpeech(result.failure, bubbleMessage(result.failure));
        this.fail(bubbleMessage(result.failure));
        return;
      }

      // Texto vacío es «no te oí», no «no te entendí»: el VAD abrió con un clic o
      // una respiración y el proveedor no encontró palabra. Se repite la escucha
      // diciendo la verdad, en vez de reprochar una respuesta que no existió — y
      // sin gastar intento, porque la persona no contestó nada mal.
      if (result.text.trim().length === 0) {
        this.diagnoseAnswer('', 'silent', capture.peak, capture.gain);
        fallbackMessage = NO_HEARD_QUESTION;
        noHeard += 1;
        continue;
      }

      const answer = parseAnswer(result.text);

      if (answer?.kind === 'yes') {
        // El cerrojo del atajo sigue echado hasta que la acción termina: entre
        // el sí y el resultado no hay nada que una pulsación nueva mejore.
        this.awaiting.set(false);
        // La pregunta ya está contestada: fuera de la pantalla antes de ejecutar.
        this.message.set('');
        this.state.set('acting');
        const report = await this.orders.confirm(confirm, result.text.trim());
        if (!this.alive || round !== this.round) return;
        this.busy = false;
        this.show(report);
        return;
      }

      if (answer?.kind === 'no' || answer?.kind === 'cancel') {
        // Un «no» a un reproductor sin decidir lo bloquea; «cancela» no guarda
        // nada (5.3). Lo decide `Orders`, que sabe qué preguntaba esta pregunta.
        const blocked = answer.kind === 'no' && confirm.mediaApp !== undefined;
        await this.orders.dismiss(confirm, answer.kind);
        this.diagnoseDismissed(result.text.trim());
        this.endQuestion();
        this.settle(
          answer.kind === 'no'
            ? blocked
              ? 'Vale. No lo controlaré. Puedes activarlo en Ajustes.'
              : 'Vale, lo dejo.'
            : 'Cancelado.',
        );
        return;
      }

      // Ninguna de las tres palabras: eso sí es una respuesta que no sirve, y se
      // cuenta.
      this.diagnoseAnswer(result.text);
      wrong += 1;
    }

    // Dos respuestas que no se entienden. Se dice: aquí sí hubo voz, y callarse
    // después de oír algo es indistinguible de un fallo (D15).
    this.endQuestion();
    this.settle('Lo dejo.');
  }

  /**
   * La lista de candidatos: página, número y «otros» (D22–D24).
   *
   * Una página manda sobre otra cosa: el número dicho se refiere a lo que se
   * está viendo, no a la lista entera. Por eso la página vive aquí y no en
   * `Orders`: quien dibuja las filas y quien las cuenta tienen que ser el mismo,
   * o «el dos» abre lo que no señala.
   *
   * El reloj se estrena en cada página (D23). Un «otros» no es un fallo, así que
   * no gasta intento; lo que no gasta tampoco es paciencia: cada página tiene
   * sus diez segundos y el silencio cierra la pregunta como en un sí o no.
   */
  private async choose(question: string, all: readonly Option[], round: number): Promise<void> {
    this.busy = true;
    this.awaiting.set(true);
    this.tone.set('neutral');
    this.state.set('asking');

    const pages = Math.ceil(all.length / LIST_PAGE_SIZE);
    let page = 0;
    // Respuestas que no sirven, y veces que no se oyó nada. El silencio no gasta
    // intento por la misma razón que en el sí o no: no es una respuesta mala.
    let misses = 0;
    let noHeard = 0;
    /** Qué decir al repetir: no es lo mismo no oírte que no entenderte. */
    let retryMessage: string;

    this.paintPage(question, all, page);

    while (misses < ANSWER_ATTEMPTS && noHeard <= ANSWER_ATTEMPTS) {
      // Cada vuelta vuelve a preguntar: si la anterior quedó «pensando», la
      // cara tiene que volver a la pregunta antes de abrir el micrófono.
      this.state.set('asking');

      let capture: CaptureResult;
      try {
        capture = await this.listen(LISTEN_PAGE);
      } catch (error) {
        if (!this.alive || round !== this.round) return;
        this.endQuestion();
        this.fail(error instanceof Error ? error.message : 'No pude escucharte.');
        return;
      }

      if (!this.alive || round !== this.round) return;

      // Ni una palabra en el tope: se abandona en silencio, igual que con una
      // pregunta de sí o no. Culpar al usuario de no elegir sería peor.
      if (!capture.heardSpeech) {
        this.diagnoseAnswer('', 'timeout', capture.peak, capture.gain);
        this.endQuestion();
        this.startFade();
        return;
      }

      // Ya hay una respuesta que transcribir: el personaje deja de preguntar y se
      // pone a pensar. Sin esto la pregunta se queda quieta durante el proveedor y
      // parece colgada (visto el 2026-12-04 al contestar «el 2»).
      this.state.set('thinking');

      // Una respuesta no lleva el vocabulario de los nombres: es una tabla
      // cerrada (sí / no / cancela) y el refuerzo solo puede sesgar el
      // decodificador hacia otro sitio (D41).
      const result = await this.milo.transcribe({
        pcm: capture.pcm,
        sampleRate: capture.sampleRate,
        answer: true,
      });

      if (!this.alive || round !== this.round) return;

      if (!result.ok) {
        this.endQuestion();
        this.diagnoseSpeech(result.failure, bubbleMessage(result.failure));
        this.fail(bubbleMessage(result.failure));
        return;
      }

      // Texto vacío es «no te oí»: misma distinción que en la pregunta de sí o no,
      // y tampoco gasta intento. Medido el 2026-11-19: cada `silent` se comía uno
      // de los dos, así que había que repetir el número por culpa del ruido.
      if (result.text.trim().length === 0) {
        this.diagnoseAnswer('', 'silent', capture.peak, capture.gain);
        retryMessage = NO_HEARD_LIST;
        noHeard += 1;
        this.message.set(retryMessage);
        continue;
      }

      const visible = this.pageOf(all, page);
      const answer = parseAnswer(result.text);

      // Nombrar la fila también vale: ahora que la etiqueta dice el programa,
      // «Spotify» es tan natural como «el 2». Y si el nombre encaja en dos filas,
      // no se elige por parecido: se repregunta.
      const named = answer === null ? this.optionNamed(visible, result.text) : undefined;
      const chosen = answer?.kind === 'pick' ? visible[answer.position - 1] : named;

      if (chosen) {
        // Se cierra el cerrojo antes de ejecutar: entre el número y el
        // resultado no hay nada que una pulsación nueva mejore.
        this.awaiting.set(false);
        // La pregunta ya está contestada: se quita de la pantalla antes de
        // ejecutar. Dejarla ahí mientras corre la acción parecía que Milo no
        // había oído el número (visto el 2026-12-04).
        this.clearOptions();
        this.message.set('');
        this.state.set('acting');
        const done = await this.orders.confirm(chosen, result.text.trim());
        if (!this.alive || round !== this.round) return;
        this.busy = false;
        this.show(done);
        return;
      }

      if (answer?.kind === 'pick') {
        // Fuera de rango: se dice qué números hay y no se abre nada (D24). Las
        // filas siguen a la vista para poder contestar sin repetir la orden.
        misses += 1;
        this.message.set(numbersMessage(visible.length));
        continue;
      }

      if (answer?.kind === 'more') {
        if (pages > 1) {
          // Se vuelve a la primera página después de la última: un «otros» de más
          // no puede dejar al usuario en un callejón sin salida.
          page = (page + 1) % pages;
          this.paintPage(question, all, page);
        } else {
          // No hay otra página. Se dice y no se gasta intento: Milo acaba de pedir
          // «otros» al repetir, así que contar esto como un fallo del usuario
          // sería culparlo de seguir una instrucción que él mismo recibió.
          this.message.set(NO_MORE_PAGES);
        }
        continue;
      }

      if (answer?.kind === 'no' || answer?.kind === 'cancel') {
        this.diagnoseDismissed(result.text.trim());
        this.endQuestion();
        this.settle(answer.kind === 'no' ? 'Vale, lo dejo.' : 'Cancelado.');
        return;
      }

      misses += 1;
      // Una respuesta que no es número, «otros» ni «no» también se registra: es la
      // misma ceguera que en la pregunta de sí o no.
      this.diagnoseAnswer(result.text);
      retryMessage = pages > 1 ? RETRY_LIST : RETRY_LIST_ONE_PAGE;
      if (misses < ANSWER_ATTEMPTS) this.message.set(retryMessage);
    }

    this.endQuestion();
    this.settle('Lo dejo.');
  }

  /** Pinta la página pedida: el texto de la pregunta, sus filas y las que quedan. */
  private paintPage(question: string, all: readonly Option[], page: number): void {
    const visible = this.pageOf(all, page);

    this.message.set(question);
    this.options.set(visible.map((option) => option.label));
    this.more.set(Math.max(0, all.length - (page + 1) * LIST_PAGE_SIZE));
  }

  private pageOf(all: readonly Option[], page: number): readonly Option[] {
    return all.slice(page * LIST_PAGE_SIZE, (page + 1) * LIST_PAGE_SIZE);
  }

  private clearOptions(): void {
    this.options.set([]);
    this.more.set(0);
  }

  /**
   * La fila que nombra la frase, si es exactamente una.
   *
   * Dos coincidencias no se resuelven eligiendo: el número sigue estando para eso.
   * Se compara con la misma tolerancia que el resto de nombres del proyecto.
   */
  private optionNamed(options: readonly Option[], heard: string): Option | undefined {
    const hits = options.filter((option) => matchesLabel(heard, option.label));

    return hits.length === 1 ? hits[0] : undefined;
  }

  /** Pinta el resultado de una acción ya ejecutada. */
  private show(report: OrderReport): void {
    // Una lista que ya se resolvió no puede seguir en pantalla: sus números
    // apuntarían a algo que ya no está esperando nada.
    this.clearOptions();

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
    // Lo que se ofrecía era de esta pregunta; cerrada, ya no es contestable.
    this.clearOptions();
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

  /**
   * Deja constancia de un fallo de voz.
   *
   * Una burbuja que se apaga en silencio no deja rastro: sin esta línea, «no me
   * oyó» y «se rompió» son indistinguibles cuando lo revisas al día siguiente.
   */
  private diagnoseSpeech(failure: string, message: string, capture?: CaptureResult): void {
    void this.milo
      .diagnose({
        at: new Date().toISOString(),
        event: 'speech',
        outcome: 'error',
        heard: '',
        failure,
        message,
        peak: capture?.peak,
        gain: capture?.gain,
        floor: capture?.floor,
        threshold: capture?.threshold,
        loudest: capture?.loudest,
        onsetHeldMs: capture?.onsetHeldMs,
        startLevels: capture?.startLevels,
        normalization: capture?.normalization,
        durationMs: capture?.durationMs,
        closeReason: capture?.closeReason ?? undefined,
      })
      .catch(() => undefined);
  }

  /** Muestra un error y vuelve a `idle` solo. */
  private fail(message: string): void {
    this.tone.set('error');
    this.message.set(message);
    this.state.set('error');

    // Se cancela el anterior: si dos errores se solapan, el primero no puede
    // apagar el estado del segundo.
    this.cancelErrorTimer();
    this.errorTimer = this.after(ERROR_MS, () => {
      this.errorTimer = null;
      // Un error viejo no puede pisar una interacción nueva: si ya se está
      // escuchando o pensando, el `idle` de este temporizador llega tarde.
      if (this.state() === 'error') this.state.set('idle');

      // Sin esto la burbuja se queda en pantalla para siempre. Los mensajes
      // normales se apartan al volver a `idle`; los de error, también.
      this.scheduleDismiss();
    });
  }

  /** Cancela la vuelta a `idle` de un error anterior, si seguía en el aire. */
  private cancelErrorTimer(): void {
    if (this.errorTimer === null) return;

    clearTimeout(this.errorTimer);
    this.errorTimer = null;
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
   * Deja constancia de la segunda pasada del STT (D39).
   *
   * Sin esta línea, un dictado que falla deja una sola huella y no se sabe si el
   * reintento devolvió lo mismo, vino vacío o se cayó. Es exactamente el agujero
   * que tuvimos con las respuestas.
   */
  private diagnoseRetry(heard: string, failure?: string): void {
    void this.milo
      .diagnose({
        at: new Date().toISOString(),
        event: 'retry',
        outcome: failure === undefined ? 'done' : 'unrecognized',
        heard,
        failure,
      })
      .catch(() => undefined);
  }

  /**
   * Deja constancia de una respuesta que no se entendió.
   *
   * Es el caso más opaco de todos: hubo voz, no era sí / no / cancela, y el bucle
   * se rinde con «Lo dejo.» sin dejar rastro. Sin esta línea, «le dije que sí y no
   * entendió» no tiene respuesta posible (log real del 2026-11-01 20:05).
   */
  private diagnoseAnswer(heard: string, failure?: string, peak?: number, gain?: number): void {
    void this.milo
      .diagnose({
        at: new Date().toISOString(),
        event: 'answer',
        outcome: 'unrecognized',
        heard,
        failure,
        peak,
        gain,
      })
      .catch(() => undefined);
  }

  /**
   * Deja constancia de una respuesta que se entendió y dejó la pregunta sin
   * ejecutar: «no» o «cancela».
   *
   * Sin esta línea, el único camino de los tres que funciona deja el archivo
   * mudo: buscado el 2026-11-19 en un registro de 76 respuestas, ni un solo «no»
   * aparecía, y era imposible distinguir «lo dije y Milo obedeció» de «nunca se
   * oyó». `dismissed` no es un fallo, así que en la app instalada no engorda el
   * archivo; en desarrollo se guarda todo.
   */
  private diagnoseDismissed(heard: string): void {
    void this.milo
      .diagnose({
        at: new Date().toISOString(),
        event: 'answer',
        outcome: 'dismissed',
        heard,
      })
      .catch(() => undefined);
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

/**
 * Qué números se pueden decir en esta página.
 *
 * Se enumeran en lugar de decir «del uno al nueve» para que la respuesta se
 * pueda dar sin recordar cuántas filas había: la lista está en pantalla, pero el
 * usuario está hablando, no mirando.
 */
function numbersMessage(count: number): string {
  const words = ['uno', 'dos', 'tres'];

  if (count === 1) return 'Solo hay uno. Di «el uno».';

  const options = words.slice(0, count).map((word) => `«el ${word}»`);
  return `Solo hay ${count}. Di ${options.join(' o ')}.`;
}
