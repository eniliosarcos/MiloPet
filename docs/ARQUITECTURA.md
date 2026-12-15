# Arquitectura de MiloPet

Documento de referencia corto. Si vuelves al proyecto en dos semanas, esto es lo
que necesitas leer antes de tocar código.

> 🚶 Si lo que quieres es **entender el código paso a paso**, empieza por
> [`RECORRIDO-DEL-CODIGO.md`](RECORRIDO-DEL-CODIGO.md). Este documento asume que
> ya lo leíste.

## Idea en una frase

Angular dibuja al personaje; Electron es dueño de la ventana, del atajo global y
de todo lo que requiere permisos. **El renderer nunca toca Node.**

## Estado actual: fase 5 cerrada, fase 6 abierta

| Fase | Qué añade                                                                           | Estado   |
| ---- | ----------------------------------------------------------------------------------- | -------- |
| 1    | Ventana + atajo global + máquina de estados + personaje                             | ✅ hecho |
| 2    | Micrófono, VAD, transcripción (STT)                                                 | ✅ hecho |
| 3    | Órdenes: gramática, catálogo cerrado, léxico y confirmación                         | ✅ hecho |
| 4    | Encontrar y elegir: índice del equipo, lista de candidatos, Steam                   | ✅ hecho |
| 5    | Instrumento, respuestas, cerrar ventanas/pestañas, medios, apagado y config por app | ✅ hecho |
| 6    | Conversación: respuestas con audio, fluidez percibida y conocimiento por app        | abierta  |

La fase 4 está cerrada y su plan vive en
[`docs/archivo/BACKLOG-FASE-4.md`](archivo/BACKLOG-FASE-4.md): cortes 1 (descubrir en
el menú Inicio), 1b (canónico + alias), 2 (lista de candidatos, elegir por voz y
nombres disputados), 3 (juegos de Steam por `appid`), 4 (registro de diagnóstico) y 5
(verificado con voz, con D34–D49). La fase 5 está cerrada
([`docs/archivo/BACKLOG-FASE-5.md`](archivo/BACKLOG-FASE-5.md)): calibración y tests
del audio, respuestas medidas, cierre de ventanas y pestañas, control de medios,
apagado y configuración por aplicación. La fase 6 está abierta desde el 2026-12-15
en [`docs/BACKLOG-FASE-6.md`](BACKLOG-FASE-6.md): respuestas con audio, fluidez
percibida y conocimiento por app. Nada se aprende sin que el usuario lo confirme.

### La calibración del micrófono (2026-11-17)

El dictado dependía de la suerte: un pico de 0.02 volvía `silent` y con ruido la
escucha agotaba los 15 s sin cerrar. Ajustes → Micrófono hace una prueba con botón
que mide la voz y el ruido del equipo, y guarda `micCalibration` en `config.json`
con el micrófono dentro. Lo que el dictado aplica:

- **Recorte (`gain`) en el grafo, antes de las dos ramas**: del mismo `GainNode`
  cuelgan el analizador del VAD y el procesador que alimenta al STT. Multiplicar en
  JavaScript no servía: el analizador entrega bytes de 8 bits, y con un micro flojo
  la señal cruda son décimas de cuenta —lo que se medía era el suelo del
  cuantizador, no la habitación—. Medido el 2026-11-18: la misma sala daba 0,0007 en
  el medidor de Ajustes (que ya recortaba antes del analizador) y 0,0054 en el VAD.
  Esa puerta inventada era ocho veces la voz del micro y la escucha no abría nunca.
- **Normalización por frase**: cada frase capturada se lleva al mismo nivel objetivo
  (`clipNormalization`, percentil 90, banda ×0,5–×4) antes de mandarla. La ganancia
  de la calibración es una perilla por sesión; la voz cambia de una frase a otra —
  medido el 2026-11-17, varió 30 veces en la misma sesión—. Sin esto, un dictado dicho
  de lejos vuelve vacío y el siguiente, de frente, funciona. El factor se recorta con
  el pico de la frase: subir una que ya viene fuerte la deforma en el limitador
  (medido el 2026-11-19: `peak` 0,96 con ×4 significaba muestras de 1,9).
- **Paso alto a 120 Hz** y **limitador suave** (`tanh`) antes de construir el WAV:
  fuera retumbe y zumbido, y un pico no se convierte en onda cuadrada.
- **Suelo de ruido del momento**, no el de la calibración: con el guardado, el
  umbral quedaba por debajo del ambiente y la escucha no cerraba nunca.
- **Histéresis**: abre a 1,8× el ruido y cierra a 1,3×. Un umbral único no separa
  «empiezo a hablar» de «sigo hablando».
- **Aviso «Te escucho…»** en cuanto el VAD abre: sin él, la persona repite la orden
  dentro de la misma escucha.

Límite conocido y siguiente paso: la calibración es **una foto**. En una misma
sesión la voz varió 30 veces y el ruido 3, así que el número fijo no puede seguirlo.
La normalización por frase ya cubre ese hueco. Lo que queda abierto es otro: con
audio del altavoz, el micrófono puede abrir con el ruido y la transcripción volver
vacía; es el corte 6.1 de [`docs/BACKLOG-FASE-6.md`](BACKLOG-FASE-6.md).

### Una sola carpeta para todo, y un puntero que la encuentra (2026-11-18)

`config.json`, `secrets/`, `lexicon.json` y `log-errors.log` viven en la **misma
carpeta**: `Documentos\Milo` por defecto, o la que elijas en Ajustes → Dónde guarda.
Respaldar Milo es copiar una carpeta; reinstalarlo sin perder lo aprendido es dejar
esa carpeta en su sitio.

Lo único que no puede vivir dentro es el puntero: `%APPDATA%\milo-pet\location.json`
guarda `{ "dataRoot": "…" }`. Un config no puede decir dónde está el config, así que
la búsqueda tiene que empezar fuera. Una línea, y es lo único fijo.

La primera vez no hay puntero, y entonces manda la carpeta donde ya vivía el léxico
(`lexiconPath`): es la que eligió el usuario y ahí está lo aprendido. Si no hay
ninguna, `Documentos\Milo`. El config y `secrets/` se **copian** ahí sin borrar el
original: si algo falla antes de escribir el puntero, Milo arranca desde `AppData`
como antes, en vez de quedarse sin atajo y sin clave.

Al mover la carpeta desde Ajustes, el config y la clave se copian **pisando**: a
diferencia del registro, el config es el estado vivo y una copia vieja en el destino
no puede devolverlo al pasado.

Límite que no se esquiva: la clave va cifrada con DPAPI y vale solo para este usuario
de Windows. Mover la carpeta y reinstalar **en este equipo** la conserva; llevarla a
otro PC no, y hay que escribirla otra vez.

### D51: el AGC se apaga (2026-11-18)

Medido en la ventana real con un tono constante de cinco segundos: la barra del
medidor **subía y luego caía sola**. Un sonido que no cambia no puede moverse, así que
quien movía el nivel era `autoGainControl` de Chromium, no la voz. Con nuestro `gain`
encima eran dos manos en el mismo mando — y explicaba el «a veces no me escucha»: el
suelo de ruido se mide en los primeros 300 ms y, si el AGC todavía se está acomodando,
la puerta de entrada queda fijada por un nivel que ya no es el real.

Se apaga en los **dos** sitios que abren el micrófono: `capture.ts` para dictar y
`monitor.ts` para medir. Si solo se apagara en uno, calibraríamos con una señal y
dictaríamos con otra, que es peor que no calibrar.

El precio, escrito y no escondido: quien no calibre recibe una señal más floja que
antes, porque se pierde la normalización gratis de Chromium. Se acepta porque ahora el
aviso de micrófono sin ajustar se lo dice, y porque un nivel que se mueve solo hace
imposible que la calibración signifique algo.

Consecuencia práctica: **las calibraciones medidas con AGC encendido no valen** — sus
números salieron de otra señal. Hay que recalibrar una vez.

### El aviso del micrófono sin ajustar (2026-11-18)

El aviso sale **en el dictado, no al arrancar**, y solo cuando las dos cosas son
verdad: el recorte guardado no se aplicó y Milo no entendió la frase. Se dice
**siempre** que ocurre; no se guarda ninguna marca de «ya avisé».

Al arrancar no se podía: la identidad del micrófono solo existe al abrir un stream
(`getSettings()` y `label` del track) y Chromium no nombra el dispositivo antes del
permiso. Como mucho se sabría «nunca se calibró»; el caso que importa —cambió el
micrófono— quedaría invisible hasta el primer dictado.

Tampoco compite con el resultado: la burbuja dura cuatro segundos y el flujo la
sobrescribe con lo que de verdad pasó. Por eso el aviso sustituye al «no te oí» en
vez de añadirse a él: es el momento en que el dato explica algo.

**Repetirlo no es insistir de más.** La primera versión avisaba una vez por micrófono
y guardaba `micPrompt` en el `config.json`; se retiró el 2026-11-18 porque dejaba al
usuario repitiendo una orden que no podía funcionar: la burbuja dura cuatro segundos
y, si no la leyó, el silencio se parece demasiado a «Milo está roto». Y no puede
acusar a la calibración de un fallo ajeno: el mensaje solo existe cuando el ajuste
**no** se aplicó, que es un hecho medido en la captura (`sameMicrophone`), no una
sospecha.

El precio aceptado: quien decida no calibrar verá el aviso en cada dictado fallido de
ese micrófono. Es el mal menor frente a dejarle perdido.

**El timeout también avisa, con una condición.** Cuando la escucha muere por `maxWait`
sin que el VAD abra la frase, la decisión del 2026-11-04 era callarse: pulsar y no
hablar no es un error. Sigue siendo verdad, salvo que el ajuste no se aplicara **y** el
nivel medido superara el umbral (`loudest >= threshold`): ahí hubo voz de sobra y la
puerta no abrió por no sostenerse tres frames, y el silencio se confunde con un Milo
roto. Medido en el registro del 2026-11-18: un timeout con 1,8× el umbral y cero
mensaje, en el mismo día en que dos dictados vacíos sí avisaron.

Ojo con el campo que se compara: `peak` es el pico de **muestra** —un golpe en la mesa
lo dispara— y no dice nada del VAD. El que decide es `loudest`, el RMS. Mirando solo
`peak`, ese timeout parecía 5,3× el umbral; mirando `loudest`, 1,8×, que es otra
historia.

No lleva botón: nombra el camino, igual que el aviso de la clave
(`src/app/core/stt/failure.ts`). La burbuja solo sabe cerrar y deshacer, y añadir una
acción para esto costaba más que la frase que ya lo explica.

La fase 3 **no lleva LLM**, y eso es una decisión, no un aplazamiento. El
producto no es un compañero que conversa: es un ejecutor de órdenes al que se le
habla en imperativo. La gramática verbo + objeto es determinista, no necesita
clave ni red y falla en voz alta cuando no entiende. Un modelo entra, si entra,
como respaldo de la gramática, leyendo este mismo léxico como catálogo.

### D52: Milo mira por accesibilidad, con un guion fijo (2026-11-19)

Para cerrar una pestaña hay que saber cuál es, y Windows no expone pestañas: expone
procesos y ventanas. La API de accesibilidad (UI Automation) sí las expone —cada
pestaña es un `TabItem` con nombre y con un botón hijo «Cerrar» invocable—, medido en
la ventana real el 2026-11-19 con Chrome y Firefox en segundo plano: seis pestañas de
Chrome legibles y 476 ms el recorrido completo, arranque de PowerShell incluido.

Node no habla COM, así que había dos salidas: un complemento nativo con node-gyp o un
proceso del sistema con un guion fijo. Se elige el guion. **La contrapartida, escrita:**
el proceso main lanza `powershell.exe`, algo que este proyecto no hacía. Se acepta con
tres condiciones que no se relajan:

1. El guion es una **constante** en `electron/accessibility.ts`. No se genera, no se
   compone con datos y no acepta texto: los argumentos son números.
2. No hay proceso residente. Se invoca por orden, con tope de ocho segundos, y el
   proceso muere. Nada de leer el escritorio cada segundo.
3. Si el puente falla, se dice. Una lista vacía es un dato —«no hay ventanas»— y un
   fallo es otro; devolver `[]` cuando PowerShell se cayó convertiría un error en una
   respuesta.

Viaja como `-EncodedCommand` y no como `.ps1`: dentro del instalador el código vive en
un asar, que PowerShell no puede leer. Y fija UTF-8 en la salida, porque sin eso los
títulos con tilde o emoji llegan partidos y el emparejamiento de nombres miente.

### D53: la reproducción se mueve por SMTC, y «pausa» no alterna (2026-12-03)

Los botones multimedia del sistema son la API de sesión de medios de Windows (SMTC).
Es la misma que pulsan las teclas del teclado, así que no hay cuenta, ni Premium, ni
claves: Spotify Free se controla igual que Spotify de pago. Medido el 2026-12-03 con
una sesión real: leerla tarda ~15 ms de API y devuelve app, título, artista, álbum,
estado y qué controles admite (`IsPlayEnabled`, `IsPauseEnabled`, `IsNextEnabled`,
`IsPreviousEnabled`).

Se repite D52 en la forma —guion fijo en `electron/media.ts`, `-EncodedCommand`,
UTF-8, sin proceso residente— y se añade una regla propia: **el renderer manda un
índice, nunca el nombre de la app**. El main guarda la última foto de sesiones y,
antes de tocar nada, comprueba que la sesión de ese índice sigue siendo la misma por
app, título y artista; si la canción cambió sola entre la oferta y el «sí», contesta
`changed` y no toca nada.

**Cuatro comandos y no un «alterna».** `TryPlayAsync` y `TryPauseAsync` existen por
separado, así que «pausa» pausa y «reanuda» reproduce. Un `TryTogglePlayPauseAsync`
habría sido más corto y más barato de explicar, pero un «pausa» que arranca la música
es un fallo que el usuario no espera; y como pausar sin poder reanudar por voz deja
un callejón sin salida, «reanuda» entra aunque no se pidiera.

**La tabla crece con el registro, no con la imaginación.** El 2026-12-04 el log de la
ventana real mostró las formas que fallaban —«Coloca la canción», «Pon música»,
«Dale play a la canción», «Para la canción», «Detén la canción»— y se añadieron esas
y sus parientes: `reproduce`, `pon`, `ponme`, `coloca`, `dale` para reproducir;
`para`, `deten`, `frena` para pausar; `pasa`, `cambia`, `adelanta` para la siguiente;
`atras`, `retrocede`, `regresa` para la anterior. «Qué suena», «qué está sonando»,
«qué canción es» y «qué música suena» son pregunta, no orden, y viajan como
`nowPlaying`.

**«Pon» es dos verbos.** «Pon música» reproduce; «pon YouTube» abre. Se decide con el
mismo mapa de destinos que usa «abre»: si lo que sigue nombra un destino conocido, es
abrir; si no, es reproducir. Sin esa separación, «pon Spotify» reanudaría una canción
que nadie nombró.

**El objeto de un verbo de medios se usa, no se tira (2026-12-04).** «Reanuda Spotify»
llegó a preguntar «¿Cuál controlo?» aunque ya había dicho a quién. Ahora el destino se
filtra contra app, título y artista antes de decidir: una sola sesión nombrada se
controla directo, ninguna contesta «No tengo nada sonando en «X»», y varias preguntan
igual que siempre. «Canción», «música» y «la anterior» se descartan como objeto obvio
del verbo, para no buscar una sesión llamada «anterior».

**Elegir por nombre, no solo por número.** Con la etiqueta diciendo el programa, decir
«Spotify» es tan natural como «el 2»; la lista acepta las dos. Si un nombre encaja en
dos filas, no se elige por parecido: se repregunta.

**El audio vacío se reintenta (2026-12-04).** Medido: 7 de 17 intentos volvieron con
texto vacío y audio bueno (nivel y duración normales). Milo mandaba a repetir con el
audio ya capturado. Ahora hace una segunda pasada con el mismo clip —la de D39— antes
de decir «No te oí bien»; solo cuesta cuando algo ya falló.

**Lo que no hace:** buscar ni poner una canción concreta. Eso exigía la Web API de
Spotify, con Premium y modo desarrollo de cinco usuarios. Queda descartado, y con él
la idea de que Milo «ponga música»: lo que hay es control de lo que ya suena.

**El nombre del programa (2026-12-04).** El `SourceAppUserModelId` de un navegador es
un hash (`308046B0AF4A39CB`) que no se puede leer, así que con dos sesiones la lista
decía «(1) WhatsApp» y «Your Time — Savoy» sin decir de qué app era cada una. El
guion resuelve el nombre contra `Get-StartApps` (211 ms): el hash de Firefox aparece
tal cual en el menú Inicio, y `Spotify.exe` se compara por nombre de archivo. Es
solo para nombrar: el control sigue yendo por índice y sigue verificando identidad.

**La pregunta y la burbuja.** Con varias sesiones la pregunta es «¿Cuál controlo?» y
las filas dicen canción y programa; el número sigue siendo la forma de elegir. Y al
contestar, la pregunta y las filas se quitan **antes** de ejecutar, con el personaje
en `acting`: dejarlas mientras corre la acción parecía que Milo no había oído el
número (medido el 2026-12-04). El mismo arreglo cubre el «sí» de una pregunta.

### D54: el modelo no entra mientras el fallo sea de vocabulario (2026-12-04)

Medido sobre 264 órdenes del registro: 35 salieron `unknown-verb`, pero solo **seis**
eran órdenes reales de música («Coloca la canción», «Pon música», «Dale play a la
canción», «Para la canción», «Detén la canción», «Reproduce»). El resto eran pruebas o
frases que no mandan nada. Eso es un problema de tabla, no de comprensión, y se
arregló con la tabla (D53).

Criterio para que un modelo entre, si entra: **solo como respaldo del
`unknown-verb`**, nunca como parser principal. Recibe la frase y el catálogo cerrado,
y `parseAction` vuelve a validar lo que devuelva — la misma puerta, no una nueva. Se
enciende cuando el registro muestre **más de una orden real de cada diez** fallando
por vocabulario después de ampliar la tabla. Antes de eso, paga latencia, una clave y
una dependencia de red para resolver lo que una lista de palabras resuelve sin red.

Lo que la tabla **no** arregla, y conviene decirlo: el texto que el STT estropea
(«Dete en la canción», «Edition la canción»). Ahí la primera red es el reintento de
idioma (D48); si no alcanza, eso sí es trabajo de modelo.

### D55: apagar pregunta, y el minuto es la red (2026-12-09)

Es la única acción del catálogo sin vuelta atrás, así que se parte en dos pasos: la
gramática **entiende** «apaga», pero no ejecuta —devuelve `powerOff` como intención,
no como acción—; la pregunta resuelve, y solo un «sí» manda `powerOff` al main. Un
«no», un silencio o un «cancela» dejan el equipo como estaba.

El objeto de la frase decide qué se pidió, y se compara **exacto** —sin artículos,
relleno ni cortesías—, nunca por palabra contenida: sin objeto, o con uno del equipo
(«apaga el equipo», «la pc»), se pregunta «¿Apago el equipo?» —aquí no se ejecuta
nada sin un sí—; uno de medios («apaga la música») o cualquier nombre que no sea del
equipo («apaga Spotify») pausa la reproducción, y el camino de medios dice si no hay
nada sonando con ese nombre; una mezcla como «apaga el equipo de música» tiene dos
lecturas y contesta «Eso no lo apago.».

Y el tiempo, si se pide, va al final: «apaga el equipo en 10 minutos», «en media
hora», «en una hora y media». Se convierte a minutos y se valida de 1 a 1440 (un
día); la pregunta y el aviso repiten el tiempo («¿Apago el equipo en 10 minutos?»).
Si el tiempo no se entiende o se sale de rango, no se apaga en un minuto por
defecto: se dice «No entendí en cuánto tiempo» y no se toca el equipo. Un tiempo
sobre la música no se finge: «apaga la música en 10 minutos» contesta que no.

Tres decisiones dentro:

- **El retardo es un parámetro, pero uno solo y validado.** La acción `powerOff`
  lleva `minutes`, entero de 1 a 1440, con 1 por defecto; fuera de rango se rechaza
  en `parseAction`, así que nadie puede pedir un apagado instantáneo (`0`) ni una
  cuenta atrás de días. El mínimo de un minuto es la red; la ausencia de `/f` es la
  otra: forzar el cierre se lleva por delante lo que las apps tengan sin guardar, y
  sin `/f` Windows avisa a cada app y puede negarse, que es lo que queremos.
- **`shutdown.exe` por ruta absoluta**, compuesta desde `SystemRoot` solo si es una
  ruta absoluta —un `SystemRoot` vacío daría una relativa y volvería a buscar en el
  directorio de trabajo—. Sin shell —los argumentos van como array— y sin búsqueda en
  PATH: un `shutdown.exe` suelto en el directorio de trabajo se ejecutaría antes que
  el del sistema.
- **Cancelar es una acción propia y no pregunta.** Es lo único que Milo sabe
  deshacer, y una confirmación sería frenar la única orden que corre contra el reloj.
  El código 1116 de Windows no se trata como fallo: significa «no había nada
  programado», y decirlo así es más honesto que fingir una cancelación.

Lo que **no** se probó: apagar de verdad. La ventana real se probó el 2026-12-14 sin
apagar: pregunta y «no», «sí» → aviso de un minuto → «cancela el apagado», y la
cancelación sin nada programado. El tiempo pedido se probó el 2026-12-15 igual:
«en una hora» y «en 5 minutos» programados y cancelados; «en 10» sin unidad y «en 25
horas» contestan que no entendieron el tiempo.

### D56: las apps de medios se declaran, no se adivinan (2026-12-15)

El sistema publica como «reproductores» cosas que no lo son —un video de WhatsApp
dentro de Firefox—, y no hay forma de saberlo desde el `appId`. La respuesta es una
**lista blanca por app**, no una lista de capacidades:

- Cada sesión sale del main anotada con `pref` (`active` | `blocked` | ausente =
  sin decidir), resuelto contra `MiloConfig.mediaApps`. El renderer decide sobre
  esa anotación; el control sigue por índice + comprobación de identidad (D53), y
  la tabla no cambia quién puede mandar, solo qué se ofrece.
- La **primera vez** que una app sin decidir tocaría una orden, se pregunta «Suena
  X. ¿Lo controlo?»: «sí» guarda y ejecuta, «no» bloquea, «cancela» no guarda. El
  «no» se recuerda para no volver a preguntar, y Ajustes es el único sitio donde un
  bloqueo se revierte.
- Lo **bloqueado** no aparece en listas ni se controla; si es lo único que hay, una
  orden contesta «X está bloqueado en Ajustes.» y «qué suena» lo dice, sin volver a
  preguntar.

Esta configuración no añade acciones ni cambia el ejecutor: solo decide qué
sesiones de medios se ofrecen. La pieza que queda —qué **frases** entiende Milo en
cada app— sigue sin decidir, porque el registro no mostró todavía una frase que
falle por la app.

## El flujo completo hoy

```mermaid
flowchart TD
  A["Ctrl+Shift+Space<br/>globalShortcut"] --> B["interaction.start()<br/>máquina de estados"]
  B --> C["voice.listen()<br/>el VAD cierra la frase"]
  C --> D["main → Deepgram<br/>texto transcrito"]
  D --> E["parseCommand(heard, destinos)<br/>shared/grammar"]
  E -->|"action"| X["milo:execute<br/>abrir · mover · cerrar · medios · apagado"]
  E -->|"unknown-target con pista única"| G["¿Era X?<br/>sí / no / cancela · 8 s"]
  E -->|"sin pista única"| H["candidatesFor(target)"]
  H --> I["léxico: nameScore<br/>canónico + alias"]
  H --> J["instalado: rankInstalled<br/>menú Inicio"]
  I --> K{"¿cuántos candidatos?"}
  J --> K
  K -->|"0"| L["No conozco «X».<br/>Añádelo en Ajustes"]
  K -->|"1"| M["Tengo X instalado.<br/>¿Lo abro?"]
  K -->|"2+"| N["lista: 3 por página<br/>«otros» · 10 s por página"]
  G -->|"sí"| O["confirm(option)"]
  M -->|"sí"| O
  N -->|"«el dos» / «otros»"| O
  O --> P["addLexiconEntry<br/>aprende alias + canónico"]
  P -->|"ok"| X
  P -->|"conflict"| Q["abre igual<br/>«No lo guardé: ya es de otro programa»"]
  Q --> X
  X --> R["burbuja: mensaje + deshacer<br/>vuelve a idle en 4 s"]
```

Las cajas de la izquierda son las dos fuentes de evidencia; el rombo, la única
pregunta que importa: **cuántas cosas podrían ser**. Con cero Milo lo dice, con una
pregunta, con varias enseña la lista. Nada de eso ejecuta: la ejecución solo sale
de una acción resuelta o de una elección del usuario.

Lo que no cambia en ningún camino: el renderer no toca Node, el catálogo de
acciones es cerrado (`shared/actions.ts`) y el proceso main valida otra vez antes
de abrir. Si Milo se equivoca, se equivoca preguntando de más, no abriendo de más.

### Quién decide qué: la precedencia

El «cerebro» no es una tabla de reglas sueltas: es un orden. Cuando dos piezas
podrían responder, gana la de arriba.

| Nivel | Regla                                                                    | Dónde                       |
| ----- | ------------------------------------------------------------------------ | --------------------------- |
| 1     | Nombre **exacto** en el léxico (o semilla no corregida)                  | `matchTarget`               |
| 2     | Nombre sin las palabras que se pegaron al final («spotify ponme música») | `matchTarget`               |
| 3     | Una edición de distancia, y solo si lleva a un único nombre              | `matchTarget`               |
| 4     | Prefijo del nombre («counter» → Counter-Strike)                          | `nameScore` · solo pregunta |
| 5     | Palabras completas dentro del nombre («warcraft»), 3 letras mínimo       | `nameScore` · solo pregunta |
| 6     | Hasta 3 ediciones de distancia                                           | `nameScore` · solo pregunta |
| —     | Un nombre que **dos entradas** se disputan no entra en el mapa           | `ambiguousNames`            |

Los niveles 1-3 ejecutan; 4-6 solo alimentan preguntas y listas. Y si el nombre
está disputado, ni siquiera resuelve: cae en la lista (D31).

## Mapa de archivos

### Proceso main (privilegiado)

| Archivo                     | Responsabilidad                                                                        |
| --------------------------- | -------------------------------------------------------------------------------------- |
| `electron/main.ts`          | Ciclo de vida, instancia única, registro de handlers IPC.                              |
| `electron/executor.ts`      | Ejecuta una acción ya validada: abrir, mover, cerrar, controlar medios o apagar.       |
| `electron/accessibility.ts` | Mira ventanas y pestañas por UI Automation, y las cierra, con guion fijo.              |
| `electron/media.ts`         | Lee y controla la sesión de medios del sistema (SMTC), con guion fijo.                 |
| `electron/power.ts`         | Programa y cancela el apagado con `shutdown.exe`, sin `/f`.                            |
| `electron/diagnostics.ts`   | Escribe `log-errors.log` junto al léxico y lo rota sin romper la orden.                |
| `electron/app-index.ts`     | Junta el menú Inicio y las bibliotecas de Steam en el índice de lo instalado.          |
| `electron/lexicon-store.ts` | Dueño de `lexicon.json`: leer, añadir, borrar, mover de carpeta. Escritura atómica.    |
| `electron/window.ts`        | Crea la ventana; posición guardada, transparencia, always-on-top, click-through.       |
| `electron/settings.ts`      | La ventana de ajustes: misma build, query distinta.                                    |
| `electron/hotkey.ts`        | Registra el atajo global; informa si otro programa ya lo tiene.                        |
| `electron/config.ts`        | Lee/escribe `config.json` en la carpeta de Milo (`electron/data-root.ts`).             |
| `electron/data-root.ts`     | Decide la carpeta de Milo, la apunta en `location.json` y muda los datos de `AppData`. |
| `electron/secrets.ts`       | Claves cifradas con `safeStorage`. Nunca en `config.json`.                             |
| `electron/stt/`             | Voz a texto: interfaz `Transcriber` + implementación de Deepgram.                      |
| `electron/preload.ts`       | Puente. Traduce métodos del `MiloBridge` a mensajes IPC concretos.                     |

### Contrato compartido

| Archivo                       | Responsabilidad                                                        |
| ----------------------------- | ---------------------------------------------------------------------- |
| `src/shared/ipc.ts`           | Nombres de canales y tipos. **Fuente única de verdad.**                |
| `src/shared/actions.ts`       | Catálogo cerrado de acciones y validador. Falla en cerrado.            |
| `src/shared/grammar.ts`       | Frase dictada → verbo + objeto. Normalización, difuso y respuestas.    |
| `src/shared/destinations.ts`  | Los diez destinos de fábrica y el tipo `Destination`.                  |
| `src/shared/lexicon.ts`       | Lo aprendido: alias → destino, y su validación, pura y sin disco.      |
| `src/shared/displays.ts`      | Numeración estable de pantallas para el verbo «mover».                 |
| `src/shared/audio.ts`         | WAV, remuestreo, recorte y normalización: puro, sin Electron.          |
| `src/shared/accessibility.ts` | Ventanas, pestañas y avisos: la forma del dato y su lectura defensiva. |
| `src/shared/media.ts`         | Sesiones de medios: la forma del dato, su lectura y cómo se nombran.   |
| `src/shared/installed.ts`     | Apps instaladas: forma del dato y lectura defensiva del índice.        |
| `src/shared/steam.ts`         | Bibliotecas y manifiestos de Steam convertidos en juegos instalados.   |
| `src/shared/vdf.ts`           | Lector mínimo de KeyValues usado por los manifiestos de Steam.         |
| `src/shared/diagnostics.ts`   | Eventos del registro: forma del dato y validación.                     |
| `src/shared/stt-hints.ts`     | Palabras del léxico que ayudan a transcribir nombres propios.          |
| `src/shared/storage.ts`       | Dónde vive todo: puntero de la carpeta y decisión de la ruta.          |

### Renderer (Angular)

| Archivo                                   | Responsabilidad                                                                  |
| ----------------------------------------- | -------------------------------------------------------------------------------- |
| `src/app/app.ts`                          | La ventana: arrastre por IPC, click-through y modo dev de zonas.                 |
| `src/app/core/interaction/interaction.ts` | El bucle: atajo → escuchar → pensar → responder, y el ciclo de vida del mensaje. |
| `src/app/core/orders/orders.ts`           | De una frase a algo que pasó: gramática, catálogo, ejecución y la burbuja.       |
| `src/app/core/audio/vad.ts`               | Máquina de tiempos del VAD, sin Web Audio ni timers: se prueba con números.      |
| `src/app/core/audio/capture.ts`           | Micrófono real: `getUserMedia`, VAD por frame, recorte y normalización.          |
| `src/app/core/audio/monitor.ts`           | El medidor de Ajustes: abre el micro con la pestaña delante y mide voz y ruido.  |
| `src/app/core/stt/failure.ts`             | Los fallos de transcripción dichos en la burbuja y en los ajustes.               |
| `src/app/features/settings/`              | Voz, Micrófono, Lo que entiende, Dónde guarda y Reproductores.                   |
| `src/app/core/milo/milo-bridge.ts`        | Token `MILO`; si no hay Electron, devuelve un sustituto que funciona en Chrome.  |
| `src/app/features/mascot/`                | El cuerpo: SVG + estados + animaciones + mirada que sigue al cursor.             |
| `src/app/features/bubble/`                | La burbuja de texto.                                                             |

## Las once decisiones que no son obvias

Cada una existe por un bug concreto que ya nos costó tiempo.

**1. `baseHref: "./"` en `angular.json`.**
Angular genera `<base href="/">`. Bajo `file://` eso resuelve a la raíz del
disco, el `main.js` no carga y la ventana queda **en blanco sin ningún error**.
Es el bug más silencioso de Electron + Angular.

**2. `inlineCritical: false`.**
La optimización de CSS crítico inyecta un `<script>` inline en el HTML. Eso
obliga a `script-src 'unsafe-inline'` en el CSP, que es justo lo que queremos
evitar. Apagándola, el CSP puede ser estricto de verdad.

**3. Los nombres de canal se duplican en `preload.ts`, pero con verificación.**
Un preload en modo `sandbox` solo puede hacer `require('electron')`; no puede
importar `src/shared/ipc.ts`. Por eso los literales están repetidos, y una
cláusula `satisfies` los compara con el contrato: si cambias un canal en un solo
lado, **el build falla** en vez de romperse en silencio.

**4. Click-through con punto caliente, no con la ventana entera.**
`setIgnoreMouseEvents(true, { forward: true })` en `window.ts` deja pasar los
clics a lo que haya detrás — Milo nunca bloquea tu trabajo. Pero necesitamos que
reaccione al ratón, así que `app.ts` escucha `mousemove`, pregunta con
`elementFromPoint` si el cursor está sobre `[data-interactive]`, y solo entonces
reactiva los clics. Hoy hay dos puntos calientes: `.hotspot` en `app.scss` para el
personaje y `.bubble-wrap` en la burbuja, que existe solo para que la (x) reciba
clics. Olvidar el segundo produce el fallo más confuso del proyecto: un botón que
funciona en `npm run dev:web` y está muerto en la ventana real.

**5. El atajo no soporta "mantener apretado".**
`globalShortcut` de Electron no emite eventos de tecla liberada. Por eso el
diseño es **pulsar una vez para empezar** y que pare solo, mediante detección de
silencio (VAD) en la fase 2. Si intentas implementar push-to-talk clásico,
terminarás metiendo un hook de teclado nativo y builds frágiles.

**El aviso de "atajo ocupado" se pregunta, no se empuja.** El atajo se registra
antes de crear la ventana, porque la ventana lo pregunta en cuanto carga; si se
registrara después, la respuesta podría llegar antes de que hubiera a quién
darla. Ese orden obliga a invertir el aviso: `startHotkey()` guarda el resultado y
la ventana lo pide con `getStartupHotkey()`. El push de `milo:hotkey-failed` sigue
existiendo solo para los cambios hechos desde Ajustes, que sí ocurren con la
ventana abierta.

Con eso, un `config.json` roto pasó a ser visible: `globalShortcut.register`
**lanza** cuando el sistema no sabe interpretar la combinación, en vez de devolver
`false`. Ese throw se convierte en `reason: 'invalid'`, porque un atajo mal escrito
no puede impedir que la ventana abra; y la burbuja distingue "no entiendo esta
combinación" de "otra aplicación la está usando".

**6. Arrastrar por IPC y guardar solo al soltar.**
`app-region: drag` ya no existe en el proyecto. El renderer avisa de que el gesto
empieza, avanza y termina (`dragStart`, `dragMove`, `dragEnd`) y **no manda
coordenadas**: el proceso main lee `screen.getCursorScreenPoint()` y coloca la
ventana con el delta del cursor desde el origen del arrastre. Así el desfase
entre donde pulsaste y la esquina de la ventana se conserva solo, sin restarlo a
mano ni acumular redondeos.

El motivo del cambio fue la contrapartida de la región nativa: **ignora todos los
eventos de puntero**, así que obligaba a dejar un anillo muerto de 14 px alrededor
del agarre. Ese anillo era el que mantenía vivo el `mousemove` que desbloquea los
clics, y por eso pulsar justo en él no movía nada: el cursor prometía `grab` y el
gesto no respondía. Con el arrastre por IPC todo `.hotspot` arrastra y la franja
desaparece. El precio es real y hay que pagarlo: ahora el movimiento es código
nuestro y hay que reimplementar lo que el sistema operativo daba gratis.

Las tres trampas, y cómo quedan resueltas:

- **Coordenadas.** `clientX` es relativo a una ventana que se está moviendo, así
  que usarlo realimenta el movimiento y tiembla. El renderer no manda posición:
  el main lee el cursor de pantalla.
- **Escalado.** La nota anterior decía que había que aplicar el `scaleFactor` del
  monitor porque `setPosition` trabajaba en píxeles físicos. Al leer el cursor en
  el main, la conversión sobra: `getCursorScreenPoint()` devuelve DIP por
  contrato y `getBounds()`/`setPosition()` hablan la misma unidad. La trampa
  vuelve el día que alguien mande coordenadas desde el renderer.
- **`pointerup` perdido.** Cursor fuera de la ventana, `Alt+Tab` a media
  pulsación o un diálogo que roba el foco dejan el gesto sin final. Se cierra por
  cuatro caminos: captura de puntero, un `pointermove` con `buttons === 0`,
  `window:blur` y un tope de 30 s. Todos pasan por `stopDrag()`, que es
  idempotente.

La posición se guarda en `config.json` al terminar el arrastre, no desde `moved`:
como el movimiento ahora lo provoca `setPosition` en cada paso, `moved` puede
dispararse decenas de veces por segundo y escribir el disco a ese ritmo es
justo lo que se quería evitar. `endWindowDrag()` sabe exactamente cuándo se
suelta, así que guarda una sola vez.

La regla para decidir no es "IPC sí o no", sino dónde está la frontera: el
renderer dibuja y el main toca el sistema. Se cruza para lo que el renderer no
puede hacer —mover la ventana, atajos globales, posición del cursor en pantalla—,
no para centralizar lógica que ya vive bien en el renderer. Por eso el canal
lleva intención y no geometría.

La caja interactiva (`.hotspot`) mide 115×71 px y es también la superficie de
arrastre, así que lo que pinta `cursor: grab` es exactamente lo que responde. No
puede llegar hasta la frente: ahí están los ojos, y si el hotspot los cubriera la
ventana dejaría de ser click-through sobre la cara y un clic en ella dejaría de
llegar a la aplicación de detrás. Se arrastra desde la barriga y la cara queda
viva. Para verificarlo sin adivinar, `npm run dev:zones` colorea el hotspot real,
dibuja los radios de la mirada y marca el borde de la ventana con su tamaño; el
overlay no copia geometría, así que no puede mentir.

Se descartó `windowStatePersistence` de Electron 45: está marcada como
experimental y no cubre el caso que duele, que es desconectar el monitor donde
estaba Milo. Con `skipTaskbar: true`, una ventana fuera de pantalla no se puede
recuperar, así que `initialPosition()` exige que al menos `MIN_VISIBLE` (80 px)
caigan dentro de algún monitor y, si no, vuelve a la esquina inferior derecha.

**7. La mirada sigue al cursor solo dentro de la ventana.**
El renderer no recibe eventos de ratón fuera de su ventana, así que no hay forma
gratis de saber dónde está el cursor en el resto de la pantalla. `forward: true`
en `setIgnoreMouseEvents` sí reenvía cada `mousemove` que cae dentro de la
ventana de 340×340, y como la ventana está ajustada al personaje, "cerca" es
exactamente eso: mientras el cursor está encima de Milo, los ojos lo siguen.
Hacerlo en toda la pantalla exigiría que el proceso main consultara
`screen.getCursorScreenPoint()` en un temporizador y abriera un canal IPC solo
para eso: un sondeo permanente por un detalle cosmético. Descartado.

La perspectiva de la pareja (el ojo hacia el cursor se encoge y el otro crece)
va en un grupo interno, `.mascot__eye-scaler`, con un `transform` normal. No es
estética de código: la propiedad individual `scale` sobre un `<g>` de SVG **sí
cambia el layout y no llega a pintarse** en cuanto el mismo elemento anima
`transform`, como hace el parpadeo. Medido con capturas de pantalla: el
`getBoundingClientRect()` del ojo daba 30 px y en pantalla se veían 43. Un
envoltorio sin animaciones se pinta siempre.

Ese grupo escala desde el **borde interno** de cada ojo (`transform-origin: 100%`
el izquierdo, `0%` el derecho), no desde su centro. Escalando desde el centro, el
ojo que se aleja se encoge hacia dentro y el hueco entre los dos se abre un 30 %:
el ojo lejano se lee más lejos de lo que está. Con el borde interno anclado la
separación es constante y todo el cambio cae en el contorno exterior, que es lo
que hace un ojo real cuando la cara gira. La contrapartida es que la pareja ya no
respira hacia el centro: el tamaño se nota en el borde de fuera y no en el hueco.

El 6 % de `listening` viaja por el mismo camino y en un tercer envoltorio,
`.mascot__eye-state`: escalar la pareja entera desde su centro hacía lo mismo a
menor escala, y el `scaler` ya está ocupado por el `transform` inline de la
mirada. Son tres grupos por ojo y cada uno tiene un dueño distinto —el estado, la
mirada y el parpadeo—, que es lo que evita que se pisen.

El desplazamiento es **proporcional** a la distancia al cursor hasta `GAZE_REACH`
(0,25 del lado) y se satura después. La alternativa era un vector unitario, que
mantiene la mirada siempre al máximo y solo cambia de dirección: medido a 60 fps,
el ojo se quedaba 517 ms quieto en un extremo y cruzaba 30 px en 166 ms al pasar
el ratón por el centro, así que se leía como un interruptor. La contrapartida es
que el ojo deja de ir al tope en cuanto el cursor entra en la ventana; por eso
`GAZE_REACH` es la perilla: bajarla devuelve el interruptor, subirla hace que el
ojo persiga al ratón casi píxel a píxel.

La animación tampoco puede ser una transición con una curva que empieza plana.
Cada `mousemove` **reinicia** la transición desde su valor actual, así que con
`cubic-bezier(0.4, 0, 0.2, 1)` cada reinicio avanza una fracción ínfima del
recorrido. El salto que ya aparecía al medir el vector unitario tenía, además del
mapeo, esta segunda causa: con el cursor cruzando la ventana, los ojos se
quedaron 200 ms en -15 px, avanzaron 4 px y luego cruzaron 25 px en 100 ms en
cuanto el cursor se detuvo. Con `linear` cada reinicio avanza `Δt / duración` de
lo que falta, que es un filtro exponencial: continuo y con el mismo retardo a
cualquier frecuencia de ratón. La contrapartida es el retardo (≈100 ms), del
orden de la latencia de la persecución visual humana; subir la duración lo hace
más lento y bajarla lo acerca a un tic.

**8. `acting` no anima las aperturas, pero sí marca una confirmación.**
`acting` duró 3,2 s fijos mientras el texto era de mentira. La fase 3 lo dejó sin
uso: abrir una web o un programa tarda milisegundos, así que la burbuja dice
"Abriendo YouTube" y vuelve a `idle`. Desde D53 sí se usa antes de ejecutar un
«sí» o una elección de lista: la pregunta se quita de la pantalla y el personaje
animado cubre la espera real de la acción. La animación (un `bounce` `infinite` de
620 ms más la boca abierta) ya no tiene duración de la que depender. Para aperturas
sigue sin pasar por él, y recuperará sentido cuando haya pasos intermedios o TTS
(corte 6.2).

**9. La captura de audio vive en el renderer y el VAD corta la frase.**
`getUserMedia` corre en el renderer. Capturar en el proceso main era la otra
opción y se descartó por precio: Chromium ya trae cancelación de eco, supresión de
ruido y ganancia automática, y reimplementarlas con dependencias nativas no
compraría nada. El coste real está en otro sitio: el permiso hay que concederlo a
mano (`setPermissionRequestHandler` y `setPermissionCheckHandler` en
`window.ts`, solo `media` y solo para nuestra ventana) y el micrófono bajo
`file://` no se prueba en el dev server, se prueba en la ventana empaquetada.

Medido en la ventana real (build, `file://`, sandbox, CSP estricto):
`isSecureContext` es `true`, el permiso sale `granted`, `getUserMedia` devuelve
una pista y `AudioContext` corre a 48 kHz. El ruido de fondo de una habitación en
silencio mide ≈0,0055 RMS, así que el umbral por defecto (0,0165) queda por
encima del ruido y por debajo de la voz.

El VAD son dos piezas y no una. `core/audio/vad.ts` es una máquina de tiempos
pura: entra un nivel, sale `open` o `close`. `core/audio/capture.ts` es lo único
que toca Web Audio. Se separan porque en CI no hay micrófono y una función que
solo suma frames se prueba con números. Los tiempos: 150 ms de voz para abrir (un
clic dura un frame), 800 ms de silencio para cerrar, 15 s de tope por frase y 6 s
de espera sin oír nada.

Dos trampas de esta ronda:

- **`setInterval`, no `requestAnimationFrame`.** El VAD tiene que latir cuando la
  ventana está tapada por otra aplicación, y ahí el rAF se detiene: Milo se
  quedaría con el micrófono abierto. La ventana lleva `backgroundThrottling:
false` por el mismo motivo.
- **Nada de `AudioWorklet` por ahora.** `index.html` no declara `worker-src`, así
  que un worklet creado desde `blob:` choca con `default-src 'self' file:`. Con
  `AnalyserNode` cada 50 ms sobra para decidir cuándo hablas. El audio se recoge
  con un `ScriptProcessorNode` conectado a una ganancia a cero: está marcado como
  obsoleto, pero sigue vivo, no añade archivos y entrega bloques medidos (9
  bloques de 4096 muestras en 800 ms en la ventana empaquetada).

**10. La clave de voz la pone cada usuario, no la app.**
Una clave metida en el instalador la puede sacar cualquiera que descomprima el
binario, y entonces una persona paga las frases de todo el mundo. Milo es BYOK:
cada usuario crea su clave en la consola de su proveedor y la pega en la primera
pantalla de ajustes del proyecto. Se cifra con `safeStorage` en
`secrets/`, dentro de la carpeta de Milo, y el renderer nunca la recibe de vuelta: solo
sabe si está puesta.

El precio es una configuración obligatoria antes de la primera frase y el aviso
correspondiente en la burbuja. La alternativa era un backend propio que pagase
las llamadas: factura, cuotas y abuso incluidos. Queda descartado mientras Milo
sea un proyecto personal.

`setSttKey` valida contra la API antes de guardar (`GET /v1/auth/token`): una
clave mal pegada se descubre en ese momento y no a la tercera frase. Y si el
sistema no puede cifrar, no se guarda nada: un archivo en claro es peor que
volver a pedirla.

El proveedor no es una decisión para siempre, y esta ronda lo demostró: el
primero era Groq, y desde esta red responde **403** en la consola y en la API
(OpenAI contesta lo mismo con más palabras: `unsupported_country_region_territory`).
Ese 403 no dice "clave mal", dice "tu red no entra". Por eso hay un fallo
`blocked` separado de `auth`: confundirlos manda al usuario a revisar una clave
que está bien. Se cambió a Deepgram, que sí es alcanzable desde aquí y da 200 $
de crédito al registrarse.

Cuidado con el endpoint de validación: `/v1/models` de Deepgram es **público** y
responde 200 sin token. Se usó primero y una clave inventada se guardaba como
buena; el fallo aparecía en la primera frase. `/v1/auth/token` sí es autenticado.

**11. Milo entiende un idioma, y es el español.**
`LANGUAGE = 'es'` en `electron/stt/transcriber.ts` no es una limitación a medio
hacer: es la mitad del contrato, y la otra mitad es la tabla `VERBS` de
`src/shared/grammar.ts`, que solo conoce imperativos en español. Poner la
detección de idioma en Deepgram no arreglaría nada: cambiaría una orden inglesa
transcrita por fonética española por una frase inglesa que la gramática rechaza
igual, solo que más tarde. Entender otro idioma es una tabla de verbos,
artículos y números propia —una feature con su plan—, no una bandera.

**Se probó y se descartó (2026-11-03).** Con `language=multi` en las órdenes, los
nombres propios mejoraron de golpe —«Rocket League», «CurseForge», «Adrenalin» y
«Vampire Survivors» llegaron enteros por primera vez— y el verbo se rompió en la
mitad de las frases: «Abre» llegó como «Average», «Aubrey», «Open», «How are they»,
o no llegó. El verbo es el contrato: sin él no hay orden, y un nombre perfecto no
ejecuta nada. Revertido en `3c1c029`.

El precio de antes sigue en pie: quien dicte en inglés recibe un "no te entendí".
Se paga a gusto mientras Milo sea personal y su dueño hable español. El día que
exista una tabla por idioma, el STT pedirá el mismo idioma que la tabla activa,
y ambas cosas viajarán juntas o no viajarán. Mientras tanto, cada pasada tiene su
idioma (D48): la primera en `es` para entender el verbo, y el reintento en `multi`
conservando el verbo que ya se entendió.

## De la frase a lo que pasó

Una orden recorre cuatro piezas, y cada una se prueba sola:

| Pieza                  | Dónde           | Qué decide                                                  |
| ---------------------- | --------------- | ----------------------------------------------------------- |
| `shared/grammar.ts`    | renderer (puro) | De la frase dictada a verbo + objeto.                       |
| `shared/actions.ts`    | ambos (puro)    | Si eso es una acción ejecutable. Falla en cerrado.          |
| `core/orders/`         | renderer        | El orden: interpretar, ejecutar, y qué decir en la burbuja. |
| `electron/executor.ts` | main            | Ejecutar la acción: abrir, mover, cerrar, medios o apagado. |

**El catálogo es cerrado.** Hoy tiene diez acciones: `openUrl`, `openApp`,
`moveMilo`, `openSteamGame`, `closeElement`, `closeElements`, `showWindow`,
`mediaControl`, `powerOff` y `cancelPowerOff`. `parseAction` no "arregla" lo que no
encaja: una URL sin esquema, un `.bat`, una ruta UNC, un número de pantalla
inventado, un tiempo de apagado fuera de 1..1440 o un elemento sin nombre se
rechazan y se cuentan. Eso es lo que hace que un LLM pueda entrar más adelante sin
cambiar la frontera de seguridad: el modelo propondría datos, y esta puerta los
valida.

**Resolver es tres pasos, no uno.** Exacto (minúsculas, sin acentos) → difuso
(Levenshtein con umbral) → pregunta. El difuso del **verbo** resuelve —con seseo el
dictado escribe "sierra" por "cierra"— y solo si lleva a un único verbo. El del
**destino** propone, y ejecutar tras un sí es lo que cierra el círculo. Los verbos
destructivos (`cerrar`, `apagar`) no adivinan: preguntan siempre, y la pregunta
nombra el objeto.

**El léxico es un diccionario, no un modelo.** Cada programa es una fila con un
**nombre canónico** y sus **alias**: `steam` con `stiim`. El canónico es lo que se
enseña y lo que pregunta Milo; los alias son las formas en que lo dices tú
—incluidas las que estropea el dictado— y solo sirven para buscar. Sin esa
separación, guardar la variante del STT hacía que la pregunta ofreciera la
variante en vez del programa. Editable y visible en Ajustes, con cada alias
borrable por separado, y todo aprendizaje se puede deshacer en la burbuja en el
momento en que ocurre. Por defecto vive en `Documentos\Milo\lexicon.json`; el
puntero de la carpeta está en `%APPDATA%\milo-pet\location.json`, porque un puntero
junto al archivo se movería con él. `config.json` conserva `lexiconPath` para que la
mudanza reescriba la ruta en un solo sitio. Mover de carpeta es una secuencia
—escribir, releer, apuntar, borrar— para que un corte deje dos copias y nunca cero.
Si la carpeta desaparece (un disco extraíble), Milo sigue con la semilla y lo dice;
no se auto-cura.

**La pregunta se contesta hablando.** `asking` no es un fallo: es el estado en el
que Milo espera. Para eso el micrófono se abre sin que pulses el atajo, con tope
duro de 8 s (10 s por página de una lista), y solo acepta `sí` / `no` / `cancela`
por la primera palabra. La acción viaja dentro de la pregunta
(`OrderReport.confirm`), no se recalcula al contestar: entre pregunta y respuesta el
léxico puede cambiar. Una orden nueva mata la pregunta; un `sí` no puede confirmar
algo que ya no se preguntó.

## Qué está simulado (no confundir con real)

| Parece                  | Realidad                                                                                                                       |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Milo "escucha"          | Real: `getUserMedia` + VAD + Deepgram. El audio de la frase sale a Deepgram.                                                   |
| Milo "piensa"           | No hay LLM. `thinking` es la latencia real de la transcripción.                                                                |
| Milo "responde"         | Dice lo que hizo o lo que no entendió. No conversa: no hay generación de texto.                                                |
| Milo hace cosas         | Real: abre webs y programas/juegos, mueve su ventana, cierra ventanas/pestañas, controla medios y programa/cancela el apagado. |
| Milo busca en el equipo | Real: índice del menú Inicio y bibliotecas de Steam; lo instalado se pregunta, no se abre a ciegas.                            |
| Lo que Milo aprende     | Real: `lexicon.json`, por defecto en `Documentos\Milo\`; solo se guarda lo que se confirma con un «sí».                        |
| El registro             | Real: `log-errors.log` junto al léxico, con lo que oyó y qué hizo. Se muda con el léxico.                                      |
| La clave de voz         | Real: cifrada con `safeStorage` en `secrets/` de la carpeta de Milo, nunca en `config.json`.                                   |
| Ajustes persistentes    | Sí es real: `config.json` en la carpeta de Milo, con el puntero en `AppData`.                                                  |
| Milo se arrastra        | Sí es real: el renderer avisa y el main mueve la ventana.                                                                      |
| Milo recuerda dónde     | Sí es real: `position` en `config.json`, validada al arrancar.                                                                 |

## Cómo verificar que sigue vivo

```bash
npm run verify        # lint + formato + tests + build
npm run history:check # presupuesto de HISTORIAL.md
npm run dev           # ventana real con HMR
npm run dev:web       # solo Chrome, para pulir el personaje
```

## Si quieres cambiar algo, toca aquí

| Quiero…                                   | Archivo                                                                                   |
| ----------------------------------------- | ----------------------------------------------------------------------------------------- |
| Cambiar el color o la forma del personaje | `features/mascot/mascot.html`                                                             |
| Que reaccione distinto en un estado       | `features/mascot/mascot.scss`                                                             |
| Añadir un estado nuevo                    | `src/shared/ipc.ts` (`MascotState`) + `mascot.scss`                                       |
| Cambiar el atajo por defecto              | `src/shared/ipc.ts` (`DEFAULT_HOTKEY`)                                                    |
| Añadir una operación privilegiada         | `src/shared/ipc.ts` → `preload.ts` → handler en `main.ts`                                 |
| Mover o redimensionar la ventana          | `electron/window.ts`                                                                      |
| Cambiar el área cliqueable y de arrastre  | `.hotspot` en `src/app/app.scss`                                                          |
| Cuándo se descarta una posición guardada  | `MIN_VISIBLE` en `electron/window.ts`                                                     |
| Cambiar el estilo de la burbuja           | `features/bubble/bubble.scss`                                                             |
| Cuánto dura el mensaje en pantalla        | `BUBBLE_VISIBLE_MS` en `src/app/core/interaction/interaction.ts`                          |
| Cuánto silencio corta la frase            | `HANGOVER_MS` en `src/app/core/audio/capture.ts`                                          |
| Cuánto hay que hablar para abrirla        | `ONSET_MS` en `capture.ts`; umbral en `vad.ts`                                            |
| Cambiar el permiso que se concede         | `ALLOWED_PERMISSIONS` en `electron/window.ts`                                             |
| Cuánto tarda en "pensar"                  | Ya no: dura lo que tarde el proveedor de voz                                              |
| Cambiar de proveedor de voz               | `electron/stt/transcriber.ts` (interfaz `Transcriber`)                                    |
| Cambiar el modelo de transcripción        | `MODEL` en `electron/stt/transcriber.ts`                                                  |
| Que Milo entienda otro idioma             | `LANGUAGE` y `RETRY_LANGUAGE` allí **y** `VERBS` en `src/shared/grammar.ts` (decisión 11) |
| Qué webs y apps conoce de fábrica         | `SEED_DESTINATIONS` en `src/shared/destinations.ts`                                       |
| Qué acciones existen                      | `MiloAction` y `parseAction` en `src/shared/actions.ts`                                   |
| Cuánto se tolera un nombre mal dictado    | umbral de `editDistance` en `src/shared/grammar.ts`                                       |
| Dónde vive lo aprendido por defecto       | `defaultLexiconFile()` en `electron/lexicon-store.ts`                                     |
| Cuánto espera Milo un sí/no               | `ANSWER_*` en `src/app/core/interaction/interaction.ts`                                   |
| Qué número es cada pantalla               | `src/shared/displays.ts`                                                                  |
| Dónde se guarda la clave                  | `electron/secrets.ts`; nunca en `config.json`                                             |
| Cuánto y hasta dónde sigue al cursor      | `features/mascot/gaze.ts`                                                                 |

## Reglas que no se negocian

1. **Las API keys viven solo en el proceso main**, cifradas con `safeStorage`
   (DPAPI en Windows). Nunca en el renderer, nunca en `config.json` en claro.
2. **El modelo nunca genera comandos de shell.** Elige de un catálogo cerrado de
   acciones. Un LLM gratis alucinando `rm -rf` no es un riesgo teórico.
3. **`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`.**
4. **`openUrl` solo acepta `http` y `https`.** `file:`, `data:` y `javascript:` se
   rechazan en el main: la URL la propone una heurística, no una persona.
5. **Una ruta de programa se valida y se abre sin shell.** Absoluta, existente,
   `.exe` o `.lnk`, y nunca interpolada en una línea de comandos.
