# Backlog de la fase 4 — encontrar y elegir

Documento de trabajo, no de historia. Recoge lo que se decidió, lo que se
descubrió y lo que falta, para que el plan no viva solo en una conversación.

**Cómo se actualiza:** cada punto tiene estado. Cuando algo se implementa, se
marca `hecho` con el hash del commit. Cuando aparece un entendimiento nuevo que
corrige lo escrito aquí, se añade a [Malentendidos corregidos](#malentendidos-corregidos)
y se ajusta la decisión afectada. Este archivo envejece; si deja de ser cierto,
es un bug.

---

## De dónde sale esta fase

La fase 3 terminó con una promesa a medias. La decisión de producto decía
«si no entiende, Milo pregunta y **guarda la respuesta** en disco, y así el
diccionario crece con el uso». Lo primero está: Milo pregunta «¿Era spotify?» y
acepta un sí. Lo segundo no: un «sí» abre el destino y **no escribe nada** en el
léxico (`Orders.confirm()` → `execute()`, sin escritura). El léxico solo crece a
mano desde Ajustes.

Y hay una consecuencia más grande: hoy Milo conoce diez webs de fábrica y lo que
le hayas enseñado. Nada del equipo. Si el programa que quieres abrir no está en
el léxico, Milo no tiene forma de saber que existe, aunque lo esté usando todos
los días.

El objetivo de esta fase, en palabras del dueño del producto: **que Milo busque,
cuente lo que encontró y deje elegir**. No adivinar por el usuario.

---

## La fase 4 cambia de tema

El roadmap decía «fase 4: multimedia y sistema». Esta fase no es eso: no añade
reproductores, ni cerrar programas, ni apagar. Añade la puerta de entrada bien
hecha. Por eso se reordena:

| Antes         | Ahora                   |
| ------------- | ----------------------- |
| 4. Multimedia | 4. Encontrar y elegir   |
| 5. Contexto   | 5. Multimedia y sistema |
| —             | 6. Contexto (pantalla)  |

Motivo: multimedia trae dominios nuevos y con riesgo (OAuth, matar procesos);
encontrar y elegir **profundiza** lo que ya existe, con la misma frontera de
seguridad. Se hace primero lo que hace sólido el camino que ya se usa.

---

## Alcance cerrado

| Dentro de la fase 4                                            | Fuera (fase posterior)                                 |
| -------------------------------------------------------------- | ------------------------------------------------------ |
| Índice de lo instalado, leído del menú Inicio                  | Buscar en todo el disco                                |
| Índice de juegos de Steam, leído de sus manifiestos            | Juegos de Epic, GOG o Battle.net por protocolo         |
| Sugerencia con confirmación cuando hay un candidato claro      | Búsqueda semántica («ponme música»)                    |
| Lista de hasta 3 candidatos, con «otros» y elección por número | Elegir entre más de tres por voz, sin mirar la burbuja |
| Guardar en el léxico solo lo que el usuario elige              | Aprender solo, sin confirmación                        |
| Abrir un juego de Steam por `appid`                            | Abrir archivos, carpetas o apps portables sin acceso   |
| Decir la verdad cuando hay varios parecidos                    | LLM como respaldo de la gramática                      |

---

## Decisiones

Cada una existe por una contrapartida concreta; si se cambia, se cambia aquí.
La numeración continúa la de la fase 3 para que no haya dos `D5`.

**D17. El índice y el léxico son dos cosas distintas.**
El **índice** es lo que hay en el equipo: se reconstruye cada arranque, vive en
memoria y no se escribe. El **léxico** es cómo lo llamas tú: vive en
`Documentos\Milo\lexicon.json`, es editable y se borra. Mezclarlos es el error
clásico: desinstalas Spotify, el índice deja de verlo y el léxico se queda con un
nombre que abre un fantasma. Con dos listas, el fantasma se ve y se borra.

**D18. Nada se guarda por descubrir.**
Solo se guarda lo que el usuario elige: con un «sí» o con un número. Motivo
medido: los 106 accesos del menú Inicio de este equipo incluyen «Uninstall
Node.js», «Readme» y «Navegación privada con Firefox». Guardar al descubrir
convierte el léxico en un basurero y le quita al usuario la única propiedad que
tiene sobre lo que Milo entiende.

**D19. El descubrimiento no es un LLM.**
Leer el menú Inicio y los manifiestos de Steam es determinista y tarda
milisegundos. Un modelo no tiene ojos en el disco: si le preguntas si tienes
Spotify instalado, contesta con lo probable en el mundo, no con lo que hay en tu
`C:\`. Eso es una alucinación con acento de certeza. El LLM queda para lo otro:
frases que la gramática no entiende (`D1`), y eso es otra fase.

**D20. El índice no se persiste.**
Se pide al proceso main cuando hace falta —al arrancar y otra vez cuando una
búsqueda no encuentra nada— y vive en memoria. Un índice guardado miente en
cuanto desinstalas algo, y un archivo que miente es peor que uno que no existe.
Leer el menú Inicio entero tarda milisegundos, así que no hay nada que ahorrar.

**D21. El filtro por nombre se declara y se deja corregir.**
Fuera los accesos cuyo nombre contenga `uninstall`, `desinstalar`, `readme`,
`website`, `licen`, `help` o `ayuda`. Es heurística: puede escaparse algo. Se
acepta porque la salida es barata —borrar en Ajustes y no volver a confirmarlo— y
porque el filtro perfecto exigiría resolver el destino de cada `.lnk` por COM,
que no aporta nada que el usuario no vea ya con el nombre.

**D22. Tres candidatos por página, y «otros».**
La ventana mide 340 × 340 (`electron/window.ts`), así que tres filas legibles es
el techo real, no una preferencia. Orden: primero el más parecido a lo dictado
(la misma distancia de edición que ya existe), después alfabético, para que
«abre counter» deje `Counter-Strike` en el 1.

**D23. La lista tiene su propio reloj: 10 s por página, y se reinicia con «otros».**
Los 4 s de `ANSWER_MS` están calibrados para un sí/no. Leer tres nombres y
decidir no cabe ahí, y que la pregunta se cierre sola mientras se lee es el peor
fallo posible: parece que Milo ignoró al usuario.

**D24. Ordinales con y sin artículo.**
«uno», «el uno», «dos», «el dos», hasta el número de filas visibles. Hoy
`parseAnswer` solo mira la primera palabra, así que «el dos» devuelve nada. Un
número fuera de rango no elige: se dice qué números hay y no se abre nada.

**D25. Elegir es confirmar: se guarda el alias con su nombre canónico.**
El candidato elegido se abre en el acto y, al confirmar, el léxico guarda **el
alias que dictó el usuario y el nombre real como canónico**: «stiim» → canónico
`steam`. Se escribe antes de abrir, para que un fallo al abrir no deje el
aprendizaje a medias; un fallo al guardar no impide abrir. Cancelar no guarda nada.

La primera versión guardaba solo uno de los dos y las dos formas fallaban, por
motivos opuestos y medidos: guardar solo `steam` obligaba a preguntar cada vez que
el STT escribía «stiim»; guardar también `stiim` como fila suelta hacía que
«abre estim» preguntara **«¿Era stiim?»**, porque el alias basura compite con el
programa en el difuso. Con un canónico que se enseña y alias que solo se buscan,
se cumplen las dos cosas: la próxima «stiim» coincide exacto y la pregunta sigue
diciendo «Steam».

**D25b. Todo aprendizaje se puede deshacer en el momento.**
La burbuja enseña «Aprendí «stiim» como steam · Deshacer» y el botón llama a
`undoLearn` con el recibo que devolvió el guardado: si la entrada nació con ese
aprendizaje se borra entera; si ya existía, se quita solo el alias. Aprender sin
poder desaprender deja un alias equivocado que abre lo incorrecto y sin rastro de
cuándo se aprendió. En Ajustes, además, cada alias se puede borrar por separado.

**D25c. Un alias que ya es de otro programa se rechaza, no se pisa.**
El guardado devuelve `conflict` y hoy se avisa. En el corte 2 ese conflicto se
convierte en la pregunta con la lista de candidatos: un nombre que significa dos
cosas es una pregunta, no un dato.

Estado real tras el corte 2: implementado con una forma concreta. La pregunta con
lista se hace **antes** de guardar, juntando léxico e instalado (D30), y si aun así
el guardado devuelve `conflict`, Milo abre lo elegido y lo dice: «Abriendo X. No lo
guardé: «w» ya es de otro programa.» No se pisa nada y no hay recibo, porque un
nombre que significa dos cosas no se reescribe en silencio.

**D26. `openSteamGame` lleva un número, nunca una URI.**
El catálogo acepta hoy `http` y `https` y eso no se relaja con una URL libre.
La acción nueva es `{ kind: 'openSteamGame', appid }` con `appid` entero positivo
y validado en `parseAction`. El renderer manda un número; el proceso main compone
`steam://rungameid/<appid>` y lo abre. El modelo —hoy la gramática, mañana un
LLM— sigue sin poder inventar un esquema, una ruta ni un `exec`.

**D27. Steam se lee donde Steam escribe.**
`steamapps/libraryfolders.vdf` dice qué bibliotecas hay —en este equipo tres:
`C:`, `E:\Juegos`, `F:\Juegos`— y cada `steamapps/appmanifest_<appid>.acf` dice
el nombre del juego instalado. Sin registro, sin shell, sin módulo nativo. Fuera
los manifiestos que no son juegos: `Steamworks Common Redistributables`,
`Steam Linux Runtime`, `Proton`.

**D28. Un juego se anuncia como juego.**
La burbuja y la confirmación dicen «juego de Steam», no «app». Si el usuario ve
«¿Abro Counter-Strike?» no sabe si abre el juego o una carpeta; la etiqueta cuesta
una palabra y evita un fallo confuso.

**D29. Una palabra dentro del nombre es una pista, nunca una orden.**
Medido en la ventana real: «abre warcraft» respondía «no conozco warcraft» aunque
la palabra está dentro de «world of warcraft». La contención se acepta con dos
condiciones: palabras **completas y seguidas** (tres letras mínimo), y solo en los
caminos que preguntan —la pista del léxico y la lista de instalados—. `matchTarget`,
que es el que ejecuta, sigue exigiendo exacto, recorte por el final o una edición.
La contrapartida: «abre world» ofrecerá también «World of Tanks» si está instalado.
Se acepta porque el peor caso es una pregunta de más, no abrir el programa
equivocado, que es el mismo criterio de D15. Las siglas que no son palabras del
nombre («wow») siguen necesitando un alias aprendido.

**D30. Una sola lista, con las dos fuentes.**
Medido: con «world of warcraft» y «world of warcraft classic» en el léxico,
«abre warcraft» respondía «no conozco» —`nearestName` se calla ante el empate y
`Orders` solo miraba lo instalado—. Ahora el léxico y el índice se juntan en la
misma lista, deduplicada por destino y recortada a doce. Orden: primero lo que el
usuario ya nombró, después lo que hay en el equipo, y dentro de cada fuente por
parecido. La contrapartida: cuando el léxico tiene una entrada y lo instalado
tiene otras dos, la lista crece a tres filas por página; se acepta porque el
usuario pidió exactamente eso: que decida él, no la heurística.

**D31. Un nombre que dos entradas se disputan no resuelve: se pregunta.**
El léxico vive en `Documentos\Milo` y está pensado para poder editarlo a mano, así
que el archivo puede traer «warcraft» en dos programas aunque `applyEntry` nunca lo
escriba. `toDestinationMap` metía los nombres en un `Record` y ganaba la última
entrada: una decisión silenciosa tomada por el orden del archivo. Ahora
`ambiguousNames` señala esos nombres y se quedan fuera del mapa; al no resolver,
caen en la lista, que ya sabe juntar fuentes (D30). Dos entradas que apuntan al
mismo destino no se disputan nada y siguen resolviendo. La contrapartida: un
duplicado deja de funcionar «por accidente» y pasa a preguntar cada vez hasta que
se arregle en Ajustes; se acepta porque el silencio era peor: abría el programa que
el usuario no había elegido.

**D32. Un juego de Steam es un destino más, y se aprende con su `appid`.**
Un juego no tiene ruta que abrir ni web que visitar: tiene un número. Por eso
`Destination` gana un tercer caso, `{ kind: 'steam', appid }`, y el índice del
equipo deja de entregar `path` para entregar un destino. Sin eso, aprender un
juego (D25) no tenía dónde guardarse: la confirmación del «sí» deducía el destino
de la acción y solo sabía escribir una ruta o una URL. La consecuencia buena es
que el archivo del léxico **no cambia de formato**: gana un `kind` más, y una
versión anterior de Milo ignora esas entradas en vez de confundirlas con otra
cosa. La contrapartida: dos versiones del léxico conviven en el mismo archivo y
una entrada de Steam editada a mano con un `appid` inválido se descarta en
silencio; se acepta porque el silencio aquí es no ofrecer un juego roto, no
abrir el equivocado.

**D33. El diagnóstico se escribe al lado del léxico, y en desarrollo se guarda todo.**
Un fallo de Milo hoy deja una sola huella: lo que el usuario recuerde haber dicho.
Por eso el registro vive en `log-errors.log`, en la misma carpeta que
`lexicon.json`: es la que el usuario ya eligió y ya sabe abrir, y si mueve el
léxico a un disco externo el registro lo acompaña —que es justo lo que se quiere
en una sesión de pruebas—. Una línea JSON por evento: `order` (lo oído, lo que
decidió el parser, los candidatos, la acción y el resultado), `answer` (qué se
confirmó y en qué quedó) y `speech` (fallos del proveedor de voz). En desarrollo
(`MILOPET_DEV=1`) se guarda **todo**, también los aciertos, porque ahí el
recorrido completo es la evidencia; en la app instalada solo los fallos, porque un
archivo que crece con cada orden acertada es un archivo que nadie lee. Se rota a
512 KB dejando un solo `log-errors.old.log`. La contrapartida, y hay que decirla:
el archivo contiene lo que el usuario dijo en voz alta; es local, no sale de la
máquina y se anuncia donde se explica el proyecto. El renderer construye la línea
—es quien sabe qué pasó— y el main la escribe, que es el único con permiso de
disco.

---

## Lo que rompe el cambio (auditoría del código real)

| #   | Qué                                                                  | Dónde                                       | Estado      |
| --- | -------------------------------------------------------------------- | ------------------------------------------- | ----------- |
| 1   | `parseAnswer` solo mira la primera palabra: «el dos» no se entiende  | `src/shared/grammar.ts:142`                 | hecho       |
| 2   | `Answer` es `yes \| no \| cancel`: falta elegir por número           | `src/shared/grammar.ts:126`                 | hecho       |
| 3   | `asking` guarda una sola acción; no hay lista ni página              | `src/app/core/orders/orders.ts`             | hecho       |
| 4   | `ANSWER_MS = 4000` no da para leer tres nombres                      | `src/app/core/interaction/interaction.ts`   | hecho       |
| 5   | La burbuja es texto y una (x): no hay filas numeradas                | `src/app/features/bubble/bubble.html`       | hecho       |
| 6   | `MiloAction` tiene tres formas y ninguna abre un juego               | `src/shared/actions.ts`                     | pendiente   |
| 7   | No existe ningún índice del equipo                                   | `electron/app-index.ts` (nuevo)             | hecho       |
| 8   | Un «sí» confirmado no escribe en el léxico                           | `src/app/core/orders/orders.ts:104`         | hecho       |
| 9   | `nearestName` solo sugiere si el parecido es único; con varios calla | `src/shared/installed.ts` (`rankInstalled`) | hecho       |
| 10  | La ventana mide 340 × 340: la lista tiene techo                      | `electron/window.ts:7`                      | restricción |
| 11  | Toda capacidad nueva cruza `ipc.ts` → `preload.ts` (regla del repo)  | `electron/preload.ts`                       | restricción |

Lo que **no** se toca: captura y VAD, STT, secretos cifrados, arrastre, mirada,
click-through y la validación de `parseAction`.

---

## Plan de commits

Tres cortes; cada uno se prueba solo y se puede parar entre medias.

### Corte 1 — descubrir (sin interacción nueva)

| #   | Commit                                                         | Se verifica con                                                        | Estado |
| --- | -------------------------------------------------------------- | ---------------------------------------------------------------------- | ------ |
| 1   | `feat(main)`: índice del menú Inicio (lectura, filtro, dedupe) | tests puros del filtro; la ventana real: 93 programas de 106 accesos   | hecho  |
| 2   | `feat(orders)`: sugerencia con confirmación y guardado del sí  | la ventana real: «abre steam» → pregunta → sí → abre y queda aprendido | hecho  |

### Corte 1b — un nombre canónico y sus alias

| #    | Commit                                                                      | Se verifica con                                                     | Estado |
| ---- | --------------------------------------------------------------------------- | ------------------------------------------------------------------- | ------ |
| 1b.1 | `feat(lexicon)`: formato v2 (`canonical` + `aliases`) y migración de v1     | tests puros: `parseStored`, `applyEntry`, `undoLearn`, `removeName` | hecho  |
| 1b.2 | `feat(lexicon)`: aprendizaje con alias, pregunta por el canónico y deshacer | la ventana real: alta con canónico y deshacer (3 → 2 entradas)      | hecho  |
| 1b.3 | `feat(settings)`: una fila por programa, alias borrables uno a uno          | tests de ajustes: lista agrupada y borrado de un alias              | hecho  |
| 1b.4 | `feat(settings)`: categorías, ventana proporcional y fila rediseñada        | captura real de las tres pestañas; test de la pestaña activa        | hecho  |

### Corte 2 — elegir entre varios

| #   | Commit                                                            | Se verifica con                                           | Estado |
| --- | ----------------------------------------------------------------- | --------------------------------------------------------- | ------ |
| 3   | `feat(bubble)`: lista de tres filas y «y N más»                   | la ventana real: legible a 340 px, sin desbordar          | hecho  |
| 4   | `feat(interaction)`: elección, «otros», ordinales y reloj de 10 s | tests de la máquina de estados; la ventana real: «el dos» | hecho  |

### Corte 3 — juegos de Steam

| #   | Commit                                                                | Se verifica con                                                                        | Estado                    |
| --- | --------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------- |
| 5   | `feat(main)`: bibliotecas y manifiestos de Steam                      | test puro del parseo de `.vdf` y `.acf`; la ventana real: los 16 juegos de este equipo | hecho · `bc9ac87`         |
| 6   | `feat(shared)`: `openSteamGame` validado y ejecutado                  | tests de rechazo (appid no entero, cero, negativo); la ventana real: abre un juego     | hecho · `4e02efe`         |
| 7   | `docs`: fase 4 en `ARQUITECTURA`, `RECORRIDO`, `README` e `HISTORIAL` | `npm run verify` y `npm run history:check`                                             | pendiente (falta ventana) |

### Corte 4 — el registro de diagnóstico

| #   | Commit                                                  | Se verifica con                                                                      |
| --- | ------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| 8   | `feat(diagnostics)`: `log-errors.log` junto al léxico   | tests de formato y de qué se guarda en cada modo; `npm run dev` y `tail` del archivo |
| 9   | `docs`: D33 en este backlog y el archivo en `RECORRIDO` | `npm run verify` y `npm run history:check`                                           |

**Por qué va antes que seguir probando:** hoy el diagnóstico de una prueba fallida
lo hicimos a mano —un spec temporal que medía doce formas de decir «AION 2»—. Eso
no escala: cada prueba nueva vuelve a empezar de cero. Sin registro, la única
fuente de verdad es lo que el usuario recuerde haber dicho.

---

## Cómo se verifica cada corte en la ventana real

Un build verde no prueba nada de esto. La sonda CDP de la skill `milo-verify`
sirve para leer la burbuja y el estado, pero **los diálogos nativos y el foco no
se pueden automatizar**.

1. Corte 1: «abre steam» sin tenerlo en el léxico → la burbuja pregunta, no abre.
   «no» → no abre y Ajustes sigue sin la entrada. «sí» → abre y Ajustes la
   muestra.
2. Corte 2: buscar algo con varios parecidos (en este equipo hay tres «World of
   Warcraft») → tres filas, «otros» pagina, «el dos» abre el segundo.
3. Corte 3: «abre counter» → «juego de Steam» → abre. Y un `appid` que no exista
   debe fallar en voz, no lanzar una excepción.

---

## Riesgos y límites aceptados

- **Portables sin acceso directo**: invisibles. Siguen entrando a mano.
- **Accesos a carpetas** (por ejemplo «Administrative Tools»): abrirían el
  Explorador. No es destructivo, así que se acepta; si molesta, se borra.
- **Apps de la Tienda**: su acceso es un `.lnk` y se abre por el mismo camino,
  pero hay que probarlo en la ventana real antes de prometerlo.
- **Nombres largos en 340 px**: se truncan con «…»; el nombre completo se ve al
  elegir.
- **Micro abierto 10 s**: el ruido ambiental puede colar una palabra, pero el
  parser solo acepta ordinales, «otros» y «cancela». Lo demás no elige nada.
- **Un juego desinstalado** deja su alias en el léxico: abre Steam y falla. D17
  lo explica y Ajustes lo borra.

---

## Para la próxima sesión

Antes de tocar la fase 4, siguen pendientes dos pruebas humanas de la fase 3:

**1. Probar con voz lo que solo está probado con micrófono falso:** «no»,
«cancela», el tope de 4 s y el reintento «¿Sí o no?». El «sí» ya se probó.

**2. Probar a mano el diálogo de carpetas**: es lo único del léxico que no se
pudo automatizar (un script no pulsa un diálogo nativo).

**3. Corte 3 en la ventana real:** «abre counter» con Steam abierto. El parser
está medido contra los archivos de este equipo (3 bibliotecas, 18 manifiestos,
16 juegos) y los tests cubren el resto, pero **nadie ha dictado el nombre de un
juego todavía**. Sin esa prueba, el corte 3 está hecho en código, no verificado.

**4. Leer `log-errors.log` después de cada prueba.** Con `npm run dev` el archivo
está junto al léxico (`Documentos\Milo\log-errors.log`) y guarda también los
aciertos. Cuando algo «no funcione», la respuesta está ahí antes que en la
memoria de nadie.

---

## Malentendidos corregidos

| Fecha      | Lo que se creía                                       | Lo que es                                                                | Consecuencia                                                      |
| ---------- | ----------------------------------------------------- | ------------------------------------------------------------------------ | ----------------------------------------------------------------- |
| 2026-10-31 | La fase 4 tocaba multimedia y sistema                 | Primero hay que cerrar «encontrar y elegir»; multimedia pasa a la fase 5 | Se reordena el roadmap y esta fase se llama `BACKLOG-FASE-4`      |
| 2026-10-31 | Para «buscar si lo tengo instalado» hace falta un LLM | El disco lo sabe con certeza; un modelo solo lo supone                   | El descubrimiento es determinista (D19); el LLM queda para frases |
| 2026-10-31 | Descubrir algo basta para aprenderlo                  | Aprender es una decisión del usuario, no un efecto del descubrimiento    | Solo se guarda lo que se elige (D18)                              |
