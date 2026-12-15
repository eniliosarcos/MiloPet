# MiloPet

Un compañero de escritorio que te escucha cuando presionas un atajo, entiende lo
que dices y hace pequeñas cosas por ti. Un Clippy, pero sin interrumpir.

Angular dibuja al personaje. Electron es dueño de la ventana, del atajo global y
de toda acción privilegiada. **El renderer nunca toca Node.**

> 📐 Antes de tocar código, lee [`docs/RECORRIDO-DEL-CODIGO.md`](docs/RECORRIDO-DEL-CODIGO.md):
> explica el código en orden, archivo por archivo, y el viaje completo de una
> pulsación. Para el mapa técnico está
> [`docs/ARQUITECTURA.md`](docs/ARQUITECTURA.md). El registro de cambios está en
> [`HISTORIAL.md`](HISTORIAL.md).

## Estado: fase 5 cerrada, fase 6 abierta

La fase 5 quedó cerrada el 2026-12-15: micrófono calibrado, respuestas medidas,
cierre de ventanas y pestañas, control de multimedia, apagado con gracia y
configuración por aplicación. La fase 6 —respuestas con audio, fluidez y
conocimiento por app— está en [`docs/BACKLOG-FASE-6.md`](docs/BACKLOG-FASE-6.md).

Lo que ya funciona:

- Ventana transparente, sin marco, always-on-top, anclada abajo a la derecha.
- Click-through en todo el área excepto sobre el personaje (no bloquea tu trabajo).
- Atajo global `Ctrl+Shift+Space`; si otra aplicación lo tiene, Milo lo dice al
  arrancar en la burbuja.
- Máquina de estados `idle → listening → thinking → idle`, más `asking` cuando
  Milo duda, que mueve tanto al personaje como a la burbuja de texto.
- **Micrófono real.** `listening` dura lo que dura tu frase: el VAD la cierra al
  dejar de hablar, sin botón de parar.
- **Calibración del micrófono.** En Ajustes → Micrófono se mide tu voz y el ruido de
  la habitación con una barra en vivo; el recorte que deja la barra en verde es el que
  se aplica al dictar, y solo si el micrófono activo es el que se midió. Cada frase se
  normaliza además por su cuenta, así que hablar de lejos no la vuelve muda.
- **Transcripción.** El audio de la frase va a Deepgram y la burbuja enseña lo
  que dijo. La clave la pone cada usuario y se guarda cifrada.
- **Órdenes.** Se le habla en imperativo y hace una cosa: abrir una web, abrir un
  programa instalado o moverse a otra pantalla. Si no entiende, lo dice.
- **Busca en el equipo.** Indexa el menú Inicio y las bibliotecas de Steam, así que
  encuentra lo que está instalado aunque nunca se lo hayas enseñado.
- **Lista de candidatos.** Si hay varios parecidos, tres filas por página: un número
  elige, «otros» pasa la página. Los juegos de Steam se abren por su `appid`.
- **Léxico.** Aprende nombres en Ajustes, los enseña y los borra. Su archivo vive en
  la carpeta de Milo, la misma que los ajustes y el registro.
- **Confirmación hablada.** Cuando duda, Milo pregunta y escucha un «sí», un «no»
  o un «cancela» sin que toques nada.
- **Cerrar ventanas y pestañas.** Las busca por nombre con UI Automation; si hay
  varias, pregunta. El main relee y comprueba el título antes de cerrar.
- **Control multimedia.** Pausa, reanuda, pasa a la siguiente o a la anterior y dice
  qué suena, usando la sesión de medios del sistema (SMTC).
- **Apagado con gracia.** «Apaga el equipo» pregunta antes de programar el apagado;
  «cancela el apagado» lo deshace. Nunca fuerza el cierre con `/f`.
- **Reproductores por app.** En Ajustes → Reproductores decides qué apps puede
  controlar Milo; una app sin decidir se pregunta una vez y un «no» queda bloqueado.
- **Registro de diagnóstico.** Un `log-errors.log` junto al léxico guarda lo que oyó
  y qué hizo con ello, para poder revisar una prueba en frío.

Lo que **todavía no** hace:

- No conversa: no hay LLM. Todo lo que entiende sale de una gramática verbo +
  objeto, y lo que no entiende lo dice con el eco de lo oído.
- No habla: no hay voz de salida.
- Con audio del altavoz, las respuestas pueden perderse: el micrófono abre con el
  ruido y la transcripción vuelve vacía (corte 6.1).
- No muestra pasos intermedios ni permite cancelar una orden en marcha, salvo el
  apagado (corte 6.2).
- No encuentra las apps modernas de Windows: el índice solo lee accesos del menú
  Inicio, y Calculadora, Configuración o Fotos no tienen ninguno. «Abre calculadora»
  contesta que no la conoce, y es verdad.

## Qué le puedes pedir

| Le dices                        | Qué hace                                                             |
| ------------------------------- | -------------------------------------------------------------------- |
| «abre youtube», «abre github»   | Abre la web en el navegador del sistema.                             |
| «abre spotify»                  | Lanza un programa que le hayas enseñado.                             |
| «sierra spotify»                | Cierra la ventana por nombre; con seseo el dictado escribe «sierra». |
| «abre warcraft»                 | Si hay varios, lista: «el dos» abre el segundo.                      |
| «abre need for speed»           | Encuentra lo instalado y pregunta entre los parecidos.               |
| «muévete a la pantalla 2»       | Mueve su ventana y dice dónde acabó.                                 |
| «abre mi banco»                 | Un alias que aprendiste en Ajustes.                                  |
| «cierra la pestaña de …»        | Busca la pestaña por nombre y pregunta si hay varias coincidencias.  |
| «pausa», «reanuda»              | Pausa o reanuda la sesión de medios activa.                          |
| «siguiente», «anterior»         | Cambia de pista en la sesión activa.                                 |
| «¿qué suena?»                   | Dice el título y la app de lo que está sonando.                      |
| «apaga el equipo en 10 minutos» | Pregunta y programa el apagado para ese momento.                     |
| «cancela el apagado»            | Deshace un apagado programado.                                       |

Milo elige de un **catálogo cerrado**: abre webs y programas/juegos, mueve su
ventana, cierra ventanas y pestañas por nombre, controla la sesión de medios del
sistema y programa o cancela el apagado. Para ventanas y medios usa guiones fijos
de PowerShell con `-EncodedCommand`; ni una letra de lo dictado entra en ellos.
Nunca genera comandos de shell a partir de lo dictado, ni rutas ni código evaluado.

## Dónde vive lo que aprende

Todo lo de Milo vive en **una sola carpeta**: el léxico (`alias → destino`), el
registro, los ajustes y la clave cifrada. Por defecto es `Documentos\Milo`, y en
Ajustes → **Dónde guarda todo lo de Milo** se elige otra si prefieres tenerlo a mano o
en un respaldo: moverla se lleva las cuatro cosas juntas.

Fuera de esa carpeta solo queda `%APPDATA%\milo-pet\location.json`, que apunta a
dónde está. Es una línea y no puede vivir dentro, porque un config no puede decir
dónde está el config. Si esa carpeta no está al arrancar (un disco externo sin
conectar), Milo arranca sin configuración.

`log-errors.log` es el registro de diagnóstico: qué oyó y qué hizo con ello. Se muda
con la carpeta, y si en el destino ya había uno, se añade al final para no borrar la
sesión anterior.

## Configurar la voz

Milo no lleva ninguna clave dentro: una clave dentro del instalador la puede
sacar cualquiera. La pone cada usuario, gratis:

1. Crea una cuenta en <https://console.deepgram.com/signup> (incluye 200 $ de
   crédito) y genera una API key.
2. Clic derecho sobre Milo → **Ajustes** → pega la clave → Guardar.

Se valida contra la API antes de aceptarla y se guarda cifrada con `safeStorage`
(DPAPI en Windows) en `secrets\deepgram.bin`, dentro de la carpeta de Milo.
**Nunca** en `config.json`.

Esa clave es portable entre equipos, pero el archivo cifrado no: en otra máquina
hay que volver a pegarla. Para borrarla, el mismo botón de Ajustes.

## Requisitos

- Node **22.22.3+** (`nvm use` lee el `.nvmrc`). Angular 22 no corre en Node 20.
- Windows 10/11 para el empaquetado.

## Ejecutar

```bash
npm install
npm run dev
```

`npm run dev` levanta el servidor de desarrollo de Angular y Electron juntos.
Todo lo que edites en `src/` se recarga en caliente dentro de la ventana.

> Si `npm install` termina sospechosamente rápido y no existe
> `node_modules/electron/dist/`, se saltó la descarga del binario de Electron.
> Resuélvelo con: `node node_modules/electron/install.js`

Si solo quieres pulir al personaje, sin Electron:

```bash
npm run dev:web
```

Abre <http://localhost:4200> en Chrome. El puente cae a un sustituto de
navegador, así que `Ctrl+Shift+Space` sigue moviendo la máquina de estados. El
micrófono funciona ahí, pero la transcripción no: no hay proceso main que
guarde la clave.

> Los cambios en `electron/` requieren reiniciar `npm run dev`: el proceso main
> se compila una vez, no está en watch. Para breakpoints usa la configuración de
> VS Code incluida.

Para ver la ventana de producción de verdad (build + `file://`), que es donde se
comprueban `baseHref`, el CSP y el micrófono:

```bash
npm run preview
```

## Scripts

| Comando                 | Qué hace                                                         |
| ----------------------- | ---------------------------------------------------------------- |
| `npm run dev`           | Angular + Electron con recarga en caliente.                      |
| `npm run dev:web`       | Solo Angular en Chrome.                                          |
| `npm run dev:debug`     | Electron con el puerto de depuración 9222 abierto.               |
| `npm run dev:zones`     | Dev con el overlay que pinta las zonas interactivas y la mirada. |
| `npm run build`         | Compila Electron a `dist-electron/` y Angular a `dist/`.         |
| `npm run preview`       | Compila y abre la ventana de producción real.                    |
| `npm run package`       | Genera el instalador NSIS en `release/`.                         |
| `npm run lint`          | ESLint sobre renderer y proceso main.                            |
| `npm run test`          | Tests unitarios (Vitest).                                        |
| `npm run test:ci`       | Los mismos tests, una vez y sin watch (lo que corre la CI).      |
| `npm run typecheck`     | Type-check de Electron + build del renderer.                     |
| `npm run format`        | Prettier sobre todo el proyecto.                                 |
| `npm run verify`        | Lint + formato + tests + build. Lo mismo que corre la CI.        |
| `npm run history:check` | Verifica que `HISTORIAL.md` no crezca más de la cuenta.          |

## Estructura

```
electron/          proceso main: ventana, atajo, IPC, ejecutor, accesibilidad, medios, apagado, léxico, clave cifrada y STT
src/shared/        contrato main ↔ renderer, catálogo, gramática, léxico, audio, accesibilidad, medios e índice instalado
src/app/core/      bucle de interacción, órdenes, audio (VAD + captura), token MILO
src/app/features/  mascota (SVG), burbuja de texto y ajustes (Voz, Micrófono, Léxico, Dónde guarda, Reproductores)
.opencode/skills/  skills del repo: milo-ipc y milo-verify
scripts/           comprobaciones de CI (historial)
docs/              arquitectura, recorrido del código, backlog de la fase actual y archivo
```

## Convenciones

- **Commits:** [Conventional Commits](https://www.conventionalcommits.org/)
  (`feat:`, `fix:`, `chore:`…). Hay un hook que los valida.
- **Formato:** Prettier al guardar (config incluida en `.vscode/settings.json`).
- **Líneas:** LF en todo el repo (`.gitattributes`), aunque estés en Windows.
- **Agentes:** las reglas están en [`AGENTS.md`](AGENTS.md). Se abren desde la
  raíz del repositorio para que OpenCode cargue las skills.

## Reglas que no se negocian

- Las API keys viven **solo en el proceso main**, cifradas con `safeStorage`.
  Nunca en `config.json`, nunca en el renderer, nunca en un payload IPC.
- El modelo nunca genera comandos de shell: elige de un catálogo cerrado.
- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`.
