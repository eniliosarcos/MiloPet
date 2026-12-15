# Backlog de la fase 5 — el instrumento primero

Estado: **cerrada el 2026-12-15**. Tres cortes, en este orden. El 5.1, el 5.2 y el
5.3 están cerrados; lo que queda abierto pasa a `docs/BACKLOG-FASE-6.md`.

## Por qué este orden

La fase 4 se cerró con una deuda que envenena todo lo que venga: **las pruebas de
voz son una tirada de dados**. Medido el 2026-11-03, tres respuestas volvieron con
texto vacío (`silent`) con picos de 0.0216, 0.0477 y 0.0681, mientras el «sí» que sí
se transcribió tenía 0.0898. Con ese micrófono, verificar Spotify o «apagar» por voz
es verificar a ciegas.

Por eso el instrumento va primero: **5.1 arregla la herramienta de medir**, 5.2 usa
la herramienta para cerrar un pendiente barato, y 5.3 añade capacidades con la
medición ya sana.

| Corte | Qué                                                      | Estado                                                          |
| ----- | -------------------------------------------------------- | --------------------------------------------------------------- |
| 5.1   | Calibración de ganancia del micrófono                    | **cerrado el 2026-11-19**; queda la deuda del segundo micrófono |
| 5.2   | El reintento «¿Sí o no?» con voz real                    | **cerrado el 2026-11-19**, con el log delante                   |
| 5.3   | Multimedia y sistema (cerrar programas, Spotify, apagar) | **cerrado el 2026-12-15**: 5.3a–g y la configuración por app    |

**Dónde va el 5.1** (2026-11-17): la pestaña «Micrófono» está hecha y probada con
voz real —prueba con botón, medición automática al detener, guardado con el
dispositivo—, y el dictado aplica el recorte, el paso alto, el limitador y la
histéresis del VAD. En la ventana real: cuatro escuchas seguidas cerradas por
silencio en 2,3–6 s.

**Cerrado el 2026-11-19, con evidencia de la ventana real:** 19 dictados seguidos sin
un solo `timeout`, margen voz/umbral 2,8–6,8× y el nivel de salida constante (0,42–0,71)
fuera cual fuera el de entrada. Antes de eso, el VAD medía el suelo del cuantizador y
la mitad de las escuchas no abrían. Ver `docs/ARQUITECTURA.md`.

**Deuda del 5.1, para cuando toque** (no bloquea el 5.2):

1. **Probar con un segundo micrófono**: la puerta por dispositivo
   (`sameMicrophone`, por etiqueta y no por `deviceId`, que vale `"default"`) está
   sin ejercitar con hardware real. El aviso del micrófono nuevo se prueba en el
   mismo viaje, con el log de la otra persona.
2. **Tests de la captura y del medidor**: `capture.ts` y `monitor.ts` no tienen spec.
   Hoy los sostiene la ventana real — y el bug del cuantizador vivió justo ahí, sin
   una sola prueba que midiera el nivel. Se hacen al cerrar el 5.2, como se acordó.
   _(hecho el 2026-12-15: `src/app/core/audio/capture.spec.ts` y `monitor.spec.ts`
   con dobles de `AudioContext` y `getUserMedia`: filtros sin AGC, recorte solo si
   el micro coincide, tope sin voz, voz que abre/cierra y avisa una vez, dispose,
   clamp de ganancia, suavizado de la barra y stop que suelta el micro)_

**Cómo retomar** (estado al cerrar el 2026-11-19):

- `npm run dev` levanta Milo; Ajustes → Micrófono → «Empezar la prueba», leer el
  párrafo y «Detener».
- El registro de lo que oye está en la carpeta de Milo (Ajustes → Dónde guarda
  enseña la ruta; hoy `D:\MiloMemoria\log-errors.log`), junto al léxico. Las dos
  claves para leer una escucha son `durationMs` y `closeReason`: `silence` es que
  cerró al callar, `maxSpeech` que agotó el tope (el ruido la sostuvo), `maxWait`
  que no llegó a oír nada.
- Para leer un dictado moderno: `gain` (recorte), `loudest` (nivel que vio el VAD),
  `threshold` (la puerta), `normalization` (cuánto se subió la frase) y `peak` (lo que
  salió). Margen sano: `loudest / threshold` ≥ 2,5.
- La calibración del equipo está en ×16 con `floor` 0,00035. El 5.1 está cerrado; de
  las dos deudas de arriba queda abierta la del segundo micrófono.
- El 5.2 se cerró el mismo 2026-11-19 con el registro delante; lo que queda de la
  fase es el 5.3, que espera decisiones.

Dentro del 5.3, **cerrar programas entra antes que Spotify**: el catálogo cerrado de
`src/shared/actions.ts` y su puerta de validación ya existen, y no necesita OAuth.
Spotify es el corte con más incógnitas y merece ir solo.

---

## Corte 5.1 — Calibración de ganancia del micrófono

**Qué quiere la persona:** abre Ajustes → Micrófono, lee un párrafo en voz alta y ve
una barra que sube mientras habla. Sube el nivel hasta que la barra entra en la zona
buena y ahí lo deja. No ve decibelios ni números técnicos: ve su propia voz llegando.

### La decisión que hace que esto no rompa nada

> **Esto es el plan, no el estado.** Lo implementado cambió dos cosas: la ganancia va
> en un `GainNode` del que cuelgan **las dos** ramas —el VAD medía con la señal cruda
> y, con un micro flojo, medía el suelo del cuantizador de 8 bits—, y cada frase se
> normaliza antes de mandarla. Lo que vale hoy está en `ARQUITECTURA.md` y en
> `RECORRIDO-DEL-CODIGO.md`.

El grafo de `capture.ts` tiene **dos ramas paralelas del mismo `source`**:

- `source → analyser` (`capture.ts:158`) — de aquí sale `rms` (`capture.ts:274-275`),
  que alimenta la calibración y el VAD (`capture.ts:223-258`).
- `source → processor → mute(0) → destination` (`capture.ts:169-176`) — de aquí salen
  los `chunks`, que producen `pcm` y `peak` (`capture.ts:208-209`), y que viajan al
  STT (`interaction.ts:262-265`).

El `GainNode` de `capture.ts:173` **no sirve**: vale 0 y solo existe para que el
`ScriptProcessor` reciba datos sin devolver el micro a los altavoces.

**La ganancia se inserta entre `source` y `processor`**, en una rama nueva:
`source → trim → processor → mute(0) → destination`. Así el STT recibe la señal
ampliada y el VAD sigue midiendo la señal cruda. **El umbral de D44 no se mueve**, y
el «silencio» que ya funciona sigue funcionando.

Esto se registra en `ARQUITECTURA.md` como D50 cuando esté implementado.

### Consecuencias que hay que escribir, no esconder

1. **`peak` pasa a ser post-ganancia.** Se mide sobre los `chunks` (`capture.ts:209`),
   es decir, sobre lo que ya lleva el recorte. El evento de diagnóstico suma `gain`
   para que quien lea el log pueda reconstruir el valor crudo. Sin eso, el 0.0898 que
   transcribió el 2026-11-03 deja de tener sentido.
2. **`autoGainControl` se apagó el 2026-11-18** (D51, decidido con medición). El plan
   lo dejaba encendido con el argumento de que Chromium normaliza gratis aguas
   arriba; la medición lo desmintió: con un tono constante de cinco segundos la barra
   subía y caía sola, o sea que el AGC movía el nivel mientras nuestro recorte también
   lo movía. Se apaga en `capture.ts` **y** en `monitor.ts`, y las calibraciones
   medidas con él encendido hay que rehacerlas.
3. **Pasarse de ganancia satura, no distorsiona.** `pcmToWav` recorta en `[-1, 1]`
   (`src/shared/audio.ts:36`). La barra tiene que mostrar ese techo, porque saturar
   también rompe el STT: el medidor avisa por arriba, no solo por abajo.

### Piezas

**1. El recorte en la captura** — `src/app/core/audio/capture.ts`
`ListenOptions` gana `gain?: number` (mismo patrón que `threshold?` de D44). El nodo
`trim` se crea en el arranque de la escucha y el valor se aplica antes de conectar al
`processor`. Sin ganancia configurada, factor 1: comportamiento idéntico al de hoy.

**2. El medidor** — `src/app/core/audio/monitor.ts` (nuevo)
No se reutiliza `capture`: su nivel es local y no se publica (`capture.ts:224-258`), y
atar el medidor a una escucha de push-to-talk ensuciaría el camino ya probado. El
monitor abre su propio stream, aplica el mismo factor y publica `level` como signal,
muestreado cada ~50 ms (igual que `FRAME_MS`, `capture.ts:18`) y suavizado para que la
barra no parpadee. **Mide post-ganancia**: si midiera la señal cruda, la persona
subiría el nivel y no vería cambiar nada. Suelta los tracks al destruirse.

**3. Las zonas** — constante compartida, no inventada
La barra pinta tres zonas: flojo, bueno, saturado. Los cortes salen de la medición
del 2026-11-03 como punto de partida, y **se corrige con la primera prueba de voz
real**, igual que se hizo con D44. La constante vive junto al resto de umbrales para
que el ajuste sea un cambio de un número, no una cacería.

**4. La pantalla** — `src/app/features/settings/`
Pestaña nueva «Micrófono» en la unión `Tab` (`settings.ts:32`) y en el `<nav>`
(`settings.html:9-40`). Contenido: una frase de instrucción, el párrafo para leer, la
barra viva, el control de ganancia (×1 a ×16 — se muestra el factor, no decibelios) y
una nota de guardado. Estilos con las clases BEM que ya existen (`settings.scss:48-138`).
Ojo: `settings.spec.ts:646-653` fija el orden de pestañas por índice y hay que
actualizarlo.

**5. La persistencia** — config del main
No se guarda un número suelto: se guarda **de qué micrófono es ese número**.

```ts
micCalibration?: {
  gain: number;              // el factor, 1–8
  deviceId?: string;         // estable por origen entre sesiones (MDN)
  deviceLabel?: string;      // «Microphone (Realtek(R) Audio)», para poder nombrarlo
  calibratedAt: string;      // ISO, para saber cuándo se midió
  promptedAt?: string;       // ya se le avisó en este micro: no se repite
}
```

Vive en `MiloConfig` (`src/shared/ipc.ts:84-99`) y el merge ya tolera configuraciones
viejas (`config.ts:31-33`). `deviceId` es estable por origen entre sesiones —la
etiqueta es lo que un humano lee, así que se guardan las dos—. **Hoy no hay validación
al leer** (`config.ts:30` castea), así que la validación va en el handler: factor
finito, recortado al rango, y `deviceId`/`deviceLabel` como textos. Para que eso tenga
test pese a que no existe ningún `electron/**/*.spec.ts`, la validación se extrae como
función pura a `src/shared/audio.ts`, que ya tiene spec.

**La regla que hace que el número no mienta:** la ganancia se aplica **solo si el
micrófono activo coincide** con el calibrado. Si no coincide, se aplica 1 y se pide
calibrar de nuevo. Un ×6 medido en un micro flojo aplicado a ciegas sobre uno potente
satura todo y empeora el STT justo cuando nadie está mirando la barra.

**6. El canal IPC** — seis sitios, o no compila
`CHANNELS.setMicGain` (`ipc.ts:21`), tipo en `MiloConfig`, método en `MiloBridge`
(`ipc.ts:244-392`), literal y método en el preload (`preload.ts:35-64` y `78-138`),
handler con validación en `main.ts`, y **el fallback de navegador**
`createBrowserBridge` (`src/app/core/milo/milo-bridge.ts:22-176`).

**7. Enterar a la ventana que escucha**
La ventana de ajustes y la mascota son renderers distintos. El patrón ya existe para
el léxico: un evento main → renderer a todas las ventanas (`lexiconChanged`,
`ipc.ts:72-73`). Se replica para `micCalibration`. La interacción cachea el valor al
arrancar y lo refresca con el evento; no se pide la configuración en cada dictado.

**8. El aviso del primer arranque — y el del micrófono nuevo**

Es **una sola regla** que cubre los dos casos que pidió el usuario:

- La persona nunca calibró, **o** cambió de micrófono (el `deviceId` guardado no es el
  activo).
- Y en este micrófono no se le ha avisado todavía (`promptedAt` ausente o de otro
  micro) → se avisa **una vez**. Si lo descarta, no se repite; la calibración sigue
  siempre a mano en Ajustes → Micrófono.

El aviso no bloquea: es la burbuja diciendo que el micrófono está sin ajustar, y abre
la pestaña exacta. La ventana de Ajustes ya se abre con `?settings=1`
(`electron/settings.ts:83`), así que se le pasa `&tab=microphone` y no hay que inventar
router: `openSettings` (`ipc.ts:75`) gana un parámetro opcional de pestaña.

Que la calibración sea **siempre reabrible** —y no un asistente de una sola vez— es el
punto: cambiar de micro, de habitación o de auriculares es normal, y el número viejo
deja de valer sin avisar. Por eso el estado guardado lleva el micro dentro.

### Pruebas

- `src/shared/audio.spec.ts`: el recorte del valor de ganancia (rangos, no finitos,
  negativos) y la clasificación de zona a partir de un nivel.
- `src/app/core/audio/capture.spec.ts`: hoy solo prueba `peakOf`. El factor aplicado
  sobre un buffer **no llegó a probarse** en el corte 5.1: la evidencia fue la ventana
  real, no un test. Queda pendiente.
- `src/app/features/settings/settings.spec.ts`: la pestaña aparece, el control llama al
  puente con el valor esperado y la nota de guardado se pinta.
- El micrófono falso de `app.spec.ts:241-302` se usa para comprobar que la escucha sigue
  funcionando con ganancia por defecto.

### Cómo se sabe que está bien

Evidencia, no planes. En la ventana real, con el micrófono de verdad:

1. La barra se mueve al hablar y se queda quieta en silencio.
2. Subir la ganancia sube la barra y bajarla la baja, **de forma monótona**. **Medido
   el 2026-11-18 y fallaba**: con un tono constante la barra subía y caía sola. Eso
   decidió D51: `autoGainControl` apagado en captura y medidor.
3. El valor sobrevive a cerrar y abrir Milo.
4. Tres dictados después de calibrar no dejan ningún `silent` en `log-errors.log`.
5. El VAD no se movió: los tests de `vad.spec.ts` y el umbral de D44 siguen en verde,
   y en el log el `threshold` de la misma habitación no cambia.
6. Con otro micrófono activo, Milo **no aplica** el factor guardado y vuelve a avisar
   una sola vez; al volver al micro calibrado, el factor vuelve con él.
7. El aviso se repite mientras el ajuste no se aplique en ese micrófono: no hay
   marca que lo calle, y no debe haberla.

**Medido en la ventana real el 2026-11-18** (esta comprobación no es un plan):

- Mover el deslizante sin medir conserva `deviceLabel`, `calibratedAt`, `floor` y
  `voice`: `gain` pasó de 2 a 5 y nada más cambió.
- Dos dictados vacíos con `gain: 1` (sin calibración): los dos mostraron el aviso y
  los dos lo dejaron en el registro. Al principio el segundo se callaba (marca
  `micPrompt`), y se retiró por la razón contraria: callarse deja al usuario
  repitiendo una orden que no puede funcionar.
- El registro del 2026-11-18 destapó dos cosas: que el mensaje guardado era el
  genérico y no el que se dijo, y que el `timeout` se quedaba mudo aunque hubiera
  nivel de sobra (1,8× el umbral). Las dos están corregidas.
- Falta el punto 6 con hardware real: aquí solo hay un micrófono. Se prueba
  cambiando el predeterminado de Windows a otro dispositivo.
- **Medido el 2026-11-18 después de arreglar el VAD**: 19 dictados seguidos sin un
  solo `timeout`, umbral fijo en 0,0120 (venía de 0,079 por el suelo del
  cuantizador de 8 bits).
- **Medido el 2026-11-19 con el techo en ×16 y recalibrado**: 19 órdenes, **0
  escuchas fallidas y 0 `timeout`**, margen voz/umbral 2,8–6,8× (mediana 4,2), y el
  proveedor recibe 0,034–0,082 (mediana 0,051) en vez de 0,02–0,05. Las 19 se
  transcribieron: los fallos que quedan son de gramática (`unknown-target`,
  `unknown-verb`), no de oído. Con ×8 el margen era 1,9× de mediana y había que
  forzar la voz; con ×16 no.
- **Medido el 2026-11-19 con la normalización**: seis dictados con niveles de entrada muy
  distintos (`loudest` 0,036–0,073) salieron a un pico de **0,42–0,71**, o sea un nivel
  de salida constante fuera cual fuera la entrada. El factor fue 3,1–4,0 (`normalization`),
  tocando el tope en tres casos sin quedarse corto de nivel. Aviso: con la frase fuerte
  el pico llega al codo del limitador, así que el margen que queda es el de `tanh`, no el
  del WAV.
- Lo que el techo no puede mover es el margen del VAD por sí solo: voz y suelo
  escalan con la ganancia, así que con una relación de 8,9 y un multiplicador de 1,8
  el máximo teórico es 4,9×. Aquí se ganó porque la puerta sigue pegada al mínimo de
  0,012. Si hiciera falta más aire, el número a tocar es `FLOOR_MULTIPLIER`, no el
  techo.

Riesgo: toca el contrato IPC, la configuración persistida y la ruta de audio — ítems 1
y 3 de la lista de riesgo. Exige verificador independiente y prueba en la ventana.

### Fuera de alcance, y por qué

- **Las apps modernas de Windows (UWP).** «Abre calculadora» contesta «No conozco
  «calculadora»»: el índice solo lee accesos `.lnk` del menú Inicio, y Calculadora,
  Configuración o Fotos no tienen ninguno. Medido el 2026-11-19. Se resuelve leyendo
  las apps empaquetadas (`Get-AppxPackage`), que es otra fuente y merece su corte.
- **Transcripción en vivo dentro de la calibración.** Cuesta una llamada al STT por
  segundo y añade latencia; la barra ya contesta «¿me oye?». Si no alcanza, va como
  5.1b con su propia medición.
- **Apagar `autoGainControl`.** Cambia la línea base probada. Se decide con la medida
  del punto 2, no antes.
- **El «alta de la persona» completo** (nombre, preferencias). No hay concepto de
  persona en el código: sería un modelo sin consumidor. La calibración no lo necesita.
- **Recordar la calibración de varios micrófonos a la vez.** Se guarda la del último
  calibrado, con su micro dentro. Volver a ese micro recupera su número; los demás se
  recalibran en treinta segundos. Un mapa por dispositivo habría que mantenerlo,
  limpiarlo y explicarlo en la pantalla, y nadie lo pidió todavía.

---

## Corte 5.2 — El reintento «¿Sí o no?» con voz real

**Abierto el 2026-11-19 y cerrado el mismo día**, con el registro en la mano. Es lo
único del vocabulario de respuestas (sí / no / cancela) que estaba probado solo con
micrófono falso. Con la calibración hecha, fue una sesión de ventana: se dicta algo
que no resuelva, se deja vencer el tiempo y se contesta. Se cierra con el log, no con
la impresión.

### Qué se prueba, en tres casos

1. **Pregunta y «sí».** «Abre Visual Studio Code» produce una sola pista
   («Tengo Visual Studio Code instalado. ¿Lo abro?») → contestar **«sí»** → abre.
2. **Una respuesta que no es sí ni no.** La misma pregunta y contestar «mañana» →
   Milo repregunta y **vuelve a escuchar una vez**. Dos respuestas que no entiende y
   se acaba sin ejecutar nada.
3. **Silencio puro.** La misma pregunta y no decir nada: el VAD no abre y la
   pregunta **se desvanece sin mensaje** (D6.2) — no hay reintento, porque no hubo
   respuesta que repreguntar.

Un cuarto caso, si sale solo: **voz sin palabra** (una respiración que abre el VAD y
el proveedor devuelve vacío). Ahí sí reintenta con la verdad por delante: «No te oí.
¿Sí o no?».

### Qué se probó el 2026-11-19, en la ventana real

- **Silencio (caso 3): correcto.** Tres veces: `answer` con `failure: timeout`,
  `peak` 0,001 y ninguna burbuja de error. La pregunta se fue sola.
- **Respuesta que no es sí ni no (caso 2): correcta.** «Mañana.» se oyó entera y no
  se tomó por un sí; Milo repreguntó y, sin respuesta, cerró.
- **Pregunta de una sola pista: correcta.** «Tengo Visual Studio Code instalado.
  ¿Lo abro?» — antes no se había llegado a este camino porque con dos navegadores
  parecidos Milo ofrece lista, no pregunta.
- **El «sí» literal: probado el 2026-11-19, aunque el registro lo escondiera.** La
  confirmación abrió Visual Studio Code, pero el evento `answer` decía
  `heard: "visual studio code"` porque `Orders.confirm` guardaba **la etiqueta del
  destino** en el campo `heard`. Arreglado: ahora guarda lo que se transcribió, y la
  etiqueta va en `action`.
- Lección de método: un campo llamado `heard` que a veces lleva la transcripción y a
  veces la etiqueta hizo concluir dos veces lo contrario de lo que pasó. Si el nombre
  del campo no describe el contenido, el registro miente aunque los datos sean ciertos.

### El «no» no dejaba rastro, y eso lo volvía imposible de verificar

**Medido el 2026-11-19, al volver sobre el corte:** el registro tenía 76 respuestas
—35 `done`, 41 `unrecognized`— y **ni un solo «no»**. No era que no se hubiera
probado: `ask` y `choose` cerraban con `settle()` sin escribir nada, y
`diagnoseAnswer` solo se llamaba en los caminos de silencio y de respuesta no
entendida. El «sí» dejaba huella porque pasa por `Orders.confirm`; el «no» era el
único de los tres que se iba sin firmar.

Corregido en `2797870`: `dismissed` es un `outcome` nuevo en
`src/shared/diagnostics.ts` y las dos ramas escriben su línea con lo transcrito en
`heard`. `shouldPersist` no lo guarda en la app instalada —un «no» no es un fallo,
no debe engordar el archivo— y en desarrollo sí, que es donde se lee. Dos tests en
`app.spec.ts`: el «no» de la pregunta y el de la lista.

**Medido el 2026-11-19 a las 17:20–17:21, con la corrección puesta:** cinco `no`
seguidos quedaron como `{"event":"answer","outcome":"dismissed","heard":"No."}` y
detrás de ninguno hay un `openApp` de battle.net. El caso se prueba por lo que **no**
pasó, que es exactamente lo que el registro no sabía decir.

De **9 respuestas**, 5 se oyeron y 4 volvieron `silent` (17:20:49, 17:21:08, :10 y
:13): la misma proporción que el fallo conocido del umbral, y sin coste de intento.
Los `loudest` de las órdenes de esa sesión fueron 0,024–0,037 contra un `threshold`
de 0,012, margen 2–3× — más justo que los 2,8–6,8× del día anterior, porque la sala
estaba más ruidosa. Si alguna vez vuelve a fallar el «sí», ese es el primer número
que hay que mirar.

### Un fallo abierto, sin esconder

**El umbral de la respuesta: se deja como está, a propósito.** Es un valor fijo
(0,012) y con el recorte en ×16 el ruido de la habitación ya está en ~0,043, así que
el VAD abre con la habitación y el proveedor devuelve vacío. Medido el 2026-11-19:
cinco de nueve respuestas fueron `silent`. Pero el usuario no lo notó, porque desde
el arreglo del intento solo provoca una repregunta («No te oí. ¿Sí o no?») y no cuesta
nada. Se deja: la ventana de una respuesta son 150 ms, medir el ruido ahí se come el
«sí» de quien contesta rápido —D44 ya se revisó dos veces por eso— y no hay queja real
que justifique tocar un mecanismo delicado. Si alguna vez las repreguntas molestan,
el arreglo es derivar ese umbral del suelo calibrado escalado por la ganancia, y
entonces sí con la ventana delante y su medida.

**El mensaje de «no conozco» con un candidato del léxico.** Corregido
(«Conozco battle.net. ¿Lo abro?») y **confirmado en la ventana real el 2026-11-19**:
`Abre Battle.` produjo `target: "battle", candidates: ["battle.net"]`, sin
`suggestion` y con el mensaje correcto.

Intentado el test el mismo día y **descartado a propósito**: en jsdom, con la misma
entrada, la gramática sí sugiere y se toma la rama de «¿Era battle.net?», que nunca
estuvo rota. Un test así pasaría antes y después del arreglo, o sea no protege nada.
La rama corregida exige un estado (candidato sin pista) que el graderío de jsdom no
alcanza a montar. Queda cubierta por la ventana real hasta que haya una forma
honesta de reproducirla; no se añade un test de adorno.

### Qué mira el registro

- Cada intento deja un evento `answer` con `said` (lo que se oyó) y `outcome`.
  Un `dismissed` es un «no» o un «cancela» que se entendió: cierra la pregunta sin
  ejecutar y no es un fallo.
- Un `failure: silent` o `timeout` en `answer` es un fallo **de oído** en la ventana
  corta de una respuesta (8 s, umbral fijo en `MIN_THRESHOLD`): eso es lo que este
  corte tiene que destapar o descartar.
- Los intentos no pueden pasar de dos por pregunta, y nada se ejecuta sin un «sí».
- Un «sí» que se entiende pero no aprende (venía de una lista) es D45, no un fallo.

## Corte 5.3 — Multimedia y sistema

La gramática ya reconoce `cierra` y `apaga` para poder contestar «eso todavía no lo
hago» (`unsupported-verb`, `src/shared/grammar.ts:339`). El sitio donde entran es el
catálogo cerrado de `src/shared/actions.ts`, con la misma puerta de validación.

### El caso general: cuatro niveles

Los navegadores no son un caso raro, son el caso que obliga a generalizar. Un
programa puede estar abierto varias veces, y cada vez puede tener varias ventanas y
varios elementos dentro.

| Nivel     | Ejemplo                        | Cómo se distingue                    |
| --------- | ------------------------------ | ------------------------------------ |
| Programa  | `chrome.exe`                   | el nombre del índice                 |
| Instancia | doce procesos de chrome        | **no se distingue**: solo hay un PID |
| Ventana   | «Tablero JIRA - Google Chrome» | el título                            |
| Elemento  | la pestaña «Tablero - JIRA»    | el nombre dentro de la ventana       |

Las reglas, decididas el 2026-11-19:

1. **Se baja hasta el nivel más fino que el usuario pueda nombrar.** «Cierra
   Spotify» con una ventana la cierra; con dos, lista los títulos.
2. **Nunca se sube de nivel en silencio.** Si no se supo qué ventana cerrar, no se
   cierra el programa entero «para cumplir».
3. **El plural se pide, no se asume.** La lista ofrece una fila «Todas las N», y solo
   cuando todas las coincidencias son del mismo programa. Elegirla es el acto
   consciente: el número va en la etiqueta. Nunca se cierran varias por parecido.
4. **Cerrar por posición no sirve.** Al cerrar la pestaña 2, la 3 pasa a ser la 2: se
   identifica por nombre, se relee el árbol entre cierres, y si el nombre se repite en
   la misma ventana se pregunta por la posición en ese momento.
5. **Dos procesos sin ventana ni nombre visible son indistinguibles.** Se dice la
   verdad en vez de elegir uno al azar.

### El modelo, en orden

**Qué sabe Milo de cada cosa.** De una ventana: su título, su proceso y su clase. De
sus pestañas: el nombre de cada una y cuál está activa. **No** sabe qué hay dentro, ni
dónde está en la pantalla, ni cuál es «la de al lado». Todo lo que decida sale de esos
dos nombres.

**Cómo resuelve lo que se dice**, en este orden:

1. Busca lo dictado entre los **nombres de pestaña** de todas las ventanas.
2. Si ninguna pestaña encaja, busca entre los **títulos de ventana**.
3. Nada encaja → «No tengo abierto «X».» No es un fallo de oído y no se reintenta.
4. Encaja **una** → se cierra esa.
5. Encajan **varias** → lista con el título de cada una, cuántas pestañas trae, y la
   fila «Todas las N» si todas son del mismo programa.

**Qué puede pasar al pedir el cierre.** Son **tres** resultados, y el registro y la
burbuja tienen que distinguirlos:

| Resultado        | Qué significa                                                     | Qué dice Milo              |
| ---------------- | ----------------------------------------------------------------- | -------------------------- |
| cerrada          | el elemento ya no está                                            | «Cerrado.»                 |
| no se pudo pedir | esa app no expone su botón de cerrar; **no se intentó**           | lo dice, sin inventar      |
| `blocked`        | se pidió y la app **se quedó**, normalmente pidiendo confirmación | lee el diálogo y lo cuenta |

**La regla del ratón, medida.** En el Bloc de notas el botón de una pestaña **solo
existe en el árbol de accesibilidad si el cursor está encima** — comprobado con la
pestaña activa y su X a la vista: el árbol solo devuelve su texto. Milo no mueve el
cursor, así que en el Bloc cerrar una pestaña suelta funciona **a veces**, y cerrar la
**ventana** funciona siempre. Un cierre que depende de dónde esté el ratón no es un
cierre: se trata como «no se pudo pedir».

**Nunca se pulsa un botón de un diálogo.** Se lee y se cuenta («pregunta si quieres
guardar; tiene Guardar, No guardar y Cancelar») y el usuario decide delante de la
pantalla. Medido: los botones de un diálogo del sistema son `Pane` sin patrón
`Invoke`, así que además de no querer, no se podría.

**Lo que falta de este modelo:** leer el diálogo y contarlo (está diseñado, no escrito)
y, si el usuario lo pide, traer la ventana al frente en vez de hacerlo por su cuenta.

### Cómo se mira

Por UI Automation, la API de accesibilidad de Windows. Medido en la ventana real el
2026-11-19: Chrome y Firefox exponen sus pestañas con nombre estando en segundo plano,
cada una con un botón «Cerrar» invocable, y el recorrido completo tarda ~476 ms sin
dejar nada residente. El puente y su contrapartida están en `ARQUITECTURA.md` (D52).

Primera pieza hecha: `src/shared/accessibility.ts` (forma y lectura defensiva, con
tests) y `electron/accessibility.ts` (`listWindows()`, guion fijo, UTF-8 forzado,
tope de 8 s). Lo que sigue es la identificación y el cierre.

### Cortes

1. **5.3a — mirar sin tocar.** Ventanas y pestañas por nombre, verificadas en la
   ventana real. _(hecho el 2026-11-19: puente, IPC y lectura)_
2. **5.3b — cerrar de a uno.** Identificar y cerrar una ventana o una pestaña; si hay
   varias coincidencias, lista. _(hecho el 2026-11-19)_
3. **5.3c — cerrar en bloque.** Filas «La ventana entera» y «Todas las N», solo cuando
   todas las coincidencias son del mismo programa; el cierre va en serie y se detiene
   al primer atasco diciendo cuántas cerró. _(hecho el 2026-11-19)_
4. **5.3d — pestaña que no se puede pedir.** Cuando la app no expone el cierre de una
   pestaña suelta, Milo lo dice y ofrece la ventana con su cuenta; solo cierra si el
   usuario dice que sí. _(hecho el 2026-11-19)_
5. **5.3e — aviso que impide cerrar.** Mensaje general —el aviso puede ser de
   guardar, de permisos o de otra cosa— y oferta de **mostrar la ventana**, que solo
   se trae si el usuario dice que sí. Lo que diga el aviso se lee y queda en el
   registro, no en la burbuja. _(hecho el 2026-11-19: `SetForegroundWindow`, no
   `SetFocus`; la ventana se reencuentra por título antes de traerla)_
6. **5.3f — reproducción (SMTC).** Pausa, reanuda, siguiente, anterior y «qué
   suena», sobre la sesión de medios del sistema. Sin cuenta, sin Premium y sin
   claves: lo mismo que los botones multimedia del teclado. _(hecho el
   2026-12-03: `electron/media.ts`, cuatro comandos separados —«pausa» no
   alterna—, índice en vez de nombre y comprobación de identidad antes de tocar)_

   **Medido el 2026-11-19** con Spotify Free sonando y Firefox reproduciendo a la
   vez: se lee de cada sesión el `AppUserModelId`, el título, el artista y el álbum
   (`Timber` / `Pitbull`), su estado y si admite play-pausa, siguiente y anterior.

   **Medido el 2026-12-03:** con una sola sesión (Firefox, «(1) WhatsApp»,
   `Paused`), la lectura completa tarda ~15 ms de API más el arranque de
   PowerShell; `IsPlayEnabled` era `true` e `IsPauseEnabled` `false` —pausada—, y
   `TryPlayAsync`, `TryPauseAsync`, `TrySkipNextAsync` y `TrySkipPreviousAsync`
   existen. Un `pause` sobre la sesión ya pausada devolvió `ok`, y un índice fuera
   de la foto devolvió `changed` sin tocar nada. Lo que falta es la prueba con voz
   en la ventana real.

   **Diseño:** guion fijo nuevo en `electron/media.ts`, sin texto del usuario. El
   renderer nunca manda el nombre de la app: recibe la lista de sesiones y devuelve
   un **índice**. Verbos nuevos y acotados en `grammar.ts`: `pausa`, `sigue`,
   `vuelve`, y el informe de `qué suena`. Con una sola sesión se actúa; con varias
   se pregunta cuál, con la misma lista que usan las ventanas.

   **No hace:** buscar ni poner una canción concreta. Eso era la Web API y queda
   descartado: exige Premium (`403 PREMIUM_REQUIRED`, también para el dueño de la
   app registrada) y un modo desarrollo que solo admite cinco usuarios.

7. **5.3g — apagar el equipo.** `apaga` pregunta y, solo con un «sí», pide el
   apagado. _(hecho el 2026-12-09: `electron/power.ts` con `shutdown.exe` por ruta
   absoluta, `/s /t 60` y `/a`; el 1116 se cuenta como «no había nada programado»)_

   **Diseño:** doble red. Primero la pregunta `sí/no` con la acción ya resuelta;
   después `shutdown /s /t 60`, que deja **un minuto** para arrepentirse. Durante ese
   minuto, «cancela el apagado» ejecuta `shutdown /a`.

   **Nunca `/f`:** forzar el cierre se lleva por delante lo que las apps tengan sin
   guardar. Sin `/f`, Windows avisa a cada app y puede negarse, que es exactamente
   lo que queremos que pase.

   **Riesgo: ítems 1 y 2** — efecto difícil de deshacer y sobre todo el equipo. Por
   eso el minuto de gracia y la cancelación no son opcionales. _(La decisión está en
   `docs/ARQUITECTURA.md`, D55.)_

### Cómo arrancar la próxima sesión

1. Leer este corte y `docs/ARQUITECTURA.md` (D52, D53 y D55: puente fijo y apagado con
   minuto de gracia).
2. `npm run dev` y comprobar que Milo levanta (`estado: idle`).
3. **5.3f: cerrado el 2026-12-04 con voz en la ventana real** — «pausa», «reanuda»,
   «siguiente», «para la canción», «coloca la canción», «qué suena» y la lista con
   dos sesiones, con el registro delante.
4. **5.3g: cerrado el 2026-12-09** con 454 tests y el build en verde; **probado en la
   ventana real el 2026-12-14 sin apagar** —pregunta y «no», «sí» → aviso de un minuto
   → «cancela el apagado», cancelación sin nada programado, «apaga la música» y «apaga
   el equipo de música»—, con el registro delante.
5. `npm run verify` y `npm run history:check` antes de decir que está. El historial se
   archivó el 2026-12-09: 289/350 líneas, con las entradas hasta el 2026-11-02 en
   `docs/archivo/2026.md`.

### Decisiones que siguen siendo del usuario

- El apagado: **decidido el 2026-12-15** — se queda como está (pregunta, un minuto
  por defecto, cancelación a mano y tiempo pedido opcional de 1 a 1440 minutos).
- «Sistema»: **decidido el 2026-12-15** — por ahora no se añade nada más que cerrar
  programas, controlar la reproducción y apagar.
- La autenticación de Spotify **ya no es una decisión abierta**: la Web API exige
  Premium y modo desarrollo de cinco usuarios, así que se descartó y el control va
  por SMTC, sin cuenta. Buscar y poner una canción concreta queda fuera.

### Configuración por aplicación (2026-12-04)

**Pieza 1 — qué programas cuentan como reproductores — hecha el 2026-12-15.** Lista
blanca por app guardada en `MiloConfig.mediaApps` (`{ appId, name, state }`), filtro
resuelto en el main (cada sesión sale con `pref`), y una pestaña «Reproductores» en
Ajustes. La primera vez que una app sin decidir sonaría, Milo pregunta «¿Lo controlo?»:
«sí» activa y continúa, «no» bloquea para siempre, «cancela» pregunta luego. Lo
bloqueado no aparece en listas ni se controla; si es lo único que hay, se dice
«X está bloqueado en Ajustes». Ver `docs/ARQUITECTURA.md` (D56).

**Pieza 2 — qué verbos entiende en cada programa — sigue sin decidir ni implementar.**
El catálogo es cerrado y compartido, y el verbo no cambia según la app. La forma sana
de darle conocimiento por aplicación es **una tabla de alias con ámbito**, del mismo
tipo que el léxico —`(app, frase) → acción del catálogo`—, nunca una regla ejecutable
ni un idioma por app. El ámbito evita que «siguiente» signifique una cosa en Spotify y
otra en el navegador, y el catálogo sigue siendo la única puerta.

Antes de abrirla hace falta refinarla **con frases medidas**: forma de la tabla, qué
gana el alias de app sobre el global, y cómo se enseña en pantalla sin convertirlo en
un editor de scripts. El registro del 5.3f no mostró todavía una frase que falle por
la app, así que conviene esperar evidencia.

### Aplazado: fluidez percibida de la interacción (2026-12-14)

Idea del usuario, **no decidida y no implementada**. Nace de comparar la interacción
de Milo con agentes de computer-use que actúan mientras se les habla (Skydive).
Lo que ya está medido y falta:

1. **La burbuja queda vacía mientras trabaja.** Solo se pinta con mensaje no vacío, así
   que no dice nada durante el STT ni durante `orders.run`/`orders.confirm`. `acting`
   existe en `MascotState` pero casi no se usa: abrir webs o programas no pasa por él.
2. **Sin pasos intermedios.** El resultado aparece solo al terminar; no hay texto en
   streaming ni progreso.
3. **Sin corrección ni cancelación en marcha.** Durante `listening`/`thinking` el
   segundo hotkey se ignora; una vez ejecutando no hay token de cancelación (salvo el
   apagado, que tiene su minuto de gracia).
4. **STT sin streaming:** una sola petición PCM por frase, sin transcripción parcial.

Fuera de alcance por ahora: wake word, escucha continua y barge-in. Nada de esto está
en las tareas de la fase; antes de abrirlo hay que decidir cuánto se acerca al modelo
de interacción sin tocar el catálogo cerrado.

---

## Lo que se hereda de la fase 4

El léxico con canónico y alias, el índice del equipo, el registro de diagnóstico que
se muda con el léxico (D49), el idioma por pasada del STT (D48) y las decisiones de
la fase 4 (D18, D25c, D29, D31, D34–D49), archivadas en
[`docs/archivo/BACKLOG-FASE-4.md`](archivo/BACKLOG-FASE-4.md) y explicadas en
[`ARQUITECTURA.md`](ARQUITECTURA.md).

Una regla de la casa que conviene recordar al empezar: **evidencia, no planes**. Cada
afirmación se mide en el log o con un test; la ventana real decide.
