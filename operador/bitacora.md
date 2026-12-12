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

## Caución del sobrante (pedido del usuario, 14:10)
- Tasas colocadoras: ARS 20% TNA a 1, 2 y 3 días (mínimo $100.000); USD 1% TNA (mínimo US$ 100). El plazo mínimo es 1 día: no hay caución por 1 hora.
- Reserva para los 5 bloques que faltan (14:30 a 16:30): $2.500.000 y US$ 2.500. Sobrante caucionable: ≈ $5.500.000 y ≈ US$ 5.500.
- validate_caucion por $5.500.000 a 1 día: válida. place_caucion: **rechazada, MCP en read_only**. No se caucionó nada.
