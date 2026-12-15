# Recorrido del código — MiloPet

Este documento se lee **en orden**, como se lee una novela corta. No es una
referencia para consultar: es el recorrido de lo que pasa desde que abres la app
hasta que presionas el atajo y Milo reacciona.

Si solo tienes 10 minutos, lee la sección 0 y la 9. Con eso entiendes el 80 %.

---

## 0. La idea que resuelve todo lo demás

MiloPet son **dos mundos** separados por una **frontera**:

```
┌─────────────────────────────┐        ┌──────────────────────────────┐
│  RENDERER (Angular, Chrome) │        │  MAIN (Electron, Node)       │
│                             │        │                              │
│  Dibuja. Decide qué se ve.   │        │  Atajo global. Ventana.      │
│  NO puede tocar el sistema. │        │  Archivos. API keys.         │
└──────────────┬──────────────┘        └──────────────┬───────────────┘
               │                                      │
               └──────────► preload.ts ◄──────────────┘
                        (la frontera: lista blanca)
```

- **Renderer** = la app de Angular. Corre dentro de una ventana de Chromium. Es
  el mundo "web": HTML, CSS, TypeScript. No tiene permisos.
- **Main** = el proceso de Electron. Es Node con superpoderes: registrar atajos
  del sistema, crear ventanas, leer archivos, llamar APIs con claves.
- **Preload** = el único puente entre los dos. No es un adorno: es la aduana.

¿Por qué separar? Porque un asistente que escucha el micrófono y ejecuta
acciones es un objetivo interesante para cualquiera que logre inyectar código en
su interfaz. Si el renderer tuviera Node, un solo `innerHTML` mal puesto
significaría ejecutar comandos en tu máquina. Con la separación, lo máximo que
puede hacer un atacante es llamar a los métodos de la lista blanca.

Esa es la decisión que explica casi todo el código que viene después.

---

## 1. El lienzo: `src/index.html` y `src/styles.scss`

`index.html` es el archivo que Electron carga. Tiene tres cosas que importan:

1. `<app-root></app-root>` — el hueco vacío donde Angular monta la app.
2. La etiqueta **CSP** (`Content-Security-Policy`) — la lista de qué puede
   cargar la página. Todo es local (`'self' file:`). No hay CDNs, no hay
   scripts remotos, no hay `eval`.
3. El comentario sobre `baseHref`. El `<base href="/">` de aquí funciona en
   desarrollo, pero en producción `angular.json` lo reescribe a `"./"`.

`styles.scss` es el estilo global. Lo único no obvio: `background: transparent`.
La ventana de Electron es transparente, así que si aquí pusiéramos un color, se
vería un rectángulo sólido alrededor del personaje.

---

## 2. Arranque de Angular: `src/main.ts` y `src/app/app.config.ts`

```ts
const isSettings = new URLSearchParams(location.search).has('settings');
bootstrapApplication(isSettings ? Settings : App, appConfig);
```

Dos ventanas, una build. La mascota y los ajustes son componentes raíz distintos
y se eligen por la query: así la ventana de ajustes no instancia la máquina de
estados, no se suscribe al atajo global y no abre el micrófono.

El detalle que cuesta un rato si no se sabe: `bootstrapApplication` engancha el
componente al elemento del DOM que coincide con su **selector**, y `index.html`
solo trae `<app-root>`. Si la ventana es la de ajustes, `main.ts` crea el host
(`<app-settings>`) antes de arrancar. Sin él, Angular arranca, no dibuja nada y
no lanza ningún error.

No hay `AppModule` porque Angular moderno trabaja con componentes independientes
(_standalone_). Cada componente declara sus propias importaciones.

`app.config.ts` solo registra `provideBrowserGlobalErrorListeners()`: los errores
no capturados se reportan en vez de desaparecer en silencio. Cuando añadamos
router o HTTP, se registran aquí.

---

## 3. El director de orquesta: `src/app/app.ts`

Ya no es el archivo más importante del renderer: el bucle se mudó a
`src/app/core/interaction/interaction.ts` en cuanto dejó de ser una cadena de
`setTimeout` y pasó a depender del micrófono. `app.ts` es **la ventana**, y hace
cuatro cosas:

1. Escucha el atajo y se lo pasa al bucle.
2. Le dice al proceso main si la ventana debe aceptar clics.
3. Arrastra la ventana por IPC (ver la sección 8).
4. Abre los ajustes con el clic derecho sobre el personaje.

### Los cinco conceptos de Angular que usa

| Concepto                         | Qué hace aquí                                                           | Por qué                                                                                 |
| -------------------------------- | ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `signal()`                       | Guarda `state`, `message` y `tone`, que viven en el servicio del bucle. | Cambiar un signal avisa a la vista automáticamente. No hay `subscribe` ni `async pipe`. |
| `effect()`                       | Cada vez que cambia `state()`, llama a `milo.setState()`.               | Sincroniza el renderer con el proceso main sin código repetido.                         |
| `inject(MILO)`                   | Obtiene el puente a Electron.                                           | Inyección de dependencias: en tests se reemplaza por un falso.                          |
| `DestroyRef`                     | Cancela listeners y timers al destruir el componente.                   | Sin esto quedan timers vivos apuntando a una instancia muerta.                          |
| `ChangeDetectionStrategy.OnPush` | La vista solo se revisa cuando cambian sus signals.                     | Rendimiento: no recorremos el árbol en cada evento.                                     |

### La máquina de estados

```
idle ──(atajo)──► listening ──► thinking ──► idle
                     │              │
                     │              └──► asking ──(sí / elegir)──► acting ──► idle
                     │                        └──(no, cancela o 8 s)──► idle
                     └──(silencio)──► idle

error ──► 4,2 s ──► idle   (micrófono, atajo ocupado o fallo del proveedor)
```

`Interaction.start()` en `core/interaction/interaction.ts` es el único lugar que
la mueve. El flag `busy` evita que una segunda pulsación interrumpa una
interacción en curso, con una excepción deliberada: la señal `awaiting` deja que
el atajo funcione durante una pregunta, porque una orden nueva mata la pregunta
en vez de quedarse sorda. Y cada entrada de `start()` abre una `round` nueva: todo
`await` comprueba que su ronda sigue viva antes de tocar el estado, así que una
respuesta lenta no puede resucitar una interacción que el usuario ya abandonó.

El reparto entre real y simulado, que es lo que hay que tener claro:

- **`listening` ya es real.** Abre el micrófono, mide el ruido de fondo y espera
  a que el VAD decida. No dura 1,5 s: dura lo que dures hablando. Si no dices
  nada, a los 6 s vuelve a `idle` sin mensaje.
- **`thinking` ya es real.** Dura lo que tarde Deepgram en transcribir. No hay LLM
  detrás: lo que sigue es la gramática, y eso es instantáneo y local.
- **`acting` cubre una confirmación.** Abrir una web o un programa tarda
  milisegundos y no pasa por él, pero un «sí» o una elección de lista sí: la
  pregunta se retira y el personaje anima mientras la acción termina (decisión 8
  de `ARQUITECTURA.md`).
- **`asking` es una espera, no un fallo.** Milo hizo una pregunta con una acción
  detrás y tiene el micrófono abierto para oír la respuesta.

No queda ninguna marca `SIMULADO` en `src/`: el oído y las manos son reales. Lo
que no existe es el cerebro conversacional —no hay LLM— ni la voz de salida.

### De una frase a algo que pasó: `core/orders/`

`Orders.run(heard, verbFrom?)` es el pegamento de tres piezas que se prueban solas:

1. **`shared/grammar.ts`** convierte la frase en verbo + objeto. Normaliza
   (minúsculas, sin acentos, sin "milo"/"oye"/"por favor"), se queda con la
   **primera frase** —repetir la orden dentro de la misma escucha llega como dos
   frases pegadas (D46)—, busca el verbo —con una edición de tolerancia, porque con
   seseo el dictado escribe "sierra" por "cierra"— y resuelve el objeto contra la
   semilla más lo aprendido. `verbFrom` es el dictado de la pasada anterior: si el
   reintento llega sin verbo, se usa el de la primera (D48).
2. **`shared/actions.ts`** valida el resultado. No arregla nada: una URL sin
   esquema o un `.bat` no se convierten en acción.
3. **`milo.execute(action)`** cruza al main, donde `electron/executor.ts` abre la
   web, lanza el programa, mueve la ventana, cierra ventanas o pestañas, controla
   medios o programa/cancela el apagado.

Cuando la gramática no llega a una acción, el objeto devuelto no es un error sino
un motivo (`unknown-target`, `missing-target`, `unsupported-verb`,
`unknown-verb`) y `orders.ts` decide qué decir. Ahí empieza la búsqueda: junta lo
aprendido y lo instalado, y **un solo candidato** se pregunta con sí/no, **dos o
más** se ofrecen como lista con páginas (D22–D25c). Elegir de una lista **no
enseña** el nombre: la palabra que se buscó era ambigua por definición, y guardarla
convertiría una pregunta en un dato que mañana abre lo equivocado (D45). El «sí» de
una sola pista sí aprende, y el main avisa al renderer para que el alias sirva en la
frase siguiente. Si nada encaja, el fallo lleva el eco de lo oído, que es el único
diagnóstico que le queda al usuario cuando el dictado falla.

### La respuesta: pregunta → micrófono corto → tabla cerrada

`Interaction.ask()` es el único sitio donde el micrófono se abre **sin** que
pulses el atajo. Lo que lo hace aceptable son los límites, y ninguno es
negociable:

| Límite              | Valor                   | Por qué                                                  |
| ------------------- | ----------------------- | -------------------------------------------------------- |
| Tope total          | 8 s (`ANSWER_MS`)       | Nadie pidió esta escucha: no puede alargarse más.        |
| Silencio que cierra | 600 ms                  | No hay frase que dictar.                                 |
| Calibración         | 150 ms y un frame       | Con 300 ms se comía un "sí" dicho enseguida.             |
| Umbral              | fijo en 0,012           | Los 150 ms de calibración son la propia voz que contesta |
| Respuestas válidas  | `sí` / `no` / `cancela` | Por la primera palabra; "vale" no confirma nada.         |
| Intentos            | 2                       | El reintento pregunta "¿Sí o no?" y después "Lo dejo."   |

El umbral de una respuesta **no se deriva del suelo**: quien contesta en el acto
habla durante la calibración, así que el suelo medido es su propia voz y el umbral
quedaba por encima de lo que tenía que oír. Se abre en el mínimo audible y decide la
tabla cerrada (D44).

Límite abierto (corte 6.1): con audio del altavoz, el micrófono puede abrir con el
ruido y el proveedor devolver texto vacío. El umbral fijo de 0,012 no distingue ese
ruido de una respuesta; derivarlo del suelo o aislar el altavoz está aún por decidir.

El tope es **total**, no de la espera: quien empieza a hablar a los 7,9 s se queda
sin terminar, y eso es correcto, porque nadie pidió esa escucha. La acción no se
recalcula al contestar: se guardó con la pregunta, y el léxico puede haber
cambiado entre una cosa y otra.

La lista se contesta parecido, con dos diferencias: cada página tiene **10 s**
(leer tres nombres no cabe en ocho) y se acepta un número, «otros» o «no»/«cancela».
«Otros» sin segunda página no es un fallo del usuario: se dice «No hay más. Di un
número.» y no gasta intento (D42).

### El oído: `src/app/core/audio/` y `electron/stt/`

Del micrófono al texto hay cuatro paradas, y cada una vive donde puede probarse:

| Parada               | Dónde    | Qué hace                                                                     |
| -------------------- | -------- | ---------------------------------------------------------------------------- |
| `vad.ts`             | renderer | Máquina de tiempos: entra un nivel RMS, sale `open`/`close`.                 |
| `capture.ts`         | renderer | `getUserMedia`, analizador para el VAD y PCM de la frase.                    |
| `ipc.ts`             | contrato | `transcribe({ pcm, sampleRate, answer?, retry?, heard? })` → `{ ok, text }`. |
| `stt/transcriber.ts` | main     | WAV y `fetch` a Deepgram en el cuerpo. La clave no sale de aquí.             |

`vad.ts` no sabe que existe un micrófono, así que se prueba con números en CI
(`vad.spec.ts`), donde no hay dispositivo. `capture.ts` no decide nada: mide el
RMS cada 50 ms y se lo pasa al VAD. El WAV se construye en el main
(`src/shared/audio.ts`), no en el renderer: el renderer manda muestras y el main
decide el contenedor.

**Deepgram** es el servicio que convierte audio en texto. El micrófono es local, el
modelo (Nova) corre en sus servidores, y por eso se paga por minuto de audio y
hace falta una clave. La alternativa sería un modelo local: gratis y sin cuenta,
pero hay que descargarlo y tarda segundos por frase. El proveedor está detrás de
`Transcriber` para que cambiar de idea sea un archivo.

El audio se recoge con un `ScriptProcessorNode` conectado a una ganancia a cero.
Está obsoleto, pero sigue vivo y no obliga a servir un `AudioWorklet` aparte ni a
tocar el CSP. Si algún día desaparece, el sustituto es un worklet como archivo
estático, no como `blob:`.

Del `MediaStreamAudioSourceNode` cuelga **un `GainNode`**, y de ese `GainNode` cuelgan
las dos ramas: el analizador del VAD y el procesador que alimenta al STT. La ganancia
va en el grafo y no multiplicada en JavaScript porque el analizador entrega bytes de
8 bits: con un micro flojo, la señal cruda son décimas de cuenta y lo que se mediría
es el suelo del cuantizador, no la habitación (medido el 2026-11-18: 0,0054 en el VAD
contra 0,0007 en el medidor de Ajustes, la misma sala). El `autoGainControl` de
Chromium va **apagado** (D51): movía el nivel por su cuenta mientras nuestro recorte
también lo movía.

Antes de mandar la frase se **normaliza**: se mide su percentil 90 y se lleva al nivel
objetivo dentro de una banda ×0,5–×4, recortada además por el pico para no empujarla
al tramo no lineal del limitador. La ganancia de la calibración es una perilla por
sesión; la voz cambia de una frase a otra, y sin esto un dictado dicho de lejos vuelve
vacío. El factor queda en el registro como `normalization`.

El umbral de una **orden** no es fijo: los primeros 300 ms miden el ruido de fondo
(percentil 25, no mediana: quien habla en el acto mete su voz en la calibración y la
mediana subiría el umbral por encima de su propia voz, D38) y el umbral sale de ahí,
acotado entre 0,012 y 0,12. En una habitación en silencio el suelo mide ≈0,0055, así
que el umbral queda en 0,0165. El de una **respuesta** es distinto a propósito: va
fijo en el mínimo audible, porque su calibración es la voz de quien contesta (D44).

Y el VAD **no es opcional**: `globalShortcut` no avisa cuando sueltas la tecla,
así que el silencio es el único botón de parar que existe (decisión 5).

El idioma que se le pide a Deepgram depende de qué se dicta (D47, D48): la primera
pasada de una orden va en `es` —es la que acierta el verbo— y el reintento en
`multi`, que es el que escribe bien un título inglés. Con `multi` en las dos
pasadas, «Abre» llegó como «Average», «Aubrey» u «Open» en la mitad de las frases.
Las respuestas van siempre en `es`. Y las órdenes llevan `keywords` con los nombres
del léxico: sin ellas, un título inglés se transcribe con fonética española
(«need for speed» → «y for espimos guantes»).

### La clave y la ventana de ajustes

Milo no lleva ninguna clave dentro. La pone cada usuario en `features/settings/`,
que es un componente raíz distinto: `src/main.ts` mira la query y arranca `App` o
`Settings`. Esa es la razón de que la ventana de ajustes no abra el micrófono ni
se suscriba al atajo: no instancia la mascota.

Esa misma ventana tiene cinco pestañas:

- **Voz**: la clave de Deepgram y su estado.
- **Micrófono**: la prueba en vivo, la ganancia y la calibración guardada con el
  dispositivo que la midió.
- **Lo que entiende**: la lista de lo aprendido con su «Quitar», los diez destinos
  de fábrica y el alta de un alias nuevo.
- **Dónde guarda**: la carpeta de Milo y su «Cambiar ubicación».
- **Reproductores**: una casilla por app; marcada significa que Milo puede
  controlarla y desmarcada que está bloqueada.

Los dos selectores —programa y carpeta— son diálogos nativos del main
(`pickApp`, `pickFolder`) y devuelven una ruta o `null`: el renderer nunca toca el
disco, y por eso un script de verificación no puede pulsarlos (llama al canal que
usa el botón).

El recorrido de la clave, de la ventana al disco:

1. El usuario pega la clave y pulsa Guardar.
2. `setSttKey` la manda al main; el renderer no la vuelve a ver.
3. El main la valida con `GET /v1/auth/token` antes de guardarla.
4. `secrets.ts` la cifra con `safeStorage` en `secrets/deepgram.bin`, dentro de la carpeta de Milo.
5. `getSttStatus` solo responde `{ configured: true, provider: 'deepgram' }`.

Si el sistema no puede cifrar, no se guarda nada. Y si el archivo se cifró con
otro perfil de usuario, se lee como "no hay clave", que es lo único accionable.

### El truco del click-through

La ventana no debe robar clics. Pero el personaje sí debe reaccionar al ratón.

```ts
document.elementFromPoint(x, y)?.closest('[data-interactive]');
```

En cada `mousemove`, Angular pregunta: "¿qué elemento hay debajo del cursor?".
Si está dentro de una zona `[data-interactive]`, avisa al proceso main para que
acepte clics. Si no, los deja pasar. Y solo cruza IPC cuando el valor **cambia**,
porque `mousemove` dispara decenas de eventos por segundo.

Hoy esas zonas son dos: `.hotspot` (el personaje) y `.bubble-wrap` (para que
funcione la (x)). La segunda existe solo mientras hay un mensaje en pantalla.

Ese mismo `mousemove` es el que permite arrastrar: la ventana tiene que ser
interactiva **antes** de que pulses el botón, porque mientras es click-through el
sistema manda el clic al programa de detrás. El arrastre ya no lo resuelve el
sistema operativo: `app-region: drag` ignoraba todos los eventos de puntero y
obligaba a dejar una franja muerta, así que ahora lo mueve el proceso main por
IPC (ver `electron/window.ts`, más abajo).

Esos mismos eventos son los que alimentan los ojos de Milo (sección 5): mientras
el cursor está dentro de la ventana, la mirada lo sigue. Fuera de ella el
renderer no ve nada, y por eso el seguimiento se corta.

---

## 4. El escenario: `src/app/app.html` y `src/app/app.scss`

Tres capas, en orden:

1. `.stage__bubble` — arriba, la burbuja. Solo existe si `message()` tiene texto.
2. `.hotspot` — un círculo invisible sobre la barriga. La zona cliqueable del
   personaje y también la superficie de arrastre (la burbuja trae la suya, para
   la (x)).
3. `app-mascot` — el personaje, abajo.

El hotspot es la caja que pinta `cursor: grab`, así que lo que promete y lo que
arrastra son exactamente lo mismo. Vive en la barriga y no en el cuerpo entero:
si llegara a la frente, la ventana dejaría de ser click-through sobre la cara y
un clic ahí no llegaría a la aplicación de detrás. Sus `mousemove` son, además,
los que alimentan la mirada.

Para verlo sin adivinar: `npm run dev:zones` (o `?zones=1` en la URL del dev
server). Pinta el hotspot en azul y, en el SVG, dos círculos con `GAZE_REACH` y
`GAZE_RANGE` leídos de `gaze.ts`. El borde violeta con el tamaño en píxeles es la
ventana entera, o sea el mundo de Milo: sirve para saber contra qué caja se están
midiendo esos porcentajes. El overlay no recalcula la geometría: colorea los
elementos reales, así que no puede mentir.

El detalle que confunde al principio: `pointer-events: none` está en el
componente del personaje y `.hotspot` lo reactiva con `pointer-events: auto`. Si
alguna vez "Milo no responde al ratón", revisa esos dos valores antes que
cualquier otra cosa. Y si "no se deja arrastrar", comprueba que el hotspot sigue
llevando `data-interactive`: sin eso la ventana nunca se vuelve interactiva y el
`pointerdown` se va al programa de detrás.

`data-state` en el `<main>` es solo informativo (los tests lo usan para
comprobar la máquina de estados). La animación real la dispara el `data-state`
del `<svg>`.

---

## 5. El personaje: `src/app/features/mascot/`

Cuatro archivos, una idea: **Milo es geometría, no imágenes**.

- `mascot.html` — el dibujo. Un `<svg viewBox="0 0 200 200">` con elipses y
  curvas. Todo vive en un sistema de coordenadas de 200x200, así que escalar es
  gratis y no hay píxeles borrosos.
- `mascot.ts` — recibe `state` como `input` y mide dónde está el cursor.
- `gaze.ts` — la matemática de la mirada, sin DOM: un vector de -1 a 1 o `null`.
- `mascot.scss` — el comportamiento. Aquí está la personalidad.

La técnica central es CSS puro:

```scss
.mascot[data-state='error'] {
  .mascot__eye-shape--calm {
    opacity: 0;
  } // se apaga el óvalo
  .mascot__eye-shape--glare {
    opacity: 1;
  } // entra el párpado caído
}
```

Cambiar `data-state` cambia el dibujo, sin JavaScript por medio. Cada estado
tiene su propia animación (`breathe`, `listening`, `bounce`, `blink`, `glance`,
`pulse`).

Cinco detalles que cuestan:

- `transform-box: fill-box` + `transform-origin` son obligatorios para que un
  `scale` en una forma SVG se comporte como esperas. Sin eso, la elipse se
  escala desde el origen del SVG y "salta" a otra parte.
- El ojo tiene **dos siluetas** (`.mascot__eye-shape--calm` y `--glare`) y el
  estado las cruza por `opacity`. No es capricho: el parpadeo ya anima el
  `transform` del ojo, y una animación gana a cualquier `transform` que
  declararía el estado. Cruzando opacidades, la forma cambia sin tocar la
  animación.
- La mirada barre con la propiedad individual `translate`, no con `transform`:
  así el barrido (`glance`) y el parpadeo (`blink`, que usa `transform:
scaleY`) se componen en vez de pisarse.
- La mirada que sigue al cursor no es CSS puro: `mascot.ts` mide la caja del
  personaje, calcula la dirección con `gaze.ts` y escribe `translate` en el grupo
  `.mascot__eyes`. Usa la propiedad individual (no `transform`) para sumarse a
  los desplazamientos de cada estado, y mientras el cursor está cerca apaga el
  barrido automático: dos miradas a la vez se leerían como temblor.
- La sombra en el suelo (`mascot__shadow`) no es decorativa: sin ella, el
  personaje parece flotar.

---

## 6. La boca de Milo: `src/app/features/bubble/`

El componente más pequeño del proyecto y el más fácil de entender.

- `text = input.required<string>()` — no se puede crear una burbuja vacía.
- `tone = input<MessageTone>('neutral')` — `'neutral'` o `'error'`. El tipo vive
  en el bucle, no en la burbuja: el tono es semántico, la burbuja solo lo pinta.
- `leaving = input(false)` — mientras es `true`, se está desvaneciendo. El padre
  la retira del DOM al terminar la animación.
- `dismiss = output<void>()` — la (x) avisa de que el usuario quiere cerrarla.
- `role="status"` + `aria-live="polite"` — un lector de pantalla anuncia el
  mensaje sin interrumpir lo que la persona esté leyendo.

El envoltorio `.bubble-wrap` lleva `data-interactive`. No es un detalle de estilo:
sin ese atributo, la (x) sería un botón muerto en Electron, porque la ventana solo
acepta clics donde `elementFromPoint` lo encuentra (ver el truco del click-through).

La burbuja dura `4000` ms de lectura más `420` ms de desvanecido, y ambos tiempos
viven en `core/interaction/interaction.ts` (`BUBBLE_VISIBLE_MS`,
`BUBBLE_FADE_MS`). El reloj arranca al volver a `idle`, no al aparecer el texto:
así el tiempo de lectura es siempre el mismo, sin importar cuánto tardó la acción.

Sin voz de salida, sin TTS. Es una decisión de producto: Milo aparece, dice algo
breve y se va. Un asistente que habla cada dos minutos termina silenciado.

---

## 7. La frontera: `src/shared/ipc.ts` y `electron/preload.ts`

### `ipc.ts` es el contrato

Define tres cosas:

1. `CHANNELS` — los nombres de los canales IPC, como constantes.
2. Los tipos de cada capacidad: estado y configuración (`MascotState`,
   `MiloConfig`, `HotkeyRegistration`), voz (`SttStatus`, `SttFailure`, `SpeechClip`,
   `TranscribeResult`, `SetKeyResult`), léxico y resultados (`ActionResult`,
   `LexiconEntry`, `LexiconDraft`, `LexiconLocation`), índice instalado
   (`InstalledApp`), accesibilidad (`WindowSnapshot`, `DialogSnapshot`), medios
   (`MediaSessionSnapshot`, `MediaAppPreference`), micrófono (`MicCalibration`) y
   diagnóstico (`DiagnosticRecord`).
3. `MiloBridge` — la interfaz de lo que el renderer puede hacer.

Las acciones no se declaran aquí: viven en `shared/actions.ts`, que es la puerta
de seguridad, y `ipc.ts` solo transporta el resultado de haberlas validado.

Este archivo se compila **dos veces**: dentro de Angular y dentro de Electron
(ver `tsconfig.electron.json`). Por eso no puede importar nada: sería una
dependencia compartida entre dos builds distintos.

### `preload.ts` es la aduana

Aquí está el detalle más fino del proyecto. Un preload en modo `sandbox` **no
puede importar** `src/shared/ipc.ts`; solo puede hacer `require('electron')`. Por
eso los nombres de canal están repetidos como literales:

```ts
const CH = { hotkey: 'milo:hotkey', /* ... */ } as const
  satisfies { [K in keyof typeof CHANNELS]: (typeof CHANNELS)[K] };
```

`satisfies` no cambia el tipo: **obliga a que coincida**. Si renombras un canal
en `ipc.ts` y olvidas el preload, el build falla. Sin esa cláusula, el error
aparecería en ejecución como "el atajo no hace nada", que es el peor tipo de bug.

Después, `contextBridge.exposeInMainWorld('milo', bridge)` publica el objeto como
`window.milo`. Nada más cruza: ni `require`, ni `process`, ni `ipcRenderer`.

---

## 8. El otro mundo: `electron/`

### `main.ts` — el arranque

En orden:

1. `requestSingleInstanceLock()` — si ya hay un Milo abierto, este se cierra.
   Dos instancias pelearían por el mismo atajo global.
2. `registerIpc()` — conecta cada canal con su handler: voz (`transcribe`,
   `getSttStatus`, `setSttKey`, `clearSttKey`), ejecución (`execute`, que vuelve a
   validar antes de actuar), configuración y calibración, atajo, léxico y carpeta
   (`get-lexicon`, `add-lexicon-entry`, `remove-lexicon-entry`, `undo-learn`,
   `pick-app`, `pick-folder`, `lexicon-location`, `set-lexicon-location`), índice
   instalado, ventanas y pestañas, sesiones de medios y preferencia por app,
   diagnóstico, arrastre, apertura de ajustes y cierre de la app.
3. `createMascotWindow()` — crea la ventana y cierra sus permisos.
4. `startHotkey()` — registra el atajo guardado.

Al cerrar, `will-quit` llama a `disposeHotkeys()`. Sin eso, el atajo sigue
secuestrado después de cerrar la app y Windows lo reporta como ocupado.

`openSettingsWindow()` vive en `settings.ts` y se abre desde el clic derecho o
desde el aviso de "falta la clave". Es una ventana normal —con marco y en la
barra de tareas— porque se escribe en ella, al contrario que la mascota.

### `window.ts` — la ventana imposible

Parece una lista de opciones, pero cada línea evita un problema:

| Opción                                                  | Qué evita                                        |
| ------------------------------------------------------- | ------------------------------------------------ |
| `frame: false`                                          | La barra de título de Windows.                   |
| `transparent: true`                                     | El fondo blanco alrededor del personaje.         |
| `skipTaskbar: true`                                     | Un icono en la barra de tareas por cada mascota. |
| `alwaysOnTop` + `'screen-saver'`                        | Quedar debajo de una app a pantalla completa.    |
| `show: false` + `ready-to-show`                         | El parpadeo blanco al abrir.                     |
| `setIgnoreMouseEvents(true, { forward: true })`         | Bloquear clics del trabajo real.                 |
| `backgroundThrottling: false`                           | Que el VAD se congele con la ventana tapada.     |
| `contextIsolation`, `nodeIntegration: false`, `sandbox` | Que el renderer toque Node.                      |

Después de crearla, `lockPermissions(win)` deja la sesión en un solo permiso:
`media`, y solo para esta ventana. Sin ese candado, el renderer podría pedir
notificaciones, portapapeles o geolocalización sin que nadie lo revisara. Hacen
falta los dos handlers (`setPermissionRequestHandler` y
`setPermissionCheckHandler`): Chromium consulta el estado antes de pedir.

La posición se calcula con `workArea`, no con `bounds`: `workArea` excluye la
barra de tareas, así que la ventana no queda medio escondida debajo.

Y no siempre arranca en la esquina: `initialPosition()` lee la última posición de
`config.json` y comprueba que al menos `MIN_VISIBLE` (80 px) caigan dentro de algún
monitor. Esa validación existe porque la ventana lleva `skipTaskbar: true` y un
Milo restaurado fuera de pantalla no se puede recuperar: no hay dónde hacer clic.
Cuándo se guarda esa posición se explica abajo, en el arrastre por IPC.

### El arrastre por IPC — tres canales y un delta

El renderer manda intención, no geometría:

```ts
ipcMain.on(CHANNELS.dragStart, () => startWindowDrag());
ipcMain.on(CHANNELS.dragMove, () => moveWindowDrag());
ipcMain.on(CHANNELS.dragEnd, () => endWindowDrag());
```

`startWindowDrag()` guarda el cursor y la posición de la ventana en el mismo
instante. Cada `dragMove` relee `screen.getCursorScreenPoint()` y mueve con el
delta desde ese origen. No se usa `clientX`: es relativo a la ventana que se está
moviendo, se realimenta y tiembla. Tampoco hay `scaleFactor` que aplicar, porque
el cursor de `screen` y los bounds de la ventana son los dos DIP.

`dragEnd` cierra el gesto y guarda la posición en `config.json`. No se guarda en
`moved`: con `setPosition` en cada paso, `moved` puede llegar decenas de veces por
segundo y escribir el disco a ese ritmo. El renderer cierra el gesto por cinco
caminos (`pointerup`, `pointercancel`, `lostpointercapture`, `blur` y un tope de
30 s) para que un `pointerup` perdido no deje la ventana pegada al ratón; todos
pasan por `stopDrag()`, que es idempotente.

### `hotkey.ts` — el atajo

`globalShortcut.register()` devuelve un booleano y nada más. No distingue entre
"combinación inválida" y "otra app la tiene". Por eso el código valida primero
que tenga un `+` y, si falla el registro, informa el caso accionable: elige otra.

### `config.ts` — los ajustes

Un JSON en la carpeta de Milo, la que decide `data-root.ts` (`Documentos\Milo` por defecto). Simple a propósito. Y con una advertencia
escrita en el propio archivo: **las API keys no van aquí nunca**. Viven cifradas
con `safeStorage` (DPAPI en Windows) en `secrets/`, y el renderer no las
recibe de vuelta (ver la sección 3).

### `executor.ts` — las manos

Recibe una acción **ya validada** y la ejecuta. La validación no se repite aquí a
propósito: una sola puerta, un solo sitio donde equivocarse. El ejecutor no
construye comandos: `shell.openExternal` y `shell.openPath` hablan con el sistema,
no con `cmd`, así que una ruta no puede convertirse en un comando. Para cerrar
ventanas y controlar medios delega en `accessibility.ts` y `media.ts`, que lanzan
guiones fijos de PowerShell; el texto del usuario nunca entra en ellos.

Dos trampas que ya costaron tiempo:

- **`shell.openPath` no rechaza cuando falla.** Resuelve con el mensaje de error, y
  con cadena vacía cuando abrió. Tratarlo como una promesa normal deja el fallo
  invisible y la app "abre" sin abrir nada.
- **El `default` es un `never`.** El día que el catálogo crezca, el compilador
  obliga a decidir qué hace Milo con el caso nuevo en vez de caer en un no-op.

Mover a Milo es `moveWindowToScreen(screen)`: si la pantalla no existe, la
respuesta es `no-screen` con el total, para poder decir "solo tengo dos" en vez de
no hacer nada en silencio.

Abrir un juego de Steam es `shell.openExternal('steam://rungameid/<appid>')`. La
URI se compone **aquí**, con un número que `parseAction` ya validó; el renderer
nunca manda un esquema. Si Steam no está instalado, `openExternal` rechaza y eso
se cuenta como fallo.

### `power.ts` — el único que pide energía al sistema

`requestShutdown(minutes)` y `cancelShutdown()` lanzan `shutdown.exe` **por ruta
absoluta** (`%SystemRoot%\System32`), con argumentos fijos y sin shell: `/s /t
<minutes * 60>` y `/a`. Los minutos llegan ya validados de 1 a 1440 —el mínimo de un
minuto es la red— y `/f` no existe en esta casa: forzar el cierre se lleva por
delante lo que las apps tengan sin guardar (D55). El código de salida se lee: `0` es
hecho y `1116` es «no había nada programado», que no es un fallo sino la verdad que
hay que decir.

### `accessibility.ts` — ventanas y pestañas de verdad

Node no habla COM, así que este módulo lanza un guion fijo de UI Automation con
`execFile` y `-EncodedCommand`. El guion viaja codificado porque dentro del
instalador el código vive en un asar, que PowerShell no lee como un `.ps1`. La
salida se fuerza a UTF-8: sin eso, los acentos llegan partidos y el emparejamiento
por título miente (D52).

El renderer manda índices, nunca nombres; el main relee las ventanas, comprueba que
el título de la posición sigue siendo el mismo y solo entonces invoca el cierre.
`WindowPattern.Close()` es la petición del botón de cerrar, no un matar: la app
puede preguntar y el resultado `blocked` se dice. Una ventana con varias pestañas
se cierra con ellas, y la respuesta cuenta cuántas se llevó.

### `media.ts` — la sesión de medios del sistema

SMTC es WinRT y Node no habla WinRT. Como en accesibilidad, el puente es un guion
fijo por `-EncodedCommand`, con UTF-8 forzado y argumentos nuestros: índices y
nombres de método, nunca texto dictado. El guion envuelve las operaciones
asíncronas de WinRT para que PowerShell 5.1 pueda esperarlas.

`TryPlayAsync`, `TryPauseAsync`, `TrySkipNextAsync` y `TrySkipPreviousAsync` no
alternan: cada verbo llama a su método. Antes de controlar, el main comprueba que
la sesión sigue siendo la misma por app, título y artista; si cambió, contesta
`changed` en vez de tocar otra cosa. El `appId` de un navegador es un hash, así que
el nombre visible se resuelve contra `Get-StartApps` solo para enseñarlo.

### `src/shared/vdf.ts` y `src/shared/steam.ts` — leer lo que Steam escribe

Steam no guarda los juegos en el registro: los guarda en dos textos (D27).
`libraryfolders.vdf` dice qué bibliotecas hay y cada `appmanifest_<appid>.acf`
dice el nombre del juego. `vdf.ts` es un lector mínimo de KeyValues —comillas,
llaves, comentarios y escapes de Windows— que devuelve `null` en vez de lanzar:
un manifiesto a medio escribir no puede dejar sin lista al usuario.

`steam.ts` convierte esos textos en juegos. Filtra lo que no es un juego
(Steamworks, Proton, la runtime de Linux, SteamVR) y descarta el manifiesto que
sobrevivió a una desinstalación pidiendo el bit de "instalado" en `StateFlags` y
no el número exacto: en este equipo dos juegos traen 6 y 68 y abren bien.

### `app-index.ts` — el índice del equipo

Junta las dos fuentes: los `.lnk` del menú Inicio y los juegos de Steam. Se lee en
cada llamada y no se guarda (D20): un índice cacheado miente en cuanto instalas o
desinstalas algo. Cuando un juego y su acceso directo se llaman igual gana el
acceso, que abre sin depender de Steam.

### `lexicon-store.ts` — el archivo de lo aprendido

El proceso main es el único dueño de `lexicon.json`. El renderer lo lee por IPC y
pide cambios por IPC, así que no hay dos escritores posibles.

Tres decisiones que viven aquí:

- **El puntero de la carpeta va en `location.json`, fuera de ella.** Vive en
  `%APPDATA%\milo-pet`: un config no puede decir dónde está el config. El contenido
  está en la carpeta elegida y `config.json` conserva `lexiconPath` para que la
  mudanza reescriba la ruta en un solo sitio.
- **Mover es una secuencia**: escribir en el destino, releerlo, apuntar y solo
  entonces borrar el anterior. Un corte a mitad deja dos copias; nunca cero.
- **No se fusiona.** Si el destino ya tiene un `lexicon.json`, se avisa y no se
  sobrescribe: fusionar dos léxicos en silencio es cómo un alias se pisa sin que
  nadie lo vea.

Y `broadcastLexicon()` emite `lexicon:changed` a la mascota y a ajustes: con dos
renderers, un alias añadido en una ventana no lo vería la otra hasta reiniciar.

### `diagnostics.ts` — el registro de lo que pasó

`log-errors.log` vive **junto al léxico**, en la carpeta que la persona eligió: un
log en `AppData` no se consulta nunca. Se escribe solo desde el main, con una línea
JSON por evento (`order`, `answer`, `retry`, `speech`) y rota a los 512 KB dejando
una copia `.old`.

Dos cosas que se aprendieron usándolo: `timeout` y `silent` no son lo mismo
—`timeout` es VAD sin voz, `silent` es VAD que abrió y transcripción vacía— y el
campo `peak` es lo que separa un micrófono que no entrega de un umbral que quedó
demasiado alto.

Cuando el léxico se muda, el registro **se muda con él** y, si en la carpeta destino
ya había uno, el que llega se añade al final: la sesión nueva no borra la anterior
(D49). Todo eso es best-effort: un diagnóstico no puede hacer fallar una mudanza de
datos del usuario.

---

## 9. El viaje completo de una pulsación

```
1. Presionas Ctrl+Shift+Space
        │
        ▼
2. electron/hotkey.ts        globalShortcut detecta la tecla (nivel sistema)
        │
        ▼
3. electron/main.ts          notifyHotkeyPress() → sendToRenderer
        │
        ▼
4. electron/preload.ts       traduce el canal a window.milo.onHotkey
        │
        ▼
5. src/app/app.ts            Interaction.start(): state = 'listening'
        │
        ├──► app-mascot       data-state="listening" → CSS anima
        │
        └──► effect()         milo.setState('listening') → main (solo log)
        │
        ▼
6. core/audio/capture.ts     getUserMedia → calibra 300 ms → VAD por frame
        │                    (real: el silencio cierra la frase, no un timer)
        │                    al cerrar: recorta extremos y normaliza la frase
        ▼
7. core/interaction/         state = 'thinking' y manda el PCM al main
        │
        ▼
8. electron/stt/             WAV + POST a Deepgram → texto (o un fallo clasificado)
        │
        ▼
9. core/orders/orders.ts     gramática (verbo + objeto) → catálogo → acción
        │                    si duda: state = 'asking' y pregunta con la acción dentro
        ▼
10. milo.execute(action)     IPC → electron/executor.ts → abrir, mover, cerrar, medios o apagado
        │
        ▼
11. state = 'idle'           la burbuja dice qué pasó ("Abriendo youtube.com")
        │
        ▼
12. setTimeout(4000)         real: tiempo de lectura (BUBBLE_VISIBLE_MS)
        │
        ▼
13. bubble-out (420ms)       la burbuja se desvanece y sale del DOM
```

Ese es todo el sistema. La gramática sustituyó el paso donde antes la burbuja
repetía lo transcrito, y no hay modelo de lenguaje en ningún punto del camino.

Entre los pasos 9 y 10 hay un desvío que solo se paga cuando algo ya falló: si la
orden no produjo ni acción ni pregunta, el audio que sigue en memoria se transcribe
**otra vez** con otro idioma y más vocabulario, y esa segunda pasada conserva el
verbo de la primera. Es el reintento (D39, D48), y es lo que convierte «Abre Rocket
Need» en _Rocket League_ sin volver a hablar.

Si en el paso 8 no hay clave guardada, el main responde `no-key` y la burbuja
dice dónde configurarla. Ese es el otro camino, y el único que necesita al
usuario haciendo algo antes de hablar.

Y si en el paso 9 Milo pregunta, el viaje continúa sin atajo: `ask()` abre el
micrófono hasta 8 s, transcribe la respuesta, `parseAnswer()` la reduce a `yes` /
`no` / `cancel` y solo el `yes` ejecuta la acción guardada. El `no` y la (x) no
ejecutan nada; una orden nueva mata la pregunta. Cuando lo que se ofreció es una
lista, el viaje es el mismo pero se contesta con un número o «otros», y cada página
tiene su propio reloj de 10 s.

---

## 10. Glosario mínimo

| Término       | Traducción mental                                                            |
| ------------- | ---------------------------------------------------------------------------- |
| **Renderer**  | La parte visual: Angular dentro de Chromium.                                 |
| **Main**      | La parte con permisos: Node dentro de Electron.                              |
| **Preload**   | El portero entre ambos.                                                      |
| **IPC**       | El "tubo" por donde viajan mensajes entre main y renderer.                   |
| **Signal**    | Una variable que avisa cuando cambia.                                        |
| **Effect**    | Código que se ejecuta solo cuando cambia un signal.                          |
| **OnPush**    | "No revises mi vista si no cambió nada".                                     |
| **CSP**       | Lista de qué puede cargar la página.                                         |
| **VAD**       | Detección de voz: saber cuándo hablas y cuándo callas.                       |
| **STT**       | Voz a texto: el modelo que convierte audio en palabras.                      |
| **BYOK**      | "Trae tu propia clave": cada usuario configura la suya.                      |
| **DPAPI**     | El cifrado de Windows; lo que usa `safeStorage` por debajo.                  |
| **Hotspot**   | La zona cliqueable y arrastrable: el personaje y la burbuja.                 |
| **Léxico**    | Lo que Milo aprendió en este equipo: `alias → destino`.                      |
| **Catálogo**  | Las acciones que existen. Si no está, no se ejecuta.                         |
| **Difuso**    | Parecido por edición (Levenshtein): tolera un nombre mal dictado.            |
| **Candidato** | Un destino que podría ser lo dictado; uno solo se pregunta, dos van a lista. |
| **Reintento** | Segunda transcripción del mismo audio, con otro idioma y más vocabulario.    |
| **`asking`**  | Estado de espera: Milo preguntó y escucha un sí/no/cancela.                  |

---

## 11. Tres ejercicios para comprobar que entendiste

No los hagas todos de golpe. Cada uno toca una capa distinta y te obliga a
recorrer la frontera.

1. **Cambiar el atajo por defecto.**
   Toca `DEFAULT_HOTKEY` en `src/shared/ipc.ts`. Borra `config.json` de
   la carpeta de Milo para que se regenere. Si además renombras un canal, el build debe
   fallar por el `satisfies`.

2. **Añadir un estado nuevo.**
   Añade `'celebrating'` a `MascotState`, un bloque `.mascot[data-state='celebrating']`
   en `mascot.scss` y dispara ese estado desde `core/interaction/interaction.ts`.
   Fíjate en cuántos archivos tuviste que tocar: esa es la forma del contrato.

3. **Hacer que la burbuja dure más (o menos).**
   Cambia `BUBBLE_VISIBLE_MS` en `core/interaction/interaction.ts` y, si tocas el
   desvanecido, cambia también `BUBBLE_FADE_MS` y la animación `bubble-out` de
   `bubble.scss`. Esos dos números son un contrato: si no coinciden, la burbuja
   desaparece del DOM a mitad de la animación y se ve un salto.

---

## 12. Qué no tocar todavía

- **No metas lógica de negocio en `app.ts`.** Es un orquestador. La resolución de
  órdenes vive en `core/orders/` y `app.ts` solo la llama; si algún día entra un
  LLM de respaldo, ese es su sitio, no el componente.
- **No añadas `nodeIntegration: true` "para probar".** Es exactamente el atajo
  que convierte este proyecto en un agujero de seguridad.
- **No guardes claves en `config.json`.** Usa `safeStorage`.
- **No dejes `console.log` en el renderer.** La ventana mide 340 px: no lo verás.
