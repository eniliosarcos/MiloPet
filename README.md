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

## Estado: fase 4 cerrada, fase 5 en marcha

Lo que ya funciona:

- Ventana transparente, sin marco, always-on-top, anclada abajo a la derecha.
- Click-through en todo el área excepto sobre el personaje (no bloquea tu trabajo).
- Atajo global `Ctrl+Shift+Space`; si otra aplicación lo tiene, Milo lo dice al
  arrancar en la burbuja.
- Máquina de estados `idle → listening → thinking → idle`, más `asking` cuando
  Milo duda, que mueve tanto al personaje como a la burbuja de texto.
- **Micrófono real.** `listening` dura lo que dura tu frase: el VAD la cierra al
  dejar de hablar, sin botón de parar.
- **Transcripción.** El audio de la frase va a Deepgram y la burbuja enseña lo
  que dijo. La clave la pone cada usuario y se guarda cifrada.
- **Órdenes.** Se le habla en imperativo y hace una cosa: abrir una web, abrir un
  programa instalado o moverse a otra pantalla. Si no entiende, lo dice.
- **Busca en el equipo.** Indexa el menú Inicio y las bibliotecas de Steam, así que
  encuentra lo que está instalado aunque nunca se lo hayas enseñado.
- **Lista de candidatos.** Si hay varios parecidos, tres filas por página: un número
  elige, «otros» pasa la página. Los juegos de Steam se abren por su `appid`.
- **Léxico.** Aprende nombres en Ajustes, los enseña, los borra y se puede elegir
  dónde vive el archivo.
- **Confirmación hablada.** Cuando duda, Milo pregunta y escucha un «sí», un «no»
  o un «cancela» sin que toques nada.
- **Registro de diagnóstico.** Un `log-errors.log` junto al léxico guarda lo que oyó
  y qué hizo con ello, para poder revisar una prueba en frío.

Lo que **todavía no** hace:

- No conversa: no hay LLM. Todo lo que entiende sale de una gramática verbo +
  objeto, y lo que no entiende lo dice con el eco de lo oído.
- No cierra programas ni apaga el equipo (fase 5).
- No habla: no hay voz de salida.
- No ajusta la ganancia del micrófono: si tu micro entrega muy bajo, algunas
  respuestas cortas se pierden (fase 5, con el alta de la persona).

## Qué le puedes pedir

| Le dices                      | Qué hace                                               |
| ----------------------------- | ------------------------------------------------------ |
| «abre youtube», «abre github» | Abre la web en el navegador del sistema.               |
| «abre spotify»                | Lanza un programa que le hayas enseñado.               |
| «sierra spotify»              | Igual: con seseo el dictado escribe «sierra».          |
| «abre warcraft»               | Si hay varios, lista: «el dos» abre el segundo.        |
| «abre need for speed»         | Encuentra lo instalado y pregunta entre los parecidos. |
| «muévete a la pantalla 2»     | Mueve su ventana y dice dónde acabó.                   |
| «abre mi banco»               | Un alias que aprendiste en Ajustes.                    |

Solo abre `http` y `https`, solo lanza `.exe` o `.lnk` que existan en este equipo y
solo abre juegos de Steam que estén instalados: el catálogo es cerrado y no hay shell
por medio.

## Dónde vive lo que aprende

El léxico (`alias → destino`) está en `Documentos\Milo\lexicon.json` por defecto,
y en Ajustes se elige otra carpeta si prefieres tenerlo a mano o en un respaldo.
No es un secreto, así que no va cifrado; la clave de voz sí, y sigue en
`userData\secrets\`. Si lo mueves a mano, el puntero de `config.json` deja de
encontrar el archivo y Milo arranca con la semilla: se cambia de carpeta desde
Ajustes, que escribe el archivo nuevo, lo relee y recién entonces borra el viejo.

Junto al léxico vive `log-errors.log`, el registro de diagnóstico: qué oyó y qué
hizo con ello. Se muda con el léxico cuando cambias de carpeta, y si en el destino ya
había uno, se añade al final para no borrar la sesión anterior.

## Configurar la voz

Milo no lleva ninguna clave dentro: una clave dentro del instalador la puede
sacar cualquiera. La pone cada usuario, gratis:

1. Crea una cuenta en <https://console.deepgram.com/signup> (incluye 200 $ de
   crédito) y genera una API key.
2. Clic derecho sobre Milo → **Ajustes** → pega la clave → Guardar.

Se valida contra la API antes de aceptarla y se guarda cifrada con `safeStorage`
(DPAPI en Windows) en `%APPDATA%\milo-pet\secrets\deepgram.bin` en desarrollo, y
en `%APPDATA%\MiloPet` en el build empaquetado. **Nunca** en `config.json`.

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
electron/          proceso main: ventana, atajo, IPC, ejecutor, léxico, clave cifrada, STT
src/shared/        contrato main ↔ renderer, catálogo de acciones, gramática y léxico
src/app/core/      bucle de interacción, órdenes, audio (VAD + captura), token MILO
src/app/features/  mascota (SVG), burbuja de texto y pantalla de ajustes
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
