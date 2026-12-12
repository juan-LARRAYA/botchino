# Estrategia para el simulador de HackaIOL: costos, evidencia y reglas

Conclusiones de la sesión del sábado 12 de diciembre de 2026, de 13:00 a 16:00, con datos del MCP y de la API de IOL guardados por el monitor de `mercado-hackaiol`. Complementa el estudio de [Monte Carlo y decisiones de cartera](docs/monte-carlo-inversiones.md) con lo que se midió después: las comisiones exactas, la ganancia real frente a la que muestra IOL, las pruebas de hipótesis y un Monte Carlo de estrategias con los costos medidos.

Todo lo que sigue describe el simulador de HackaIOL en una sola sesión. No es una recomendación de inversión para dinero real.

## Conclusión

1. **Cada operación cuesta cerca de 0,7 % del capital:** 0,5 % de comisión, exacta y sin IVA, más medio spread. Comprar y vender cuesta 1,3 % en los CEDEAR, 1,4 % en las acciones locales y 3 % en la opción de GGAL.
2. **Ningún indicador intradiario anticipó el precio.** La memoria del precio, el libro, el flujo comprador y el precio estirado no predicen el minuto ni los 5 minutos siguientes con una ventaja que cubra el costo.
3. **Sin una ventaja, toda regla de salida pierde el costo en promedio.** Un objetivo y un piso cambian la forma del resultado (muchas pérdidas chicas y algunas ganancias), no su promedio.
4. **Operar seguido le transfiere el capital a IOL.** Con una operación por minuto, en una hora el usuario pierde un tercio del capital e IOL cobra un cuarto. En 4 horas, el Monte Carlo da −81 % y 58 % de comisiones.
5. **La ganancia que muestra IOL no es la del usuario.** No resta la comisión de compra ni la de venta, y valúa con un precio que no es el de salida. A las 15:31, IOL mostraba ganancia en 5 de 7 posiciones de la cuenta; vendidas a esa hora, las 7 perdían.

**Regla resultante:** por defecto, no operar. Entrar solo con un motivo que espere más que el costo de ida y vuelta, con instrumentos baratos de operar, pocas veces, y medir siempre el resultado neto contra comprar y mantener.

## Qué se midió

| Hecho | Valor | Fuente |
|---|---|---|
| Comisión | 0,5 % del monto ejecutado, un solo cargo por orden, IVA cero, sin mínimo; una orden cancelada no paga | `get_order_status` de las 9 órdenes del día; estimación de la API |
| Ganancia de IOL | Valuación − cantidad × precio promedio; el promedio es el precio de ejecución sin comisión | `get_portfolio`, coincide en las 7 posiciones |
| Valuación de IOL | Usa un precio distinto del que informa: −0,2 % a +0,3 % en los CEDEAR; la opción, por debajo del libro | `get_portfolio` frente a las puntas del mismo minuto |
| Spread | 27 a 30 pb en CEDEAR, 40 pb en acciones locales, 200 pb en la opción | Cotizaciones guardadas |
| Volatilidad del precio medio | Dos grupos: ~6 pb por minuto (la mayoría de las acciones locales) y 21 a 35 pb (PAMP, YPFD, GGAL, COME y los CEDEAR) | Retornos por minuto, 13:00 a 16:00 |
| Efecto de las consultas | No hay: PAMP tiene 31 pb con 0,7 consultas por minuto al MCP y TECO2, 6 pb con 0,6. En cada instrumento, el desvío no cambia con la frecuencia de consulta | Desvío por ventana de 20 min |
| Rebote entre puntas | La cinta tiene 28 a 38 pb por minuto en todos los instrumentos; en los tranquilos es casi todo rebote | Intradiario |
| Órdenes límite | Con el límite sobre la punta vendedora se paga la punta; con el límite debajo, la orden espera a que la punta baje (EEMC esperó 2 min 12 s); una orden grande se completa en partes | Historial de ejecuciones |
| Venta en el día | Lo comprado en T1 se puede vender en T1 el mismo día (validación aceptada) | `validate_order` |

### Pruebas de hipótesis sin operar

`stack/probar_hipotesis.py`, 26 acciones de BCBA, precio medio por minuto.

| Hipótesis | Resultado | Veredicto |
|---|---|---|
| H1. El precio tiene memoria | Autocorrelación −0,016 a 1 min y 0,007 a 5 min; 50 % de acierto | Rechazada |
| H2. El libro anticipa el precio | Correlación −0,01 a 1 min y −0,03 a 5 min; 49 % de acierto | Rechazada |
| H3. El flujo comprador anticipa el precio | Correlación 0,073 a 5 min; 51,3 % de acierto | Efecto mínimo, lejos del costo |
| H4. Un precio estirado vuelve | Tras z > 2, el precio subió otros 20,6 pb en 15 min; tras z < −2, 57 % de reversión | No confiable |
| H5. El precio llega al equilibrio en minutos | Comprar a la punta y tocar +1,4 %: 0,9 % de los casos en 15 min, 1,0 % en 30 min | Casi nunca |

### Lo que muestra el gráfico de variación de la rueda

- **La curva celeste que salta entre −8 % y +10 % es la opción GFGC5000DI.** Casi no opera (0 operaciones en los últimos 30 min) y tiene 2 % de spread: su variación salta con cada cambio del libro. Su precio informado no es un precio de salida.
- **Las dos curvas fijas abajo, cerca de −4 % y −6 %, son DIAC y EEMC.** El simulador fijó su cierre anterior por encima de la apertura. La variación del día exagera la pérdida de lo comprado hoy.
- **COME subió de +0,3 % a +5,8 % entre las 14:55 y las 15:05** y después cedió hasta +3,6 % a las 16:00. Comprar después del salto perdía.
- **Los tramos rectos son minutos sin datos.** El gateway no cotizó (antes de las 14:02 corría de a ratos; de 14:51 a 14:58 esperaba la autorización del MCP) y Grafana une los puntos.
- **Casi todas las acciones quedan entre −2 % y +3 % en la rueda.** Ese rango apenas duplica el costo de una ida y vuelta.

## Fórmulas

**Puntas.** Con punta compradora $b$, vendedora $a$ y comisión por lado $c = 0{,}005$:

$$
m=\frac{a+b}{2},\qquad s=\frac{a-b}{m}.
$$

**Resultado neto de una ida y vuelta.** Compra en $a_0$ y venta en $b_1$:

$$
r_{\rm neto}=\frac{b_1(1-c)}{a_0(1+c)}-1\;\approx\;\frac{m_1-m_0}{m_0}-k,\qquad k=s+2c.
$$

$k$ es el costo de ida y vuelta: 1,3 % con $s$ = 30 pb y 1,4 % con $s$ = 40 pb.

**Precio de equilibrio.** La punta compradora que deja el resultado en cero:

$$
b^{*}=a_0\,\frac{1+c}{1-c}\approx a_0\,(1+2c).
$$

**Desgaste por operar.** Cada operación cuesta en promedio $k/2$ del capital. Después de $n$ operaciones sin ventaja:

$$
W_n\approx W_0\Bigl(1-\frac{k}{2}\Bigr)^{n},\qquad
C_n\approx c\,W_0\,\frac{1-(1-k/2)^{n}}{k/2}.
$$

$W_n$ es el capital y $C_n$ lo cobrado por IOL.

**Probabilidad de tocar el equilibrio.** Con un precio medio sin tendencia y desvío $\sigma$ por minuto, por el principio de reflexión:

$$
P\Bigl(\max_{t\le T} \tfrac{m_t-m_0}{m_0}\ge k\Bigr)=2\Bigl[1-\Phi\Bigl(\frac{k}{\sigma\sqrt{T}}\Bigr)\Bigr],
\qquad T_{50}=\Bigl(\frac{k}{0{,}674\,\sigma}\Bigr)^{2}.
$$

$T_{50}$ es el horizonte con 50 % de probabilidad de tocarlo. Tocar el equilibrio no es ganar: el precio tiene la misma probabilidad de caer lo mismo.

**Ninguna regla de salida crea ventaja.** Si el precio medio es una martingala, para cualquier momento de salida $\tau$ que solo use información pasada (objetivo, piso, tiempo):

$$
\mathbb{E}\Bigl[\frac{m_\tau-m_0}{m_0}\Bigr]=0\quad\Longrightarrow\quad \mathbb{E}[r_{\rm neto}]=-k.
$$

**Umbral para una señal.** Si una señal estandarizada $z$ tiene coeficiente de información IC (su correlación con el retorno futuro a $h$ minutos), el movimiento esperado y la condición para operar son:

$$
\mathbb{E}[r\mid z]=\mathrm{IC}\cdot\sigma\sqrt{h}\cdot z,\qquad
\mathrm{IC}\cdot\sigma\sqrt{h}\cdot z>k+\text{margen}.
$$

Es el mismo criterio del [estudio de Monte Carlo](docs/monte-carlo-inversiones.md#cómo-se-decide-una-orden): comprar solo si el beneficio esperado supera el costo de entrada.

## Ejemplos con números

**Equilibrio de PAMP.** A las 15:27, punta vendedora 4.442,49 y compradora 4.424,75. El equilibrio es $4.442{,}49 \times 1{,}005/0{,}995 = 4.487{,}14$: la compradora tiene que subir 1,41 %. Con 22 acciones, se pagan 98.223,45 ARS con comisión. Vender a 4.487,14 devuelve 98.223,49: cero.

**Desgaste.** Con $k$ = 1,4 %:

| Operaciones | Capital final | Cobrado por IOL | Medido |
|---|---|---|---|
| 10 | −6,8 % | 4,9 % | Operador simulado en PAMP: −7,27 % y 4,72 %, con −0,67 % de movimiento del precio |
| 60 (una por minuto durante una hora) | −34,4 % | 24,6 % | |
| 240 (una por minuto durante 4 horas) | −81,5 % | 58,2 % | Monte Carlo: −81,4 % y 58,1 % |

**El precio subió y el usuario perdió.** METAD, 100 USD, una operación por minuto durante 9 minutos: el precio medio subió 0,18 %, el spread costó 1,35 % y las comisiones, 4,50 %. Resultado: −5,67 %.

**Lo que muestra IOL y lo real.** MELI, 70 acciones a 21.220,17. A las 15:31, IOL mostraba +10.641 ARS (+0,72 %). Restadas la comisión de compra (7.427,06), la de venta (7.478,25) y la diferencia entre la valuación de IOL y la punta compradora (−403,90), el resultado era −4.667,81 ARS (−0,31 %).

**Comprar después de un salto.** COME a las 15:05, con +5,83 % en el día, y venta a las 16:00, con +3,61 %: el precio cayó 2,1 % y el costo fue 1,4 %. Resultado: cerca de −3,5 %.

**Una señal con el IC medido.** El flujo comprador tiene IC = 0,073. En una acción típica ($\sigma$ = 12,3 pb por minuto), con $z = 2$, el movimiento esperado es 4 pb a 5 min y 14 pb a 60 min. Para superar 140 pb, $z$ debería valer 70 o 20: no ocurre.

**Horizonte para tocar el equilibrio.**

| Instrumento | $\sigma$ por minuto | $P$ en 15 min | $P$ en 60 min | $T_{50}$ |
|---|---|---|---|---|
| Acción típica | 12,3 pb | 0,3 % | 14 % | 285 min |
| PAMP | 32,1 pb | 26 % | 57 % | 42 min |
| TECO2, BMA, IRSA | ~6 pb | — | — | 18 a 25 horas de rueda |

## Monte Carlo de estrategias

`stack/montecarlo_estrategias.py`: 20.000 trayectorias de 240 minutos por modelo; bootstrap estacionario con bloques de 10 minutos en promedio, sobre 2.492 retornos reales por minuto de 26 acciones (curtosis 13,7, incluye el salto de COME), y caminata gaussiana con el mismo desvío. Se quitó la tendencia para medir solo el costo de cada regla. Spread de 40 pb, comisión de 0,5 % por lado y cierre en efectivo al final. Resultados completos en `datos/montecarlo_estrategias.csv`.

**Acción típica, bootstrap:**

| Estrategia | Operaciones | Neto medio | P5 | P95 | Prob. de ganar | Cobrado por IOL |
|---|---|---|---|---|---|---|
| Efectivo | 0 | 0 % | 0 % | 0 % | — | 0 % |
| Una operación por minuto | 240 | −81,4 % | −81,8 % | −80,9 % | 0 % | 58,1 % |
| Ida y vuelta cada 15 min | 30 | −18,9 % | −21,1 % | −16,0 % | 0 % | 13,5 % |
| Ida y vuelta cada 60 min | 8 | −5,4 % | −8,0 % | −1,9 % | 1,5 % | 3,9 % |
| Mantener 4 h | 2 | −1,4 % | −4,1 % | +2,4 % | 18 % | 1,0 % |
| Mantener con objetivo y piso de ±1,4 % | 2 | −1,5 % | −2,2 % | +0,2 % | 22 % | 1,0 % |

**PAMP, bootstrap** (solo 95 retornos en 4 tramos; tomar como orden de magnitud):

| Estrategia | Neto medio | P5 | P95 | Prob. de ganar |
|---|---|---|---|---|
| Ida y vuelta cada 60 min | −5,4 % | −11,4 % | −0,2 % | 4 % |
| Mantener 4 h | −1,3 % | −7,7 % | +4,0 % | 38 % |
| Mantener con objetivo y piso | −1,4 % | −2,3 % | +0,3 % | 34 % |

**Lectura.**

- El costo esperado sigue la fórmula del desgaste, $1-(1-k/2)^n$: 1,4 % con 2 operaciones, 5,4 % con 8 y 19 % con 30. Los dos modelos dan el mismo promedio; el bootstrap tiene colas algo más anchas.
- Más volatilidad (PAMP) aumenta la probabilidad de ganar con «mantener» (38 % contra 18 %), pero también la de perder mucho (P5 de −7,7 %). El promedio no mejora.
- El objetivo y el piso dejan el promedio igual (−1,5 % contra −1,4 %) y concentran el resultado: muchas veces el piso (−2 %) y a veces una ganancia de casi cero, porque el objetivo es el equilibrio.

## Estrategia afinada

1. **Efectivo por defecto.** Sin una ventaja medida, la mejor estrategia esperada es no operar.
2. **Condición de entrada.** Comprar solo si el retorno esperado al horizonte supera $k$ más un margen de error: $\mathbb{E}[r]>k+2\,\mathrm{ee}$. Con lo medido hoy, ninguna señal intradiaria la cumple.
3. **Horizonte de horas o días, no de minutos.** El costo es fijo por operación; el movimiento posible crece con $\sqrt{T}$.
4. **Instrumentos baratos de operar.** CEDEAR ($k$ = 1,3 %) antes que acciones locales (1,4 %). Evitar la opción (3 %) y los libros con pocas unidades.
5. **Tamaño dentro de la mejor punta.** Si la orden supera la cantidad de la mejor punta, recorre el libro y paga más: AGRO y COME tenían 9.700 y 24.600 ARS en la mejor punta vendedora.
6. **Órdenes límite.** Un límite sobre la punta vendedora se ejecuta al precio de la punta. Un límite en la compradora espera a que la vendedora baje: puede ahorrar el spread, no la comisión. Falta medir cuántas veces se ejecuta.
7. **Presupuesto de operaciones.** Fijar cuántas operaciones por día admite la estrategia: cada una resta 0,7 %.
8. **Salida por equilibrio o por motivo.** Vender cuando la punta compradora supera el precio de equilibrio, o cuando deja de valer el motivo de la compra. No por el color que muestra IOL ni por la variación del día.
9. **Medición neta y contra «mantener».** Comparar cada estrategia con comprar y mantener sobre las mismas trayectorias, con resultado neto y comisiones registradas. El tablero «Simulación» y la fila de comisiones del tablero «Portafolio» ya lo hacen.

## Recomendaciones simples: qué comprar o vender

Estas reglas resumen los datos del simulador del 12 de diciembre. No son asesoramiento financiero: quien las escribe no es un asesor matriculado, y en la cuenta real los costos son otros (la comisión depende del tipo de cuenta y se suman derechos de mercado e IVA).

### Antes de comprar

- **Ningún dato indicó qué acción iba a subir.** La recomendación es sobre cómo comprar, no sobre cuál.
- **Para gastar menos al entrar y salir: CEDEAR.** MELI, GOOGL y GLD en pesos; DIAC, EEMC y METAD en dólares. Cuestan 1,3 % ida y vuelta, contra 1,4 % de las acciones locales.
- **Para buscar movimiento: PAMP, YPFD, GGAL y los CEDEAR**, con 21 a 35 pb por minuto. Llegan antes al equilibrio, pero también caen antes lo mismo.
- **Para estar tranquilo: TECO2, BMA, IRSA y la mayoría de las acciones locales**, con unos 6 pb por minuto. Tardan días en cubrir el costo de entrada.
- **Evitar:**
  - comprar después de un salto, como COME a las 15:05;
  - la opción GFGC5000DI, que cuesta 3 % ida y vuelta y casi no opera;
  - órdenes más grandes que la mejor punta.
- **Al comprar, mirar el precio de equilibrio, no el de compra.** Es el precio al que hay que poder vender para no perder: el de compra más 1 %.

### Antes de vender

- **Vender con ganancia solo si la punta compradora supera el equilibrio.** En el tablero, la columna «Suba para equilibrio» es negativa. A las 15:31, ninguna de las 7 posiciones de la cuenta cumplía esa condición.
- **No vender por la variación del día.** DIAC (−4 %) y EEMC (−6 %) marcan pérdida por el cierre anterior que fijó el simulador.
- **No vender y volver a comprar en minutos.** Cada vuelta cuesta 1,3 % a 1,4 %.
- **Lo comprado hoy se puede vender hoy en T1**, pero paga otra comisión de 0,5 %.

### Para el producto

Si la plataforma solo muestra la ganancia bruta, el usuario opera de más, pierde sin notarlo y termina por dejar de operar. Tres datos simples cambiarían eso: la ganancia neta de cada posición, su precio de equilibrio y un contador de comisiones pagadas.

## Órdenes por rango del 12 de diciembre a las 16:15

Pedido: dejar las dos o tres mejores órdenes de compra y venta por rango, con 500.000 ARS o 500 USD cada una según el mercado. El asistente no coloca órdenes: las preparó, las validó con `validate_order` y las corre en papel con `operador_simulado.py`. Las coloca el titular de la cuenta.

**Regla.** Rango de los últimos 60 minutos del precio medio (`stack/rango_ventanas.py`): una compra límite en el piso y una venta límite en el techo, o en el equilibrio más 0,2 % si este es mayor. Se eligen instrumentos con:

- un rango que supere el costo de las dos comisiones con margen;
- el precio actual en el medio del rango, no en el techo;
- una tendencia de la ventana que no baje;
- suficiente cantidad en la mejor punta para la orden.

Quedaron afuera:

- COME, por estar en caída después del salto y tener solo 20.000 ARS en la mejor punta;
- BMA y GLD, por estar en el techo de su rango.

| Orden | Cantidad | Compra límite | Pagado con comisión | Venta límite | Cobrado con comisión | Neto si se ejecutan las dos | Baja hasta el piso | Probabilidad de tocar el piso antes de las 17:00 | Validación |
|---|---|---|---|---|---|---|---|---|---|
| YPFD, pesos | 85 | 5.846,40 | 499.428,72 ARS | 5.945,00 | 502.798,38 ARS | +3.369,66 ARS (+0,67 %) | 1,36 % | 46 % | Aceptada |
| GOOGL, pesos | 61 | 8.064,51 | 494.394,79 ARS | 8.189,70 | 497.073,84 ARS | +2.679,06 ARS (+0,54 %) | 1,23 % | 52 % | Aceptada |
| METAD, dólares | 16 | 29,80 | 479,18 USD | 30,42 | 484,29 USD | +5,10 USD (+1,06 %) | 0,93 % | 68 % | Aceptada |

**Cómo leer la tabla.**

- **La probabilidad de tocar el piso** usa la fórmula de reflexión con el desvío de cada instrumento y 42 minutos de rueda.
- **Después de comprar, el precio tiene que subir otra vez hasta el techo** (1,6 % a 2,1 %). Es poco probable el mismo día.
- **Las órdenes del simulador vencen a las 23:59.** La venta pendiente hay que volver a colocarla en la rueda siguiente.
- **Las ventas no se pueden validar todavía.** Requieren tener la posición.

**Prueba con la sesión.** La misma regla, aplicada desde las 13:00 a todos los instrumentos de BCBA:

| Variante | Instrumentos que operaron | Operaciones | Neto medio | Positivos |
|---|---|---|---|---|
| Ventana de 30 min, con filtro de tendencia | 4 | 8 | −0,30 % | 1 (PAMP, +0,10 %) |
| Ventana de 30 min, sin filtro | 10 | 22 | −0,40 % | 3 |
| Ventana de 60 min, con filtro | 0 | 0 | — | — |
| Ventana de 60 min, sin filtro | 2 | 4 | −0,19 % | 0 |

Con una sola sesión, la regla de rango no mostró ventaja: la mayoría de las compras no llegó al techo y terminó vendida al cierre, con las dos comisiones pagadas. Encaja con lo medido en H1 y H4: el precio no vuelve con regularidad al centro del rango. El operador en papel (estrategias «rango» y «mantener» en el tablero «Simulación») mide el resultado en vivo.

## Límites y próximos pasos

- **Una sola sesión de un simulador.** La volatilidad tiene dos grupos fijados por el simulador, y la muestra de PAMP es corta.
- **Ventanas superpuestas.** Varias pruebas superponen ventanas, lo que exagera su significancia. Los rechazos (H1, H2) no dependen de eso.
- **Compra real de PAMP pendiente.** Falta medir la ejecución contra la punta, si la orden en la compradora se ejecuta sin pagar el spread, si la operación propia aparece en la cinta y si mueve el precio. Script listo: `stack/medir_orden.py`.
- **Próximo:**
  - repetir las pruebas en varias sesiones;
  - probar estrategias de baja rotación con datos diarios (por ejemplo, momentum frente a mantener, como propone el estudio de Monte Carlo);
  - medir la tasa de ejecución de las órdenes límite en la punta compradora.

## Archivos

- [HALLAZGOS.md](HALLAZGOS.md): bitácora de mediciones con horarios.
- [STACK.md](STACK.md): arquitectura, tópicos MQTT y medidas en InfluxDB.
- `stack/probar_hipotesis.py`: pruebas H1 a H5.
- `stack/montecarlo_estrategias.py` y `datos/montecarlo_estrategias.csv`: Monte Carlo de estrategias.
- `operador_simulado.py`: operador en papel con precios en vivo.
- `stack/medir_orden.py`: medición de una ejecución propia.
- `stack/rango_ventanas.py` y `datos/rango_ventanas_30.csv`, `datos/rango_ventanas_60.csv`: rango, tendencia y prueba de la regla por instrumento.
- [Monte Carlo, decisiones de cartera y pruebas en HackaIOL](docs/monte-carlo-inversiones.md): proyección de patrimonio, regla de costos y prueba contra BotChino.
