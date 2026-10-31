# Backlog de la fase 3 — órdenes, léxico y confirmación

Documento de trabajo, no de historia. Recoge lo que se decidió, lo que se
descubrió y lo que falta, para que el plan no viva solo en una conversación.

**Cómo se actualiza:** cada punto tiene estado. Cuando algo se implementa, se
marca `hecho` con el hash del commit. Cuando aparece un entendimiento nuevo que
corrige lo escrito aquí, se añade a [Malentendidos corregidos](#malentendidos-corregidos)
y se ajusta la decisión afectada. Este archivo envejece; si deja de ser cierto,
es un bug.

---

## El malentendido que originó esta fase

El roadmap describía la fase 3 como "cerebro (LLM) + router de intención" y la
fase 4 como "acciones reales". Eso se leyó como **un compañero que conversa**, y
sobre esa lectura se planificó.

Lo que se quiere es lo contrario: **un ejecutor de órdenes**. Se le habla en
imperativo, hace una cosa concreta en el equipo, y si no entiende pregunta. La
respuesta hablada es el caso por defecto, no el producto.

Consecuencia: la fase 3 no lleva LLM. Lleva gramática, léxico y manos.

---

## Alcance cerrado

| Dentro de la fase 3                           | Fuera (fase posterior)                  |
| --------------------------------------------- | --------------------------------------- |
| Abrir una web (`http`/`https`)                | Cambiar de canción en Spotify (OAuth)   |
| Abrir una aplicación instalada                | Apagar el equipo                        |
| Mover a Milo a otra pantalla                  | Mover ventanas de otras apps o archivos |
| Léxico de alias que aprende y se puede borrar | Contexto de pantalla                    |
| Confirmación hablada sí/no                    | Voz de salida (TTS)                     |
| Gramática verbo + objeto                      | Cerrar aplicaciones de terceros         |
| Fallo explícito cuando no se entiende         | LLM como respaldo (opcional, después)   |

---

## Decisiones

Cada una existe por una contrapartida concreta; si se cambia, se cambia aquí.

**D1. Gramática antes que LLM.** Las órdenes son "verbo + objeto". Se resuelven
con un diccionario, no con un modelo: determinista, sin clave, sin latencia y
funciona sin red. El LLM entra solo si la gramática falla de verdad, y leerá este
mismo léxico como catálogo, así que nada de esto se tira.

**D2. El aprendizaje es un diccionario, no ML.** El léxico es `alias → destino`.
No hay entrenamiento: hay una tabla que crece, se puede leer y se puede borrar.
Un aprendizaje automático que se equivoca es invisible; un alias equivocado se
ve y se borra.

**D3. Resolución en tres pasos.** Exacto (normalizado: minúsculas, sin acentos)
→ difuso (Levenshtein con umbral, que **propone** y no ejecuta) → pregunta.

El difuso **no es solo del objeto**: el verbo también lo necesita y ahí no
propone, resuelve. Con seseo, "cierra" y "sierra" suenan iguales y el proveedor
escribe la segunda siempre, así que exigir el verbo exacto hace que media
población no pueda cerrar nada nunca. Se acepta una edición de distancia y solo
si lleva a un único verbo; dos candidatos distintos es ambigüedad y ahí se
prefiere no entender. Medido: `sierra` → `close`, `habre` → `open`; `abrios` no
pasa.

El **destino** tolera lo mismo, con una diferencia: ahí sí se ejecuta, porque el
verbo es reversible (abrir) y la burbuja dice qué se abrió. Si la distancia es
mayor o hay dos candidatos, no se actúa y se nombra el parecido más cercano.
La razón está medida: en la primera prueba real de voz, la misma orden llegó como
`spotify`, `sputify` y `putifique` en cinco intentos. Exigir el nombre exacto deja
el léxico inservible justo cuando el proveedor varía.

Y cuando no hay coincidencia, el objeto se prueba recortando palabras del final:
"spotify ponme musica" termina encontrando `spotify`. Es determinista y no adivina
en medio del nombre.

**D15. Hablar y no ser transcrito no puede ser silencio.** Hoy, si el VAD abre y
el proveedor devuelve texto vacío, Milo vuelve a `idle` sin decir nada; eso es
indistinguible de que la app se haya roto. Callarse solo vale cuando no se oyó voz
(`heardSpeech === false`), que es el caso "pulsaste y no hablaste". Si hubo voz y
no hay texto, se dice "No te oí bien".

**D4. Los verbos destructivos nunca adivinan.** `abrir`, `buscar` y `enfocar`
pueden resolverse en difuso y ejecutarse con aviso. `cerrar` y `apagar` piden
confirmación **siempre**, y la pregunta nombra el objeto exacto: "¿Cierro
Spotify?", nunca "¿querías cerrar algo?".

**D5. "Apagar" no apaga el equipo en esta fase.** En español es ambiguo y el
coste de equivocarse no es simétrico. Si entra algún día, entra como acción
destructiva con confirmación explícita.

**D6. El micrófono puede abrirse solo, pero únicamente para una pregunta.**
Cambia la invariante del proyecto: ya no es "solo escucha cuando pulsas el
atajo", sino "escucha cuando pulsas el atajo, y cuando Milo acaba de preguntarte
algo". Con estas condiciones, sin excepción:

1. Solo como consecuencia de una pregunta que Milo hizo. Nunca espontáneo.
2. Tope duro de 4 s; sin respuesta se abandona en silencio y vuelve a `idle`.
3. Se ve en la burbuja que está escuchando y qué espera.
4. Conjunto cerrado: `sí` / `no` / `cancela`. Cualquier otra cosa: un reintento
   y se abandona.
5. La pregunta lleva dentro la acción exacta. Si llega una orden nueva, la
   pregunta muere: un `sí` no puede confirmar algo que ya no es lo preguntado.
6. Los destructivos no usan este camino con ambigüedad: la pregunta nombra el
   objeto o no hay pregunta.

Consecuencias al implementarlo: el tope de 4 s es **total**, no de la espera —
si alguien empieza a hablar a los 3,9 s, la escucha corta igual, porque una
respuesta que no cabe en cuatro segundos no es un sí—. La respuesta se lee **solo
por la primera palabra** ("sí, ábrelo" es un sí) y la tabla sigue cerrada:
`sí`, `no`, `cancela`/`cancelar`/`cancélalo`; un "vale" o un "claro" no confirman
nada. El reintento **acorta la pregunta** a "¿Sí o no?" y después se abandona con
"Lo dejo.", porque ahí sí hubo voz: callarse sería un fallo (D15). Sin voz, se
abandona en silencio y la pregunta se desvanece. Un fallo del proveedor se cuenta
igual que en una orden. Y la (x) cierra la pregunta: es una respuesta, sin
ejecutar nada. La acción viaja dentro de la pregunta (`OrderReport.confirm`), no
se recalcula al contestar: entre pregunta y respuesta el léxico puede cambiar.
La calibración del VAD tampoco es gratis: 300 ms de calibración más 150 ms de
inicio se comían un «sí» de 300 ms dicho enseguida, así que la respuesta calibra
150 ms y abre con un solo frame de voz.

**D7. Abrir no pasa por `acting`.** Abrir una web o una app tarda milisegundos.
La burbuja dice "Abriendo YouTube" y se vuelve a `idle`. `acting` queda reservado
para lo que de verdad tarde; la animación de la decisión 8 de `ARQUITECTURA.md`
sigue aparcada hasta que exista trabajo real que animar.

**D8. La confirmación corta se contesta hablando; el alta de destinos va a
Ajustes.** Un `sí`/`no` no necesita campo de texto ni robar el foco: reusa el
pipeline de voz entero. Pero una URL dictada se transcribe fatal, así que cuando
Milo no sabe qué es algo, manda a ajustes en vez de pedirla por voz.

**D9. `unsupported` es un resultado, no un error.** El catálogo incluye
explícitamente "eso no sé hacerlo". Un modelo o una gramática que alucina cae
ahí y Milo lo dice, en vez de ejecutar cualquier cosa.

**D10. `openUrl` solo acepta `http` y `https`.** Cualquier otro esquema
(`file:`, `data:`, `javascript:`) se rechaza en el proceso main y se cuenta en la
burbuja. La URL la propone una heurística, así que la validación no es opcional.

**D11. El léxico tiene archivo propio.** `userData/lexicon.json`, escritura
atómica, entrada `{ alias, target, learned }`. No vive en `config.json` (posición
y atajo; un léxico corrupto no debe tumbar la ventana) ni en `secrets/` (no es un
secreto). Se valida con el mismo validador que al ejecutar: un destino que no se
podría ejecutar no se guarda.

**D12. El main es dueño del archivo; el renderer resuelve.** Resolver es lógica
pura y se prueba con Vitest sin Electron. Pero hay **dos renderers** (mascota y
ajustes), así que el main emite `lexicon:changed` a las dos ventanas cuando algo
cambia. Sin eso, un alias añadido en ajustes no lo ve Milo hasta reiniciar.

**D13. La ruta de una app viene del usuario, no del modelo.** Se valida igual:
absoluta, existente, `.exe`/`.lnk`, y nunca interpolada en un shell. Es la
primera vez que el proyecto guarda datos del usuario que acaban en una ejecución.

**D14. "Mover" solo mueve a Milo, y la pantalla se nombra por posición.** Mover a
Milo entre pantallas es barato y reversible: el main ya mueve la ventana por IPC
y ya guarda su posición. Las otras dos lecturas del verbo quedan fuera: mover la
ventana de **otra** aplicación exige Win32 (`EnumWindows` + `SetWindowPos`) y por
tanto un módulo nativo; mover archivos es destructivo y merece su propia
decisión.

La trampa está en el nombre de la pantalla: `screen.getAllDisplays()` devuelve
`id`, `label` y `bounds`, pero **no el número que enseña Windows** en
Configuración > Pantalla. `label` existe y en Windows suele venir vacío. Así que
el número lo definimos nosotros: orden estable de izquierda a derecha por
`bounds.x` y después `bounds.y`. Milo dice dónde acabó ("estoy en la pantalla 2
de 3") para que el número signifique lo mismo para los dos. Si se pide una
pantalla que no existe, responde cuántas hay; nunca un no-op silencioso. Al
desconectar un monitor, la validación de `MIN_VISIBLE` de `initialPosition()`
vuelve a decidir.

**D16. El léxico vive donde el usuario decida; por defecto, `Documentos\Milo\`.**

`userData` guarda el **puntero** (`config.json`), no el archivo: si el puntero
viviera al lado, mover el archivo se lo llevaría consigo y no habría forma de
encontrarlo. En Ajustes se elige una **carpeta**, no un archivo; el nombre lo
fija Milo, así que no hay que decidirlo cada vez.

Mover es una **secuencia**, no un `mv`: escribir en el destino, releerlo para
comprobar que está entero, apuntarlo y solo entonces borrar el anterior. Si se
corta a mitad quedan dos copias; nunca cero. Si el destino ya tiene un
`lexicon.json` no se sobrescribe **ni se fusiona**: fusionar dos léxicos en
silencio es cómo un alias se pisa sin que nadie lo vea.

Si la carpeta guardada desaparece (disco extraíble desconectado), Milo sigue con
la semilla y lo dice en Ajustes. No se auto-cura ni vuelve a `userData` a
escondidas: eso dejaría dos léxicos y ninguna verdad.

**La clave no se mueve.** Va cifrada con DPAPI y ligada a este usuario de
Windows; en Documentos sería un secreto dentro de una carpeta que OneDrive suele
sincronizar. Y mover el archivo no hace portable el léxico: las webs viajan, las
rutas de los programas son de este equipo.

---

## Lo que rompe el cambio (auditoría del código real)

| #   | Qué                                                                                          | Dónde                                 | Estado                                |
| --- | -------------------------------------------------------------------------------------------- | ------------------------------------- | ------------------------------------- |
| 1   | No hay estado para "esperando respuesta": `idle \| listening \| thinking \| acting \| error` | `src/shared/ipc.ts:44`                | resuelto · `asking`                   |
| 2   | La burbuja deja de enseñar lo transcrito; sin eco, un fallo es a ciegas                      | `core/interaction/interaction.ts:135` | resuelto · `8989ac4`                  |
| 3   | `busy` hace que pulsar el atajo durante una pregunta no haga nada                            | `core/interaction/interaction.ts:74`  | resuelto · `awaiting`                 |
| 4   | `scheduleDismiss()` desvanece a los 4 s y mataría la pregunta                                | `core/interaction/interaction.ts:187` | resuelto · la pregunta no la programa |
| 5   | `ACTING_MS = 3200` frente a un abrir de ~50 ms                                               | `core/interaction/interaction.ts:42`  | resuelto por D7                       |
| 6   | Dos renderers y un solo léxico: hace falta `lexicon:changed`                                 | `electron/settings.ts:29`             | resuelto · `2223956`                  |
| 7   | `listen()` no tiene modo corto: 800 ms de hangover para un "sí"                              | `core/audio/capture.ts:32`            | resuelto · `ListenOptions`            |
| 8   | `LANGUAGE = 'es'` fijo: las órdenes en inglés llegan por fonética española                   | `electron/stt/transcriber.ts:64`      | pendiente                             |

Lo que **no** se toca: captura y VAD, STT y sus fallos clasificados, secretos
cifrados, contrato IPC (el `satisfies` de `preload.ts` protege), arrastre,
mirada y click-through.

---

## Plan de commits

Tres PRs encadenados; ninguno pasa de lo revisable de una sentada.

| #   | Commit                                                                | Se verifica con                                            | Estado            |
| --- | --------------------------------------------------------------------- | ---------------------------------------------------------- | ----------------- |
| 1   | `feat(shared)`: catálogo de acciones y validador de destinos          | tests puros: `file:`, `javascript:`, rutas relativas       | hecho · `11f96ca` |
| 2   | `feat(main)`: ejecutar acciones del catálogo por IPC                  | la ventana real: `window.milo.execute(...)` desde la sonda | hecho · sonda     |
| 2b  | `feat(main)`: mover a Milo a otra pantalla (misma PR que el 2)        | la ventana real: la sonda movió entre tres pantallas       | hecho · sonda     |
| 3   | `feat(orders)`: gramática, destinos semilla y ejecución               | la ventana real: "abre youtube" y "sierra spotify"         | hecho · `b83c12b` |
| 4   | `feat(lexicon)`: léxico persistido + `lexicon:changed`                | la ventana real: "abre spotify" abrió Spotify tres veces   | hecho · `2223956` |
| 5   | `feat(orders)`: difuso del destino, recorte y aviso de "no te oí"     | tests del umbral; la ventana real: "no te oí bien"         | hecho · `8989ac4` |
| 6   | `feat(bubble)`: confirmación hablada sí/no con tope de 4 s            | la ventana real: el «sí» abre lo sugerido                  | hecho · `06ede64` |
| 7   | `feat(settings)`: léxico visible, borrable y alta de destinos         | la ventana real: añadir "mi banco" y abrirlo               | hecho · `2f82659` |
| 7b  | `feat(lexicon)`: elegir dónde vive lo aprendido (defecto: Documentos) | la ventana real: mover a otra carpeta y volver             | hecho · `7b4cd09` |
| 8   | `docs`: fase 3 en `ARQUITECTURA`, `RECORRIDO`, `README` e `HISTORIAL` | `npm run verify` y `npm run history:check`                 | pendiente         |

---

## Para la próxima sesión

Cierre de la fase 3, en orden. Todo lo demás del plan está hecho.

**1. Commit 8 (`docs`).** Los tres documentos siguen describiendo un Milo sin
manos:

- `ARQUITECTURA`: estado `asking`, confirmación hablada (D6), el léxico y su
  ubicación (D16), los canales `pick-app`, `pick-folder`, `get/set-lexicon-location`.
- `RECORRIDO`: el viaje de una orden (voz → gramática → catálogo → main) y el de
  una respuesta (pregunta → micrófono corto → tabla cerrada).
- `README`: qué se le puede pedir a Milo hoy y dónde vive lo que aprende.
- `AGENTS.md`: la línea "hoy no existe el cerebro" sigue siendo cierta, pero ya
  hay manos; nombrar el léxico y su ruta por defecto.
- El comentario de cabecera de `core/audio/capture.ts` sigue diciendo que el PCM
  "viajará al main el día que exista el STT". Ese día llegó en la fase 2.

**2. Probar con voz lo que solo está probado con micrófono falso:** «no»,
«cancela», el tope de 4 s y el reintento «¿Sí o no?». El «sí» ya se probó.

**3. Probar a mano el diálogo de carpetas**: es lo único del léxico que no se
pudo automatizar (un script no pulsa un diálogo nativo).

**4. Deuda que sigue abierta:** `LANGUAGE = 'es'` fijo (auditoría #8) y el aviso
de atajo ocupado al arrancar, que se pierde antes de que la ventana cargue.

## Abierto

- **El dictado puede comerse el verbo.** Medido: «abre spotify ponme música» llegó
  como «Ahora Spotify bomba música», y sin verbo no hay nada que resolver. La
  gramática no puede inventarlo; la mitigación es el eco, que deja ver qué se oyó.
  Si esto se vuelve frecuente, la salida es un modelo que lea la frase entera, no
  más reglas.
- **El primer corte que se puede probar con la voz** necesita destino, no solo
  ejecutor: el commit 2 abre lo que le manden, pero nada traduce "youtube" a una
  URL hasta que existan los destinos semilla del commit 3. Por eso el 2 se
  verifica desde la consola de la ventana real y el 3 es el primero que se prueba
  hablando.
- **"Mover" quedó recortado** (D14): esta fase mueve a Milo entre pantallas y
  nada más. Mover la ventana de otra aplicación necesita Win32 y un módulo
  nativo; mover archivos es destructivo y pide su propia decisión.
- **Cerrar una app de terceros** no es parte de esta fase: hay que detectar el
  proceso y asumir que se pierde trabajo sin guardar.
- **Spotify / cambiar de canción**: la API Web exige OAuth y cuenta Premium;
  `globalShortcut` **captura** las teclas multimedia, no las reenvía, así que
  "siguiente canción" no es gratis.
- **Inglés en las órdenes**: hoy `LANGUAGE = 'es'` está fijo. O se detecta, o se
  acepta que se le habla en español.
- **Voz de salida (TTS)**: decidiría la duración real de `acting` y desbloquearía
  la decisión 8 de `ARQUITECTURA.md`.

## Heredado de la fase 2

- El aviso de "atajo ocupado" al arrancar se pierde: `startHotkey()` envía al
  renderer antes de que la ventana haya cargado.
- `core/audio/capture.ts:12` dice que la captura todavía no guarda audio y que el
  PCM viajará al main "el día que exista el STT". Ese día llegó en la fase 2.

## Malentendidos corregidos

| Fecha      | Lo que se creía                                    | Lo que es                                                        | Consecuencia                                                              |
| ---------- | -------------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------- |
| 2026-10-29 | Fase 3 = cerebro conversacional y acciones en la 4 | Fase 3 = manos + gramática + léxico; el LLM es respaldo opcional | Se reordena el roadmap y la fase 4 queda para multimedia y sistema        |
| 2026-10-29 | Preguntar exige un campo de texto y ganar el foco  | La burbuja ya es interactiva y la voz resuelve un sí/no          | Cero UI nueva para confirmar; el alta de destinos va a ajustes            |
| 2026-10-29 | "Mover" era un verbo suelto sin objeto             | Mover a Milo entre pantallas; lo demás son otras features        | Se añade D14 y el número de pantalla pasa a ser nuestro, no el de Windows |
| 2026-10-30 | El difuso hacía falta solo para el destino         | El verbo también: con seseo el STT escribe "sierra" por "cierra" | D3 se amplía; el verbo tolera una edición si lleva a un único verbo       |
| 2026-10-31 | Con el léxico exacto bastaba para abrir por voz    | La misma orden llegó como `spotify`, `sputify` y `putifique`     | El difuso del destino pasa a ser lo siguiente, no un refinamiento         |
| 2026-10-31 | Hablar y no ser transcrito se notaba               | Milo se calla: indistinguible de un fallo                        | D15: solo se calla cuando no se oyó voz                                   |
