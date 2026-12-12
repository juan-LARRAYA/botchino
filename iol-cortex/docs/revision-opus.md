# Revisión crítica IOL Cortex (solo lectura) · 12/12/2026 15:25 ART

Base revisada: el árbol de trabajo a las 15:24 ART, con los cambios que Codex hizo a las 15:23:59 (spread de la foto, control fijo `fixedState`, `no_effect`). Mediciones hechas en una copia en el scratchpad. No toqué el repo ni `out/`.

## 1. [Lookahead] El menú de hipótesis viene del diagnóstico de la sesión completa
`src/learning/index.ts:120,127,141,148` usan `maxQty: 30`, `signal: "mid60s"` y `stopPct 0.8 / takePct 1.2`. Son los valores del doc §3, que se eligieron mirando las 127 barras (R1+R2+R3). Por eso la prueba en R2 y la "confirmación" en R3 no son fuera de muestra: los valores ya se conocían. El costo (`spreadPct` en `src/scanner/market.ts:50`) sale de `quotes.json`, una foto de las 15:18 ART, posterior al último dato de la captura (14:55). Es menos grave porque solo fija una constante de costo.
**Escenario:** el jurado pregunta "¿de dónde salió 0,8/1,2?" y la respuesta es el análisis de toda la sesión.
**Arreglo mínimo:** decirlo en la UI y en la nota ("menú de hipótesis fijado a mano a partir del diagnóstico de la sesión completa; la evaluación por ronda es causal, la selección del menú no"). Si hay tiempo, derivar los umbrales de la ronda anterior (por ejemplo, stop = k × la mediana del salto de R(n−1)).
Lo que sí verifiqué: `causalMid` es causal (calcularlo con el prefijo da lo mismo que con la serie completa), y las señales al cierre de i se ejecutan en la apertura de i+1.

## 2. [Contradicción] Los escenarios del doc no se reproducen con el simulador del repo
`docs/diagnostico-perdida.md:96-103` frente a `src/learning/simulation.ts` corrido en toda la sesión con spread 0,40 %:
| Escenario | Doc | Repo |
|---|---|---|
| B (v1 realista, sin liquidar) | −9.336,17 | −9.436,30 (35 ejecuciones) |
| C (mid causal) | −5.614,36, 23 ejecuciones | −6.167,00, 21 ejecuciones |
| D (+30 GGAL) | −3.557,11 | −4.847,31 |
| E (+0,8/1,2) | −542,29, 9 ejecuciones | **+562,43, 2 ejecuciones** |

Con el modelo viejo (print ± 0,05 %), "solo mid" da −4.760,09, contra −1.848,32 en el doc (línea 103). Aun así, `src/learning/cli.ts:39` sigue citando "−$9.833,91 a −$542,29" en la UI, mientras `diagnosis.netPnl` muestra −9.436,30.
**Arreglo mínimo:** reemplazar la tabla §3 y la causa "Escenario retrospectivo" por los números que genera el repo, o marcar la tabla del doc como "script externo, no reproducible con el simulador del repo".

## 3. [Afirmación refutable] Las reglas que mejoran quedan prohibidas para siempre
`src/learning/index.ts:242`: `else if (!noEffect) memory.rejected.push(key)`. En R2, cuatro variantes elegibles mejoraron al control: minMovePct +$1.790, stop 0,8/1,2 +$1.914, cooldown +$544 y maxQty +$426. Todas quedan como "Descartar …" y entran en `rejected`. Por eso R3 dice "Sin propuestas previas para evaluar" y el aprendizaje se detiene tras la primera promoción.
**Escenario:** el jurado lee en Memoria "Descartar stopPct=0.8 … Δ +$1.914" y concluye que el sistema descarta lo que funciona.
**Arreglo mínimo:** agregar a `rejected` solo si `!eligible`. Las elegibles que no ganaron vuelven a `pending` (re-basadas sobre el nuevo champion) o se registran como "en espera", no como "Descartar".

## 4. [Contradicción UI ↔ desk.json] `no_effect` se muestra como "Rechazado"
`src/desk/desk.js:59` solo distingue `promoted` del resto. ggal-v7 (exitMinuteART) tiene `decision: "no_effect"` y la lección dice "Sin evidencia para…", pero la tarjeta muestra "Rechazado" en rojo.
**Arreglo mínimo:** `const label = {promoted:"Promovido", no_effect:"Sin efecto"}[c.decision] ?? "Rechazado"`, con una clase neutra.

## 5. [Afirmación refutable] La "mejora" de stop 0,8/1,2 consiste en casi no operar
En toda la sesión, E hace 2 ejecuciones (una compra y su posición abierta valuada al medio, "sin liquidación final"). El doc mismo dice que liquidar al bid cuesta unos $524 (línea 33). Las carteras con posición abierta al corte se comparan al medio, lo que favorece a la que queda comprada.
**Arreglo mínimo:** en `evaluate` (`index.ts` ~45), exigir un mínimo de operaciones cerradas o mostrar `trades` junto al Δ. Valuar las abiertas al bid (medio − spread/2) en la métrica de comparación.

## 6. [Scanner refutable] Los "Candidatos" YPFD y BMA no pasan por el control que reprobó GGAL
`src/scanner/index.ts:131`: `edge = range/2 − cost`. La mitad del rango diario no es un borde; casi siempre supera el costo. El control intradiario (`:167`) solo corre si hay prints, y en `data/` solo GGAL los tiene. GGAL baja a "watch" (movimiento mediano −0,38 % neto), mientras YPFD (91) y BMA (88) quedan "candidate" sin esa prueba. `quotes.json` dice que YPFD muestra a mano el mismo rebote. Además, `volatilityPct` es el rango completo, no una volatilidad.
**Arreglo mínimo:** sin intradiario, el veredicto máximo es "watch", con el motivo "sin intradiario, borde no verificado". Y renombrar "borde estimado" a "medio rango neto de costos".

## 7. [Contradicción] El panel "Por qué perdimos" mezcla dos controles distintos
Ahora `diagnosis.netPnl` es −9.436,30 (medio causal ± 0,20 %, 35 ejecuciones). La evidencia de "Rebote entre puntas" (`cli.ts:36`) habla de "13 de 14 señales" del control a prints, y el doc abre con "neto −$2.471,03" (línea 3). Si el pitch dice "perdimos $2.471", la UI muestra −$9.436.
**Arreglo mínimo:** un solo número de cabecera. La UI dice "v1 con libro real 0,40 %: −$9.436,30 (motor original a prints: −$2.471,03)", y el doc lo dice igual.

## 8. [Demo] Tests y typecheck rotos en el estado actual (cambio en curso de Codex)
`bun test` da 55 pass y 2 fail (`src/learning/index.test.ts`). `tsc --noEmit` falla porque `walkForward` ahora requiere `spreadPct` y `diagnose` recibe el resultado de `walkForward`. `bun run learn` desde cero, sin `out/`, funciona y genera ambos archivos.
**Arreglo mínimo:** actualizar las firmas en `index.test.ts:14,31,55,60,65` antes del freeze y volver a correr `bun test && bun run typecheck`.

## 9. [Demo] `bun run desk` con el servidor ya corriendo, o sin `out/`
`src/desk/server.ts:11` fija el puerto 3418, y ya hay un servidor escuchando ahí. Relanzarlo en vivo falla con EADDRINUSE. Sin `out/desk.json`, sirve `fixture.json` ("Impulso", −$18.420, ficticio), con apenas un badge chico de "datos de ejemplo".
**Arreglo mínimo:** `port: Number(process.env.PORT ?? 3418)`. En el guion de la demo, correr `bun run learn` antes de abrir la UI y no relanzar el servidor.

## 10. [Framing] "Agentes" Risk y Performance Analyst
Son `if` fijos sobre la operación perdedora (`index.ts:78`, evento `agent.woken`). Llevan la etiqueta "· reglas", pero el tipo de evento y los nombres invitan a presentarlos como IA.
**Arreglo mínimo:** en el pitch y en la UI, "hooks determinísticos". No decir "agentes de IA", y llamar "plantillas" a las hipótesis.

## Datos clave para el pitch (estado 15:24)
- R1 y R2 con v1. R3: v4 (mid60s) −$2.184,50 contra v1 −$3.142,45, Δ +$957,95. Es la única ronda fuera de muestra, n = 1, 4 operaciones.
- Acumulado: activa −$8.478,35 contra control −$9.436,30.
- Con la versión anterior del código (spread 0,10 %), v4 empeoraba R3 en −$1.159,74. El signo del "aprendizaje" depende del modelo de costos. No es robusto.
