# Diagnóstico de la pérdida del control v1 (GGAL, 12/12/2026)

**v1 con spread del libro real del simulador de 0,40 % perdió $9.625,16** (motor original a prints, −$2.471,03). La cartera activa mantuvo v1 en las tres rondas y perdió el mismo importe.

## Resultados del repo

Ejecutar `bun run learn` y consultar `summary` en `out/desk.json`. El motor de aprendizaje toma el spread de una foto de las 15:18 ART, posterior a las barras, y lo mantiene constante. Estima el medio con los extremos de los últimos 60 segundos. Ejecuta a la apertura siguiente con ±0,20 % y cobra 0,05 % por lado. Ambas carteras conservan caja, posiciones y órdenes entre rondas. Valúa las abiertas al bid estimado, sin inventar una venta ni cobrar una comisión de salida. El control tuvo 35 ejecuciones y terminó con 19 GGAL abiertas.

| Ronda | v1 fija | Activa | Diferencia | Versión activa |
|---|---:|---:|---:|---|
| 1 | −$4.265,81 | −$4.265,81 | $0 | v1 |
| 2 | −$2.028,04 | −$2.028,04 | $0 | v1 |
| 3 | −$3.331,31 | −$3.331,31 | $0 | v1 |
| Total | −$9.625,16 | −$9.625,16 | $0 | |

Los hooks determinísticos usan plantillas de hipótesis fijadas a partir del diagnóstico de la sesión completa. La evaluación por ronda es causal. No hay validación independiente. Con las reglas de `config/governance.yaml`, la mejora debe superar el 0,5 % de $200.000 ($1.000), con al menos tres cierres y un aumento de caída máxima de hasta 0,5 puntos porcentuales. La señal de medio causal quedó en espera en R2 (+$2.799,79 con sólo dos cierres) y en R3 (+$957,95 con cuatro cierres). Ninguna propuesta entró en prueba.

### Escenarios retrospectivos reproducidos con el simulador del repo

Para replicar, usar `simulate(initialState(), params, bars, causalMid(prints), 0, 0.40)` de `src/learning/simulation.ts` sobre las 127 barras de `buildRounds()` y los 608 prints de `src/rounds/ggal.json` sin el acumulado final. Arrancar cada fila desde cero y añadir los cambios indicados a los parámetros de la anterior.

| Parámetros acumulados | Neto al bid | Ejecuciones | Operaciones cerradas | GGAL abiertas |
|---|---:|---:|---:|---:|
| B · `baseline` | −$9.625,16 | 35 | 17 | 19 |
| C · añadir `signal: "mid60s"` | −$6.355,86 | 21 | 10 | 19 |
| D · añadir `maxQty: 30` | −$5.036,17 | 21 | 10 | 19 |
| E · añadir `stopPct: 0.8, takePct: 1.2` | +$264,23 | 2 | 0 | 30 |

E sólo registra dos compras. Su resultado es una valuación de posiciones abiertas y no cumple el mínimo de cierres. Estas filas usan parámetros fijos desde el inicio y quedan fuera del acumulado activo.

## Análisis histórico del motor original a prints

Las secciones siguientes describen el análisis original y escenarios de un script externo. Las cifras vigentes de la mesa son las de las tablas anteriores.

Control analizado: `replayCapture` sobre `src/rounds/ggal.json` (608 prints, 12:49 a 14:55 ART, 127 barras de 1 minuto), estrategias por defecto (Ruptura con ventana 4 y Recuperación VWAP con ventana 5, stop 0,45 %, objetivo 0,60 %, $100.000 cada una). Lo reproduje exacto: **neto −$2.471,03**, 25 ejecuciones (13 compras y 12 ventas), 20 GGAL abiertas y $1.219,80 de comisiones.

Los scripts de análisis están fuera del repo (scratchpad de la sesión) y no modifican ninguna base. Uno replica las reglas de `simulate` y reproduce el −$2.471,03 al centavo antes de variar parámetros.

Leyenda: **[P]** = probado con datos de la captura. **[S]** = supuesto o estimación.

## Resumen

1. A precio de print, las señales quedan **planas** (−$32 bruto). Casi toda la pérdida es costo: comisiones y el medio spread que el motor supone.
2. El motor **no cruza el libro real**. Ejecuta al primer print de la barra siguiente ±0,05 %. Si ese print es del lado bid, la compra sale ~0,16–0,18 % **por debajo del mid**, algo imposible en un libro real. Cruzando el 0,40 % real, las mismas señales pierden **−$9.336**.
3. El rebote bid/ask maneja las señales: 13 de 14 señales de entrada cerraron sobre un print del lado ask (la tasa base es 46 %). Los 8 stops cerraron sobre un print del lado bid y los 4 objetivos sobre uno del lado ask.
4. El stop de 0,45 % es apenas mayor que el rebote típico (0,40 %) y menor que el costo real de ida y vuelta (0,50 %).

## 1. Atribución en $ por causa

| Causa | $ | Tipo |
|---|---:|---|
| Comisiones (0,05 % por lado, 25 ejecuciones) | −1.219,80 | [P] |
| Medio spread supuesto por el motor (0,05 % por lado sobre el print) | −1.219,75 | [P] |
| Resultado bruto de las señales a precio de print (sin costos) | −31,48 | [P] |
| **Neto control** | **−2.471,03** | [P] |

Partición alternativa por estado de la posición [P]:

| Componente | $ |
|---|---:|
| 12 ciclos cerrados (neto con comisiones) | −2.648,97 |
| 20 GGAL abiertas (VWAP, compra 14:42 a $4.966,29), marcadas al último print $4.977,67 | +177,94 |
| **Total** | **−2.471,03** |

La posición abierta **no explica** la pérdida: el motor la marca con ganancia. Pero el último print ($4.977,67, 19 nominales) está del lado ask y hasta supera el ask del libro a las 14:55 ($4.973,81). Liquidada al bid de ese momento ($4.953,95) más la comisión de salida, pasaría a −$296,40. Eso agrega **−$523,94** que hoy no se ven [P]. El neto realista con la ejecución actual sería −$2.994,97.

## 2. Evidencia por hipótesis

### H1. Spread: ¿el motor cruza el libro? → **Refutado: no lo cruza** [P]

- `simulate` (src/engine/index.ts) ejecuta a `open × (1 ± 0,0005)`. `open` es el primer print de la barra siguiente, sea del lado bid o del lado ask. No usa el libro.
- Libro GGAL a las 14:55 (`quote` en src/rounds/ggal.json): bid $4.953,95 y ask $4.973,81, o sea 0,40 %. La mediana del salto entre prints que alternan de lado también da 0,402 %, así que el 0,40 % se sostiene en toda la captura y no es solo una foto [P].
- Costo de ejecución contra el mid en el control: −$1.038,58 en las 25 ejecuciones, cerca de 0,04 % por lado. Varias compras quedaron por debajo del mid (entrada 12:56 −0,18 %, 14:00 −0,16 %).
- Lo que costaría cruzar el libro real (mid ± 0,20 %) en esas mismas 25 ejecuciones: −$4.880,55 [P]. Re-simulado de punta a punta con la ejecución cruzada, las señales cambian de camino (35 ejecuciones) y el neto da **−$9.336,17** (−$9.833,91 si se liquida al bid) [P sobre el modelo; S en cuanto a que el libro mantenga 0,40 % toda la rueda].
- El evento `spread` de `runReplay` ya trae un escenario con 0,40 %, pero sigue aplicándolo sobre el print, que a veces ya es el ask. Eso cobra el spread dos veces en algunas ejecuciones y a veces no lo cobra. No es una buena medida del costo real.

### H2. Rebote bid/ask → **Confirmado** [P]

Cada print se clasificó como bid o ask comparándolo con el punto medio entre el mínimo y el máximo de los prints en ±90 s. Es una heurística con mirada hacia adelante y la usé solo para diagnosticar.

- 608 prints, 300 del lado ask. El lado cambia en **47 %** de los prints consecutivos.
- Mediana del salto print a print: 0,26 %, y 0,43 % en el percentil 90. El rebote solo ya genera rupturas de máximos de 4 barras y cruces de VWAP.
- **13 de 14 señales de entrada** cerraron sobre un print del lado ask, contra una tasa base de 59 de 127 cierres de barra (46 %). Si fuera azar, la probabilidad sería del orden de 10⁻⁴.
- **8 de 8 señales de stop** cerraron sobre un print del lado bid y **4 de 4 objetivos** sobre uno del lado ask. Entrar en el ask y salir en el siguiente bid deja −0,40 % de entrada. Con un stop de 0,45 %, cualquier deriva mínima lo dispara.
- En los 3 stops más rápidos de Ruptura (13:21→13:25, 13:39→13:40, 14:17→14:22) el MFE fue 0,00 %, 0,00 % y 0,78 %. Los dos primeros nunca estuvieron en ganancia.

### H3. Costos y movimiento mínimo → **Confirmado** [P]

- Comisiones de $1.219,80 contra un bruto a precio de print de −$31,48: el costo es **39 veces** el resultado bruto, en valor absoluto.
- Ida y vuelta en el modelo actual: 0,10 % de comisión + 0,10 % de spread = **0,20 %**. Con el libro real: 0,10 % + 0,40 % = **0,50 %**, unos $24,8 por acción a $4.960. En un lote de 20 GGAL son ~$496.
- El objetivo de 0,60 % deja 0,10 % de margen neto con costos reales. El stop de 0,45 % más los costos lleva cada perdedor a ~0,95 %. El punto de equilibrio exige acertar más del 61 %. El acierto observado fue 4 de 12 (33 %).

### H4. Posición abierta al cierre → **Refutado como causa** [P]

Es +$177,94, o −$296,40 si se liquida al bid. Ver la tabla 1. Las 20 GGAL quedan abiertas porque la **captura** termina a las 14:55, no porque termine la rueda (17:00). El motor no fuerza un cierre.

### H5. Atribución por estrategia y por trade [P]

| Estrategia | Neto | Ciclos | Ganadores / perdedores | Tenencia (min) | Comisiones |
|---|---:|---:|---|---|---:|
| Ruptura | −2.085,31 | 7 cerrados | 2 / 5 | 10, 4, 1, 7, 13, 5, 12 (mediana 7) | 676,08 |
| Recuperación VWAP | −385,72 | 5 cerrados + 1 abierto | 2 / 3 (+ abierto a favor) | 10, 45, 13, 7, 12, abierta 13 | 543,72 |

| Estrategia | Entrada | Salida | Cant. | Bruto | Neto | Motivo | MAE % | MFE % |
|---|---|---|---:|---:|---:|---|---:|---:|
| breakout | 12:56 | 13:06 | 20 | −135,20 | −233,77 | stop | −0,49 | 0,43 |
| vwap | 12:56 | 13:06 | 20 | −135,20 | −233,77 | stop | −0,49 | 0,43 |
| vwap | 13:07 | 13:52 | 20 | +614,40 | +515,85 | objetivo | −0,23 | 0,71 |
| breakout | 13:21 | 13:25 | 20 | −547,40 | −645,85 | stop | −0,58 | 0,00 |
| breakout | 13:39 | 13:40 | 20 | −515,00 | −613,42 | stop | −0,48 | 0,00 |
| breakout | 13:48 | 13:55 | 20 | +293,20 | +194,66 | objetivo | −0,06 | 0,69 |
| breakout | 14:00 | 14:13 | 19 | −334,21 | −427,94 | stop | −0,74 | 0,49 |
| vwap | 14:00 | 14:13 | 20 | −351,80 | −450,46 | stop | −0,74 | 0,49 |
| vwap | 14:15 | 14:22 | 20 | −386,40 | −485,37 | stop | −0,74 | 0,76 |
| breakout | 14:17 | 14:22 | 19 | −350,55 | −444,57 | stop | −0,73 | 0,78 |
| breakout | 14:25 | 14:37 | 19 | +179,93 | +85,58 | objetivo | −0,56 | 0,67 |
| vwap | 14:25 | 14:37 | 20 | +189,40 | +90,09 | objetivo | −0,56 | 0,67 |
| vwap | 14:42 | abierta | 20 | +227,60 | +177,94 | — | −0,63 | 0,70 |

- Perdedor promedio −$441,89, ganador promedio +$221,55 (solo cerrados). La relación 0,5:1 viene de dos cosas: el stop se mide al cierre y se ejecuta en la apertura siguiente, y el stop cae en un bid mientras el objetivo cae en un ask.
- **Exposición duplicada:** 3 veces (12:56, 14:00 y 14:25, 6 de las 13 compras) ambas estrategias compraron en el mismo minuto. Fueron 40 GGAL (~$198.000) apostadas a una sola señal de precio. Los dos pares que terminaron en stop costaron −$1.345,94 netos.

## 3. Escenarios de un script externo

**Esta tabla y las variaciones que siguen provienen de un script externo. No se reproducen con el simulador del repo.** Los resultados de la mesa se generan con `bun run learn` y se detallan al inicio de este documento.

Todos se midieron con el mismo re-simulador sobre la misma captura. Es **una sola sesión parcial**, así que los resultados son indicativos y no alcanzan para promover nada (ver la regla del Comité en src/rounds). Para comparar con honestidad, los escenarios usan ejecución realista: compra a mid + 0,20 %, venta a mid − 0,20 % y liquidación de la posición abierta al bid de las 14:55.

| Escenario | Neto | Ejecuciones | Abiertas |
|---|---:|---:|---:|
| B. Control v1 con ejecución realista | −9.833,91 | 35 | 19 |
| C. + Cambio 1 (señales, stop y objetivo sobre mid causal) | −5.614,36 | 23 | 20 |
| D. C + exposición máxima de 30 GGAL (parte del cambio 3) | −3.557,11 | 23 | 20 |
| E. D + Cambio 2 (stop 0,8 % y objetivo 1,2 %) | −542,29 | 9 | 20 |
| F. E + sin entradas y cierre forzado desde las 14:30 (proxy del cambio 3) | −903,32 | 8 | 0 |

Referencia con el modelo de ejecución actual (print ± 0,05 %): control −2.471,03. Solo con señales sobre mid da −1.848,32 (+$622,71). Solo con el tope de 30 GGAL da −1.449,07 (+$1.021,96).

1. **Señales y niveles sobre el precio medio, con ejecución que cruza el libro.**
   - Mid causal: (máximo + mínimo) / 2 de los prints de los últimos 60 s, sin mirar hacia adelante. Con él se construyen las barras para `priorHigh` y `rollingVwap` y se miden stop y objetivo. Si hay libro en vivo, usar (bid + ask) / 2.
   - Ejecución: compra a ask (mid + spread/2) y venta a bid. Nunca al print.
   - Efecto medido: +$4.219,55 (B → C) y 12 ejecuciones menos [P sobre la captura].
   - Por qué: saca el sesgo de 13 de 14 entradas en el ask y deja de mostrar como ganancia ejecuciones por debajo del mid.
2. **Filtro de borde mínimo mayor que el costo de ida y vuelta.**
   - Bloquear la entrada si `takePct < 2 × (spread% + 2 × fee%)` o si `stopPct < 1,5 × spread%`. Con un spread de 0,40 % eso exige un objetivo de al menos 1,0 % y un stop de al menos 0,6 %.
   - Efecto medido con stop 0,8 % y objetivo 1,2 %: +$3.014,82 (D → E) y 14 ejecuciones menos [P].
   - Con stop 1,0 % y objetivo 1,5 % da −$65,38 con solo 2 ejecuciones, o sea que casi no opera. Los niveles exactos están ajustados a esta sesión [S]. La regla en sí no depende de la sesión.
3. **Límite de exposición agregada de 30 GGAL y cierre forzado antes del final de la rueda.**
   - Exposición: un tope compartido entre estrategias, que reduce la compra de la segunda o la bloquea. Efecto medido: +$2.057,25 (C → D) [P]. La mayor parte viene de operar menos tamaño, no de una mejora por acción [S].
   - Cierre forzado: sin entradas desde las 16:30 y liquidación a bid a las 16:45. **No se puede medir con esta captura**, porque los datos terminan a las 14:55.
   - Proxy con corte a las 14:30: −$361,03 contra E. En esta captura el corte vendió en un bid y perdió el repunte final [P]. Lo recomiendo por riesgo (no quedar con inventario fuera de la rueda ni valuarlo contra un print del lado ask), no por retorno [S].

## 4. Límites del análisis

- Una sola sesión parcial de 2 h 6 min y un solo activo. Ningún cambio de parámetros se puede promover con esto.
- El libro es una sola foto de las 14:55. El 0,40 % durante toda la sesión se infiere del rebote entre prints (mediana 0,402 %), no de un libro histórico [S].
- La clasificación bid/ask de los prints es heurística (±90 s, con mirada hacia adelante) y solo sirve para diagnosticar. Las propuestas usan un mid causal.
- Se supone liquidez completa al primer nivel. El 0,40 % que se supone para cruzar el libro no incluye impacto de mercado [S].

## 5. Datos de mercado para el scanner

El archivo `data/market/2026-12-12/quotes.json` contiene cotizaciones y cinco niveles del libro de GGAL, YPFD, PAMP, BMA, ALUA y TXAR. El scanner usa los prints de GGAL del repo y las cinco capturas `*.intraday.csv` verificando y excluyendo el volumen acumulado final. Los seis símbolos cumplen la profundidad y quedan en «Observar» porque el movimiento mediano a 20 velas no alcanza el 1,00 % exigido. La mesa ordena por `moveVsRequiredPct`, el porcentaje del mínimo cubierto por el movimiento mediano. BMA encabeza la lista con 37,17 % del mínimo. El puntaje es ese porcentaje redondeado y limitado a 100.

El último registro intradiario de GGAL repite el volumen acumulado de la sesión (151.435). Se conserva en el crudo y se excluye al agregar barras.
