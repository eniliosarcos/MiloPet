# Backlog de la fase 6 — conversar sin tropiezos

Estado: **cortada el 2026-12-15**. Hereda lo que la fase 5 dejó medido.

## Por qué esta fase

La fase 5 dejó el instrumento sano (calibración del micrófono), el reintento de las
respuestas y el control de multimedia y sistema (cerrar, reproducir, apagar,
declarar qué apps son reproductores). Lo que queda es la conversación misma: cuando
el altavoz suena, las respuestas se pierden; y mientras Milo trabaja, la burbuja no
cuenta nada.

## Cortes

| Corte | Qué                                                         | Estado                                       |
| ----- | ----------------------------------------------------------- | -------------------------------------------- |
| 6.1   | Respuestas que se oyen con audio sonando                    | **abierto**, sin decisión de cómo arreglarlo |
| 6.2   | Fluidez percibida de la interacción                         | **abierto**, necesita decisiones de producto |
| 6.3   | Conocimiento por aplicación (alias `(app, frase) → acción`) | **en espera de evidencia**                   |

---

## Corte 6.1 — Respuestas que se oyen con audio sonando

**Lo medido (2026-12-15, ventana real):** con un video de Chrome sonando, la pregunta
«Suena Google Chrome. ¿Lo controlo?» recibió tres respuestas `silent` seguidas
(15:57:03–08) y dos `No te oí bien. Inténtalo otra vez.` (16:52:22, 16:52:35). El
micrófono abre con el sonido del altavoz, el VAD lo da por voz y el proveedor
devuelve texto vacío. Es el mismo fallo abierto del 5.2: el umbral de una respuesta
es fijo (0,012) y con el recorte en ×16 el ruido de la habitación ya está en ~0,043.

**Lo que hay que decidir con medida delante:**

- Derivar el umbral de la respuesta del suelo calibrado escalado por la ganancia, o
  buscar otra forma de que el VAD no abra con el propio altavoz.
- No romper el «sí» corto y rápido: la ventana de una respuesta son 150 ms.
- Probar con la ventana real y con audio sonando, que es el caso que falla.

**Cómo se sabe que está bien:** varias respuestas seguidas a una pregunta con media
sonando se oyen sin «No te oí», y un «sí» de 200 ms sigue entrando.

## Corte 6.2 — Fluidez percibida de la interacción

**Lo medido (auditoría del 2026-12-14):**

1. La burbuja queda vacía mientras trabaja: no pinta nada durante el STT ni durante
   `orders.run`/`orders.confirm`; `acting` existe en `MascotState` pero casi no se usa.
2. Sin pasos intermedios: el resultado aparece solo al terminar.
3. Sin corrección ni cancelación en marcha: durante `listening`/`thinking` el segundo
   hotkey se ignora; no hay token de cancelación (salvo el minuto del apagado).
4. STT sin streaming: una sola petición PCM por frase.

**Fuera de alcance por ahora:** wake word, escucha continua y barge-in.

**Antes de abrirlo** hay que decidir cuánto se acerca al modelo de interacción de
agentes que actúan mientras se habla (Skydive) sin tocar el catálogo cerrado.

## Corte 6.3 — Conocimiento por aplicación

Pieza 2 de la configuración por aplicación (anotada el 2026-12-04): una tabla de
alias con ámbito `(app, frase) → acción del catálogo`, del mismo tipo que el léxico;
nunca una regla ejecutable ni un idioma por app. **No se construye hasta que el
registro muestre frases que fallen por la app**: hoy los fallos de vocabulario son
globales y se arreglan en la tabla (D53/D54).

---

## Deudas heredadas

- **Probar con un segundo micrófono** (5.1): la puerta `sameMicrophone` por etiqueta y
  el aviso de micrófono nuevo siguen sin ejercitar con hardware real. Necesita el equipo.

## Decisiones que siguen siendo del usuario

- **Fluidez (6.2):** cuánto se quiere cambiar la interacción y con qué primera
  rebanada se empieza (p. ej., que la burbuja diga «Te escucho…» / «Abriendo…» y usar
  `acting`).
- **Orden:** si se ataca primero la fiabilidad de las respuestas (6.1) o la sensación
  de uso (6.2).
