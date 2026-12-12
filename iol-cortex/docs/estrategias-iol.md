# Estrategias que publica IOL y cómo encajan en Cortex

Investigación del 12/12/2026. IOL no publica reglas de trading intradiario. El MCP aclara que no da recomendaciones. Lo que sí publica son productos, informes de rotación y carteras sugeridas. Con un costo de ida y vuelta de ~0,5% (spread de 0,40% más comisiones), las salidas son tres: alargar el horizonte, operar menos, o cobrar prima o tasa en lugar de pagar spread.

## Herramientas confirmadas

**API** (https://api.iolinversiones.com/llms.txt)
- Órdenes: solo `limit` y `market` (`POST /broker/orders`). `POST /broker/orders/estimate` estima la comisión antes de enviar.
- Datos de mercado: `quote`, `depth`, `bars` (diarias), `options` y `screener`.
- Cauciones: `repos/terms`, `repos/quotes`, `repos/estimate` y `repos`.
- No tiene stop loss ni take profit, y no tiene cotización MEP.

**MCP** (https://mcp.invertironline.com/documentacion-tecnica)
- Stop loss y take profit: `create_stop_loss_or_take_profit`, `get_stop_loss_and_take_profit` y `delete_stop_loss_or_take_profit`.
- Opciones: `get_options_chain`, solo de lectura.
- Caución: `get_caucion_rates`, `validate_caucion` y `place_caucion`.
- Bonos y curvas: `get_yield_curve(s)` y `get_fixed_income_analytics`.
- Eventos corporativos: `get_next_corporate_events`.

## Estrategias

| # | Estrategia | Origen | Regla determinística | Horizonte | ¿Cubre ~0,5%? | Esfuerzo hoy |
|---|---|---|---|---|---|---|
| 1 | Stop loss y take profit | IOL (términos SL, tools MCP) | TP +3%, SL −1,5%, venta límite 0,3% por debajo del disparador, sin reentrada en el día | Días | Sí | Bajo |
| 2 | Caución del efectivo ocioso | IOL (producto) | Si el efectivo sin posición supera X al cierre, caución a 1 día; no si hay una entrada pendiente | Diario | No por operación, pero no paga spread | Bajo (falta confirmar que el simulador acepte repos) |
| 3 | Lanzamiento cubierto GGAL | IOL (opciones, comisión bonificada) | Vender un call 5–10% fuera del dinero, del vencimiento de más de 15 días | ~1 mes | Probablemente sí | Alto (no está documentado operar opciones) |
| 4 | Rotación GGAL ↔ BMA | IOL publica rotaciones cualitativas; el z-score es conocimiento general | z-score de GGAL/BMA: con más de +2 pasar a BMA, con menos de −2 al revés, salir en 0 | Días a semanas | Con umbral alto, sí | Medio |
| 5 | Rotación de bonos por diferencial de TIR | IOL (informe BPY26→BPOC7) | Mismo emisor, TIR(B) − TIR(A) > 150 pb con duration acotada | Meses | Sí | Medio |
| 6 | Arbitraje MEP AL30/GD30 | IOL explica el MEP; la regla es conocimiento general | Diferencia de MEP implícito > 0,8% | Intradiario a 1 día | Dudoso (4 patas y tenencia mínima) | Alto, no recomendado |
| 7 | Ruptura diaria con filtro de costo | Conocimiento general sobre `orders/estimate` de IOL | Cierre > máximo de 20 ruedas, orden límite en la punta, solo si ATR14 > 3 × costo | Días a semanas | Sí | Bajo |
| 8 | Rebalanceo a portafolios sugeridos | IOL (informes mensuales) | Primer día hábil del mes; operar solo si el desvío supera 5 pp | Mensual | Sí | Bajo a medio |

## Fuentes
- Stop loss de IOL: https://iol.invertironline.com/autorespuesta/cm/413/406364
- Opciones de IOL: https://www.invertironline.com/productos/opciones
- Rotación GGAL→BMA: https://www.invertironline.com/posts/reportes/ie-rotacion-ggal-a-bma-31-03-2026
- Rotación BPY26→BPOC7: https://www.invertironline.com/posts/reportes/ie-rotacion-bpy26-a-bpoc7-04-12-2025
- Portafolios sugeridos: https://www.invertironline.com/posts/portafolio-inversiones-mas-estables-argentina-diciembre-01-12-2026

## Lectura para Cortex
Los datos intradiarios del simulador muestran un movimiento mediano de 0,31% a 20 minutos, contra un costo de ~0,50%. Las estrategias de IOL apuntan a horizontes de días o meses, o a cobrar tasa o prima. Las candidatas para sumar primero son la 7, la 1 y la 2, todas de esfuerzo bajo. La 4 se puede probar hoy en intradiario como valor relativo entre GGAL y BMA, porque ya están los datos de ambos.
