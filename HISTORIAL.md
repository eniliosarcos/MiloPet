# Historial de cambios — MiloPet

Registro de lo que se construyó, en orden inverso (lo más nuevo arriba).
Una entrada por tarea, máximo 18 líneas: el detalle vive en el commit.
Al pasar de 350 líneas, las entradas antiguas se archivan en `docs/archivo/`.
Hasta el 2026-10-29 (incluido) están en [`docs/archivo/2026.md`](docs/archivo/2026.md).
---

## Historial

### 2026-11-03 — Se probó `multi` y se descartó: rompe el verbo · revert

**Qué:** revertido el idioma por camino; las órdenes vuelven a pedirse en `es`.
**Por qué:** con `multi`, sobre 13 dictados, los nombres propios llegaron enteros («Rocket League», «CurseForge», «Adrenalin») y «Abre» se rompió en la mitad: «Average», «Aubrey», «Open», «How are they». El verbo es el contrato; el nombre perfecto no ejecuta nada.
**Tocó:** `electron/stt/transcriber.ts`, `docs/ARQUITECTURA.md` (decisión 11), `docs/BACKLOG-FASE-4.md` (D47).
**Aprendido:** la decisión 11 tenía razón por un motivo que no estaba escrito: el multilingüe no falla en el nombre, falla en el verbo. Se midió en una noche en vez de suponerlo.
**Commits:** `d6752d3` + `3c1c029`

### 2026-11-03 — El idioma del STT depende de qué se dicta · feat

**Qué:** las órdenes se piden a Deepgram en `multi` y las respuestas siguen en `es`.
**Por qué:** con `es` fijo, «Vampire Survivors» llegó como «Vampire su divorcio», «Rocket League» como «Roque Lee» y «cursefor» como «curfor»: títulos ingleses con fonética española dentro de una frase española.
**Tocó:** `electron/stt/transcriber.ts`, `docs/ARQUITECTURA.md` (decisión 11), `docs/BACKLOG-FASE-4.md`.
**Aprendido:** la decisión 11 hablaba de **entender** otro idioma; deletrear un nombre propio es otra cosa y cabe dentro de ella sin contradecirla.
**Commits:** `d6752d3`

### 2026-11-03 — Si el dictado trae dos frases, vale la primera · fix

**Qué:** `parseCommand` corta el dictado en la primera puntuación seguida de espacio o de final, antes de normalizar.
**Por qué:** repetir la orden dentro de la misma escucha llegó como «abre curseforge. abre curse forge» y Milo contestó «No conozco «curseforge. abre curse forge»»: ni abrió ni entendió, y el eco nombraba algo que nadie dijo.
**Tocó:** `src/shared/grammar.ts`, `src/shared/grammar.spec.ts`, `docs/BACKLOG-FASE-4.md`.
**Aprendido:** el eco de un fallo es la peor respuesta posible: quien repite por miedo a no ser oído recibe una frase que no dijo. Cortar por frase es más honesto que adivinar cuál de las dos quiso.
**Commits:** `0b39cc5`

### 2026-11-03 — Elegir de una lista no enseña el nombre · fix

**Qué:** las opciones de la lista viajan sin `learn`: elegir con un número abre pero no escribe en el léxico. La pregunta de una sola pista sigue aprendiendo con el «sí».
**Por qué:** «abre warcraft» ofreció tres juegos, se eligió «el dos» y quedó guardado «warcraft» → _World of Warcraft Public Test_; la próxima vez habría abierto ese sin preguntar. Un nombre que significa tres cosas es una pregunta, no un dato (D25c).
**Tocó:** `src/app/core/orders/orders.ts`, `src/app/app.spec.ts`, `docs/BACKLOG-FASE-4.md` (D18 y D45).
**Aprendido:** el aprendizaje por lista era fiel a D18 y contrario a D25c a la vez. Cuando dos decisiones se contradicen, gana la que protege al usuario de abrir lo que no pidió.
**Commits:** `d4f22f4`

### 2026-11-03 — El umbral de la respuesta no se mide · fix

**Qué:** la escucha de una respuesta lleva el umbral fijo en el mínimo audible (0.012) y ya no lo deriva del suelo de calibración.
**Por qué:** dos medidas en la ventana real: con el techo general (0.12) se perdió un «otros» con `peak` 0.2627; con un techo propio (0.03) se perdió un «sí», más corto y más flojo que «el dos», que sí abrió. Los 150 ms de calibración de una respuesta son la propia voz de quien contesta.
**Tocó:** `src/app/core/audio/vad.ts`, `src/app/core/audio/capture.ts`, `src/app/core/interaction/interaction.ts`, `src/app/core/audio/vad.spec.ts`, `src/app/app.spec.ts`, `docs/BACKLOG-FASE-4.md`.
**Aprendido:** bajar un número no es medir. El pico del «otros» (0.2627) y el del «sí» bueno (0.0898) son toda la evidencia de nivel que hay, y con eso no se fija un umbral: se decide que no lo haya.
**Commits:** `aecbdc6..c96b2e5`

### 2026-11-03 — El mensaje nombra lo dictado, no el trozo partido · fix

**Qué:** `unknown-target` viaja con `spoken` cuando hubo que partir un verbo pegado, y el mensaje nombra esa palabra; la búsqueda sigue usando el trozo.
**Por qué:** «Adrenalin» se partía en «adre» + «nalin» y Milo decía «No conozco «nalin»», algo que nadie dijo.
**Tocó:** `src/shared/grammar.ts`, `src/app/core/orders/orders.ts`, `src/app/app.spec.ts`, `docs/BACKLOG-FASE-4.md`.
**Aprendido:** la separación difusa no se puede endurecer sin romper «avrestin» → «stim», un caso medido que depende del índice del equipo. Se arregla el mensaje, no la gramática.
**Commits:** `fb29277`

### 2026-11-03 — «Otros» sin segunda página no gasta el intento · fix

**Qué:** la pista de la burbuja y la petición de repetir solo ofrecen «otros» cuando hay otra página; decir «otros» sin ella contesta «No hay más. Di un número.» y no cuenta como fallo.
**Por qué:** log real: con 3 candidatos en una sola página, Milo pidió «otros», el usuario lo dijo, y `choose()` lo trató como no entendido hasta rendirse con «Lo dejo.».
**Tocó:** `src/app/core/interaction/interaction.ts`, `src/app/features/bubble/bubble.html`, `src/app/app.spec.ts`, `docs/BACKLOG-FASE-4.md`.
**Aprendido:** una instrucción que el programa acaba de dar no puede convertirse en un fallo del usuario. La condición `pages > 1` estaba en el manejador pero no en los textos.
**Commits:** `6e6fb97`

### 2026-11-03 — La respuesta no lleva el vocabulario de los nombres · fix

**Qué:** el clip de una respuesta (sí/no/cancela o el número de una lista) viaja con `answer: true`, y el main no le manda las `keywords` del léxico.
**Por qué:** en la ventana real el «sí» volvió como texto vacío con `peak: 0.0898`: el VAD abrió, había señal, y aun así no hubo transcripción. La respuesta recibía el mismo refuerzo que una orden, y en una tabla cerrada no hay ningún nombre que reforzar.
**Tocó:** `src/shared/ipc.ts`, `electron/main.ts`, `src/app/core/interaction/interaction.ts`, `src/app/app.spec.ts`, `docs/BACKLOG-FASE-4.md`.
**Aprendido:** el `peak` añadido ayer fue lo que separó «no te oí» de «te oí y el proveedor no devolvió nada». Sin ese número, este arreglo habría ido al micrófono.
**Commits:** `6e6fb97`

### 2026-11-02 — «un bound» encuentra Unbound · fix

**Qué:** al comparar palabras, «artículo + palabra» cuenta como la palabra entera: `bound` y `unbound` vuelven a ser la misma.
**Por qué:** «abre unbound» llega como «abre un bound», el limpiador se lleva el «un» por ser artículo y queda «bound», que no encontraba _Need for Speed™ Unbound_.
**Tocó:** `src/shared/grammar.ts` y su spec.
**Aprendido:** la primera versión aceptaba cualquier sufijo y rompió un test que llevaba días fijando lo contrario: «craft» dentro de «warcraft» no es una palabra del nombre. La regla se estrechó a los artículos que el propio limpiador quita, que es el único sitio donde ese corte es un artefacto conocido.
**Commits:** `9e48796`

### 2026-11-02 — El timeout guarda el pico de nivel · feat

**Qué:** la captura devuelve el pico absoluto de lo grabado y el diagnóstico lo guarda cuando una respuesta acaba en `timeout` o en `silent`.
**Por qué:** el log mostró `timeout` cuando el usuario dijo «sí», y con eso solo no se distingue un micrófono que no entregó señal de un umbral demasiado alto: los dos acaban igual.
**Tocó:** `src/app/core/audio/{capture.ts,capture.spec.ts}`, `src/shared/diagnostics.ts`, `src/app/core/interaction/interaction.ts`, `src/app/app.spec.ts`.
**Aprendido:** el pico se calcula sobre las mismas muestras que van al proveedor, no sobre el analizador: así el número describe lo que de verdad se envió. Cerca de cero acusa al micro; alto acusa al umbral.
**Commits:** `8d35ee0`

### 2026-11-02 — El reintento no refuerza nombres que no se dijeron · fix

**Qué:** la segunda pasada del STT solo suma al vocabulario los nombres instalados que comparten alguna palabra de cuatro letras o más con lo que ya se transcribió.
**Por qué:** el reintento de «y for speed» produjo «Adrenalin for speed» —el panel de AMD del menú Inicio— porque entraba con refuerzo 4 sin tener nada que ver con la frase. Dos de dieciséis líneas del log eran ese artefacto.
**Tocó:** `src/shared/{stt-hints.ts,stt-hints.spec.ts,ipc.ts}`, `electron/main.ts`, `src/app/core/interaction/interaction.ts`.
**Aprendido:** darle vocabulario al modelo es prestarle atención: lo que no se dijo pero se refuerza, se escribe. El filtro por palabra compartida mantiene el refuerzo útil («speed» → Need for Speed) y corta el ruido.
**Commits:** `4d63181`

### 2026-11-02 — La tolerancia de erratas escala con lo dictado · fix

**Qué:** las ediciones permitidas al comparar nombres dependen de la longitud de lo dictado —una hasta cinco letras, dos hasta ocho, tres después— y se miden sobre el texto original, no sobre su forma sonora.
**Por qué:** «abre aion» preguntaba «¿Era steam?» porque «aion» está a tres ediciones de «stin», y «baul» ofrecía cinco programas sin relación. Con pocas letras, tres ediciones incluyen casi cualquier palabra.
**Tocó:** `src/shared/grammar.ts` y su spec.
**Aprendido:** el tope hay que medirlo sobre lo dictado, no sobre la forma fonética: esta colapsa las dobles («stiim» → «stim»), acorta el nombre y endurece el límite sin que nadie lo haya pedido. Fue lo que rompió «abre stiim» al primer intento.
**Commits:** `2d30655`

### 2026-11-02 — El error anterior ya no apaga la escucha nueva · fix

**Qué:** el temporizador que devuelve a `idle` tras un error se guarda y se cancela al empezar otra interacción; además, al vencer solo actúa si el estado sigue siendo `error`.
**Por qué:** `listening` pasaba a `idle` de golpe a los pocos segundos de pulsar. `fail()` programaba un `idle` a 4,2 s sin guardar el temporizador, y ese `idle` caía en medio de la escucha siguiente mientras el micrófono seguía abierto.
**Tocó:** `src/app/core/interaction/interaction.ts`, `src/app/app.spec.ts`.
**Aprendido:** un temporizador que escribe estado es una interacción diferida; si no se cancela, compite con la siguiente. No basta con cancelar el desvanecido: cada timer que toca el estado necesita su dueño.
**Commits:** `4547bc2`

### 2026-11-02 — Ocho segundos para contestar · fix

**Qué:** la escucha de una respuesta pasa de 4 a 8 segundos, y una pregunta que se cierra por silencio deja una línea `{event:'answer', failure:'timeout'}`.
**Por qué:** dos preguntas se cerraron sin dejar rastro en el log. Cuatro segundos no daban para leer «Tengo el juego de Steam Age of Mythology: Retold. ¿Lo abro?» y contestar, y el cierre no se registraba, así que era indistinguible de una pregunta que nunca se hizo.
**Tocó:** `src/app/core/interaction/interaction.ts`, `src/app/app.spec.ts`.
**Aprendido:** el caso que disparó el cambio fue «no contesté», no «se cerró solo». Aun así el cierre abrupto y mudo era el problema: el tope puede funcionar como está diseñado y aun así dejar al usuario sin saber qué pasó. Registrar el motivo cuesta una línea y quita la duda.
**Commits:** `0144a63`

### 2026-11-02 — «No te oí» no es «no te entendí» · fix

**Qué:** cuando la transcripción de una respuesta llega vacía, Milo dice «No te oí» en vez de repetir «¿Sí o no?», y lo registra como `failure: "silent"`.
**Por qué:** el VAD abre la respuesta con un solo frame (50 ms), así que un clic o una respiración abren la frase y el proveedor devuelve texto vacío. El bucle lo contaba como respuesta equivocada y reprochaba al usuario algo que hizo el micrófono.
**Tocó:** `src/app/core/interaction/interaction.ts`, `src/app/app.spec.ts`.
**Aprendido:** dos fallas distintas necesitan dos mensajes. «No te oí» habla del micro; «¿Sí o no?» habla de la respuesta. Distinguirlas no alarga la espera porque comparten el tope de intentos.
**Commits:** `f109dee`

### 2026-11-02 — Pedir Unbound ya no abre Most Wanted · fix

**Qué:** cuando un nombre solo encaja recortando el final, la orden se contrasta con lo instalado antes de ejecutar; si hay algo parecido que no es lo resuelto, se pregunta en vez de abrir.
**Por qué:** «abre need for speed unbauund» abrió Most Wanted. El alias corto «need for speed» encajó por recorte y `matchTarget` no mira el índice, así que acertó en el mapa equivocado. Abrir lo que nadie pidió es el fallo que este proyecto no acepta.
**Tocó:** `src/shared/{grammar.ts,grammar.spec.ts}`, `src/app/core/orders/orders.ts`, `src/app/app.spec.ts`, `docs/BACKLOG-FASE-4.md` (D40).
**Aprendido:** el recorte existe para «spotify ponme música», y es la única coincidencia que puede estar mirando el mapa equivocado. Los datos del recorte solo viajan cuando lo hubo, así que una acción exacta conserva su forma y sus tests.
**Commits:** `3d8c279`

### 2026-11-01 — Si no entiende, lo vuelve a escuchar · feat

**Qué:** cuando una orden no produce ni acción ni pregunta, el mismo audio se transcribe otra vez con el vocabulario del léxico **y** el de lo instalado, y con el refuerzo subido de 1.5 a 4.
**Por qué:** el spanglish no tiene regla —«y for espimos guantes» por «need for speed most wanted»— y la variante cambia en cada intento; reintentar la petición es lo único que ataca el problema donde nace.
**Tocó:** `src/shared/ipc.ts` (`SpeechClip.retry`), `electron/{main.ts,stt/transcriber.ts}`, `core/{orders,interaction}`, `app.spec.ts`, `docs/BACKLOG-FASE-4.md` (D39).
**Aprendido:** `missed` no puede ser «el parser no entendió» a secas: una acción que falla al ejecutarse también es `failed`, y reintentar ahí sería pagar por nada. Se dispara solo cuando no hubo acción **ni** pregunta. La frase se repite sin que el usuario hable dos veces.
**Commits:** `17d8f1e`

### 2026-11-01 — El parecido compara cómo suena · fix

**Qué:** antes de calcular parecido, el texto pasa a su forma sonora (`ph`→`f`, `h` muda fuera, `y`→`i`, `ck`/`qu`→`k`, `d` final a `t`, dobles colapsadas). «age of mitology retalt» ya encuentra «Age of Mythology: Retold».
**Por qué:** el dictado escribe los nombres ingleses como los pronuncia un hispanohablante, y la distancia de letras castigaba esas dos palabras a la vez; contención exige que coincidan todas.
**Tocó:** `src/shared/grammar.ts` y su spec.
**Aprendido:** la regla no toca vocales ni iguala consonantes que suenan distinto, y solo afecta al parecido: `matchTarget` sigue estricto, así que el peor caso es una pregunta de más (D29). El caso global del spanglish no se resuelve aquí, solo se hace menos frecuente.
**Commits:** `f421713`

### 2026-11-01 — Lo que se oye al pulsar también cuenta · fix

**Qué:** los frames de calibración se pasan por el VAD en cuanto existe el umbral, y el suelo de ruido sale del percentil 25 en vez de la mediana. Un «sí» dicho al pulsar el atajo ya se transcribe.
**Por qué:** tres veces en el log la respuesta llegó vacía (`heard: ""`) porque la palabra caía entera en los 450 ms sordos del arranque; y con la mediana, hablar durante la calibración subía el umbral por encima de la propia voz.
**Tocó:** `src/app/core/audio/{vad.ts,vad.spec.ts,capture.ts}`, `docs/BACKLOG-FASE-4.md` (D38).
**Aprendido:** el audio nunca se perdió —`chunks` se llena desde el primer frame—, lo que se perdía era el veredicto. Y el mismo fallo explicaba dos síntomas: la respuesta vacía y la burbuja que se desvanecía sola, porque ese camino hace `startFade()`.
**Commits:** `038b87d`

### 2026-11-01 — El proveedor de voz recibe el vocabulario del léxico · feat

**Qué:** cada transcripción manda al proveedor `keywords` con las palabras de los nombres aprendidos, en términos sueltos y con intensificador decimal 1.5; además `parseAnswer` limpia la puntuación pegada a cada palabra, así que «No. Cierra, no.» ya es un no.
**Por qué:** «need for speed most wanted» llegaba como «y for espimos guantes» —fonética española sobre un título inglés— y la variante cambiaba en cada intento, así que ningún alias lo arreglaba. Y un punto en medio de la respuesta la convertía en `unrecognized`.
**Tocó:** `src/shared/{stt-hints.ts,stt-hints.spec.ts,grammar.ts}`, `electron/{main.ts,stt/transcriber.ts}`, `docs/BACKLOG-FASE-4.md` (D37).
**Aprendido:** la documentación del proveedor marca el intensificador como exponencial y pide términos sueltos, sin números y sin palabras corrientes: mandar «most wanted» entero no refuerza nada. La contrapartida es que solo cubre lo que ya está en el léxico; un juego nunca abierto no tiene refuerzo la primera vez.
**Commits:** `4cab539`

### 2026-11-01 — La orden espera al léxico · fix

**Qué:** `run()` y `confirm()` esperan la primera lectura del léxico. Antes, una orden dictada en ese hueco se decidía con el mapa vacío: caía al índice del equipo y preguntaba por algo que ya estaba guardado.
**Por qué:** el log lo midió. La misma frase resolvió a las 19:48:00 y preguntó «¿Lo abro?» a las 19:48:58, con la entrada en disco y sin ambigüedad en el archivo.
**Tocó:** `src/app/core/orders/{orders.ts,orders.spec.ts}`, `src/shared/diagnostics.ts` (campo `known`), `src/app/app.spec.ts`.
**Aprendido:** el registro se pagó solo en su primera sesión real. Y el dato que faltaba era cuántos nombres conocía Milo en ese instante: sin él, «no lo sabía» y «lo sabía y aun así no resolvió» se ven idénticos.
**Commits:** `a015294`

### 2026-11-01 — Cada orden deja rastro en log-errors.log · feat

**Qué:** el renderer manda al main una línea JSON por evento —orden, respuesta y fallo de voz— con lo transcrito, lo que decidió el parser, los candidatos, lo que dijo la burbuja, la acción y el resultado; el main la escribe en `log-errors.log`, junto a `lexicon.json`, y rota a 512 KB.
**Por qué:** diagnosticar una prueba fallida dependía de que recordaras qué dijiste; hoy hicimos a mano un spec temporal para medir doce formas de decir «AION 2», y eso no escala.
**Tocó:** `src/shared/diagnostics.ts` y su spec, `src/shared/ipc.ts`, `electron/{diagnostics,main,preload}.ts`, `core/{orders,interaction}`, `core/milo/milo-bridge.ts`, `docs/BACKLOG-FASE-4.md` (D33).
**Aprendido:** en desarrollo se guarda todo y en la app instalada solo los fallos: el archivo que crece con cada acierto es el que nadie lee. Y va junto al léxico, no en `AppData`, porque esa carpeta ya la eligió el usuario y sabe abrirla.
**Commits:** `845cb04`
**Falta:** usarlo en una sesión real de `npm run dev`.

### 2026-11-01 — Milo abre los juegos de Steam · feat

**Qué:** los juegos instalados de Steam entran al índice —leídos de `libraryfolders.vdf` y de los `appmanifest_*.acf`— y se abren por `appid` con `steam://rungameid/<n>`; la pregunta dice «juego de Steam» y el sí lo aprende con su número.
**Por qué:** abrir un juego es lo único que Steam deja hacer sin registro, sin shell y sin módulo nativo (D27), y sin la etiqueta «¿Abro Counter-Strike?» no distinguía un juego de una carpeta (D28).
**Tocó:** `src/shared/{vdf,steam}.ts` y sus specs, `{actions,destinations,grammar,lexicon,installed}.ts`, `app/core/orders`, `electron/{app-index,executor}.ts`, `features/settings`, `docs/{BACKLOG-FASE-4,ARQUITECTURA,RECORRIDO-DEL-CODIGO}.md`.
**Aprendido:** aprender un juego obligó a que `Destination` supiera expresar un `appid` (D32): la confirmación deducía el destino de la acción y solo sabía escribir la ruta o la URL. El formato del léxico no cambia de versión por eso, solo gana un `kind`. Y el estado del manifiesto se pide por bit y no por número: `6` y `68` también están instalados.
**Commits:** `bc9ac87`, `4e02efe`
**Falta:** dictar «abre counter» en la ventana real. El parser está medido contra los archivos del equipo (3 bibliotecas, 18 manifiestos, 16 juegos), pero nadie ha abierto un juego por voz.

### 2026-11-01 — La documentación se separa por ciclo de vida · docs

**Qué:** `docs/historial/` pasa a `docs/archivo/`, `BACKLOG-FASE-3.md` se archiva con su fase cerrada y `HISTORIAL.md` baja de 345 a 150 líneas moviendo 19 entradas a `docs/archivo/2026.md`.
**Por qué:** la misma palabra nombraba lo vivo y lo congelado, y `docs/` mezclaba documentos que se reescriben con documentos que no se tocan: abrir la carpeta obligaba a preguntar «¿esto sigue vivo?».
**Tocó:** `HISTORIAL.md`, `docs/archivo/{2026.md,BACKLOG-FASE-3.md}`, `scripts/check-history.mjs`, `AGENTS.md`, `README.md`.
**Aprendido:** el backlog cerrado no se borra: D1–D16 solo viven ahí, y `ARQUITECTURA` guarda las once decisiones técnicas, no las de producto. Y la memoria de ayer daba por roto el encoding de `2026.md`; medido en bytes era UTF-8 limpio — lo que se veía roto era PowerShell leyendo UTF-8 como ANSI.
**Commits:** `0b03f84`

### 2026-11-01 — El flujo de Milo, dibujado y con la precedencia escrita · docs

**Qué:** `docs/ARQUITECTURA.md` cambia el diagrama ASCII por un Mermaid del recorrido completo —atajo, micrófono, gramática, léxico, índice, lista, confirmación y ejecución— y añade la tabla de precedencia que antes solo existía en la cabeza: exacto, recorte, una edición, prefijo, contención, distancia, y el nombre disputado que no resuelve.
**Por qué:** la tabla de estado decía «fase 4 planificada» con el corte 2 ya cerrado, y el orden de decisión no estaba en ningún sitio: hoy se pagó en tres dudas seguidas sobre qué capa manda.
**Tocó:** `docs/ARQUITECTURA.md`.
**Aprendido:** un diagrama de imagen se queda viejo en dos commits; uno de texto se revisa en el diff. Los niveles 1-3 ejecutan y los 4-6 solo preguntan: esa es la línea que protege de abrir lo que nadie pidió.
**Commits:** `0757c0c`

### 2026-11-01 — Un alias repetido a mano ya no lo decide el archivo · fix

**Qué:** si dos entradas del léxico reclaman el mismo nombre con destinos distintos, ese nombre deja de resolver y cae en la lista de candidatos; antes `toDestinationMap` se quedaba con la última y abría la que el orden del archivo dijera.
**Por qué:** el léxico vive en `Documentos\Milo` para poder editarlo a mano, así que un duplicado existe aunque `applyEntry` nunca lo escriba. Tú lo viste al borrar entradas: el archivo manda más de lo que parece.
**Tocó:** `src/shared/{lexicon.ts,lexicon.spec.ts}`, `src/app/core/orders/orders.ts`, `src/app/app.spec.ts`, `docs/BACKLOG-FASE-4.md` (D31).
**Aprendido:** la lista de `Orders` tuvo que pasar a recorrer las **entradas** y no el mapa: si el nombre se cae del mapa para no resolver, del mapa tampoco se puede ofrecer. Y dos entradas que apuntan al mismo destino no se disputan nada: tratarlas como conflicto habría preguntado por nada.
**Commits:** `e5da320`

### 2026-11-01 — La lista junta léxico e instalado, y un alias no se pisa · fix

**Qué:** cuando el nombre dictado encaja con dos o más programas, la lista los enseña todos aunque unos vengan del léxico y otros del índice; antes, un empate en el léxico se quedaba en «no conozco». Y si el guardado choca con un nombre que ya es de otro programa, Milo abre lo elegido y lo dice: «No lo guardé: «w» ya es de otro programa.»
**Por qué:** el caso medido: «world of warcraft» + «world of warcraft classic» en el léxico → «abre warcraft» no preguntaba nada; y el conflicto de D25c era invisible, se abría sin mencionarlo.
**Tocó:** `src/app/core/orders/{orders.ts,orders.spec.ts}`, `src/app/app.spec.ts`, `docs/BACKLOG-FASE-4.md` (D25c, D30).
**Aprendido:** el conflicto de guardado es casi inalcanzable por sí solo — la pista del léxico intercepta antes que el índice, y el destino del candidato coincide con el del dueño. Lo que sí ocurre es el empate del léxico, que es el que pedía lista. Y `as unknown as MiloBridge` en el spec es deuda consciente: tipar los cien métodos del puente para usar cinco no paga.
**Commits:** `506c83c`

### 2026-11-01 — Una palabra dentro del nombre ya es una pista · fix

**Qué:** «abre warcraft» ya no responde «no conozco warcraft»: cuando lo dictado son palabras completas y seguidas dentro de un nombre conocido (mínimo tres letras), Milo pregunta «¿Era world of warcraft?» o enseña la lista de los que la contienen.
**Por qué:** la palabra estaba dentro del nombre y la búsqueda solo miraba el nombre entero, el recorte por el final y la distancia de edición.
**Tocó:** `src/shared/{grammar,grammar.spec,installed,installed.spec}.ts`, `docs/BACKLOG-FASE-4.md` (D29).
**Aprendido:** la contención no entra en `matchTarget`: ese es el camino que ejecuta, y un nombre parcial abriendo solo es abrir el programa equivocado (con WoW y sus dos PTR en el disco, el equivocado seguro). Se acepta «abre world» ofreciendo de más porque el peor caso es una pregunta, no una acción. Las siglas que no son palabras del nombre («wow») siguen pidiendo alias.
**Commits:** `9bd93d6`

### 2026-11-01 — La lista de parecidos: tres filas, «otros» y elegir por voz · feat

**Qué:** cuando varias apps instaladas encajan con lo dictado, Milo ofrece tres filas numeradas y «y N más · di «otros»»; «el dos» abre la segunda y aprende el alias con su nombre real, «otros» pasa de página con diez segundos de lectura por página, y un número fuera de rango dice cuáles hay sin abrir nada.
**Por qué:** con tres «World of Warcraft» en este equipo, callar o elegir uno en silencio era adivinar; y los cuatro segundos de un «sí o no» no dan para leer tres nombres.
**Tocó:** `src/shared/{installed,installed.spec,grammar}.ts`, `src/app/core/{orders,interaction}`, `src/app/features/bubble/*`, `src/app/{app.ts,app.html,app.spec.ts}`, `docs/BACKLOG-FASE-4.md`.
**Aprendido:** el orden reutiliza la distancia de edición **y** la regla del prefijo: «counter» nunca llega a «Counter-Strike» por ediciones, pero sí por prefijo. La página vive en el bucle y no en `Orders`: si quien pinta las filas y quien cuenta la página fueran distintos, «el dos» abriría lo que no señala. Verificado en la ventana real: la lista salió, «otros» paginó y «no» la cerró. El conflicto de alias sigue sin convertirse en lista (D25c).
**Commits:** `badb9fc`, `975a036`

### 2026-11-01 — El léxico se lee contraído, con el número de alias a la vista · feat

**Qué:** cada programa ocupa una fila contraída con el número de alias («1 alias» / «sin alias»); al pulsarla se despliegan sus variantes, cada una borrable por separado. Las filas sin alias no son pulsables porque no hay nada que abrir, y el destino solo se escribe cuando dice algo distinto del nombre: «spotify» ya no lleva «Spotify» al lado.
**Por qué:** con las variantes siempre visibles, la lista crecía y el «Quitar» del programa quedaba pegado a las etiquetas; y el nombre repetido como subtítulo era ruido, no información.
**Tocó:** `src/app/features/settings/{settings.html,settings.scss,settings.ts,settings.spec.ts}`.
**Aprendido:** el conteo no es decoración: con la fila cerrada es la única señal de que hay un alias guardado, así que sin él la contracción esconde justo lo que el usuario quiere auditar. Y el destino se compara normalizado con el nombre: se oculta cuando coincide y se queda cuando aporta (un alias con su dominio).
**Commits:** `54b8493`, `1d7398a`

### 2026-11-01 — Ajustes por categorías, ventana a la medida y filas legibles · feat

**Qué:** Ajustes pasa a tres categorías —Voz · Lo que entiende · Dónde guarda—, la ventana se dimensiona sobre el área útil de la pantalla (55 % × 85 %, mínimo 520 × 620) y ya se puede redimensionar, y cada programa ocupa una fila con su destino y sus alias debajo. Borrar un programa pide dos pulsaciones porque se lleva sus alias.
**Por qué:** con el léxico crecido, la columna única dejaba el alta bajo el pliegue en una ventana fija de 480 × 720, y el «Quitar» del programa quedaba entre las etiquetas de alias sin decir qué borraba.
**Tocó:** `electron/settings.ts`, `src/app/features/settings/*`, `angular.json` (aviso de estilos por componente: 4 → 6 kB), `docs/BACKLOG-FASE-4.md`.
**Aprendido:** se verificó con capturas reales por CDP de las pestañas Voz y Lo que entiende, no solo con tests: el DOM decía «cabe» y la captura lo confirmó. La pestaña inicial es siempre Voz; saltar automáticamente al léxico desorienta a quien entra a cambiar la clave.
**Commits:** `431dc25`, `221c51a`

### 2026-10-31 — El léxico aprende alias y se puede deshacer · feat

**Qué:** cada programa pasa a ser una fila con **nombre canónico y alias** (formato v2, migración de v1 al vuelo): «stiim» → `steam`. La pregunta usa el canónico, el alias se guarda al confirmar y la burbuja enseña «Aprendí «stiim» como steam · Deshacer»; Ajustes lista los alias uno a uno, borrables por separado.
**Por qué:** guardar solo el nombre real hacía preguntar cada vez que el STT variaba; guardar la variante suelta hacía preguntar «¿Era stiim?». Con canónico + alias se cumplen las dos cosas, y sin deshacer un alias equivocado abre lo incorrecto para siempre.
**Tocó:** `src/shared/{lexicon,lexicon.spec,ipc}.ts`, `electron/{lexicon-store,main,preload}.ts`, `src/app/core/{orders,interaction,milo}`, `src/app/{app.ts,app.html,app.spec.ts}`, `features/{bubble,settings}`, `docs/{ARQUITECTURA,BACKLOG-FASE-4}.md`.
**Aprendido:** un alias que ya es de otro programa se rechaza con `conflict` en vez de pisarse: un nombre que significa dos cosas es una pregunta. Y el deshacer tiene que estar donde se ve el error —la burbuja, en ese momento—, no solo en Ajustes.
**Commits:** `55822de`

### 2026-10-31 — Milo busca en lo instalado y aprende si le dices que sí · feat

**Qué:** el proceso main indexa el menú Inicio —**93 programas** de 106 accesos, tras quitar ruido y duplicados— y el renderer lo consulta al arrancar y otra vez cuando una búsqueda falla. Si la orden no está en el léxico pero el programa sí está instalado, Milo pregunta «Tengo Steam instalado. ¿Lo abro?» y **solo guarda el nombre real** cuando contestas que sí.
**Por qué:** la fase 3 prometió «pregunta y guarda» y cumplió solo la mitad, y Milo no sabía nada de lo que hay en el equipo.
**Tocó:** `src/shared/{installed,ipc,grammar}.ts`, `electron/{app-index,main,preload}.ts`, `src/app/core/{orders,interaction,milo}`, `src/app/app.spec.ts`, `docs/BACKLOG-FASE-4.md`.
**Aprendido:** el índice no se cachea: leer un centenar de accesos tarda milisegundos y un índice guardado miente en cuanto instalas algo. Guardar también lo que devolvió el dictado parecía buena idea y está medido que no: con `stiim` y `steam` guardados, «abre estim» preguntaba «¿Era stiim?» en vez de nombrar el programa.
**Commits:** `b5fe03f`, `2e3779e`

### 2026-10-31 — La fase 4 se llama encontrar y elegir · docs

**Qué:** nuevo `docs/BACKLOG-FASE-4.md`: índice de lo instalado (menú Inicio y manifiestos de Steam), sugerencia con confirmación, lista de tres candidatos con «otros» y elección por número, y `openSteamGame` con `appid` entero. Reordena el roadmap: multimedia pasa a la fase 5 y contexto a la 6.
**Por qué:** la fase 3 terminó preguntando «¿Era spotify?» sin guardar nada, y Milo no sabía nada de lo que hay en el equipo. La fase 4 paga esa promesa y deja que decida el usuario entre lo encontrado, no el algoritmo.
**Tocó:** `docs/BACKLOG-FASE-4.md`, `docs/ARQUITECTURA.md`, `README.md`, `AGENTS.md`.
**Aprendido:** la ventana de 340 × 340 fija el diseño del producto: caben tres candidatos, no cinco. Y el tope de 4 s de la confirmación no da para leer: la lista necesita su propio reloj o la pregunta se cierra mientras estás leyendo.
**Commits:** `52e5871`

### 2026-10-31 — Milo se habla en español, y es una decisión · docs

**Qué:** `LANGUAGE = 'es'` deja de figurar como deuda: pasa a ser la decisión 11 de `ARQUITECTURA`, con la razón técnica —la gramática solo conoce verbos en español, así que detectar idioma en el STT no arregla nada— y el precio aceptado: quien dicte en inglés recibe un «no te entendí».
**Por qué:** la auditoría #8 lo listaba como pendiente y no lo era; dejarlo así invitaba a «arreglarlo» con un flag que habría empeorado el diagnóstico sin cambiar el resultado.
**Tocó:** `docs/{ARQUITECTURA,BACKLOG-FASE-3}.md`, `electron/stt/transcriber.ts`.
**Aprendido:** una deuda mal etiquetada cuesta más que un bug: alguien la «arregla» y rompe otra cosa, o se pasa la vida esperando un trabajo que no era. Nombrarla decisión, con su contrapartida, la saca del montón de pendientes.
**Commits:** `7055bd4`

### 2026-10-31 — El aviso de atajo ocupado llega al arrancar · fix

**Qué:** si el atajo configurado ya lo tiene otro programa, Milo lo dice nada más abrir. El main guarda el resultado del registro y la ventana lo pregunta con `getStartupHotkey()`; el push de `milo:hotkey-failed` queda solo para los cambios hechos desde Ajustes. De paso, una combinación que el sistema no entiende se trata como registro inválido en vez de tumbar el arranque.
**Por qué:** el atajo se registra antes de crear la ventana, así que el aviso se enviaba al vacío; el usuario solo notaba que pulsar no hacía nada. Y `globalShortcut.register` lanza con un acelerador ilegible: con el nuevo orden, un `config.json` roto dejaba a Milo sin ventana.
**Tocó:** `src/shared/ipc.ts`, `electron/{main,preload,hotkey}.ts`, `src/app/{app.ts,app.spec.ts}`, `src/app/core/{milo/milo-bridge.ts,interaction/interaction.ts}`, `docs/{ARQUITECTURA,BACKLOG-FASE-3}.md`.
**Aprendido:** un aviso que necesita a la ventana no puede depender del orden de arranque: o se encola, o se pregunta. Preguntar gana, porque una ventana recreada vuelve a saberlo sin que nadie lo recuerde. La sonda de la ventana real encontró lo que el build no: `register()` lanza, no devuelve `false`.
**Commits:** `d273b45`, `f746143`

### 2026-10-31 — La fase 3 entra en los documentos · docs

**Qué:** `ARQUITECTURA`, `RECORRIDO`, `README` y `AGENTS.md` describen las órdenes: catálogo cerrado, gramática en tres pasos, léxico y su ubicación, estado `asking` y confirmación hablada. De paso se corrige el comentario de `capture.ts`, que seguía diciendo que el PCM no viajaba al main.
**Por qué:** los documentos describían un Milo sin manos y la fase 3 se las dio; un mapa que miente cuesta más que no tenerlo.
**Tocó:** `docs/ARQUITECTURA.md`, `docs/RECORRIDO-DEL-CODIGO.md`, `README.md`, `AGENTS.md`, `src/app/core/audio/capture.ts`.
**Aprendido:** la decisión 8 de `ARQUITECTURA` estaba escrita como deuda de la fase 3, y la fase 3 la resolvió al revés: no rehizo `acting`, lo dejó sin uso porque abrir tarda milisegundos. La nota se reescribió en vez de borrarse, que es lo que evita que el mapa vuelva a envejecer en silencio.
**Commits:** `366e553`
**Falta:** probar con voz «no», «cancela», el tope de 4 s y el reintento; el diálogo de carpetas a mano.

### 2026-10-31 — Lo que Milo aprende se puede guardar en otro sitio · feat

**Qué:** el léxico sale de `userData`: por defecto vive en `Documentos\Milo\lexicon.json`, el puntero queda en `config.json` y Ajustes enseña la ruta y deja moverlo a otra carpeta, llevándose los nombres y borrando el anterior.
**Por qué:** es el único estado de Milo que no es secreto y que el usuario puede querer ver, copiar o respaldar; en una carpeta elegida por él, eso deja de ser un deseo.
**Tocó:** `electron/{lexicon-store,main,preload,settings}.ts`, `src/shared/{ipc,lexicon}.ts`, `core/milo/milo-bridge.ts`, `features/settings/`, `docs/BACKLOG-FASE-3.md`.
**Aprendido:** mover datos del usuario es una secuencia, no un `mv`: escribir, releer, apuntar y borrar al final, para que un corte deje dos copias y nunca cero. La migración del primer arranque hace lo mismo, y si falla apunta al archivo viejo en vez de borrar nada. El diálogo de carpetas no se puede automatizar: la verificación llamó al canal que usa el botón.
**Commits:** `7b4cd09`
**Falta:** llevar la fase 3 a `ARQUITECTURA`/`RECORRIDO`/`README` (commit 8).

### 2026-10-31 — El léxico se ve, se borra y se amplía · feat

**Qué:** Ajustes estrena «Lo que Milo entiende»: la lista de lo aprendido con su «Quitar», los diez destinos de fábrica en un desplegable, y un alta de alias que acepta una web escrita o un programa elegido con el diálogo de Windows (`milo:pick-app`).
**Por qué:** una URL o una ruta dictadas se transcriben fatal (D8), así que el alta va con teclado; y sin ver la lista, un alias equivocado no se puede quitar, que era la mitad del argumento de D2.
**Tocó:** `src/app/features/settings/`, `src/shared/ipc.ts`, `electron/{main,preload,settings}.ts`, `src/app/core/milo/milo-bridge.ts`, `docs/BACKLOG-FASE-3.md`.
**Aprendido:** `styles.scss` apaga el scroll de `html`/`body` porque la ventana de Milo es transparente: cualquier ventana con más contenido del que cabe necesita su propia caja con `overflow-y`, o el botón de guardar queda fuera sin manera de llegar. Los 580 px tampoco daban para el léxico: pedía 720. Y el script de verificación pulsó el primer «Quitar» de la lista, que era un `spotify` real del usuario: un script que toca datos del equipo no puede elegir «el primero» sin comprobar cuál es.
**Commits:** `2f82659`, `22dfd81`
**Falta:** llevar la fase 3 a `ARQUITECTURA`/`RECORRIDO`/`README` (commit 8).

### 2026-10-31 — La pregunta se contesta hablando · feat

**Qué:** cuando Milo duda, abre el micrófono él solo y escucha un «sí», un «no» o un «cancela» con tope duro de cuatro segundos; el sí ejecuta la acción sugerida, el no y la (x) no ejecutan nada, y una orden nueva mata la pregunta.
**Por qué:** una pregunta que no se puede contestar con la voz obliga a escribir una URL o a repetir la orden entera, que es justo lo que falla cuando el dictado ya falló una vez.
**Tocó:** `src/shared/grammar.ts`, `core/audio/{vad,capture}.ts`, `core/orders/orders.ts`, `core/interaction/interaction.ts`, `features/bubble/`, `app.{ts,html}`, `docs/BACKLOG-FASE-3.md`.
**Aprendido:** el tope de 4 s tiene que ser total y no de la espera: con `maxWaitMs` + `maxSpeechMs` por separado, quien empieza a hablar a los 3,9 s alarga la escucha otros 4 s. La calibración del VAD no es tiempo gratis: 300 ms de calibración más 150 ms de inicio se comían un «sí» de 300 ms, y el fallo se veía como «a veces funciona». El test de la máquina de estados dejó de pasar al añadir un `await` a `Orders`: contar microtareas acopla el test a cómo esté troceada la implementación.
**Commits:** `06ede64`, `449d74b`
**Falta:** ajustes con el léxico y llevar la fase 3 a `ARQUITECTURA`/`RECORRIDO`/`README`.

### 2026-10-31 — Órdenes por voz: fase 3 a medias · feat

**Qué:** Milo ejecuta lo que le dices: abrir una web, abrir un programa instalado y moverse entre pantallas. Hay catálogo cerrado de acciones, gramática verbo+objeto, léxico propio en `lexicon.json` y estado `asking` para preguntar cuando duda.
**Por qué:** el objetivo real no era un compañero que conversa sino un ejecutor de órdenes; el roadmap lo tenía al revés y la fase 3 se replanteó antes de escribir código.
**Tocó:** `src/shared/{actions,grammar,destinations,lexicon,displays,ipc}.ts`, `electron/{executor,lexicon-store,main,preload,settings,window}.ts`, `src/app/core/{orders,interaction}`, `features/mascot`, `docs/BACKLOG-FASE-3.md`.
**Aprendido:** con seseo el dictado escribe "sierra" por "cierra" siempre, y la misma orden llegó como `spotify`, `sputify` y `putifique`: el nombre tolera una letra y recorta por el final. Girar un círculo no se ve; la duda necesita movimiento.
**Commits:** `1f5de44..f253496`
**Falta:** responder sí/no por voz, ajustes con el léxico, y llevar esto a `ARQUITECTURA`/`RECORRIDO`/`README`.
