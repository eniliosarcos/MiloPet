# Backlog de la fase 5 — multimedia, sistema y el alta de la persona

Estado: **recién abierta (2026-11-04)**. Todavía no está planificada por cortes. Lo
que sigue es lo que ya está decidido, lo que hay que decidir antes de escribir
código, y lo que se hereda de la fase 4.

## Lo que ya está decidido

**1. Multimedia y sistema.** Spotify/OAuth, cerrar programas y apagar el equipo. La
gramática ya reconoce `cierra` y `apaga` para poder contestar «eso todavía no lo
hago» (`unsupported-verb` en `src/shared/grammar.ts`), así que el sitio donde entran
es el catálogo cerrado de `src/shared/actions.ts`, con la misma puerta de validación
que lo demás.

**2. El alta de la persona, con el ajuste de ganancia del micrófono.** Medido el
2026-11-03: tres respuestas volvieron con texto vacío (`silent`) con picos de 0.0216,
0.0477 y 0.0681, mientras el «sí» que sí se transcribió tenía 0.0898. El micrófono
entrega, pero tan flojo que el proveedor no encuentra palabra. No se arregla
normalizando el clip en el código: cada micro y cada habitación tienen su ganancia, y
ampliar a ciegas en una sala ruidosa hace que el proveedor «oiga» lo que nadie dijo.
La pantalla: la persona lee un párrafo, ve en vivo cómo Milo la está oyendo y ajusta
la ganancia —como hacen las apps de voz—. Es la condición para que las pruebas con
voz dejen de depender de la suerte.

**3. El reintento «¿Sí o no?» con voz real.** Es lo único del vocabulario de
respuestas (sí / no / cancela) que sigue probado solo con micrófono falso.

## Lo que hay que decidir antes de escribir código

- Cómo se autentica Spotify: OAuth con PKCE en el proceso main, con la credencial
  cifrada como las demás (`safeStorage`), y qué se hace si la persona no tiene cuenta.
- Si «apagar el equipo» existe de verdad en el catálogo o se queda en un «no lo hago»
  explícito, como hoy.
- Cómo se mide la ganancia sin enseñar un medidor técnico: qué ve la persona mientras
  lee el párrafo.
- Qué más entra en «sistema» además de cerrar programas.

## Lo que se hereda de la fase 4

El léxico con canónico y alias, el índice del equipo, el registro de diagnóstico que
se muda con el léxico (D49), el idioma por pasada del STT (D48) y las decisiones de
la fase 4 (D18, D25c, D29, D31, D34–D49), archivadas en
[`docs/archivo/BACKLOG-FASE-4.md`](archivo/BACKLOG-FASE-4.md) y explicadas en
[`ARQUITECTURA.md`](ARQUITECTURA.md).

Una regla de la casa que conviene recordar al empezar: **evidencia, no planes**. Cada
afirmación se mide en el log o con un test; la ventana real decide.
