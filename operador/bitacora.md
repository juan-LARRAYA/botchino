# Bitácora del operador VCA — BotChino, HackaIOL 12/12/2026

Chequeo inicial (13:41): `get_portfolio` y `get_balance` muestran $10.000.000 ARS y US$ 10.000 en t0, sin posiciones. Coincide con el alta en el simulador; se opera.

Presupuesto por bloque (indicado por el usuario): el primer bloque operado (13:30) usa $1.500.000 y US$ 1.500 por los tres bloques ya pasados desde las 12:00; cada bloque siguiente suma $500.000 y US$ 500. Reemplaza al cálculo `caja / bloques_restantes`; los topes (40% de la caja, 30% por papel, mínimos) se siguen aplicando.

## Bloque 1 — 13:30 (operado 13:42)

Visor: `ventanaRealMin` = 15,1 (todavía no grabó la media hora entera).

### Pesos
- V = $10.000.000, camino(13:42) = $10.000.000 (T0), objetivo $100.000.000.
- Top 5: MELI −1,13% · NVDA −1,12% · MSFT −0,64% · SUPV −0,63% · CEPU −0,59%.
- Elegido: MELI (monto en ventana $160 M, muy por encima de 3× la compra; sin posición previa).
- Orden 24518: compra límite $1.500.000 a 21.138,08 (ask), t1. Quedó "iniciada" sin ejecutar (MELI rebotó); cancelada.
- Reintento único, orden 24520: límite $1.500.000 al nuevo ask 21.237,18. **Terminada**: 70 MELI a 21.220,17 = $1.485.411,90 + $7.427,06 de comisión.

### Dólares
- V = US$ 10.000, camino(13:42) = US$ 10.000 (T0), objetivo US$ 100.000.
- Top 5: DIAC −1,14% · MSFTD −0,96% · KOD −0,85% · BPA7C −0,78% · QQQD −0,62%.
- Elegido: DIAC (monto en ventana US$ 190 mil).
- Primera validación por US$ 1.500 rechazada: el MCP tiene un tope de US$ 1.000 por orden (MCP-LIMIT-EXCEEDED). Se bajó a US$ 1.000; quedan US$ 500 del presupuesto para el próximo bloque.
- Orden 24519: compra límite US$ 1.000 a 23,44, t1. **Terminada**: 42 DIAC a 23,40 = US$ 982,80 + US$ 4,91 de comisión.

## Bloque 2 — 14:00 (operado 14:05)

Nota: el cron quedó con un desfase (la vuelta automática caía a las 14:15); el usuario pidió correr el bloque a las 14:05. Chequeo: cartera = 70 MELI + 42 DIAC, saldos coherentes con la bitácora. Visor con `ventanaRealMin` = 30.

### Pesos
- V ≈ $9.987.000 (caja $8.507.161 + MELI $1.480.020), camino(14:05) ≈ $13.270.000 → por debajo. Objetivo $100.000.000.
- Presupuesto acumulado $2.000.000 − invertido $1.492.839 = $507.161 → compra de $507.000.
- Top 5: GOOGL −1,65% · BABA −1,09% · EEM −1,07% · GLD −1,04% · TSLA −0,93%.
- Elegido: GOOGL (monto en ventana $115 M).
- Orden 24544: límite $507.000 a 8.086,50. **Terminada**: 62 GOOGL a 8.080,15 = $500.969,30 + $2.504,85 de comisión.

### Dólares
- V ≈ US$ 10.006 (caja US$ 9.012 + DIAC ≈ US$ 994), camino(14:05) ≈ US$ 13.270 → por debajo. Objetivo US$ 100.000.
- Presupuesto acumulado US$ 2.000 − invertido US$ 987,71 = US$ 1.012 → US$ 1.000 (tope del MCP por orden).
- Top 5: EEMC −1,25% · AL29C −1,10% · TSLAD −0,98% · BPD7C −0,98% · MELID −0,93%.
- Elegido: EEMC (monto en ventana US$ 216 mil).
- Orden 24545: límite US$ 1.000 a 11,13. A las 14:07 seguía "iniciada" (ask subió a 11,16; nuestro precio quedó como mejor bid).
- Al intentar cancelarla para reintentar: **la conexión del MCP de IOL pasó a modo `read_only`** (get_access_mode: mode y saved_mode = read_only). No se pudo cancelar ni reintentar. La orden 24545 sigue viva hasta las 23:59 y puede ejecutarse sola. No se opera más hasta que el equipo vuelva a habilitar el modo de operación.
- 14:10: get_balance muestra US$ 1.982,34 comprometidos → la orden EEMC 24545 se ejecutó sola (≈ US$ 994,63 con comisión).

- 14:26: el usuario volvió a habilitar la operación; get_access_mode = `automatic` (mode y saved_mode).

## Apalancamiento con opciones (14:27, pedido del usuario: "hacé lo que consideres mejor para salir primero")
- Futuros: no disponibles por el MCP de IOL (solo BCBA/EE.UU.). Caución tomadora: 20,2% TNA, garantías al 65% → ~1,6×, descartada.
- Elegido: call GGAL strike 5.000 vto. 18/12 (GFGC5000DI), delta ≈ 0,49 → ≈ 11× (1% de GGAL ≈ 11% de la opción). Solo compra, se aguanta al cierre. Tope: 30% del valor inicial en pesos ($3 M).
- GGAL a las 14:27: 4.940,51 (+0,16% en el día). La opción no tenía volumen en el día; la cartera la valúa a último precio ("Exact").
- Orden 24622 (prueba): $100.000 límite 235,002 → **terminada**, 400 a 226,985 = $90.794 + $453,97 comisión.
- Orden 24630: $2.900.000 límite 229,317 (ask) → **parcialmente terminada**: 6.900 a 229,206 = $1.581.521 + $7.907,61 comisión. El resto queda puesto a 229,317.
- No se compra a precios más altos para "marcar" la opción: con tan poco volumen, nuestra propia compra mueve el último precio, y eso sería forzar el motor.

- 14:31: la orden 24630 terminó de ejecutarse: en total 13.000 GFGC5000DI, $2.882.500,80 + $14.412,50 de comisión (más la prueba: $2.988.161 en opciones con comisiones). A las 14:30 la cartera las valúa en $3.057.379 (+2,8%).

## Bloque 3 — 14:30 (operado 14:31)

Chequeo: cartera = 70 MELI, 62 GOOGL, 13.000 GFGC5000DI, 42 DIAC, 89 EEMC; ARS comprometido $4.984.474 = VCA $1.996.313 + opciones $2.988.161. Cuadra. Visor con `ventanaRealMin` = 30.

### Pesos
- V ≈ $10.063.000 (caja $5.015.526 + MELI $1.486.062 + GOOGL $504.521 + opciones $3.057.379); camino(14:31) ≈ $17.950.000 → por debajo. Objetivo $100.000.000.
- Presupuesto VCA: $2.500.000 − $1.996.313 = $503.687 → $503.000.
- Top 5: GLD −1,27% · TXAR −1,18% · AGRO −1,00% · MOLI −0,51% · TGSU2 −0,51%.
- Elegido: GLD (monto en ventana $141 M).
- Orden 24655: límite $503.000 a 11.952,15. **Terminada**: 42 GLD a 11.946,17 = $501.739,14 + $2.508,70 de comisión.

### Dólares
- V ≈ US$ 9.998 (caja US$ 8.018 + DIAC/EEMC ≈ US$ 1.980); camino(14:31) ≈ US$ 17.950 → por debajo. Objetivo US$ 100.000.
- Presupuesto: US$ 2.500 − US$ 1.982,34 = US$ 517,66 → US$ 517.
- Top 5: METAD −1,61% · GD35C −1,03% · KOD −0,96% · DIAC −0,89% · CEPUD −0,89%.
- Elegido: METAD (monto en ventana US$ 414 mil).
- Orden 24656: límite US$ 517 a 30,13. **Terminada** a las 14:31:27: 17 METAD a 30,13 = US$ 512,21 + US$ 2,56 de comisión.

## Bloque 4 — 15:00 (15:01)

Chequeo: cartera = 70 MELI, 62 GOOGL, 42 GLD, 13.000 GFGC5000DI, 42 DIAC, 89 EEMC, 17 METAD. ARS comprometido $5.488.722 = VCA $2.500.562 + opciones $2.988.161; USD comprometido US$ 2.497,11. Cuadra.

- Pesos: V ≈ $10,11 M (caja $4.511.278 + posiciones ARS $5.597.183); camino(15:01) ≈ $24,6 M. Presupuesto $3.000.000 − $2.500.562 = $499.438. Top 5: META −1,21% · BHIP −1,11% · IBIT −0,94% · HARG −0,77% · AN29 −0,70%. Elegido META; validate_order $499.000 a 49.193,47: válida.
- Dólares: V ≈ US$ 10.006; camino ≈ US$ 24.600. Presupuesto US$ 3.000 − US$ 2.497,11 = US$ 502,89. Top 5: AMZNC −1,18% · SUPVD −0,91% · GOGLC −0,90% · QQQC −0,78% · EEMC −0,72%. Elegido AMZNC (monto en ventana US$ 25.888 > 3× la compra); validate_order US$ 502 a 1,69: válida.
- **place_order rechazado en ambas: el MCP volvió a modo `read_only`** (mode y saved_mode). No se compró nada en este bloque; el presupuesto pasa al siguiente.
- Opciones GGAL: valuadas en $3.096.496 (+4,1% sobre $2.973.296 de costo sin comisión).

## Bloque 5 — 15:30: no corrió
La vuelta de las 15:31 no se ejecutó a tiempo (la sesión de Claude no corrió el bloque). Su presupuesto se suma al de las 16:00.

## Bloque 6 — 16:00 (operado 16:21, con lo acumulado de 15:00, 15:30 y 16:00)

Modo de acceso: `automatic` otra vez. Cartera y saldos sin cambios desde el bloque 4: cuadra.

### Pesos
- V ≈ $10,17 M (caja $4.511.278 + posiciones ARS $5.662.659); camino(16:21) ≈ $46 M → muy por debajo. Objetivo $100 M (no alcanzado: se sigue comprando).
- Presupuesto $4.000.000 − $2.500.562 = $1.499.438 (≤ 40% de la caja).
- Top 5: COME −0,87% · AL41 −0,77% · SPY −0,77% · ARKK −0,64% · BABA −0,60%.
- Orden 25037: COME, $1.499.000 límite 36,45 → solo entraron 746 acciones ($27.188,54 + $135,95). Libro muy finito (≈ $264 mil visibles); se canceló el resto.
- Orden 25039: SPY (siguiente con volumen: $368 M en la ventana), $1.470.000 límite 20.581,51 → **terminada**: 71 a 20.564,77 = $1.460.098,67 + $7.300,49.
- Opciones GGAL valuadas en $3.162.393 (+6,4%).

### Dólares
- V ≈ US$ 10.026; camino ≈ US$ 46.000. Presupuesto US$ 4.000 − US$ 2.497,11 = US$ 1.502,89 → US$ 1.000 (tope del MCP); quedan US$ 502,89 para las 16:30.
- Top 5: METAD −0,96% · SUPVD −0,91% · CEPUD −0,89% · PAMPD −0,74% · NFLXD −0,73%.
- Orden 25038: METAD (ya en cartera: promedia), US$ 1.000 límite 30,01. Estado a las 16:22: iniciada.

- 16:22:36: METAD 25038 **terminada**: 33 a 30,01 = US$ 990,33 + US$ 4,95.

## Bloque 7 — 16:30, el último del plan (operado 16:31)

- 16:31: el visor no respondía (nada escuchando en :4600). Se relanzó `node visor/server.mjs` con ABRIR=0; recargó los ticks del día desde disco (`ventanaRealMin` 23,9 en ARS y 30,1 en USD).
- Chequeo: cartera y saldos coherentes (ARS comprometido $6.983.446 = VCA $3.995.286 + opciones $2.988.161; USD US$ 3.492,39).
- Pesos: presupuesto $4.500.000 − $3.995.286 = $504.714. Top: SPY −1,19% · MSFT −1,04% · PAMP −0,84%. Orden 25046: SPY $504.000 límite 20.654,07 → **terminada**: 24 a 20.648,58 = $495.565,92 + $2.477,83.
- Dólares: presupuesto US$ 4.500 − US$ 3.492,39 = US$ 1.007,61 → US$ 1.000. Top: QQQC −1,00% · CEPUD −0,89% · BABAD −0,78%. Orden 25047: QQQC US$ 1.000 límite 30,46 → **terminada** 16:32:47: 32 a 30,46 = US$ 974,72 + US$ 4,87.
- Plan VCA completo: $4,5 M y US$ 4.500 invertidos.

## Cierre: invertir toda la caja en mini órdenes (pedido del usuario, 16:33)

El usuario pidió invertir toda la tenencia que queda en caja entre ahora y las 16:40, con mini órdenes de una por minuto en lugar de una orden grande (el control de las 16:46 queda solo para revisar, sin compras). Caja al empezar: $2.518.510 y US$ 5.528,02. Reparto: 6 rondas (16:33–16:39) de ≈ $420.000 y ≈ US$ 921; en cada ronda, el que más cayó en 30 min con libro visible suficiente para la orden y sin pasar el 30% por papel.

- Ronda 1 (16:33): SPY $418.000 límite 20.629,17 → **terminada** 20 a 20.619,34 ($412.386,80 + $2.061,93). QQQC US$ 921 límite 30,52 → **terminada** 30 a 30,48 (US$ 914,40 + US$ 4,57). BYMA, COME (pesos) y NFLXD, AMZND (dólares) se saltearon: el libro visible no alcanzaba para la orden.
- Ronda 2 (16:34): MSFTD US$ 921 límite 15,55 → **terminada** 59 a 15,55 (US$ 917,45 + US$ 4,59). YPFD $420.000 límite 5.875,28 → quedó sin ejecutar.
- **16:34: el usuario frenó todo** ("vamos primeros, no metas más órdenes, no pierdas más comisión"). Se canceló YPFD 25051 sin ejecución (sin comisión) y se cortaron las rondas. No se compra nada más; quedan en caja ≈ $2.104.000 y ≈ US$ 3.690.
- 16:36: a pedido del usuario se borraron todas las tareas programadas (control 16:46 y cierre 17:02). Caja final: $2.104.061,65 y US$ 3.687,01 disponibles; sin órdenes pendientes. Operador detenido.

## Caución del sobrante (pedido del usuario, 14:10)
- Tasas colocadoras: ARS 20% TNA a 1, 2 y 3 días (mínimo $100.000); USD 1% TNA (mínimo US$ 100). El plazo mínimo es 1 día: no hay caución por 1 hora.
- Reserva para los 5 bloques que faltan (14:30 a 16:30): $2.500.000 y US$ 2.500. Sobrante caucionable: ≈ $5.500.000 y ≈ US$ 5.500.
- validate_caucion por $5.500.000 a 1 día: válida. place_caucion: **rechazada, MCP en read_only**. No se caucionó nada.
