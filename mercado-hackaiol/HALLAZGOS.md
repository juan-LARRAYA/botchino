# Hallazgos del mercado HackaIOL

Bitácora de lo que se mide en el feed y en el mercado simulado. Cada entrada indica la hora del corte (Argentina) y el dato que la respalda. Los valores sirven como referencia para comparar sesiones y detectar cambios de comportamiento. El histórico numérico de cada corte se guarda en `historico/` (ver al final).

## Sesión del sábado 12 de diciembre de 2026

### Fuente de datos y límites del MCP · 14:10

- **Servidor.** El simulador se consulta en `https://mcp.invertironline.com`, el mismo servidor del conector de IOL. La sesión es de un sábado: toda la actividad proviene del simulador. Primer dato del universo a las 12:49:12; cierre configurado a las 17:00.
- **Autorización.** OAuth 2.1 con registro dinámico de clientes y PKCE (cliente público, sin secreto). El token del gateway queda en `~/.config/hackaiol/oauth` y se reutiliza al reiniciar.
- **Sin consultas agrupadas.** Cada solicitud trae un solo instrumento. El universo de 66 acciones exige 66 solicitudes por cotización completa y otras 66 por intradiario completo.
- **Latencia.** p50 de 1,4 s y p95 de 1,7 a 2,4 s por solicitud, con picos de 3,3 s. Con 6 solicitudes simultáneas, el techo práctico ronda las 3,4 solicitudes por segundo. La primera ronda completa (132 solicitudes) tarda unos 38 s.
- **Consecuencia.** Cotizar las 66 acciones cada 10 s (6,6 solicitudes por segundo) o cada 5 s (13,2) no es viable con este MCP. El gateway usa pedidos escalonados: foco cada 10 s, resto cada 30 s e intradiario cada 60 s solo si hubo operaciones. Las rondas estables usan 33 solicitudes en 8,5 a 10,9 s.
- **Intradiario.** Devuelve la sesión completa en cada consulta; no admite pedir solo lo nuevo. La respuesta crece durante la rueda.

### Formato del intradiario · 14:12

- **Codificación del volumen por mercado.** BCBA entrega volumen incremental por operación (26 de 26 instrumentos). NASDAQ, NYSE y AMEX entregan volumen acumulado de la rueda (40 de 40).
- **Fila de cierre en BCBA.** Las descargas de BCBA terminan con una fila extra cuyo volumen es la suma exacta de todas las anteriores. Casi siempre repite el precio de la operación previa, pero no siempre: en TGNO4, la descarga de las 14:08:15 traía otro precio y la regla original la contó como operación. Ahora la fila se descarta por la suma exacta.
- **Coherencia.** Con la regla corregida, las unidades del intradiario coinciden con las de la cotización en los 66 instrumentos. La diferencia en vivo queda dentro de ±2 % por el desfase entre la cinta (60 s) y la cotización (30 s).
- **Instantes.** Las operaciones traen hora en segundos. Si hay dos en el mismo segundo, InfluxDB las separa por milisegundos.

### Estructura del mercado simulado · 14:13

- **Frecuencia.** Una operación cada 10 s por instrumento (mediana en los cuatro mercados). Entre 250 y 413 operaciones por instrumento hasta las 14:11.
- **Spread.** 40 pb de mediana, entre 38,2 y 41,5 pb en los 66 instrumentos. Es prácticamente fijo y no depende de la liquidez ni del mercado.
- **Libro sintético.** Cinco niveles por lado. Entre los niveles 2 y 3 hay 20 pb de separación, con cantidades que crecen con la profundidad. La mejor punta tiene 502 unidades de mediana.
- **Rebote entre puntas.** El último precio cae en la punta vendedora en el 44 % de los casos y en la compradora en el 36 %. Los retornos de 1 minuto tienen autocorrelación lag-1 de −0,49 (negativa en los 66 instrumentos), igual que los retornos de una operación a la siguiente (−0,50).
- **Lectura.** Con el modelo de Roll, esa autocorrelación y un desvío de 0,29 % por minuto implican un spread de unos 41 pb, igual al observado. Casi toda la variación del último precio es rebote entre compra y venta, no movimiento del precio de referencia.
- **Rango de rueda.** 1,09 % de mediana entre máximo y mínimo del último precio (máximo 1,83 % en NYSE:HD). Ese rango incluye los 0,40 % del rebote.

### Actividad de la rueda · 14:11

| Mercado | Moneda | Acciones | Unidades | Monto |
|---|---|---|---|---|
| BCBA | ARS | 26 | 1.929.598 | 5.214 millones |
| NASDAQ | USD | 17 | 1.211.543 | 414,8 millones |
| NYSE | USD | 22 | 1.575.490 | 289,8 millones |
| AMEX | USD | 1 | 67.952 | 0,35 millones |

- Mayor monto: BMA (710,6 millones de ARS), YPFD, TGSU2, GGAL y BBAR.
- 38 acciones suben y 28 bajan; variación mediana de +0,05 %, entre −1,47 % (HD) y +0,95 % (TECO2).
- Alertas: MSFT tuvo una señal de suba a las 14:07 (+0,64 % a 5 min frente a una mediana de −0,11 % en NASDAQ, z robusto 3,8). En el corte de las 14:10, ninguna de las 64 acciones evaluables tenía señal.

### Qué datos existen y cuáles se infieren · 14:25

| Dato | MCP de IOL | API de IOL (REST y WebSocket) | Cómo se obtiene aquí |
|---|---|---|---|
| Volumen por acción | Sí: unidades y monto acumulados en la cotización; volumen por operación en el intradiario | Sí: `TS` y `TP` acumulados en cada operación del WebSocket | Directo |
| Cantidad de compradores y vendedores | No | No: solo cantidades en cada nivel del libro, sin cantidad de órdenes ni de personas | Se infiere quién inició cada operación con la regla del tick: cantidad y volumen de operaciones compradoras y vendedoras |
| Capitalización de mercado | No | No: el detalle del activo trae lote, monto mínimo y cantidad mínima, pero no acciones en circulación | Requiere una fuente externa de acciones en circulación. En el simulador, además, el precio es simulado, así que la capitalización no tendría un sentido económico |
| Libro de órdenes | Cinco niveles por lado en cada cotización | Cinco niveles por WebSocket, un título por conexión | Directo |
| Portafolio | `get_portfolio` | `/broker/accounts/{country}/positions` | Por MCP, con botón de actualización |

- **Primera medición del flujo por lado.** En GGAL, a las 14:15, el volumen iniciado por vendedores (56.397) superó al de compradores (50.689): 430 operaciones, 218 vendedoras y 211 compradoras.
- **Tenencias.** Los CEDEAR de la cuenta tienen un spread de 27 a 30 pb, menos que los 40 pb de las acciones del universo.
- **API de IOL.** `api.iolinversiones.com` se autentica con usuario y contraseña de IOL y entrega un token que vence a los 20 minutos (se renueva con `refresh_token`). La documentación no publica límites de solicitudes. Las barras históricas son solo diarias.

### Prueba de la API de IOL · 14:31

Hecha con `stack/probar_api_iol.py`.

- **La API REST sirve el mismo mercado simulado que el MCP.** GGAL tiene la misma apertura (4.932,50), el mismo máximo (4.995,84) y el mismo mínimo (4.900,91) en ambas fuentes, con hora del sábado 12. El último precio difiere en ±0,43 % en cinco de seis instrumentos, que es un spread: cada fuente tomó la última operación en una punta distinta y la cotización del MCP tenía hasta 30 s más. MELI coincidió (+0,04 %).
- **Screener.** Una sola solicitud trae 100 acciones del panel general argentino (40 del Merval), con último precio, apertura, cierre anterior, máximo, mínimo, variación, volumen y mejor punta con cantidad. No trae monto negociado ni los cinco niveles del libro. Con el MCP, las 26 acciones argentinas exigen 26 solicitudes.
- **El screener de acciones de EE.UU. falla en el servidor.** Con el tipo `acciones_usa`, tanto el catálogo de paneles como el screener responden HTTP 500, con cualquier nombre de panel. Los ADR (191 filas) y los ETF responden bien, pero no incluyen acciones del universo. El gateway vuelve a buscar paneles cada vez que arranca, así que, si IOL lo corrige, las acciones de EE.UU. pasan al screener sin cambiar código.
- **Cotización individual de la API.** Responde en 0,18 s de mediana (p95 0,21 s), unas 8 veces más rápido que el MCP: 39 acciones de EE.UU. en 1,8 s con 4 solicitudes simultáneas, sin 429. No admite AMEX (HTTP 422). `volume.shares` es el tamaño de la última operación, no el acumulado del día, mientras que `volume.amount` sí es el monto acumulado. `last_updated` es la hora de la última operación y coincide con la del MCP.
- **Unidades del screener.** En BCBA, el volumen del screener es el acumulado de la rueda y coincide exacto con el del MCP (YPFD: 139.845 en ambas fuentes).
- **El WebSocket no transmite el simulador.** Aceptó la autenticación y la suscripción a puntas y operaciones de seis instrumentos, pero no envió ningún dato en 30 s, mientras el simulador registra una operación cada 10 s por instrumento. Todo indica que solo transmite el mercado real, cerrado el sábado. Conviene repetir la prueba un día hábil.

### La cuenta del simulador, aclarada con el MCP · 14:56

Consultado con `get_portfolio` en pesos y en dólar MEP, `get_balance` y `get_activities`.

- **Dos cuentas separadas.** El simulador acreditó 10.000.000 ARS y 10.000 USD a las 12:39. Cada compra descuenta de la cuenta de su moneda: los CEDEAR con sufijo de dólar (DIAC, EEMC, METAD) salen de la cuenta en dólares y el resto de la cuenta en pesos.
- **Disponible y comprometido.** Las compras liquidan en T1 (el 13 de diciembre). Hasta entonces el efectivo usado figura como comprometido: 5.488.722,22 ARS (MELI, GOOGL, GLD y la opción) y 2.497,11 USD (DIAC, EEMC y METAD). Quedan disponibles 4.511.277,78 ARS y 7.502,89 USD.
- **El «disponible» de IOL mezcla monedas.** `available_balance` en la vista en pesos (16.892.378) es el disponible en pesos más el disponible en dólares por el MEP (1.650,18). Lo mismo pasa con el total: 26.517.234 ARS equivalen a 16.069,32 USD MEP. Por eso el tablero muestra cada moneda por separado.
- **La vista exacta de cada posición es la de su moneda.** IOL guarda el precio promedio por moneda: lo comprado en dólares es exacto en la vista USD (`Exact`) y estimado en la vista en pesos (`Estimated`), y al revés.
- **La variación diaria engaña con lo comprado hoy.** DIAC marca −4,37 % porque el simulador fijó el cierre anterior en 24,69 USD y la rueda abrió en 23,63. Contra el precio de compra (23,40), la posición gana. La referencia para una posición es su precio promedio, no la variación del día.
- **La opción GFGC5000DI casi no opera.** El monto del día de esa opción (2.973.295 ARS) coincide casi exacto con las dos compras de la cuenta (2.988.161 ARS): no hubo otras operaciones. La hora de cotización de la posición quedó fija en la última ejecución propia (14:29:21), pero el precio con que IOL la valúa cambió sin operaciones nuevas (231,17 a las 14:54 y 224,117 a las 15:31) y no coincide con esa ejecución (227,57) ni con el libro (ver «Corroboración» más abajo). El libro sí se mueve con el subyacente: la mejor compra pasó de 242,22 a 225,73 entre las 14:51 y las 14:53. Con un spread de unos 200 pb y poca cantidad por nivel, el valor de salida real es el de la columna Compra, y vender 13.000 unidades recorrería varios niveles del libro.
- **La autorización del MCP vence.** La autorización OAuth del gateway, dada a las 14:06, pidió renovarse a las 14:51. Mientras se espera la aprobación en el navegador, el gateway sigue con la API y deja el MCP en espera.

### Comisiones del simulador · 15:05

Medidas de dos formas: con los movimientos de la cuenta (`get_activities` del MCP) y con `POST /broker/orders/estimate` de la API, que estima costos sin crear la orden.

- **0,5 % fijo por operación.** Cada compra de hoy costó exactamente el 0,5 % del monto operado, de 90.794 ARS a 2.882.501 ARS. La estimación de la API da lo mismo en compra y en venta, en T0 y en T1, de 1 a 2.000 unidades, en pesos y en dólares, y en CEDEAR, acciones, opciones, bonos (AL30) y acciones de EE. UU. No suma derechos de mercado ni IVA (los dos en cero), ni tiene un mínimo fijo: comprar 1 MELI cuesta 106,50 ARS.
- **IOL no la incluye en la ganancia.** El precio promedio de cada posición es el precio de ejecución sin la comisión, y la ganancia que informa IOL es valuación menos ese promedio. Ejemplo: MELI marcaba +0,94 % en IOL, pero la compra costó 7.427 ARS y la venta cuesta otro 0,5 %: el resultado neto era −0,06 %.
- **Equilibrio.** Para salir sin pérdida, la punta compradora tiene que llegar al promedio × 1,005 / 0,995, un 1,005 % arriba del precio de compra. Para una compra nueva el costo de ida y vuelta es el spread más las dos comisiones: unos 140 pb en este simulador.
- **La validación del MCP no informa costos.** `validate_order` solo devuelve si la orden es válida. La estimación de la API sí los separa (comisión, cargo de mercado e IVA), pero respondió 422 a una orden a precio de mercado y a una venta de AAPL, que no está en la cuenta: conviene pedirla con precio límite.
- **El simulador no es el tarifario real.** IOL publica comisiones distintas según el tipo de cuenta y el volumen operado, más derechos de mercado e IVA. Lo medido aquí vale para el simulador de HackaIOL.

### Experimento: la acción más volátil y las hipótesis sin operar · 15:20

**Elección.** Desvío del precio medio por minuto en las acciones de BCBA en pesos, de 13:14 a 15:15:

| Instrumento | Desvío por minuto | Rango de la rueda | Comentario |
|---|---|---|---|
| PAMP | 28 a 33 pb (≈ 2,5 % por hora) | 1,9 % | La más volátil de forma sostenida |
| YPFD, GGAL | 26 a 30 pb | 2,0 a 2,7 % | Siguientes |
| COME | 26 pb | 7,3 % | Casi todo el rango es un salto de +0,3 % a +5,8 % entre las 14:55 y las 15:05; después cedió hasta +3,6 % a las 16:00 |
| Resto de las acciones | 6 a 10 pb | 1,1 a 2,4 % | |

La opción GFGC5000DI (220 pb por minuto) quedó afuera por no ser una acción y por su libro de pocas unidades. Las cotizaciones de la API y del MCP dan el mismo desvío (PAMP: 38 y 35 pb), así que mezclar fuentes no infla la medida.

**Orden preparada.** 22 PAMP por unos 98.000 ARS con comisión, en dos órdenes de 11: una a la punta vendedora (4.428,04) y otra a la compradora (4.410,36). `validate_order` aceptó las dos. Las coloca el titular de la cuenta; el gateway registra la ejecución y su comisión con `get_activities`.

**Hipótesis probadas con los datos guardados** (`stack/probar_hipotesis.py`, 26 acciones, de 13:00 a 15:20, sobre el precio medio por minuto):

- **H1, el precio medio no tiene memoria.** Autocorrelación de −0,016 a 1 min (p = 0,56) y de 0,007 a 5 min, con 49,9 % y 50,5 % de acierto de signo: sin tendencia ni reversión. En PAMP, a 5 min da −0,67, pero con 36 ventanas que se superponen: es un indicio de reversión que pide más datos.
- **H2, el desequilibrio del libro no predice.** Correlación de −0,01 a 1 min y de −0,03 a 5 min, con 49 % de acierto. Rechazada.
- **H3, el flujo comprador predice muy poco.** El desequilibrio de volumen de 5 min (regla del tick) tiene correlación de 0,073 con los 5 min siguientes y 51,3 % de acierto. Las ventanas superpuestas exageran su significancia (p = 0,01). Aun si fuera real, el efecto queda muy lejos del costo de operar.
- **H4, el precio estirado no revierte de forma confiable.** Tras z > 2 (39 casos) el precio subió otros 20,6 pb en 15 min y revirtió solo en el 31 %. Tras z < −2 (21 casos) subió 7,7 pb, con 57 % de reversión. El salto de COME pesa en los casos de z > 2.
- **H5, el equilibrio casi nunca se alcanza en minutos.** Al comprar a la punta vendedora, la compradora llegó a +1,4 % en 15 min en el 0,9 % de 1.198 minutos y en 30 min en el 1,0 % de 678. Cayó lo mismo en el 3,8 % y el 6,9 %. En PAMP no llegó nunca y cayó lo mismo en el 33 % y el 50 %.

**Lectura.** El costo de una vuelta completa (140 pb) es 11 veces el desvío por minuto de una acción típica (12 pb) y 5 veces el de PAMP. En este simulador, operar en escala de minutos pierde casi siempre: el usuario paga el spread y las comisiones, e IOL cobra en cada operación. Una estrategia rentable necesita movimientos de horas o saltos como el de COME, y operar poco.

**Pendiente con la compra real:** comisión exacta, precio de ejecución contra la punta, si la orden en la punta compradora se ejecuta sin pagar el spread y cuánto tarda, si la operación propia aparece en la cinta como compradora y si mueve el precio.

### Corroboración de comisiones, ganancias y pérdidas reales · 15:35

Fuentes: `get_order_status` de las 9 órdenes del día (historial de ejecuciones y cargos), `get_portfolio` en pesos y en dólar MEP a las 15:31 y las puntas guardadas del mismo minuto. Las órdenes de PAMP todavía no se habían colocado.

- **Comisión: confirmada.** IOL registra un solo cargo por orden (tipo 1), igual al 0,5 % del monto ejecutado redondeado al centavo, con IVA cero: 7.427,06 ARS sobre 1.485.411,90 (MELI); 14.412,50 sobre 2.882.500,80 (opción, en tres ejecuciones); 4,91 USD sobre 982,80 (DIAC). La orden cancelada de MELI no pagó nada.
- **Precio de ejecución.** Las 8 órdenes fueron límite. Con un límite por encima de la punta vendedora, la orden se ejecuta al precio de la punta, no al límite: MELI con límite 21.237,18 se pagó 21.220,17. Con un límite por debajo, la orden espera y se ejecuta cuando la punta vendedora baja hasta el límite, al precio de esa punta: EEMC esperó 2 min 12 s y se pagó 11,12 con límite 11,13; METAD esperó 13 s. La compra de 12.600 opciones se completó en tres partes en 1 min 48 s, a precios cada vez menores (229,206, 228,634 y 227,57).
- **La ganancia de IOL no descuenta comisiones: confirmado.** En las 7 posiciones, la ganancia que informa IOL es exactamente valuación menos cantidad × precio promedio, y el promedio es el precio de ejecución sin la comisión.
- **La valuación de IOL usa otro precio que el que informa.** En la misma respuesta, valuación / cantidad difiere del precio de la posición entre −0,2 % y +0,3 % en los CEDEAR (GLD: 11.973,91 contra 11.941,63). En la opción, IOL valúa a 224,117 mientras la punta compradora estaba en 228,27.
- **Ganancia real frente a la de IOL** (vender todo a la punta compradora a las 15:31, con la comisión de venta):

| Posición | IOL | Neto real |
|---|---|---|
| MELI | +10.641 ARS (+0,72 %) | −4.668 ARS (−0,31 %) |
| GOOGL | +389 ARS (+0,08 %) | −3.617 ARS (−0,72 %) |
| GLD | +1.165 ARS (+0,23 %) | −6.987 ARS (−1,39 %) |
| GFGC5000DI | −59.774 ARS (−2,01 %) | −35.450 ARS (−1,19 %) |
| DIAC | +7,14 USD (+0,73 %) | −3,14 USD (−0,32 %) |
| EEMC | +1,78 USD (+0,18 %) | −13,44 USD (−1,35 %) |
| METAD | −1,87 USD (−0,37 %) | −7,32 USD (−1,42 %) |

  IOL muestra ganancia en 5 de las 7 posiciones; en la realidad las 7 pierden. En pesos: IOL −47.579, comisiones pagadas 27.307, comisión de venta pendiente 27.327, vender a la compradora en lugar del valor de IOL +51.490 (casi todo por la opción, que IOL valúa por debajo del libro), neto −50.723. En dólares: IOL +7,05, comisiones 12,42 + 12,43, salida −6,10, neto −23,90. La suma cierra exacta en cada posición: ganancia de IOL − comisión de compra − comisión de venta + (compradora × cantidad − valuación) = neto.

- **Operador simulado: 10 operaciones en 9 minutos** (de 15:21:32 a 15:30:32, detenido a pedido):

| Cartera | Como IOL | Neto | Cobrado por IOL | Spread | Movimiento del precio |
|---|---|---|---|---|---|
| PAMP, cada minuto | −2,56 % | −7,27 % | 4,72 % | 1,89 % | −0,67 % |
| PAMP, mantener | −0,95 % | −2,55 % | 0,49 % | 0,20 % | |
| METAD, cada minuto | −1,17 % | −5,67 % | 4,50 % | 1,35 % | +0,18 % |
| METAD, mantener | +0,33 % | −0,87 % | 0,45 % | 0,13 % | |

  En PAMP cada minuto, el movimiento del precio explica el 9 % de la pérdida; el resto es costo de operar: 65 % comisiones y 26 % spread. En METAD el precio subió y el usuario perdió 5,67 % igual. Cada operación costó 0,73 % del capital en PAMP y 0,57 % en METAD, como se había proyectado. Con el operador detenido sin posición, el neto es exacto: resultado de IOL menos comisiones.

### Dos grupos de volatilidad y lectura del gráfico de variación · 16:05

- **El simulador tiene dos grupos de volatilidad.** El precio medio de PAMP, YPFD, GGAL, COME y los seis CEDEAR se mueve de 21 a 35 pb por minuto; el de las otras 22 acciones locales, de 5 a 7 pb. La cinta muestra 28 a 38 pb en todos, porque en los tranquilos casi todo es rebote entre puntas.
- **No hay efecto de las consultas.** Los CEDEAR de la cuenta reciben unas 5 consultas por minuto al MCP y son volátiles, pero PAMP (0,7 por minuto) también lo es y TECO2 (0,6) no. En cada instrumento, el desvío por ventana de 20 min no cambia con la frecuencia de consulta: PAMP tuvo 38,8 pb con 0,15 consultas por minuto y TECO2, 6,1 pb con 1,65.
- **En el gráfico de variación de la rueda,** la curva que salta entre −8 % y +10 % es la opción (0 operaciones en 30 min, 2 % de spread); las curvas fijas cerca de −4 % y −6 % son DIAC y EEMC, por el cierre anterior del simulador; los tramos rectos son minutos sin datos del gateway.
- **Monte Carlo de estrategias** (`stack/montecarlo_estrategias.py`, 20.000 trayectorias de 240 min, bootstrap estacionario de 2.492 retornos reales y caminata gaussiana): una operación por minuto deja −81,4 % y 58,1 % de comisiones; mantener 4 h, −1,4 %; un objetivo y un piso de ±1,4 % no cambian el promedio (−1,5 %). Conclusiones, fórmulas y reglas en [ESTRATEGIA.md](ESTRATEGIA.md).

### Órdenes por rango · 16:15

`stack/rango_ventanas.py` mide el rango de 60 min y la tendencia de cada instrumento de BCBA. Se prepararon tres compras límite en el piso del rango, con venta en el techo:

- YPFD, 85 a 5.846,40;
- GOOGL, 61 a 8.064,51;
- METAD, 16 a 29,80 USD.

`validate_order` aceptó las tres. El asistente no las coloca: corren en papel en `operador_simulado.py --cada 10`. Aplicada desde las 13:00, la regla perdió en promedio: −0,30 % con ventana de 30 min y filtro de tendencia, en 8 operaciones. Detalle en [ESTRATEGIA.md](ESTRATEGIA.md#órdenes-por-rango-del-12-de-diciembre-a-las-1615).

### Operador simulado · 15:21

El asistente no envía órdenes, ni siquiera al simulador. Para medir qué gana IOL y qué le queda al usuario cuando opera seguido, `operador_simulado.py` opera en papel con las cotizaciones en vivo y la comisión medida. Compra a la punta vendedora y vende a la compradora, y compara dos estrategias con el mismo capital: una operación por minuto o comprar y mantener. Corre con PAMP (100.000 ARS) y con METAD (100 USD, el CEDEAR en dólares con más monto operado de la cuenta: 2,24 millones). COST es la acción en dólares con más monto (157,6 millones), pero una acción cuesta unos 1.045 USD.

## Implicancias para decidir

Son mediciones de esta sesión, no recomendaciones. Las órdenes se dan en el simulador y las decide quien opera.

- **Costo de entrar y salir.** Comprar en la punta vendedora y vender en la compradora cuesta unos 40 pb de spread más 100 pb de comisiones (0,5 % en cada lado): unos 140 pb por vuelta completa, mucho más que el desvío típico de varios minutos. Una señal tiene que anticipar un movimiento del precio medio mayor que ese costo para dejar ganancia neta. Las operaciones de pocos minutos casi nunca lo cubren.
- **Precio de referencia.** Las señales se miden sobre el precio medio entre puntas, no sobre el último: el último precio exagera la volatilidad y produce falsas reversiones por el rebote.
- **Órdenes límite.** Como las operaciones alternan entre ambas puntas, una orden límite en la mejor punta puede ejecutarse sin pagar el spread, pero la comisión se paga igual: el costo mínimo de ida y vuelta es 100 pb. Falta medir con qué frecuencia el simulador ejecuta órdenes propias en cada nivel.
- **Pendiente de medir.** Tendencia y reversión del precio medio con la serie de cotizaciones guardada en InfluxDB (una muestra cada 30 s por instrumento, cada 10 s en el foco), y relación entre las alertas y el movimiento posterior.

## Histórico automático

El gateway guarda cada 5 minutos, y una vez más al cierre, una foto del mercado tomada de la última publicación de `dashboard.py`:

- `historico/mercado_<fecha>.csv`: por mercado y moneda, acciones que suben y bajan, variación mediana, máxima y mínima con su símbolo, retorno a 15 min mediano, volatilidad mediana, spread mediano, unidades, monto y señales activas.
- `historico/instrumentos_<fecha>.csv`: por instrumento, precio, variación, retornos a 5 y 15 min, volatilidad, caída desde el máximo, spread, VWAP, monto, unidades, máximo y mínimo.

InfluxDB conserva además todas las cotizaciones, el libro y las operaciones en el volumen de Docker `hackaiol_influxdb`, y `registros/` guarda las respuestas originales del MCP.
