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
Solo se guarda lo que el usuario elige: con un «sí». (D45 quitó el número: elegir
de una lista no define el nombre.) Motivo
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

**D34. Una cifra, una palabra y un romano son el mismo número, pero solo al
comparar parecido.**
Steam escribe «Age of Empires II», el dictado dice «dos» y el STT devuelve «2».
`nameScore` los iguala por valor (cifra, `uno`…`diez`, romano `i`…`xii`) y lo hace
**solo ahí**: `matchTarget`, que es el camino que ejecuta, sigue viendo el texto
tal cual llegó. La contrapartida: `i`, `v` y `x` sueltos pueden ser letras en otro
nombre, así que un nombre con esas letras puede ofrecer una pista de más. Se acepta
porque el peor caso es una pregunta, no una apertura.

**D35. Una palabra que casi es la misma cuenta como la misma.**
Medido: «abre age of empire 2» respondía «no conozco» con Age of Empires II
instalado, porque la contención exigía palabras idénticas y la distancia de edición
se mide contra el nombre entero, donde una letra se pierde entre seis palabras.
Ahora una palabra cuenta si es igual, si una es prefijo de la otra, o si hay una
errata como mucho — y solo desde cinco letras, para que una errata no convierta una
palabra en otra que también existe. La contrapartida: una pista puede llegar por
una derivación que el usuario no quiso decir; vuelve a caer en el lado seguro (una
pregunta de más, D29).

**D36. El léxico se relee cuando una orden no resuelve.**
El archivo vive en `Documentos\Milo` o donde el usuario lo mueva, y se puede editar
a mano; la copia en memoria puede estar vieja. Antes de ofrecer una lista, `Orders`
relee una vez y vuelve a evaluar la frase: si el nombre ya estaba guardado, se
ejecuta en vez de preguntar. La contrapartida: una lectura de disco por orden
fallida. Se acepta porque es el mismo criterio que el índice del equipo (D20) —no
cachear lo que cambia— y porque una orden fallida ya iba a costar una búsqueda.

**D37. El proveedor de voz recibe el vocabulario del léxico como refuerzo.**
Medido: «need for speed most wanted» llegó como «y for espimos guantes», porque el
modelo transcribe en español y aplica fonética española a un título inglés. La
variante cambia en cada intento («guante», «guantes», «moogwante»), así que los
alias no lo arreglan. Ahora cada transcripción manda `keywords` con las palabras
del léxico, según la documentación del proveedor: términos sueltos, sin números,
sin palabras corrientes, sin repetir, y con un intensificador decimal bajo (1.5),
porque el refuerzo es exponencial y de más haría que Milo «oiga» un nombre que
nadie dijo. La contrapartida: solo cubre lo que ya está en el léxico; un juego que
nunca se ha abierto no tiene refuerzo en el primer intento.

**D38. Lo que se oye mientras se calibra también cuenta.**
Quien pulsa el atajo y habla en el acto dice su primera palabra dentro de los
300 ms de calibración, que no se juzgaban. El audio sí se guardaba (`chunks`), así
que el «sí» estaba grabado y se tiraba antes de transcribirlo: medido tres veces
en el log como `{"outcome":"unrecognized","heard":""}`. Ahora, al terminar de
calibrar, los frames de calibración se pasan por el VAD, y el suelo de ruido se
toma del **percentil 25** en vez de la mediana — porque con la mediana, media
ventana de voz sube el umbral por encima de la propia voz y no dispararía ni
juzgándola—. La contrapartida: algo más de sensibilidad en el arranque; el onset
de 150 ms sigue filtrando un clic, y un falso positivo cuesta una burbuja de más,
no una acción. Efecto secundario que también desaparece: la pregunta de sí/no se
desvanecía en 420 ms cuando el micro no oía la respuesta, porque ese camino hace
`startFade()`.

**D39. Cuando no se entiende, se reintenta la transcripción del mismo audio.**
El spanglish no se arregla con una regla: el modelo oye inglés con oídos de
español y la variante cambia en cada intento. La segunda pasada usa el audio que ya
está capturado —no se vuelve a hablar— y cambia solo la petición: suma los nombres
de lo instalado al vocabulario (un juego que nunca se abrió no está en el léxico) y
sube el refuerzo de 1.5 a 4. Se dispara **solo** cuando la orden no produjo ni
acción ni pregunta: una acción que falla al ejecutarse se entendió, y repetirla
sería pagar por nada. La contrapartida: una llamada extra de voz y un segundo de
espera en el caso que hoy falla, y un refuerzo alto puede hacer que el modelo
«oiga» un nombre que nadie dijo — se acepta porque el resultado pasa otra vez por
la gramática, que no ejecuta nada sin confirmación.

**D40. Un nombre que solo encaja recortando se contrasta con lo instalado.**
Medido: «abre need for speed unbauund» abrió **Most Wanted** cuando se pedía
_Unbound_. `matchTarget` resuelve por exacto, recorte o una edición; el recorte
tira las palabras del final y el alias corto «need for speed» encajó antes de mirar
nada más. El índice del equipo sí tenía Unbound, pero el índice solo se consulta
cuando el parser falla, y aquí no falló: acertó en el mapa equivocado. Ahora
`parseCommand` marca `trimmed` y `Orders` contrasta con lo instalado antes de
ejecutar: si hay algo que no es lo resuelto, pregunta. La contrapartida: alguna
frase que abría directo pasa a preguntar; se acepta porque el fallo que evita es
abrir lo que nadie pidió (D29).

**D41. Una respuesta no se transcribe con el vocabulario de los nombres.**
Medido en la ventana real: el «sí» de una pregunta volvió como texto vacío con
`peak: 0.0898` —el VAD abrió, así que había señal— y la pregunta tuvo que
repetirse. La respuesta cruzaba el mismo camino que una orden y recibía las
`keywords` del léxico (`spotify`, `steam`, `need`, `speed`…). En una tabla
cerrada (sí / no / cancela, D6) no hay ningún nombre que reforzar y el refuerzo
sesga el decodificador hacia otro sitio. Ahora el clip de una respuesta viaja con
`answer: true` y el main no manda `keywords`. La contrapartida: si el proveedor
necesitaba contexto para una palabra suelta, ya no lo tiene; el registro dirá si
era eso y no el micro.

**D42. «Otros» sin segunda página no es un fallo del usuario.**
Medido en la ventana real: con tres «World of Warcraft» en pantalla —una sola
página— Milo pidió «Di un número u «otros»», el usuario dijo «Otros.» y la
respuesta se contó como no entendida hasta rendirse con «Lo dejo.». `choose()`
solo atendía `more` si `pages > 1`, y la pista de la burbuja nombraba «otros»
siempre que hubiera filas. Ahora la pista y la petición de repetir solo lo
nombran cuando hay otra página, y decirlo sin ella contesta «No hay más. Di un
número.» sin gastar intento. La contrapartida: al no gastar intento, repetir
«otros» no cierra la pregunta por sí solo; la cierran el reloj de cada escucha,
la (x), «no»/«cancela» o una orden nueva (D6.5).

**D43. El mensaje nombra lo que se dictó, no el trozo que quedó al partir el verbo.**
Medido: «Adrenalin» —una palabra sola, inyectada por el reintento del STT— se
partía en «adre» + «nalin» porque «adre» está a una edición de «abre», y Milo
contestaba «No conozco «nalin»», un nombre que nadie dijo. La separación se queda
como está a propósito: es la que recupera «avrestin» → «stim» cuando el nombre
está instalado y no en el léxico, y endurecerla rompe ese caso medido; decidir si
el trozo vale exige el índice del equipo, que la gramática no tiene. Lo que cambia
es el mensaje: `unknown-target` viaja con `spoken` (la palabra dictada) y el texto
nombra esa. La contrapartida: el diagnóstico sigue guardando `target: "nalin"`,
que es lo que de verdad se buscó — a propósito, para que el log diga la verdad de
la búsqueda y la burbuja la de lo que se dijo.

**D44. El umbral de una respuesta no se mide: se abre en el mínimo audible.**
Medido dos veces en la ventana real. Primero: «abre warcraft» dejó tres filas, el
usuario dijo «otros» dentro de los diez segundos y el registro anotó
`{"event":"answer","failure":"timeout","peak":0.2627}` — `timeout` es VAD sin voz,
pero el pico decía que el micrófono había entregado señal—. La causa: los 150 ms
de calibración de una respuesta son la propia voz de quien contesta en el acto, así
que el suelo se mide sobre su voz y el umbral (`suelo × 3`) se iba al techo general
de 0.12. Se probó un techo propio de 0.03 y «el dos» abrió. Segundo: un «sí» no
abrió con ese techo —es una palabra más corta y más floja—, y el registro no dejó
ningún intento fallido porque la ventana que oyó el segundo «sí» es la misma, así
que el primero no cruzó el umbral o no llegó a capturarse. Conclusión: en una
respuesta el umbral no se deriva del suelo, va fijo en el mínimo audible (0.012) y
decide la tabla cerrada (D6). La contrapartida: en una sala cuyo ruido pase de ese
mínimo la respuesta abrirá con ruido, gastará una transcripción y contestará «No te
oí»; es honesto y no confirma nada, pero cuesta una llamada más. Queda sin
descartar que aquel «sí» llegara antes de que el micrófono estuviera abierto: si
vuelve a pasar con el umbral en el mínimo, el siguiente paso es instrumentar el
pico de cada intento, no bajar otro número.

**D45. Elegir de una lista no enseña el nombre.**
Medido en la ventana real: «abre warcraft» ofreció tres juegos, el usuario eligió
«el dos» y el léxico guardó «warcraft» como alias de _World of Warcraft Public
Test_. La siguiente «abre warcraft» habría abierto ese sin preguntar, con otros dos
instalados. La palabra que se busca en una lista es ambigua por definición, así que
guardarla contradice D25c —«un nombre que significa dos cosas es una pregunta, no un
dato»— y convierte una pregunta en una respuesta fija. Ahora las opciones de la
lista viajan sin `learn`: elegir decide esta vez y nada más. Se sigue aprendiendo
con el «sí» de una pregunta de una sola pista, que es cuando el usuario dijo un
nombre y lo confirmó. La contrapartida: «abre warcraft» preguntará siempre las tres;
para fijar el atajo queda Ajustes, o decir el nombre completo, que ya resuelve por
exacto.

**D46. Si el dictado trae dos frases, vale la primera.**
Medido en la ventana real: «abre curseforge. abre curse forge» —repetir la orden
cuando uno cree que no le oyeron— llegó como una sola transcripción de dos frases,
el objetivo quedó en «curseforge. abre curse forge» y Milo contestó «No conozco
«curseforge. abre curse forge»»: ni abrió ni entendió, y el eco nombraba algo que
nadie dijo. Ahora `parseCommand` corta en la primera puntuación seguida de espacio o
de final, antes de normalizar. La contrapartida: dos órdenes en un mismo dictado
solo cumplen la primera — que es lo que ya pasaba, solo que antes no se cumplía
ninguna. El corte no parte dominios: «youtube.com» no lleva espacio detrás del
punto.

**D47. `multi` arregla los nombres y rompe el verbo — probado y descartado.**
Medido el 2026-11-03 con `language=multi` en las órdenes, sobre 13 dictados: los
nombres propios mejoraron de golpe —«Rocket League», «CurseForge», «Adrenalin» y
«Vampire Survivors» llegaron enteros, cuando con `es` eran «Roque Lee», «curfor» y
«Adrénale»— y el verbo se rompió en la mitad: «Abre» llegó como «Average»,
«Aubrey», «Open», «How are they», o no llegó. El verbo es el contrato: sin él no hay
orden, y el nombre perfecto no ejecuta nada. Revertido en `3c1c029`. La idea que
queda no es elegir idioma sino darle uno a cada pasada (D48).

**D48. Cada pasada del STT tiene su idioma, y el reintento conserva el verbo.**
Medido en D47: con `multi` en las dos pasadas los nombres llegan enteros y el verbo
se rompe; con `es`, al revés. Así que la primera pasada sigue en `es` —entiende el
verbo, que es lo único que la gramática necesita— y el reintento pide `multi`, que es
donde el nombre tiene que llegar entero. Y como el reintento solo tiene que arreglar
el objeto, `parseCommand` recibe el dictado anterior como `verbFrom`: si la segunda
pasada no trae verbo, se usa el de la primera y todo lo dictado pasa a ser el objeto.
La contrapartida: si la primera pasada también falló en el verbo —«How are they
vampire survivors»— no hay nada que conservar, y el reintento sigue dependiendo de
que `multi` acierte el verbo; y cuesta una llamada más, como ya pasaba (D39). El
idioma no tiene test —al proveedor se le mide con el log—; el verbo conservado sí.

**D49. Mudar el léxico se lleva el registro, y el que llega reemplaza al que hubiera.**
Medido el 2026-11-04 al probar el diálogo de carpetas: el léxico se mudó y el
registro se quedó atrás, así que la historia de la sesión quedó partida en dos
archivos que había que leer juntos. Ahora `carryDiagnostics` mueve `log-errors.log` y
su copia `.old` a la carpeta nueva, después de apuntar la ruta, y sin ruido: si el
archivo no existe o el renombrado falla —otro volumen— se queda donde estaba y la
mudanza del léxico no falla por un diagnóstico. Si en la carpeta destino ya había un
registro, el que llega se **añade al final**: la sesión nueva no puede borrar la
anterior, y todo queda en orden cronológico en un solo archivo.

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

| #   | Commit                                                                | Se verifica con                                                                        | Estado            |
| --- | --------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ----------------- |
| 5   | `feat(main)`: bibliotecas y manifiestos de Steam                      | test puro del parseo de `.vdf` y `.acf`; la ventana real: los 16 juegos de este equipo | hecho · `bc9ac87` |
| 6   | `feat(shared)`: `openSteamGame` validado y ejecutado                  | tests de rechazo (appid no entero, cero, negativo); la ventana real: abre un juego     | hecho · `4e02efe` |
| 7   | `docs`: fase 4 en `ARQUITECTURA`, `RECORRIDO`, `README` e `HISTORIAL` | `npm run verify` y `npm run history:check`                                             | hecho · `2a1abe2` |

### Corte 4 — el registro de diagnóstico

| #   | Commit                                                  | Se verifica con                                                                      | Estado |
| --- | ------------------------------------------------------- | ------------------------------------------------------------------------------------ | ------ |
| 8   | `feat(diagnostics)`: `log-errors.log` junto al léxico   | tests de formato y de qué se guarda en cada modo; `npm run dev` y `tail` del archivo | hecho  |
| 9   | `docs`: D33 en este backlog y el archivo en `RECORRIDO` | `npm run verify` y `npm run history:check`                                           | hecho  |

**Por qué va antes que seguir probando:** hoy el diagnóstico de una prueba fallida
lo hicimos a mano —un spec temporal que medía doce formas de decir «AION 2»—. Eso
no escala: cada prueba nueva vuelve a empezar de cero. Sin registro, la única
fuente de verdad es lo que el usuario recuerde haber dicho.

### Corte 5 — verificado con voz real

El corte 3 decía «nadie ha dictado el nombre de un juego». Ya no: con la ventana
real se abrieron **AION 2** (`3393110`) y **Age of Empires II: Definitive
Edition** (`813780`), y el registro encontró cuatro fallos que los tests no
habían visto.

| #   | Commit                                                            | Qué arregló                                                     | Estado |
| --- | ----------------------------------------------------------------- | --------------------------------------------------------------- | ------ |
| 10  | `fix(grammar)`: cifra, palabra y romano valen lo mismo            | «age of empires 2» no encontraba el nombre con `II`             | hecho  |
| 11  | `fix(orders)`: la orden espera la primera lectura del léxico      | misma frase resuelta y luego preguntada, 58 s después           | hecho  |
| 12  | `fix(orders)`: releer el léxico antes de preguntar                | `entries: 5` con el archivo en 6: preguntaba por lo ya guardado | hecho  |
| 13  | `fix(grammar)`: una palabra en singular encuentra el plural       | «age of empire 2» no encontraba «Age of Empires II»             | hecho  |
| 14  | `fix(diagnostics)`: `known`, `entries` y respuestas no entendidas | el «sí» que no se oyó no dejaba ninguna línea en el archivo     | hecho  |

**Lo que estas pruebas dejaron abierto, con su decisión pendiente:**

- **La ventana sorda de 450 ms — resuelta.** El audio se captura desde el primer
  frame, pero el VAD no juzgaba durante los 300 ms de calibración + 150 de
  apertura, y si decía «no hubo voz» ese audio no se transcribía nunca. Un «sí» de
  ~250 ms caía entero dentro. Ahora los frames de calibración se juzgan al terminar
  de calibrar, y el suelo de ruido se toma del percentil 25 en vez de la mediana
  (D38). Efecto secundario arreglado: la pregunta ya no se desvanece sola porque
  el micro no oyó la respuesta.
- **El vocabulario del sí.** `parseAnswer` acepta solo sí / no / cancela (D6). Si
  el STT oye otra cosa, ahora queda en el registro y se decide con el dato.
- **Un duplicado se borra solo si el usuario lo confirma**, no cuando el archivo
  se edita a mano: eso sigue siendo D31.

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

Sigue pendiente, de la fase 3, lo que solo se puede probar con voz:

**1. Probar con voz lo que solo está probado con micrófono falso:** «no», el
silencio y «cancela» ya pasaron (2026-11-03 y 2026-11-04). El tope son **8 s**, no
4: `ANSWER_MS`. Queda el reintento «¿Sí o no?» con voz real.

**2. El diálogo de carpetas — hecho el 2026-11-04.** Se movió el léxico de
`D:\MiloMemoria` a `D:\miloMemoriaTest`: las 9 entradas viajaron, el archivo viejo se
borró, el error de «esa carpeta ya tiene un lexicon.json» saltó, y una orden por voz
después abrió Spotify leyendo el léxico nuevo. Encontró una cosa: el registro se
quedaba atrás, arreglado en D49.

**3. Nombres: cerrado con voz, salvo un punto.** Ya abren AION 2, Age of Empires II,
el `™` de Need for Speed Unbound, el guion de Counter-Strike —es un juego de Steam, no
un acceso directo, así que ese caso no existía— y un nombre inventado (dice que no lo
conoce y no abre nada). **«El mismo juego dos veces» queda cubierto por tests y sin
verificar con voz**, por decisión del 2026-11-04: el aviso del main al cambiar el
léxico (`orders.ts:239`) y la relectura antes de preguntar (D36, `orders.ts:310`)
tienen test; lo que no se hizo fue decirlo dos veces con micrófono. Si alguna vez
falla, el log dirá `entries` y `known` en la misma línea.

**4. Leer `log-errors.log` después de cada prueba.** Vive **junto al léxico** y se
muda con él (D49), así que no se da una ruta fija. En este equipo, el 2026-11-04:
`D:\miloMemoriaTest\log-errors.log`. Con `npm run dev` guarda también los aciertos;
con la app instalada, solo los fallos.

**5. El ajuste de ganancia del micrófono, con su tutorial — aplazado a propósito.**
Medido el 2026-11-03: tres respuestas volvieron con texto vacío (`silent`) con picos
de 0.0216, 0.0477 y 0.0681, mientras el «sí» que sí se transcribió tenía 0.0898. El
micrófono entrega, pero tan flojo que el proveedor no encuentra palabra. No se
arregla normalizando el clip en el código: cada micro y cada habitación tienen su
ganancia, y ampliar a ciegas en una sala ruidosa hace que el proveedor «oiga» lo que
nadie dijo. Va con el alta de la persona: una pantalla donde lea un párrafo, vea en
vivo cómo Milo lo está oyendo y ajuste la ganancia —como hacen las apps de voz—. Es
la primera pieza de la fase 5 y la condición para que las pruebas con voz dejen de
depender de la suerte.

**6. Darle a cada pasada su idioma — hecho y verificado.** La primera en `es` para el
verbo; el reintento en `multi` para el nombre, conservando el verbo de la primera
(D48). Medido el 2026-11-03: `multi` en las dos pasadas rompe el verbo en la mitad de
las frases (D47), y `es` en las dos rompe los nombres. En la ventana rescató dos
frases el 2026-11-04: «Abre Rocket Need» → reintento → _Rocket League_, y «Abre Net
FOR Steam» → reintento → _Need for Speed_.

**7. El «2005» del canónico de NFS — decidido el 2026-11-04: se queda.** El léxico
guarda `need for speed most wanted 2005`. El año no se dicta, pero hace trabajo útil:
en la lista distingue esa entrada de `need for speed unbound` de un vistazo, y es la
verdad del juego (Black Edition de 2005). Renombrarlo daría una pregunta de sí/no al
decir el título completo, a cambio de que un futuro _Most Wanted_ de 2012 tuviera el
mismo nombre en la lista. No compensa.

---

## Malentendidos corregidos

| Fecha      | Lo que se creía                                       | Lo que es                                                                | Consecuencia                                                      |
| ---------- | ----------------------------------------------------- | ------------------------------------------------------------------------ | ----------------------------------------------------------------- |
| 2026-10-31 | La fase 4 tocaba multimedia y sistema                 | Primero hay que cerrar «encontrar y elegir»; multimedia pasa a la fase 5 | Se reordena el roadmap y esta fase se llama `BACKLOG-FASE-4`      |
| 2026-10-31 | Para «buscar si lo tengo instalado» hace falta un LLM | El disco lo sabe con certeza; un modelo solo lo supone                   | El descubrimiento es determinista (D19); el LLM queda para frases |
| 2026-10-31 | Descubrir algo basta para aprenderlo                  | Aprender es una decisión del usuario, no un efecto del descubrimiento    | Solo se guarda lo que se elige (D18)                              |

---

## Cierre de la fase 4 (2026-11-04)

La fase se cierra con el corte 5 verificado con voz y nueve decisiones nuevas
(D41–D49). Lo entregado: encontrar y elegir por voz sobre el léxico y el índice del
equipo, lista de candidatos con páginas, juegos de Steam por `appid`, aprendizaje con
canónico y alias, registro de diagnóstico junto al léxico, y un STT que reparte
idioma entre pasadas.

Lo que pasa a la fase 5, sin urgencia y con su razón escrita:

- **La ganancia del micrófono, con su tutorial** (punto 5). Es la pieza que falta
  para que las pruebas con voz dejen de depender de la suerte.
- **El reintento «¿Sí o no?» con voz real** (punto 1). Es lo único del vocabulario de
  respuestas que sigue probado solo con micrófono falso.
- **La decisión del «2005»** queda cerrada como está, sin tocar el léxico.
- El registro de diagnóstico se muda con el léxico (D49), así que las pruebas de la
  fase 5 se leen donde viva el archivo.
