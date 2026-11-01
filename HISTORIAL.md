# Historial de cambios — MiloPet

Registro de lo que se construyó, en orden inverso (lo más nuevo arriba).
Una entrada por tarea, máximo 18 líneas: el detalle vive en el commit.
Al pasar de 350 líneas, las entradas antiguas se archivan en `docs/historial/`.
Antes del 2026-10-29 están en [`docs/historial/2026.md`](docs/historial/2026.md).
---

## Historial

### 2026-11-01 — El flujo de Milo, dibujado y con la precedencia escrita · docs

**Qué:** `docs/ARQUITECTURA.md` cambia el diagrama ASCII por un Mermaid del recorrido completo —atajo, micrófono, gramática, léxico, índice, lista, confirmación y ejecución— y añade la tabla de precedencia que antes solo existía en la cabeza: exacto, recorte, una edición, prefijo, contención, distancia, y el nombre disputado que no resuelve.
**Por qué:** la tabla de estado decía «fase 4 planificada» con el corte 2 ya cerrado, y el orden de decisión no estaba en ningún sitio: hoy se pagó en tres dudas seguidas sobre qué capa manda.
**Tocó:** `docs/ARQUITECTURA.md`.
**Aprendido:** un diagrama de imagen se queda viejo en dos commits; uno de texto se revisa en el diff. Los niveles 1-3 ejecutan y los 4-6 solo preguntan: esa es la línea que protege de abrir lo que nadie pidió.
**Commits:** _pendiente_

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

### 2026-10-29 — Revisión de la documentación tras cerrar la fase 2 · docs

**Qué:** `README` pasa de "fase 1, no hay micrófono" a fase 2 con micrófono, VAD, transcripción y ajustes; añade cómo configurar la clave y dónde vive. `RECORRIDO` corrige lo que la fase 2 movió: `MessageTone`, tiempos en `interaction.ts`, arranque de dos ventanas, tipos del contrato, `lockPermissions`, `backgroundThrottling`, numeración del viaje y el glosario (STT ya no es solo Whisper).
**Por qué:** los documentos describían un Milo que ya no existe; el propio `AGENTS.md` decía que no había micrófono.
**Tocó:** `README.md`, `AGENTS.md`, `docs/ARQUITECTURA.md`, `docs/RECORRIDO-DEL-CODIGO.md`.
**Commits:** `22a0bdb`

### 2026-10-29 — El proveedor de voz pasa a Deepgram por bloqueo regional · fix

**Qué:** Groq respondía 403 en la consola y en la API desde esta red, así que la transcripción se movió a Deepgram: `POST /v1/listen` con el WAV en el cuerpo (no multipart), `model=nova-2`, `language=es`, `smart_format`. La clave se guarda como `deepgram`.
**Por qué:** el 403 no era de la clave —OpenAI contesta lo mismo desde aquí con `unsupported_country_region_territory`— y el mapeo lo confundía con "clave no válida", mandando a revisar algo que estaba bien.
**Tocó:** `electron/stt/transcriber.ts`, `electron/main.ts`, `src/shared/ipc.ts`, `core/stt/failure.ts`, `features/settings/`, tests y `docs/`.
**Aprendido:** `/v1/models` de Deepgram es público y responde 200 sin token: la primera validación guardaba claves inventadas. La buena es `/v1/auth/token`. Un 403 merece un fallo propio (`blocked`) y no `auth`.
**Commits:** `9dd8e6b`

### 2026-10-29 — Voz a texto con Groq y ajustes para la clave · feat

**Qué:** `thinking` deja de ser un temporizador: el PCM de la frase viaja por IPC, el main lo convierte en WAV y lo manda a Groq (`whisper-large-v3-turbo`, `es`), y la burbuja enseña lo transcrito. Estrena la ventana de ajustes (`?settings=1`, otro componente raíz) para que cada usuario ponga su clave, cifrada con `safeStorage`.
**Por qué:** una clave dentro del instalador la paga y la extrae cualquiera; BYOK es lo único que permite distribuir Milo sin backend propio.
**Tocó:** `src/shared/ipc.ts`, `src/shared/audio.ts` y su spec, `electron/stt/transcriber.ts`, `electron/secrets.ts`, `electron/settings.ts`, `electron/main.ts`, `preload.ts`, `window.ts`, `src/app/core/{interaction,stt}`, `features/settings/`, `app.ts`, `app.html`, `main.ts`, `tsconfig.electron.json`, `docs/`.
**Aprendido:** `bootstrapApplication` engancha al elemento que coincide con el selector: sin `<app-settings>` en el DOM la ventana arranca vacía y sin un solo error. `safeStorage.isEncryptionAvailable` está obsoleto en Electron 45; la API buena es `isAsyncEncryptionAvailable` + `encryptStringAsync`.
**Commits:** `9deb1d3`

### 2026-10-29 — Oídos reales: micrófono y VAD · feat

**Qué:** El bucle de interacción sale de `app.ts` a `core/interaction/`, y `listening` deja de ser un `setTimeout(1500)`: abre el micrófono con `getUserMedia`, calibra el ruido de fondo 300 ms y cierra la frase por energía. Sin voz vuelve a `idle` sin mensaje.
**Por qué:** `globalShortcut` no emite la tecla soltada, así que el silencio es el único botón de parar que existe; sin VAD, Milo se queda escuchando para siempre.
**Tocó:** `src/app/core/audio/vad.ts` y su spec, `core/audio/capture.ts`, `core/interaction/interaction.ts`, `app.ts`, `app.spec.ts`, `features/bubble/bubble.ts`, `electron/window.ts`, `docs/ARQUITECTURA.md`, `docs/RECORRIDO-DEL-CODIGO.md`.
**Aprendido:** Medido en la ventana empaquetada: `file://` es contexto seguro, el permiso sale `granted`, `getUserMedia` devuelve pista y `AudioContext` corre a 48 kHz con ruido de fondo ≈0,0055 RMS. `setInterval` y no rAF: con la ventana tapada el rAF se detiene y el VAD no cortaría.
**Commits:** `e6493d1..b4bf50a`

### 2026-10-29 — Ojos más chicos y separación constante al mirar · fix

**Qué:** Los ojos bajan al 90 % del dibujo original, y las dos escalas que los mueven —la perspectiva de la mirada y el 6 % de `listening`— anclan el borde interno de cada ojo en vez de su centro.
**Por qué:** se veían grandes, y al seguir el cursor el ojo lejano se separaba un 31 % (10,3 → 13,5 unidades del viewBox): se leía más lejos de lo que estaba.
**Tocó:** `src/app/features/mascot/mascot.html`, `mascot.scss`, `docs/ARQUITECTURA.md`.
**Aprendido:** escalar desde el centro corre los dos bordes internos hacia fuera; anclarlos deja la separación en 10,0 unidades y manda todo el cambio al contorno exterior. Son tres grupos por ojo (`eye-state`, `eye-scaler` y el propio `eye`) porque cada `transform` tiene un solo dueño: estado, mirada y parpadeo.
**Commits:** `c8e1899`, `c64892f`, `84702b8`

### 2026-10-29 — El arrastre pasa por IPC y desaparece la franja muerta · feat

**Qué:** Todo el hotspot arrastra la ventana por tres canales (`dragStart`, `dragMove`, `dragEnd`); el main relee `screen.getCursorScreenPoint()` y mueve con el delta desde el origen, y la posición se guarda una sola vez al soltar.
**Por qué:** `app-region: drag` ignoraba los eventos de puntero, así que el anillo de 14 px que desbloqueaba los clics no arrastraba: el cursor prometía `grab` y el gesto no respondía.
**Tocó:** `src/shared/ipc.ts`, `electron/preload.ts`, `electron/window.ts`, `electron/main.ts`, `src/app/app.ts`, `app.html`, `app.scss`, `app.spec.ts`, `core/milo/milo-bridge.ts`, `docs/ARQUITECTURA.md`, `docs/RECORRIDO-DEL-CODIGO.md`.
**Aprendido:** `getCursorScreenPoint()` y los bounds de la ventana son DIP, así que el `scaleFactor` que la nota anterior daba por obligatorio sobra mientras las coordenadas no crucen IPC; y `moved` deja de servir para guardar porque `setPosition` puede dispararlo en cada paso.
**Commits:** `0fadf92`

### 2026-10-29 - Zonas: anillo de 14 px, alcance dentro de la ventana y marco del mundo · fix

**Qué:** El anillo del arrastre pasa a 14 px y el hotspot a 115×71 px, `GAZE_RANGE` baja a 0,42 para que el círculo de la mirada quepa entero, y el modo dev pinta el borde de la ventana en violeta con su tamaño en píxeles.
**Por qué:** con 8 px el arrastre no arrancaba al entrar rápido, y con 0,8 el alcance caía fuera de la ventana: la perilla no cambiaba nada visible y el overlay dibujaba un arco cortado que parecía un fallo.
**Tocó:** `src/app/app.scss`, `app.html`, `app.ts`, `app.spec.ts`, `features/mascot/gaze.ts` y sus dos tests, `docs/ARQUITECTURA.md`, `docs/RECORRIDO-DEL-CODIGO.md`.
**Aprendido:** la franja que desbloquea la ventana no arrastra: es el techo de `app-region: drag`; y dos tests fijaban el alcance con números propios (0,7 del lado, +150 px), ahora lo derivan de las constantes.
**Commits:** `a227349`, `0f54c88`, `e001f89`

### 2026-10-29 - La mirada sigue al cursor de forma proporcional y continua · feat

**Qué:** Los ojos se desplazan en proporción a la distancia al cursor hasta `GAZE_REACH` (0,25 del lado) y se saturan después; la pareja gana perspectiva (30 % de estrechamiento en el ojo que apunta, 8 % de ensanche en el otro) y seguir usa 100 ms `linear`.
**Por qué:** el vector unitario saturaba la mirada en cuanto el cursor entraba en la ventana, y la transición reiniciada en cada `mousemove` congelaba los ojos y los hacía saltar al detenerse el ratón.
**Tocó:** `src/app/features/mascot/gaze.ts`, `mascot.ts`, `mascot.html`, `mascot.scss`, tests de la mirada, `docs/ARQUITECTURA.md`.
**Aprendido:** un `mousemove` reinicia la transición desde el valor actual, así que con una curva de arranque plano el valor apenas avanza entre eventos; `linear` la convierte en un filtro exponencial. Medido: 200 ms en -15 px, 4 px de avance y 25 px en 100 ms al parar el cursor. Los 18 %/6 % y 420 ms de la entrada anterior quedan sustituidos.
**Commits:** `f86ce85`

### 2026-10-29 - El agarre del arrastre cabe dentro del torso · fix

**Qué:** El hotspot mide lo mismo que el agarre más un anillo de 8 px, y las dos cajas caen dentro de la silueta del torso; la cara vuelve a ser click-through.
**Por qué:** el hotspot medía 58 % y llegaba a la frente, así que el cursor prometía `grab` sobre la cara y el pecho, donde no hay región de arrastre, y el gesto "no respondía" sin lanzar ningún error.
**Tocó:** `src/app/app.scss`, `docs/ARQUITECTURA.md`, `docs/RECORRIDO-DEL-CODIGO.md`.
**Aprendido:** la región `app-region: drag` se traga también el `mousemove` reenviado por `setIgnoreMouseEvents`, así que el anillo exterior es lo que desbloquea la ventana; y `app-region: drag` ignora `border-radius`, comprobado arrastrando desde una esquina fuera de la elipse pintada.
**Commits:** `00827c1`

### 2026-10-29 - Modo dev que colorea las zonas reales · feat

**Qué:** `npm run dev:zones` (o `?zones=1`) pinta el hotspot en azul, el agarre en rojo y, en el SVG, los radios de `GAZE_REACH` y `GAZE_RANGE`.
**Por qué:** dos fallos seguidos vinieron de adivinar rectángulos invisibles: primero el agarre sobre los ojos, después el agarre que no coincidía con el hotspot.
**Tocó:** `src/app/app.ts`, `app.html`, `app.scss`, `app.spec.ts`, `src/app/features/mascot/`, `electron/window.ts`, `package.json`, `docs/RECORRIDO-DEL-CODIGO.md`.
**Aprendido:** el overlay colorea los elementos reales en vez de recalcular la geometría, así que no puede desviarse; y no lleva atajo de teclado porque la ventana es click-through y casi nunca tiene el foco.
**Commits:** `4365c9d`

### 2026-10-29 — La mirada da volumen a la pareja de ojos · feat

**Qué:** Al seguir al cursor, el ojo hacia el que mira se estrecha un 18 % en horizontal y el otro se ensancha un 6 %, con la altura intacta y transición de 420 ms.
**Por qué:** los dos ojos se desplazaban igual y el gesto se leía como un desplazamiento plano, no como una cara que se vuelve.
**Tocó:** `src/app/features/mascot/gaze.ts`, `mascot.ts`, `mascot.html`, `mascot.scss`, tests.
**Aprendido:** `scale` es propiedad individual y se multiplica con el `transform` del parpadeo y el `translate` del barrido sin pisarlos. Medido en Chromium 156: `scale` en un `<g>` de SVG es uniforme y respeta `transform-box: fill-box`. Un escalado uniforme no cambia la forma, así que encoger un ojo solo da dos círculos de distinto tamaño; el giro se lee estrechando en horizontal y dejando la altura quieta.
**Commits:** `e7131be..d9c0656`

### 2026-10-29 — La mirada vuelve al centro despacio · fix

### 2026-10-29 — La mirada vuelve al centro despacio · fix

**Qué:** Al perder el cursor, los ojos regresan al centro en 700 ms con una curva suave; mientras lo siguen responden en 160 ms.
**Por qué:** la vuelta duraba lo mismo que el seguimiento (180 ms) y se sentía mecánica al alejar el ratón.
**Tocó:** `src/app/features/mascot/mascot.scss`, `gaze.ts` y sus dos tests.
**Aprendido:** la región `app-region: drag` deja sin `mousemove` la cara de Milo, así que los ojos se congelan al entrar en el hotspot: es el precio de arrastrarlo por la cara. CSS aplica la duración del estado de destino, así que `[data-gaze='true']` basta para tener dos velocidades sin tocar TypeScript.
**Commits:** `0579f69`

### 2026-10-29 — La mirada crece al acercar el cursor · fix

**Qué:** La deflexión de los ojos ahora crece con la cercanía del cursor (8,3 px en el borde, 10,6 px encima) y se queda al tope dentro del radio muerto entre los dos ojos.
**Por qué:** en la ventana real, acercar el cursor al centro de la cara encogía la mirada hasta cero: la curva escalaba con la distancia.
**Tocó:** `src/app/features/mascot/gaze.ts`, `src/app/features/mascot/mascot.ts`, tests de la mirada.
**Aprendido:** normalizar la dirección sin una magnitud de cercanía apaga la mirada justo cuando el cursor está encima; y entre los ojos la dirección es inestable, así que ahí se conserva la última en vez de recalcular.
**Commits:** `a1305d1`

### 2026-10-29 — La mirada sigue al cursor · feat

**Qué:** Mientras el cursor está dentro de la ventana, los ojos se inclinan hacia él y el barrido automático se apaga; al salir vuelven a barrer solos.
**Por qué:** el usuario quería que Milo mirara al ratón cuando pasa cerca.
**Tocó:** `src/app/features/mascot/`, `docs/`.
**Aprendido:** el renderer solo ve el cursor dentro de su ventana, así que "cerca" es la ventana de 340×340; seguirlo en toda la pantalla pediría sondear `screen.getCursorScreenPoint()` desde main y un canal IPC nuevo. La mirada usa `translate` para sumarse al `transform` de los estados.
**Commits:** `d17a58c`

### 2026-10-29 — Cara de Milo: ojos sin pupila y boca oculta · feat

**Qué:** El personaje pierde orejas, cachetes y pupilas; cada ojo es una forma blanca con óvalo en reposo y párpado de enojo solo al fallar, la mirada barre y la boca apenas aparece.
**Por qué:** el usuario quería un gesto anime sentido, con los ojos como única animación.
**Tocó:** `src/app/features/mascot/mascot.html`, `src/app/features/mascot/mascot.scss`, `docs/RECORRIDO-DEL-CODIGO.md`.
**Aprendido:** una animación gana a cualquier `transform` declarado por el estado, así que el cambio de forma se hace cruzando dos siluetas por `opacity`; el barrido usa la propiedad individual `translate` para no pisar el parpadeo.
**Commits:** `a3db3fe`

### 2026-10-29 — Arrastrar a Milo y recordar dónde quedó · feat

**Qué:** El personaje se arrastra a cualquier punto de la pantalla y la posición se guarda al soltar.
**Por qué:** Milo estaba clavado en la esquina inferior derecha.
**Tocó:** `electron/window.ts`, `src/shared/ipc.ts`, `src/app/app.scss`, `src/app/app.html`, `src/app/app.spec.ts`, `docs/`.
**Aprendido:** `app-region: drag` ignora los eventos de puntero; el anillo exterior del hotspot es lo que mantiene vivo el desbloqueo de clics. `SetCursorPos` no pasa por el hook de Electron: para probar el arrastre hay que usar `SendInput`.
**Commits:** `217abb9..87b69c0`

### 2026-10-29 — La burbuja se cierra sola y con una (x) · feat

**Qué:** El mensaje vive 4 s tras volver a `idle`, se desvanece en 420 ms y sale del DOM; una (x) lo cierra antes.
**Por qué:** antes se quedaba en pantalla para siempre, hasta la siguiente pulsación del atajo.
**Tocó:** `src/app/app.ts`, `src/app/app.html`, `src/app/app.scss`, `src/app/app.spec.ts`, `features/bubble/`, `docs/`.
**Aprendido:** la (x) exige `data-interactive` en el envoltorio o funciona en web y está muerta en Electron; hay un test que lo vigila. El CLI de Angular inyectó un UUID de telemetría en `angular.json` al arrancar: revertido y desactivado.
**Commits:** `0952250..2061e93`

### 2026-10-29 — Reglas de agentes, skills y presupuesto del historial · chore

**Qué:** `AGENTS.md` con las reglas del repo, las skills `milo-ipc` y `milo-verify`, y un check que limita el tamaño del historial.
**Por qué:** las reglas vivían en la conversación y cada entrada duplicaba lo que ya dice el commit.
**Tocó:** `AGENTS.md`, `.opencode/skills/`, `scripts/check-history.mjs`, `package.json`, `README.md`, `.github/workflows/ci.yml`.
**Aprendido:** las skills de proyecto solo se descubren en `.opencode/skills/<nombre>/SKILL.md`; el check mide solo la entrada nueva para no obligar a reescribir historia.
**Commits:** `15d5240..4dee3a2`

### 2026-10-28 — Traducción del código y recorrido guiado

**Tipo:** docs

**Descripción:**
Se tradujeron al español todos los comentarios del código que quedaban en inglés
(contrato IPC, proceso main, renderer y estilos) y se añadió
`docs/RECORRIDO-DEL-CODIGO.md`, una guía que explica el proyecto en el orden en
que se ejecuta: desde `index.html` hasta la ventana de Electron, pasando por la
máquina de estados y la frontera del preload.

Los comentarios explican el **por qué** de cada decisión, no lo que el código ya
dice. Los identificadores (`MascotState`, `createMascotWindow`, etc.) siguen en
inglés: son la API del código y mezclar idiomas ahí sí vuelve ilegible el
proyecto.

**Bug encontrado y corregido:**
`ng lint` solo revisaba `src/**`, así que **el proceso main nunca pasaba por
ESLint**. Al incluirlo apareció un error real (`lastState` declarado y nunca
leído). Se añadió `electron/**/*.ts` a `lintFilePatterns` en `angular.json` y se
corrigió la variable usando el valor en una traza de desarrollo.

También se normalizó el árbol de trabajo a LF: los archivos estaban en CRLF
localmente y `format:check` fallaba aunque el repositorio (y CI) estaban en LF.

**Archivos:**

| Archivo                                                                     | Qué cambió                                             |
| --------------------------------------------------------------------------- | ------------------------------------------------------ |
| `src/shared/ipc.ts`                                                         | Contrato y canales comentados en español.              |
| `electron/preload.ts`                                                       | Explicación de la lista blanca y del `satisfies`.      |
| `electron/main.ts`                                                          | Ciclo de vida, IPC y traza de estado en desarrollo.    |
| `electron/window.ts`                                                        | Cada opción de la ventana y por qué existe.            |
| `electron/hotkey.ts`, `electron/config.ts`                                  | Registro del atajo y persistencia.                     |
| `src/app/app.ts`                                                            | Máquina de estados, signals, `effect` y click-through. |
| `src/app/core/milo/milo-bridge.ts`                                          | Token `MILO` y sustituto de navegador.                 |
| `src/app/features/**`                                                       | Personaje, burbuja y sus plantillas.                   |
| `src/index.html`, `src/styles.scss`, `src/app/app.html`, `src/app/app.scss` | Comentarios y `lang="es"`.                             |
| `src/app/app.spec.ts`                                                       | Nombres de tests en español.                           |
| `docs/RECORRIDO-DEL-CODIGO.md`                                              | Guía nueva, lectura en orden.                          |
| `docs/ARQUITECTURA.md`, `README.md`                                         | Enlace a la guía nueva.                                |
| `angular.json`                                                              | `electron/**/*.ts` dentro de `lintFilePatterns`.       |
| `package.json`                                                              | Descripción en español.                                |

**Decisión clave:**
Se traducen comentarios y documentación, nunca identificadores. Un proyecto
público con `const crearVentanaDelPersonaje` pierde a cualquier colaborador
externo y rompe la convención de TypeScript; el mismo proyecto con comentarios en
español sigue siendo perfectamente navegable.
