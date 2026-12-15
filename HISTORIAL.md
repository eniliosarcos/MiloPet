# Historial de cambios — MiloPet

Registro de lo que se construyó, en orden inverso (lo más nuevo arriba).
Una entrada por tarea, máximo 18 líneas: el detalle vive en el commit.
Al pasar de 350 líneas, las entradas antiguas se archivan en `docs/archivo/`.
Hasta el 2026-11-02 (incluido) están en [`docs/archivo/2026.md`](docs/archivo/2026.md).
---

## Historial

### 2026-12-15 — Reproductores en Ajustes: una casilla por app · feat

**Qué:** la pestaña Reproductores cambia el botón de texto (Activado/Bloqueado/Sin decidir) por una casilla por app: marcada = activada, desmarcada = bloqueada; las no decididas llevan la nota «Sin decidir».
**Por qué:** pedido del usuario: un interruptor se lee mejor que un botón que cambia de etiqueta.
**Tocó:** `src/app/features/settings/settings.{ts,html,scss,spec.ts}`.
**Aprendido:** la casilla es reversible por diseño: marcar una bloqueada la activa sin paso extra.
**Commits:** `c7c3bb9`

### 2026-12-15 — «Pausa» no se esconde detrás de una app ya pausada · fix

**Qué:** al decidir candidatos de medios se mira primero lo que tiene trabajo pendiente (activadas o sin decidir que están sonando) y después lo que ya está en el estado pedido. «Pausa» con Spotify en pausa y Firefox sonando pregunta por Firefox en vez de contestar «Ya estaba en pausa». Tras un «no» a controlar una app se dice que quedó bloqueada y que se activa en Ajustes.
**Por qué:** medido en la ventana real el 2026-12-15: «Pausa.» contestaba «Ya estaba en pausa.» mirando a Spotify mientras Firefox sonaba; había que decir «pausa Firefox».
**Tocó:** `src/app/core/orders/orders.ts` y su spec, `src/app/core/interaction/interaction.ts`, `src/app/app.spec.ts`.
**Aprendido:** «ya está» no puede tapar a lo que sí necesita acción; y un «no» que bloquea debe decirlo en el momento, no solo en la próxima orden.
**Commits:** `72ebe75`

### 2026-12-15 — Declarar qué programas son reproductores · feat

**Qué:** lista blanca por app en `MiloConfig.mediaApps`; el main anota cada sesión con `pref`; una app sin decidir pregunta «¿Lo controlo?» (sí activa, no bloquea, cancela luego); lo bloqueado no aparece y se dice «X está bloqueado en Ajustes.»; Ajustes gana una pestaña «Reproductores».
**Por qué:** WhatsApp (dentro de Firefox) aparecía como reproductor junto a Spotify. Lo decide la persona, no una lista de capacidades.
**Tocó:** `src/shared/{media,ipc}.ts`, `electron/{main,preload}.ts`, `src/app/core/{milo/milo-bridge,orders/orders,interaction/interaction}.ts`, `src/app/features/settings/*`, specs, `docs/{ARQUITECTURA,BACKLOG-FASE-5}.md`.
**Aprendido:** un «no» hay que recordarlo o la pregunta vuelve a cada rato; el «cancela» de la tabla de respuestas sirve de «ahora no». Y el filtro por app no distingue WhatsApp de YouTube dentro del mismo navegador: es grueso donde hace falta.
**Commits:** `29b400d`

### 2026-12-15 — El cierre dice cuántas pestañas se llevó · feat

**Qué:** al cerrar una ventana que escondía varias pestañas, Milo contesta «Cerrado: … con sus 4 pestañas.»; una pestaña concreta o una ventana sin pestañas siguen diciendo «Cerrado.».
**Por qué:** «Sierra Firefox.» (medido el 2026-12-14) cerró la ventana con sus cuatro pestañas y la respuesta solo decía «Cerrado.», sin alcance.
**Tocó:** `src/app/core/orders/orders.ts`, `src/app/app.spec.ts` (el falso gana `setWindows`).
**Aprendido:** no hace falta preguntar antes de cerrar lo que el usuario nombró; hace falta decir lo que se cerró. El dato de pestañas es el mismo que ya usa la lista.
**Commits:** `7a54bf8`

### 2026-12-15 — El artículo delante del verbo de medios · fix

**Qué:** «El siguiente.», «La siguiente canción» y «El anterior» dejan de contestar «No te entendí»: si la primera palabra es un artículo y la siguiente es un verbo, se toma esa como verbo.
**Por qué:** medido en la ventana real el 2026-12-14: «El siguiente.» dio `unknown-verb` con la música sonando.
**Tocó:** `src/shared/grammar.ts` y su spec, `src/app/app.spec.ts`.
**Aprendido:** el dictado mete artículos delante del verbo. Se miran solo tras un artículo y solo contra la tabla de verbos, así que «el dos» sigue siendo una respuesta de lista y no una orden.
**Commits:** `23ea641`

### 2026-12-14 — Apagar el equipo dentro de un tiempo pedido · feat

**Qué:** «apaga el equipo en 10 minutos», «en media hora», «en una hora y media» se entienden y programan el apagado para ese momento; la pregunta y el aviso repiten el tiempo. `minutes` entero de 1 a 1440, uno por defecto; un tiempo que no se entiende no apaga: «No entendí en cuánto tiempo.».
**Por qué:** pedido del usuario antes de cerrar la rama: una cuenta atrás es lo mismo que el minuto de gracia, más larga.
**Tocó:** `src/shared/{actions,grammar,diagnostics}.ts` y sus specs, `electron/{power,executor}.ts`, `src/app/core/orders/orders.ts`, `src/app/app.spec.ts`, `docs/{ARQUITECTURA,RECORRIDO-DEL-CODIGO}.md`.
**Aprendido:** un tiempo mal entendido no puede caer a «un minuto»: si se pidió tiempo y no se entiende, se dice. El mínimo de un minuto y el tope de un día viven en `parseAction`, no en el ejecutor.
**Commits:** `350d066`

### 2026-12-14 — «Apaga» mira el objeto antes de apagar · fix

**Qué:** «apaga» ya no descarta el resto de la frase: sin objeto o con objeto del equipo → pregunta «¿Apago el equipo?» (solo un sí programa); objeto de medios o un nombre que no es del equipo («apaga la música», «apaga spotify») → pausa esa sesión si está sonando; la mezcla («el equipo de música») → «Eso no lo apago.». `shutdown.exe` exige un `SystemRoot` absoluto.
**Por qué:** «apaga la música» preguntaba «¿Apago el equipo?» y un «sí» programaba el apagado. Lo encontró el verificador independiente del 5.3g.
**Tocó:** `src/shared/grammar.ts` y su spec, `src/app/core/orders/orders.ts`, `electron/power.ts`, `src/app/app.spec.ts`, `docs/ARQUITECTURA.md` (D55).
**Aprendido:** clasificar por objeto exacto y no por palabra contenida: «equipo de música» tiene dos lecturas y se contesta que no se apaga, en vez de elegir una. Y preguntar no es asumir: «apaga» pelado puede llevar a «¿Apago el equipo?» porque nada se ejecuta sin un sí.
**Commits:** `9621366`, `eb55cf9`

### 2026-12-09 — Apagar el equipo con un minuto para arrepentirse · feat

**Qué:** «apaga» pregunta y, solo con un sí, programa el apagado con un minuto de gracia; «cancela el apagado» lo deshace y dice la verdad si no había nada programado. Nunca `/f`.
**Por qué:** era el 5.3g y lo único del catálogo sin vuelta atrás: la pregunta y el minuto son la red, no adornos.
**Tocó:** `src/shared/{actions,grammar,ipc,diagnostics}.ts` y sus specs, `electron/{power,executor}.ts`, `src/app/core/orders/orders.ts`, `src/app/app.spec.ts`.
**Aprendido:** el 1116 de Windows no es un fallo: es «no había nada que cancelar», y distinguirlo es lo que permite no fingir. Y `shutdown.exe` se busca por ruta absoluta: un ejecutable suelto en el directorio de trabajo se ejecutaría antes que el del sistema.
**Commits:** `093b99c`

### 2026-12-03 — Pausa, siguiente y «qué suena» · feat

**Qué:** Milo controla la sesión de medios del sistema: pausa, reanuda, siguiente, anterior y cuenta qué suena. Con una sesión actúa; con varias pregunta cuál y cada fila dice la canción y el programa.
**Por qué:** era el 5.3f y la vía de Spotify con cuenta ya estaba descartada por Premium; el teclado multimedia no le pide permiso a nadie.
**Tocó:** `electron/{media,executor,main,preload}.ts`, `src/shared/{media,actions,ipc,grammar,diagnostics}.ts`, `src/app/core/{orders/orders,interaction/interaction,milo/milo-bridge}.ts` y sus specs.
**Aprendido:** `TryPlayAsync` y `TryPauseAsync` son métodos distintos, así que «pausa» no alterna, y `IsPauseEnabled` es `false` con la sesión ya pausada: el estado cumplido se dice. El dictado se come el «qué» —«¿Qué suena?» llegó como «Suena?»—. El `appId` de un navegador es un hash: el nombre lo resuelve `Get-StartApps`. La tabla de verbos crece con lo que el log mide. El proveedor devuelve texto vacío con audio bueno: 7 de 17 intentos. Y filtrar una lista no puede renumerarla: el índice viaja desde la foto completa, o se toca otra sesión.
**Commits:** `a01feb9`, `b9ab0c2`, `771d8b1`, `4542d6c`, `a487745`, `8d4a3df`

### 2026-11-19 — Avisar del aviso y ofrecer mostrar la ventana · feat

**Qué:** cuando un cierre queda en `blocked`, Milo lo dice en general —«está pidiendo confirmación o esperando algo de ti»— y ofrece traer la ventana al frente; solo la trae si el usuario dice que sí. Lo que pregunte el aviso se lee y queda en el registro, no en la burbuja.
**Por qué:** el texto del aviso depende de cada app y una frase que acierte en todas es mejor que tres que fallen en dos; y traer la ventana sin preguntar es brusco.
**Tocó:** `electron/{accessibility,executor}.ts`, `src/shared/{actions,diagnostics,ipc}.ts`, `src/app/core/orders/orders.ts` y sus specs.
**Aprendido:** `SetFocus()` de UIA no puede con una ventana de nivel superior —«el elemento de destino no puede recibir el foco»—: hace falta `SetForegroundWindow`. Y el índice de la oferta envejece: entre el aviso y el «sí» se abren ventanas, así que se reencuentra por título antes de traerla.
**Commits:** `4a929b7`, `1ebac51`

### 2026-11-19 — Cerrar una pestaña, de verdad · fix

**Qué:** la pestaña se selecciona antes de invocar su botón; si no lo expone y es la única de la ventana, se cierra la ventana; los números se comparan por valor («prueba 2» encuentra «prueba dos»); el nombre se parte también por el punto; y un rechazo del puente ya no deja el bucle «escuchando».
**Por qué:** cada arreglo salió de una prueba real que falló: `failure: "unsupported"` en una pestaña modificada, `candidates: []` con «prueba 2», y Milo colgado tras un rechazo sin atrapar.
**Tocó:** `electron/accessibility.ts`, `src/app/core/orders/orders.ts`, `src/shared/{grammar,actions,ipc,diagnostics}.ts` y sus specs.
**Aprendido:** PowerShell desenvuelve las colecciones de UIA, así que `$tabs.Item(0)` lanza «índice fuera de los límites» aunque `Count` valga 1 — y el `catch` lo disfrazaba de `unsupported`. Y una pestaña modificada del Bloc no expone su botón de cerrar.
**Commits:** `46f4de2`, `81e79b1`, `84e3dee`

### 2026-11-19 — «Todas» y cuántas pestañas esconde cada ventana · feat

**Qué:** la lista de cierres dice cuántas pestañas trae cada ventana y ofrece una fila «Todas las N», solo si todas las coincidencias son del mismo programa. Cerrar en serie es una acción propia que reencuentra cada elemento por título y se detiene al primer atasco, diciendo cuántas cerró.
**Por qué:** con tres ventanas del Bloc —dos de una pestaña y una de cinco— la lista ofrecía títulos indistinguibles, y cerrar todas obligaba a decirlas de a una.
**Tocó:** `shared/{actions,ipc,diagnostics}.ts`, `app/core/orders/orders.ts`, `electron/{accessibility,executor}.ts` y sus specs.
**Aprendido:** cerrar mueve los índices: la lista de objetivos se resuelve por título en una lectura fresca antes de cada cierre. Y una ventana con cambios sin guardar devuelve `blocked` con `closed: 0` — no se cerró nada y se dice así.
**Commits:** `e3ca5a9`

### 2026-11-19 — Cerrar una ventana o una pestaña por su nombre · feat

**Qué:** `cierra` deja de ser un «no lo hago». La gramática reconoce el nivel («la pestaña de», «la ventana de»), `Orders` empareja por palabra entera, baja al nivel más fino y pregunta si hay varias coincidencias. El main relee y compara títulos antes de invocar, y contesta `blocked` cuando la app sigue pidiendo confirmación.
**Por qué:** el 5.3 no puede cerrar «lo que haya en la posición 2»: entre ofrecer y confirmar el escritorio cambia, y cerrar la ventana equivocada es el peor fallo posible aquí.
**Tocó:** `shared/{actions,grammar,diagnostics,ipc}.ts`, `app/core/orders/orders.ts`, `electron/{accessibility,executor}.ts` y sus specs.
**Aprendido:** `WindowPattern.Close()` es la petición del botón de cerrar, no un matar: la app decide y puede preguntar. Probado con un Bloc de notas real: cerró y la comprobación posterior lo confirmó.
**Commits:** `27105cc`

### 2026-11-19 — Milo puede mirar ventanas y pestañas · feat

**Qué:** `electron/accessibility.ts` enumera las ventanas del sistema por UI Automation con un guion fijo de PowerShell, y `src/shared/accessibility.ts` convierte esa salida en datos utilizables, con tests. El 5.3 queda replanteado en cuatro niveles con sus reglas y sus cortes.
**Por qué:** cerrar una pestaña exigía saber cuál es, y Windows no expone pestañas. El plan anterior —cerrar programas por nombre de imagen— se llevaba por delante instancias que el usuario quería conservar.
**Tocó:** `electron/accessibility.ts`, `src/shared/accessibility.ts` y su spec, `docs/{ARQUITECTURA,BACKLOG-FASE-5}.md`.
**Aprendido:** PowerShell escribe en la página de códigos de Windows; sin fijar UTF-8, «Creación» llega partido y el emparejamiento miente. Y el guion tiene que viajar como `-EncodedCommand`: dentro del instalador el código vive en un asar, que PowerShell no lee como `.ps1`.
**Commits:** `e324eba`

### 2026-11-19 — El 5.2 se cierra con el log delante · docs

**Qué:** el «no» queda medido en la ventana real: cinco eventos `answer` con `outcome: "dismissed"` y `heard: "No."`, y detrás de ninguno se abrió battle.net. El backlog cierra el 5.2 con esos números y deja escrito por qué no lleva test.
**Por qué:** el corte exigía cerrarse con evidencia y no con impresión, y la única prueba que faltaba era la que el registro no sabía escribir hasta ayer.
**Tocó:** `docs/BACKLOG-FASE-5.md`.
**Aprendido:** de 9 respuestas, 4 volvieron `silent` y ninguna costó intento: el fallo del umbral sigue vivo, pero ya no castiga. Y un margen de 0,024–0,037 contra el umbral de 0,012 avisa de que la sala de hoy no es la de ayer.
**Commits:** `2797870` (el arreglo que lo hizo medible)

### 2026-11-19 — El «no» deja constancia en el registro · fix

**Qué:** `DiagnosticOutcome` gana `dismissed` y las dos ramas que cierran una pregunta con «no» o «cancela» escriben su línea `answer` con lo transcrito; en la app instalada no se guarda, porque no es un fallo.
**Por qué:** el registro tenía 76 respuestas y ni un «no»: el camino que funcionaba era el único mudo, así que probarlo no dejaba prueba. Se destapó buscando el «no» del 5.2, que se creía pendiente de probar.
**Tocó:** `src/shared/diagnostics.ts`, `src/app/core/interaction/interaction.ts`, `src/app/app.spec.ts`, `docs/BACKLOG-FASE-5.md`.
**Aprendido:** un registro que solo escribe fallos convierte los aciertos en rumores. El «sí» dejaba huella por pasar por `Orders.confirm`; nadie notó que el «no» no pasaba por ahí.
**Commits:** `2797870`

### 2026-11-19 — La documentación se pone al día con lo de hoy · docs

**Qué:** README, AGENTS, ARQUITECTURA y RECORRIDO dejan de describir el audio, el guardado y el estado del micrófono como estaban antes: ganancia en el grafo, normalización por frase, AGC apagado, todo en una carpeta y el 5.1 cerrado. El backlog avisa de que su plan del 5.1 es un plan, no el estado.
**Por qué:** media docena de afirmaciones ya eran falsas, y una documentación que miente es peor que no tenerla.
**Tocó:** `README.md`, `AGENTS.md`, `docs/{ARQUITECTURA,RECORRIDO-DEL-CODIGO,BACKLOG-FASE-5}.md`.
**Aprendido:** un documento de plan sin fecha de caducidad se lee como estado. Y lo que quedó escrito ayer sobre el icono del micrófono, el suelo de ruido y el reparto del audio ya no valía esta mañana.
**Commits:** `349199d`, `2de4590`

### 2026-11-19 — «Otro» también pide la siguiente tanda · fix

**Qué:** `MORE_WORDS` acepta el singular «otro» y «otra», no solo «otros»/«otras».
**Por qué:** en la ventana real se contestó «Otro.» a una lista y quedó como respuesta no reconocida, gastando un intento por una palabra que Milo usa en su propia pregunta.
**Tocó:** `shared/grammar.ts`, `shared/grammar.spec.ts`.
**Aprendido:** el vocabulario cerrado tiene que incluir las formas que la propia burbuja usa; si la pregunta dice «otros» y el singular no vale, el usuario paga el intento.
**Commits:** `f4897ea`

### 2026-11-19 — El ruido de la habitación ya no gasta intentos · fix

**Qué:** una respuesta que vuelve vacía (`silent`) repregunta sin consumir intento, en el sí/no y en la lista; solo cuenta lo que se oyó y no sirve. El silencio tiene su propio tope de dos para no quedarse en bucle.
**Por qué:** medido en la ventana real, cinco de nueve respuestas fueron `silent` y cada una se comía uno de los dos intentos: había que repetir el número por culpa del ruido, no de lo dicho.
**Tocó:** `core/interaction/interaction.ts`, `app.spec.ts`.
**Aprendido:** «no te oí» y «no te entendí» se parecen en la pantalla y son opuestos en la cuenta: el primero no es culpa de nadie y el segundo es una respuesta que no sirve.
**Commits:** `0da59d4`

### 2026-11-19 — «Te escucho…» ya no se come la pregunta · fix

**Qué:** el aviso de escucha no se pinta cuando hay una pregunta esperando respuesta; la burbuja sigue enseñando lo que hay que contestar.
**Por qué:** en la ventana real la lista de dos candidatos aparecía encabezada por «Te escucho…», así que parecía que la pregunta había vuelto a salir y la persona la repetía.
**Tocó:** `core/interaction/interaction.ts`, `app.spec.ts`.
**Aprendido:** la señal de «te estoy oyendo» sirve para una orden, donde no hay nada más en pantalla, y estorba en una respuesta, donde el texto **es** la pregunta.
**Commits:** `aa28f25`

### 2026-11-19 — «No conozco» de algo que iba a abrir · fix

**Qué:** cuando un candidato del léxico aparece por prefijo y la gramática no dio pista, la pregunta dice «Conozco battle.net. ¿Lo abro?» en vez de «No conozco «battle». Añádelo en Ajustes».
**Por qué:** el mensaje contradecía el flujo: decía que no lo conocía y enseguida pedía confirmación para abrirlo (medido en la ventana real).
**Tocó:** `core/orders/orders.ts`, `docs/BACKLOG-FASE-5.md`.
**Aprendido:** el arreglo va sin test y así queda anotado: en jsdom la gramática sugiere en cuanto el léxico tiene un nombre parecido, y la rama rota exige un léxico desincronizado. Se documenta el hueco en vez de dejar un test que no prueba la rama.
**Commits:** `ea9770d`

### 2026-11-19 — El registro de la respuesta guarda lo que se dijo · fix

**Qué:** `Orders.confirm` recibe el texto transcrito y lo guarda en `heard`; antes escribía la etiqueta del destino (`decision.learn?.alias ?? decision.label`), así que un «sí» aparecía en el log como «visual studio code».
**Por qué:** leer ese campo llevó a concluir que la persona había repetido el nombre en vez de contestar que sí. El registro mentía con datos ciertos.
**Tocó:** `core/orders/orders.ts`, `core/interaction/interaction.ts`, `app.spec.ts`, `docs/BACKLOG-FASE-5.md`.
**Aprendido:** un campo llamado `heard` que a veces lleva la transcripción y a veces una etiqueta no se puede leer sin mirar el código. El nombre de un campo es parte del contrato.
**Commits:** `a889e34`

### 2026-11-19 — El sí/no llega a la ventana real, pero el «sí» no se dijo · docs

**Qué:** el 5.2 se probó con voz real: el silencio cierra sin mensaje, una respuesta que no es sí ni no repregunta, y la pregunta de una sola pista («¿Lo abro?») aparece y abre. El «sí» literal sigue sin probarse: el registro dice que se contestó repitiendo el nombre.
**Por qué:** es lo único del vocabulario de respuestas que solo estaba probado con micrófono falso, y hacía falta saber qué casos pasan de verdad.
**Tocó:** `docs/BACKLOG-FASE-5.md`, `HISTORIAL.md` (entradas del 2026-11-01 movidas a `docs/archivo/2026.md`).
**Aprendido:** «abre Firefox» no prueba el sí/no: con dos parecidos Milo ofrece lista. Hace falta un nombre con un solo candidato. Y el registro hay que leerlo entero: un «abrió» no distingue un sí de una repetición del nombre.
**Commits:** `e116fce`

### 2026-11-19 — Corte 5.1 cerrado y 5.2 abierto · docs

**Qué:** el 5.1 queda cerrado con evidencia de la ventana real (19 dictados sin un solo `timeout`, nivel de salida constante), con dos deudas anotadas: probar con un segundo micrófono y los tests de `capture`/`monitor`. El 5.2 se abre como sesión de ventana, con sus tres casos y lo que hay que mirar en el registro.
**Por qué:** el instrumento funciona y bloqueaba el resto; dejarlo abierto por dos deudas que no lo bloquean escondía el avance.
**Tocó:** `docs/BACKLOG-FASE-5.md`.
**Aprendido:** una deuda anotada con su motivo no frena un corte; una deuda olvidada sí. El bug del cuantizador vivió en `capture.ts`, el archivo sin tests, así que esa deuda es la que más pesa.
**Commits:** `a45094f`

### 2026-11-19 — Cada frase viaja al mismo nivel · feat

**Qué:** la captura lleva cada frase al nivel objetivo antes de mandarla (`clipNormalization`: percentil 90 de los niveles de la escucha, banda ×0,5–×4), y el factor queda en el registro como `normalization`.
**Por qué:** con la calibración sola la ganancia es una perilla por sesión, pero la voz cambia de una frase a otra —medido, 30 veces en la misma sesión—: un dictado dicho de lejos volvía vacío y el siguiente, de frente, funcionaba.
**Tocó:** `shared/audio.ts`, `core/audio/capture.ts`, `core/interaction/interaction.ts`, `docs/{ARQUITECTURA,BACKLOG-FASE-5}.md`.
**Aprendido:** se normaliza solo la escucha con voz: amplificar una escucha sin frase es amplificar el ruido. Y el factor se acota, porque por debajo de ×4 sobre una frase casi muda lo único que crece es el ruido de la habitación.
**Commits:** `cb633fe`

### 2026-11-19 — El techo del recorte sube a ×16 · feat

**Qué:** `MIC_GAIN_MAX` pasa de 8 a 16 y el slider de Ajustes cubre ese rango.
**Por qué:** con el AGC apagado este micro entrega 0,0062 en crudo y el dictado mandaba picos de 0,02–0,05 al proveedor. El margen del VAD es 1,9× de mediana, y el techo es la única palanca que sube la señal sin tocar el umbral.
**Tocó:** `shared/audio.ts`, `docs/BACKLOG-FASE-5.md`.
**Aprendido:** el techo **no** mejora el margen del VAD: la puerta se calcula sobre el suelo y el suelo escala con la misma ganancia. Con voz/suelo de 8,9 y multiplicador 1,8, el máximo posible es 4,9×. Si hace falta más margen, el número es `FLOOR_MULTIPLIER`.
**Commits:** `e3eda1f`

### 2026-11-18 — El VAD medía el suelo del cuantizador, no la sala · fix

**Qué:** la ganancia pasa a un `GainNode` del que cuelgan las dos ramas (analizador del VAD y procesador del STT), y el VAD deja de multiplicar en JavaScript.
**Por qué:** con un micro flojo la señal cruda son décimas de cuenta de 8 bits, así que `getByteTimeDomainData` devolvía cuantización: 0,0054 en crudo frente a los 0,0007 que la misma sala daba en el medidor de Ajustes. La puerta salía en 0,079 y la voz entera en 0,05; tres de cuatro dictados morían en `maxWait`.
**Tocó:** `core/audio/capture.ts`, `docs/ARQUITECTURA.md`.
**Aprendido:** `startLevels` desmintió la hipótesis del pico de arranque —doce frames planos, dos escuchas— y señaló la meseta del cuantizador. El warm-up de 300 ms que había añadido para eso se retiró: código que finge arreglar algo que no existía.
**Commits:** `d32ec7b`

### 2026-11-18 — El AGC se apaga: dos manos en el mismo mando · fix

**Qué:** `autoGainControl: false` al abrir el micrófono, en `capture.ts` y en `monitor.ts`. `echoCancellation` y `noiseSuppression` siguen encendidos.
**Por qué:** con un tono constante de cinco segundos la barra del medidor subía y caía sola: quien movía el nivel era Chromium, no la voz. Era D51, y se decidió con medición como el backlog pedía.
**Tocó:** `core/audio/{capture,monitor}.ts`, `docs/{ARQUITECTURA,BACKLOG-FASE-5}.md`.
**Aprendido:** el suelo de ruido se mide en los primeros 300 ms y fija la puerta de toda la escucha; si el AGC todavía se está acomodando ahí, la puerta queda anclada a un nivel que ya no existe. Y apagarlo en un solo sitio habría sido peor: calibrar con una señal y dictar con otra.
**Commits:** `a2da144`

### 2026-11-18 — Una sola carpeta para los datos de Milo · refactor

**Qué:** `config.json`, `secrets/`, el léxico y el registro viven ahora en la misma carpeta —`Documentos\Milo` por defecto, o la elegida en Ajustes—; el único archivo fuera es `location.json` en AppData con la ruta. La primera vez, config y clave se copian a la carpeta donde ya estaba el léxico, y «Dónde guarda» mueve todo junto.
**Por qué:** había tres sitios decididos por separado y ninguno para lo nuevo: `micPrompt` acabó en AppData sin que nadie lo discutiera. Respaldar Milo tenía que ser copiar una carpeta.
**Tocó:** `shared/storage.ts`, `electron/{data-root,config,secrets,lexicon-store,main}.ts`, `features/settings/{settings.html,settings.spec.ts}`.
**Aprendido:** el puntero no puede vivir dentro de la carpeta que apunta, y la mudanza tiene que copiar antes de apuntar: apuntar primero deja a Milo sin atajo y sin clave.
**Commits:** `23b6719`

### 2026-11-18 — El micrófono sin ajustar se explica la primera vez · feature

**Qué:** cuando el recorte no se aplica —nunca se calibró, o el micro activo no es el calibrado— y además Milo no te oyó, la burbuja lo dice y nombra Ajustes → Micrófono. Se dice siempre que ocurre: no hay marca guardada, porque callarse después del primer aviso dejaba al usuario repitiendo una orden imposible.
**Por qué:** era un fallo mudo: el ajuste no se aplicaba, el dictado entendía peor y ningún mensaje lo explicaba.
**Tocó:** `shared/{ipc,audio}`, `electron/{main,preload}`, `core/audio/capture`, `core/interaction/interaction`, `core/milo/milo-bridge`, `docs/{ARQUITECTURA,BACKLOG-FASE-5}.md`.
**Aprendido:** la identidad del micrófono no existe antes de abrir un stream —las etiquetas llegan con el permiso—, así que el aviso no puede ser de arranque. Y un aviso que se calla tras la primera vez asume que la persona lo leyó en cuatro segundos.
**Commits:** `0b66fb5`

### 2026-11-17 — Calibración del micrófono · feature

**Qué:** Ajustes gana la pestaña «Micrófono»: una prueba con botón mide el ruido de la habitación y la voz, guarda el resultado con el dispositivo y el dictado lo usa —recorte de nivel, paso alto a 120 Hz, limitador suave, cierre con histéresis y aviso «Te escucho…»—.
**Por qué:** Las pruebas de voz dependían de la suerte: picos de 0.02 volvían `silent`, y con ruido la escucha agotaba los 15 s sin cerrar.
**Tocó:** `core/audio/{capture,monitor,vad}`, `shared/{audio,ipc,diagnostics}`, `features/settings/*`, `electron/{window,main,preload}`.
**Aprendido:** Un umbral único no separa «empiezo a hablar» de «sigo hablando», y el suelo de ruido hay que medirlo en el momento: el de la calibración puede ser cuatro veces más bajo que el ambiente actual. Mover el deslizante sin medir tampoco puede pisar el micro guardado: sin etiqueta, la puerta por dispositivo da por bueno cualquier micrófono.
**Commits:** `aafdc32`

### 2026-11-04 — Cierre de la fase 4 · docs

**Qué:** la fase 4 se cierra: `docs/BACKLOG-FASE-4.md` pasa a `docs/archivo/` y la fase 5 arranca en `docs/BACKLOG-FASE-5.md` con multimedia y el alta de la persona.
**Por qué:** el corte 5 quedó verificado con voz, las nueve decisiones de la noche (D41–D49) están cerradas, el diálogo de carpetas pasó a mano y el «2005» se queda como está.
**Tocó:** `docs/BACKLOG-FASE-4.md` (movido), `docs/BACKLOG-FASE-5.md`, `docs/ARQUITECTURA.md`, `AGENTS.md`.
**Aprendido:** cerrar una fase es moverla, no borrarla: el plan entero viaja a `docs/archivo/` para que la próxima no tenga que adivinar por qué se decidió lo que se decidió.
**Commits:** `70b6d14`

### 2026-11-04 — Mudar el léxico se lleva el registro · fix

**Qué:** al cambiar la carpeta del léxico, `carryDiagnostics` mueve `log-errors.log` y su copia `.old` a la carpeta nueva; si allí ya había uno, el que llega se añade al final.
**Por qué:** probando el diálogo de carpetas el léxico se mudó y el registro se quedó atrás: la sesión quedó partida en dos archivos que había que leer juntos, y el documento decía que el registro acompañaba al léxico.
**Tocó:** `electron/diagnostics.ts`, `electron/main.ts`, `docs/BACKLOG-FASE-4.md` (D49).
**Aprendido:** el registro es diagnóstico, así que se mueve sin ruido —si falla el renombrado, se queda donde estaba y la mudanza no falla— y lo que llega se añade a lo que hubiera: la sesión nueva no borra la anterior.
**Commits:** `8877aa9..3e4f5dd`

### 2026-11-03 — Cada pasada del STT tiene su idioma · feat

**Qué:** la primera transcripción sigue en `es`; el reintento pide `multi`, y `parseCommand` recibe el dictado anterior como `verbFrom`: si la segunda pasada llega sin verbo, se usa el de la primera y todo lo dictado es el objeto.
**Por qué:** con `multi` en las dos pasadas los nombres llegan enteros y el verbo se rompe en la mitad de las frases (D47); con `es` pasa al revés. Cada pasada hace lo que sabe hacer.
**Tocó:** `electron/stt/transcriber.ts`, `src/shared/grammar.ts`, `src/app/core/orders/orders.ts`, `src/app/core/interaction/interaction.ts`, `src/shared/grammar.spec.ts`, `src/app/app.spec.ts`, `docs/{ARQUITECTURA,BACKLOG-FASE-4}.md`.
**Aprendido:** el verbo y el nombre no fallan en el mismo sitio: el verbo es español y lo acierta el modelo español; el nombre es inglés y lo acierta el multilingüe. Pedirle a uno solo que haga las dos cosas era el error.
**Commits:** `2df7ec1`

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
