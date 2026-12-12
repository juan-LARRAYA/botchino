# Monte Carlo, decisiones de cartera y pruebas en HackaIOL

Investigación y pruebas del 12 de diciembre de 2026. El trabajo cubre la proyección de patrimonio, una regla de compra y venta basada en costos y riesgo de cartera, y su comparación con BotChino en el simulador.

En la prueba de tres bloques, **BotChino perdió ARS 11.015,08 a precios de liquidación y el modelo con filtro de costos se mantuvo en efectivo**. Esa diferencia mide el efecto de abstenerse en la muestra. La validación predictiva requiere más sesiones. El último pedido de compra de la call quedó **en pausa antes de enviar la orden**.

- [Fundamentos de Monte Carlo](#el-circuito-equivalente)
- [Datos y mediciones del simulador](#datos-y-mediciones-del-simulador)
- [Proceso estocástico y regla de compraventa](#proceso-estocástico-y-regla-de-compraventa)
- [Prueba contra BotChino](#prueba-contra-botchino)
- [La call de GGAL y el estado operativo](#la-call-de-ggal-y-el-estado-operativo)

Para **proyectar el patrimonio de una cartera a meses o años y medir la probabilidad de alcanzar una meta**, usaría como primer modelo el **bootstrap estacionario multivariado**. Ya existe en Python como `arch.bootstrap.StationaryBootstrap`. Su ventaja es que aprovecha los movimientos conjuntos observados entre activos y conserva parte de su secuencia temporal. Esta elección supone que los tramos históricos son representativos del horizonte que se quiere simular. Es un punto de partida metodológico, pendiente de comparación con datos de IOL. [Politis y Romano, *The Stationary Bootstrap*](https://www.tandfonline.com/doi/abs/10.1080/01621459.1994.10476870) · [Implementación en `arch`](https://bashtage.github.io/arch/bootstrap/generated/arch.bootstrap.StationaryBootstrap.html)

## ¿Aplica a lo que queremos hacer en IOL?

| Pregunta del usuario | Método que corresponde |
| --- | --- |
| ¿Qué probabilidad tengo de llegar a un monto en una fecha con mi cartera y mis aportes? | **Monte Carlo.** Simula rendimientos conjuntos y estima la distribución de patrimonio. |
| Si cambio los pesos, los aportes o el rebalanceo, ¿cómo cambia el resultado? | **Monte Carlo con escenarios compartidos.** Se pasan las mismas perturbaciones de mercado por ambas estrategias y se comparan sus resultados. |
| ¿Cuánto tendré disponible para retirar el próximo día hábil? | **Conciliación de saldos y liquidaciones.** Para el caso de los ARS 200.000 de las notas, se calculan los importes que estarán liquidados y disponibles en la fecha. Si el plan depende de una venta futura o de una orden pendiente, su precio o ejecución introducen otra incertidumbre. |
| ¿Qué compré hoy o cuánto rindió mi cartera hoy? | **Reconstrucción histórica.** Las operaciones contestan qué se compró. Para el rendimiento se necesitan valoraciones y flujos del período, con los aportes y retiros identificados. |
| ¿Qué activos se comportaron de forma parecida? | **Análisis de señales.** Se alinean los rendimientos y se compara su correlación, eventualmente por ventanas, con la moneda y el período especificados. |

De los casos ya escritos en las notas, la simulación encaja directamente en una **proyección hacia adelante de la cartera**. Una pregunta concreta para probarla sería «Si mantengo mi cartera y aporto este monto por mes, ¿qué probabilidad tengo de alcanzar mi objetivo en 12 meses?». El objetivo debe especificar si se refiere a **patrimonio valuado** o a **efectivo disponible para retirar**. Para el segundo, la salida del simulador tiene que incorporar la venta de posiciones y las reglas de liquidación. [Notas de HackaIOL](hackaiol-notas.md#4-prototipo-propuesto-en-la-conversación) · [MCP de IOL, saldos y herramientas de mercado](https://mcp.invertironline.com/documentacion-tecnica#herramientas-de-solo-lectura)

## El circuito equivalente

Pensá en un osciloscopio multicanal que registró acciones, bonos y dólar a la vez. Cada fila del historial es una muestra simultánea. Para ensayar el circuito, se recortan tramos de esa grabación y se empalman **los mismos tramos en todos los canales**. Si en una semana subió el dólar y cayeron los bonos, la perturbación entra junta al simulador. El circuito es la cartera. Su estado es el patrimonio y sus reglas de actualización incluyen los pesos, el rebalanceo, los flujos y los costos.

```mermaid
flowchart LR
    A[Historial sincronizado de rendimientos] --> B[Remuestreo conjunto por bloques]
    B --> C[Trayectorias de mercado]
    D[Tenencias, flujos, costos y reglas] --> E[Simulación de la cartera]
    C --> E
    E --> F[Patrimonio y riesgo por horizonte]
```

### Cómo se genera cada señal

Sea $R\in\mathbb{R}^{T\times d}$ el historial, con $T$ fechas y $d$ canales. Se sortea una fila inicial uniforme. En los pasos siguientes, con probabilidad $1-1/\ell$ se toma la siguiente fila histórica, con retorno circular al inicio al llegar al final. Con probabilidad $1/\ell$ se sortea una nueva fila uniforme. La longitud de cada bloque es geométrica con media $\ell$. Cada índice selecciona el vector completo de rendimientos. Dentro de los bloques se conserva la secuencia temporal, incluidas rachas de volatilidad que aparezcan en el historial. Los empalmes interrumpen esa dependencia. Con $\ell=1$, el método equivale a un bootstrap de filas independientes. [Construcción y supuestos del método original](https://users.ssc.wisc.edu/~bhansen/718/Politis%20Romano.pdf)

### Cómo responde la cartera

La actualización de patrimonio usa rendimientos simples en una misma moneda y contabiliza los flujos al cierre de cada período.

$$
W_{t+1}=W_t\bigl(1+w_t^\top r_{t+1}\bigr)+A_{t+1}-C_{t+1}.
$$

$W_t$ es el patrimonio, $w_t$ son los pesos al comienzo del período, $r_{t+1}$ es el vector de rendimientos simulados, $A_{t+1}$ son aportes netos de retiros y $C_{t+1}$ son los costos expresados en moneda. Entre rebalanceos, los pesos evolucionan con el valor de cada posición. Si se usa rendimiento total con dividendos reinvertidos, ese supuesto debe coincidir con la política simulada. Si se registran cupones o dividendos como efectivo, hay que contabilizarlos una sola vez.

Con un patrimonio inicial de 100 y un retiro de 10 al terminar el primer período, el orden de los rendimientos cambia el saldo final.

| Secuencia de retornos | Patrimonio final |
| --- | ---: |
| Sube 20 % y después cae 20 % | $(100\cdot1{,}20-10)\cdot0{,}80=88$ |
| Cae 20 % y después sube 20 % | $(100\cdot0{,}80-10)\cdot1{,}20=84$ |

## Contrato del simulador

| Bloque | Entradas | Salidas |
| --- | --- | --- |
| Preparación | Fechas, activos, precios ajustados o precios y eventos para reconstruir retornos, tipo de cambio cuando corresponda y frecuencia de muestreo. | $R$ de tamaño $T\times d$, sincronizada, con los rendimientos en la moneda elegida y un período histórico explícito. |
| Generación de escenarios | $R$, longitud media de bloque $\ell$, horizonte $H$, número de trayectorias $N$ y semilla. | $N$ matrices de rendimientos de $H\times d$. |
| Cálculo de cartera | Escenarios, posiciones y efectivo iniciales, contribuciones o retiros, regla de rebalanceo y costos. | Patrimonio por escenario para las $H+1$ fechas, incluido el inicio. |
| Medición | Patrimonio simulado, meta $M$ y definición de pérdida o umbral. | Percentiles por fecha y al vencimiento, probabilidad de alcanzar la meta, faltante esperado, riesgo de caída durante el camino y métricas de cola. |

- **P5, P50 y P95 del patrimonio.** P5 al mes 12 es el umbral del 5 % inferior de patrimonios simulados para ese mes. Un percentil por fecha resume la distribución de esa fecha. Para revisar la secuencia de un escenario, se consulta su trayectoria completa.
- **Probabilidad de alcanzar la meta.** $\hat p=N^{-1}\sum_{s=1}^N \mathbf{1}\{W_H^{(s)}\ge M\}$. Si 6.800 de 10.000 trayectorias superan o igualan la meta, la estimación bajo ese modelo es 68 %.
- **Faltante esperado.** $N^{-1}\sum_{s=1}^N(M-W_H^{(s)})_+$. Mide cuánto falta en promedio incluyendo los casos que llegan a la meta, que aportan cero.
- **Drawdown y eventos intermedios.** La caída máxima desde un pico mide el riesgo a lo largo del recorrido. Para medir la caída atribuible a la inversión, se calcula sobre una serie ajustada por aportes y retiros. Para una obligación de caja, interesa directamente la probabilidad de cruzar el umbral de efectivo disponible en la fecha requerida.
- **CVaR al 95 %.** Promedio de la peor cola del 5 % de una variable de pérdida definida. Por ejemplo, puede medirse sobre la pérdida de la cartera o sobre el faltante respecto de la meta. La definición de pérdida determina qué está midiendo la cifra. [Rockafellar y Uryasev](https://sites.math.washington.edu/~rtr/papers/rtr179-CVaR1.pdf)

### Implementación existente en Python

`StationaryBootstrap(ell, R, seed=42).bootstrap(N)` genera $N$ remuestras, cada una del mismo largo que el historial. Si hay 120 meses de datos y se proyectan 12, se usan las primeras 12 filas de cada remuestra. La función iteradora devuelve los argumentos posicionales y los nombrados en dos colecciones separadas. Para $H>T$, la llamada directa requiere un generador que prolongue cada trayectoria siguiendo la misma regla de transición. Un horizonte largo con poco historial también aumenta la sensibilidad al período usado. [API de `bootstrap()`](https://bashtage.github.io/arch/bootstrap/generated/generated/arch.bootstrap.StationaryBootstrap.bootstrap.html) · [Código de `arch`](https://github.com/bashtage/arch/blob/main/arch/bootstrap/base.py)

Ejemplo autocontenido con un historial ficticio de dos activos, rebalanceo mensual a 60/40 y costos fijados en cero. Sirve para ver cómo se conectan las entradas y salidas. Los parámetros del ejemplo son ilustrativos.

```python
import numpy as np
from arch.bootstrap import StationaryBootstrap

rng = np.random.default_rng(123)
history = rng.multivariate_normal(
    mean=[0.005, 0.003],
    cov=[[0.0016, 0.00024], [0.00024, 0.0004]],
    size=120,
)
horizon = 12
n_paths = 10_000
weights = np.array([0.6, 0.4])
initial_wealth, monthly_contribution, goal = 10_000, 200, 13_500

bootstrap = StationaryBootstrap(3, history, seed=42)
wealth = np.empty((n_paths, horizon + 1))
wealth[:, 0] = initial_wealth

for scenario, (positional_data, _) in enumerate(bootstrap.bootstrap(n_paths)):
    portfolio_returns = positional_data[0][:horizon] @ weights
    for month, period_return in enumerate(portfolio_returns):
        wealth[scenario, month + 1] = (
            wealth[scenario, month] * (1 + period_return) + monthly_contribution
        )

terminal_wealth = wealth[:, -1]
print("P5, P50, P95:", np.percentile(terminal_wealth, [5, 50, 95]))
print("Probabilidad de la meta:", np.mean(terminal_wealth >= goal))
print("Faltante esperado:", np.maximum(goal - terminal_wealth, 0).mean())
```

Para ver un ejemplo de aplicación ya armado, `portfolio-lab` incluye un notebook con fondos, aportes mensuales, bootstrap de bloques fijos y bandas de percentiles. Su configuración corresponde a aportes sin rebalanceo. [Código y notebook de `portfolio-lab`](https://github.com/idontknowmoney/portfolio-lab)

## Qué algoritmo elegir según el problema

| Objetivo | Algoritmo | Entradas y salidas distintivas |
| --- | --- | --- |
| Punto de comparación sencillo | Monte Carlo **gaussiano multivariado** | Media, covarianza y horizonte. Genera shocks conjuntos con la distribución ajustada. La versión i.i.d. reproduce la covarianza contemporánea del modelo y usa innovaciones independientes entre períodos. |
| Proyectar una cartera usando la dinámica observada | **Bootstrap estacionario multivariado** o bootstrap de **bloques fijos** | Historial sincronizado y longitud de bloque. El estacionario usa longitudes geométricas y el de bloques fijos usa una longitud constante. Ambos entregan trayectorias de mercado para alimentar las mismas reglas de cartera. [Politis y Romano](https://www.tandfonline.com/doi/abs/10.1080/01621459.1994.10476870) |
| Riesgo de corto plazo condicionado a la volatilidad actual | **Filtered Historical Simulation** con GARCH | Historial, parámetros de volatilidad, estado actual y residuos históricos estandarizados. Se remuestrean shocks y se escalan recursivamente por la volatilidad simulada. Para una cartera se remuestrean juntos los residuos de cada fecha. `arch` ofrece el bloque univariado con `forecast(method="bootstrap")`. La simulación conjunta requiere coordinar el muestreo. Si interesa modelar correlaciones variables explícitamente, un candidato es DCC-GARCH. [FHS de Barone-Adesi y colegas](https://doi.org/10.1111/1468-036X.00175) · [Pronósticos en `arch`](https://bashtage.github.io/arch/univariate/forecasting.html) · [DCC de Engle](https://pages.stern.nyu.edu/~rengle/dccfinal.pdf) |
| Proyecciones largas sensibles al retorno esperado | **Simulación predictiva que integra incertidumbre de parámetros** | Historial, modelo predictivo y distribución de parámetros estimados. Una implementación bayesiana puede sortear parámetros por trayectoria y luego sortear shocks condicionales. Entrega patrimonios que incorporan incertidumbre sobre los parámetros además de la variabilidad de los retornos. [Pástor y Stambaugh](https://www.nber.org/papers/w14757) |
| Reducir el error numérico de una integración bajo un modelo dado | **Quasi-Monte Carlo con Sobol aleatorizado** | Dimensión, transformación de uniformes al modelo y tamaño $2^m$. Devuelve puntos de baja discrepancia para evaluar el mismo modelo. La mejora depende del integrando. En Python se implementa con `scipy.stats.qmc.Sobol(..., scramble=True).random_base2(m)`. [Documentación de SciPy](https://docs.scipy.org/doc/scipy/reference/generated/scipy.stats.qmc.Sobol.html) |
| Elegir pesos que minimizan pérdidas de cola en un período | **Optimización de CVaR de Rockafellar y Uryasev** | Matriz de rendimientos por escenario, nivel de cola y restricciones de pesos o retorno. Devuelve pesos óptimos para el objetivo. Disponible en `skfolio` como `MeanRisk(risk_measure=RiskMeasure.CVAR)` y los pesos se leen en `weights_`. [Artículo original](https://sites.math.washington.edu/~rtr/papers/rtr179-CVaR1.pdf) · [Implementación en `skfolio`](https://skfolio.org/generated/skfolio.optimization.MeanRisk.html) |

Para una cartera estática, se define la pérdida $L_s(w)=-w^\top r_s$ en el escenario $s$. La formulación empírica minimiza sobre los pesos factibles $w$ y el umbral auxiliar $\eta$.

$$
\eta+\frac{1}{N(1-\alpha)}\sum_{s=1}^N\bigl(L_s(w)-\eta\bigr)_+.
$$

Por ejemplo, con $\alpha=0{,}95$, la optimización minimiza la cola de pérdidas al 95 %. Si la política toma decisiones en varias fechas o el objetivo es llegar a una meta con flujos, se evalúa cada política sobre trayectorias completas. [Formulación por escenarios de Rockafellar y Uryasev](https://sites.math.washington.edu/~rtr/papers/rtr179-CVaR1.pdf)

## Cómo saber si el modelo sirve para IOL

1. **Verificar insumos.** La documentación del MCP ofrece `get_portfolio` para posiciones, `get_balance` para efectivo por moneda y plazo, `get_activities` para movimientos y operaciones, y `get_price_history` para barras OHLCV. Para renta fija también documenta flujos y analítica. Hay que verificar la cobertura temporal, los ajustes por eventos y el tratamiento de cupones, además de elegir moneda de medición y fuente de conversión. Los aportes futuros, la meta y el horizonte se definen para la simulación. [Documentación técnica de IOL](https://mcp.invertironline.com/documentacion-tecnica#herramientas-de-solo-lectura)
2. **Elegir frecuencia, ventana y longitud de bloque.** El horizonte y la frecuencia de decisiones determinan si conviene trabajar con ruedas o meses. `optimal_block_length` estima una longitud por serie. Para un muestreo multivariado se elige una longitud común y se comprueba cómo cambian las salidas con varias longitudes plausibles. La autocorrelación de los retornos y de su magnitud sirve como diagnóstico de la memoria que interesa conservar. [Estimador de longitud de bloque en `arch`](https://arch.readthedocs.io/en/stable/bootstrap/generated/arch.bootstrap.optimal_block_length.html)
3. **Comparar pronósticos en orden temporal.** En cada fecha de corte se ajustan los modelos con información que ya existía y se simula el mismo horizonte. Se compara el bootstrap con el gaussiano multivariado usando **CRPS** para el patrimonio final y calibración de cuantiles como P5. Al interpretar la calibración hay que considerar cuántas ventanas hay y cuánto se superponen. Para comparar dos políticas de inversión, se usan las mismas trayectorias en ambas. [Gneiting y Raftery, reglas de puntuación propias](https://sites.stat.washington.edu/raftery/Research/PDF/Gneiting2007jasa.pdf)
4. **Medir sensibilidad al historial y al modelo.** El bootstrap solo toma perturbaciones individuales del historial y puede combinarlas en nuevas secuencias. La selección de períodos importa cuando hay cambios persistentes de régimen. Conviene comparar ventanas y probar escenarios de estrés explícitos, como una devaluación o una caída conjunta, como pruebas de sensibilidad. [Supuestos del bootstrap estacionario](https://users.ssc.wisc.edu/~bhansen/718/Politis%20Romano.pdf) · [Pritsker, límites de la simulación histórica](https://www.sciencedirect.com/science/article/pii/S037842660500083X)

Con trayectorias independientes, el error estándar de Monte Carlo para la probabilidad estimada es aproximadamente $\sqrt{\hat p(1-\hat p)/N}$. Aumentar $N$ reduce ese error de muestreo condicional al modelo. La incertidumbre sobre el mercado se evalúa cambiando los datos, los supuestos o el modelo y observando cuánto varía la salida.

**Estado para IOL.** La documentación pública permite identificar de dónde salen las posiciones, el efectivo y las barras históricas. El cálculo del ejemplo se comprobó con datos ficticios y un remuestreador de referencia. Quedan pendientes la ejecución con `arch` en este entorno, la verificación de retornos ajustados para los instrumentos elegidos y la calibración fuera de muestra. Para decidir si este modelo aplica a una idea concreta, la primera definición es la **variable de salida** que se quiere estimar, junto con su **fecha y moneda**.

## Datos y mediciones del simulador

El monitor de `mercado-hackaiol` recoge cotizaciones e intradiario del MCP, publica por MQTT, guarda series en InfluxDB y las muestra en Grafana. El universo verificado en la sesión del sábado incluía 66 acciones entre BCBA, NASDAQ, NYSE y AMEX. El tablero de decisión ya reúne precio medio, spread, profundidad, volumen, retornos e indicadores de desequilibrio. El gateway distribuye las consultas entre instrumentos en foco y el resto, porque el MCP devuelve un símbolo por solicitud. [Arquitectura del monitor](../STACK.md) · [Hallazgos y latencia](../HALLAZGOS.md)

El MCP se usó para identificar los seis CEDEAR de la cartera y descargar datos de mercado para esas especies.

| Datos | Volumen o cobertura | Uso |
| --- | --- | --- |
| [Cotizaciones](datos-iol.md#cotizaciones) | 24 capturas T+1, cuatro por especie, entre las 14:49 y 14:51 de Buenos Aires | Puntas, profundidad, precio medio, costo de cruzar el libro |
| [Intradiario](datos-iol.md#intradiario) | 2.057 operaciones de la sesión simulada | Retornos de operaciones, actividad y volumen por ventana |
| [OHLCV diario](datos-iol.md#ohlcv-diario) | 2.713 barras, 2.146 con OHLC consistente y volumen positivo | Retornos diarios, beta y covarianza exploratorias |
| [QQQ en BCBA](datos-iol.md#benchmark-qqq) | 474 barras en ARS, 469 que pasan ambos controles | Referencia provisional para el ejercicio de beta |
| [Respuestas originales](datos-iol.md#respuestas-originales) | 36 respuestas del primer lote con hora de solicitud y recepción | Trazabilidad de las consultas de mercado |

Las seis especies son DIAC, EEMC, GLD, GOOGL, MELI y METAD. En el intradiario de esos CEDEAR se eliminó del CSV una fila final por especie cuyo volumen coincidía con la suma de las operaciones y con el total publicado en la cotización inicial. El original conserva esas filas. En OHLCV se marcaron **490 barras inconsistentes y 370 con volumen cero**, con superposición entre grupos. Al filtrar se preservan los huecos de calendario para evitar tratar un retorno de varios días como un retorno de una rueda. Los ajustes por eventos corporativos siguen pendientes. [Diccionario, controles y cobertura por símbolo](datos-iol.md)

### Qué cambia cuando se usa un precio ejecutable

Si $b$ es la punta compradora y $a$ la vendedora, el precio medio es $m=(a+b)/2$ y el spread relativo es $(a-b)/m$. En las 66 acciones, la bitácora encontró un spread mediano de **40 puntos básicos (pb)** y una autocorrelación de primer orden de aproximadamente **−0,49** en retornos de último precio de un minuto. La alternancia entre puntas es compatible con el rebote que describe Roll. La serie de precios medios permite examinar cuánto del movimiento llega al precio de referencia. [Mediciones del libro](../HALLAZGOS.md#estructura-del-mercado-simulado--1413) · [Roll, 1984](https://onlinelibrary.wiley.com/doi/abs/10.1111/j.1540-6261.1984.tb03897.x)

En siete cortes archivados entre las 13:14 y las 14:22 se emparejaron **396** observaciones con salida en el corte siguiente, unos 10 a 14 minutos después. El movimiento absoluto mediano del precio medio fue **13,4 pb**. Solo **15 de 396** cruces ask→bid fueron positivos antes de comisiones y el retorno medio fue **−40,6 pb**. Las reglas simples de continuación, reversión y desequilibrio comprador dieron retorno medio negativo antes de comisiones. Los seis intervalos se comparten entre activos y pertenecen a una única sesión.

En las cuatro capturas de GOOGL, el medio subió **14,1 pb** en unos 106 segundos. Una compra a **ARS 8.137,81** seguida de una salida a **ARS 8.124,84** habría perdido **15,9 pb** antes de comisiones. Con comisión proporcional $c$ por lado, el rendimiento neto y la punta compradora de equilibrio se calculan así:

$$
r_{\rm neto}=\frac{b_{\rm salida}(1-c)}{a_{\rm entrada}(1+c)}-1,
\qquad
b_{\rm equilibrio}=a_{\rm entrada}\frac{1+c}{1-c}.
$$

Con la comisión de **0,5 % por operación** medida en el proyecto, una operación de ida y vuelta sobre un libro de ~40 pb cuesta aproximadamente **140 pb** entre comisiones y spread, antes de cualquier costo adicional por profundidad o demora. Para tamaños que exceden la mejor punta, se usa el precio por nivel y se registra qué volumen pudo modelarse. [Comisión y operador de papel del proyecto](../operador_simulado.py) · [Bitácora de costos](../HALLAZGOS.md#implicancias-para-decidir)

## Proceso estocástico y regla de compraventa

### Qué entra desde el mercado y desde la cartera

Para un mercado $m$, una forma de construir la referencia pedida es elegir las diez empresas con mayor capitalización conocida al comienzo del período y promediar sus retornos en una moneda común.

$$
B_{m,t+1}=\frac{1}{10}\sum_{j\in\mathrm{Top10}_{m,t}}r_{j,t+1}.
$$

El universo y la capitalización deben estar fechados. Usar la lista de hoy en todo el pasado cambia qué empresas habría podido elegir el algoritmo. En un CEDEAR se distingue la plaza de ejecución del mercado de su subyacente. Un índice accionario local puede servir para el componente argentino de GGAL. Para un subyacente estadounidense se puede incorporar un benchmark de EE. UU. y un factor cambiario. El MCP usado en la sesión consulta por símbolo y carece de un ranking de capitalizaciones por mercado. El método por capitalización requiere una fuente de precios y acciones en circulación o una serie de índice ya construida. [Cobertura del MCP en el proyecto](../HALLAZGOS.md#qué-datos-existen-y-cuáles-se-infieren--1425) · [Ejemplo metodológico de S&P](https://www.spglobal.com/spdji/en/documents/methodologies/methodology-sp-us-indices.pdf)

Un modelo discreto de retornos es:

$$
r_{i,t+1}=\alpha_i+\beta_i^\top B_{t+1}+\gamma_i^\top z_{i,t}+\varepsilon_{i,t+1}.
$$

- $B$ es el vector de retornos de referencia y $\beta_i$ mide la sensibilidad del activo a cada componente.
- $z_{i,t}$ contiene señales observables al decidir, como retorno relativo, volumen, desequilibrio de puntas y antigüedad de la cotización. Para las cantidades $Q_b$ y $Q_a$ de la mejor punta, el desequilibrio es $(Q_b-Q_a)/(Q_b+Q_a)$.
- $\varepsilon$ recoge el movimiento sin explicar. Una simulación puede remuestrear conjuntamente las innovaciones de factores y activos, preservando dependencias. El modelo devuelve una distribución de retornos al horizonte elegido, de la cual se estiman $\widehat\mu$ y $\widehat\Sigma$. [Referencia para el desequilibrio del libro](https://arxiv.org/abs/1512.03492)

El peso actual es $w_i=V_i/V$, con $V_i$ la valuación de la posición y $V$ el patrimonio total en la misma moneda. La contribución de un activo a un escenario de retorno es $w_i r_i$. La varianza de la cartera es $w^\top\widehat\Sigma w$ y el aporte de una posición a esa varianza es $w_i(\widehat\Sigma w)_i$. Una cuenta con opciones requiere revaluarlas en los escenarios o aproximar sus cambios con las sensibilidades apropiadas. La conversión de posiciones en USD requiere una referencia de tipo de cambio compatible con la especie y el horizonte.

### Ejemplo con GOOGL y MELI

Como referencia provisional se usó **QQQ en ARS**, que sigue al Nasdaq-100. Se tomaron 120 retornos diarios alineados entre el 11 de junio y el 11 de diciembre de 2026 de la serie de QQQ y el bloque de GOOGL, MELI y GLD en ARS, con ambas barras de cada retorno dentro de los controles de calidad. [Datos usados](datos-iol.md#benchmark-qqq) · [Referencia de QQQ](https://www.invesco.com/qqq-etf/en/about.html)

| Activo | Peso sobre el total al consultar | Beta diaria frente a QQQ | Efecto asociado a QQQ −1 % sobre el valor total |
| --- | ---: | ---: | ---: |
| GOOGL | 1,89 % | 0,78 | −1,47 pb |
| MELI | 5,65 % | 0,45 | −2,53 pb |

MELI pesaba aproximadamente tres veces más que GOOGL. En la estimación de varianza restringida al bloque GOOGL, MELI y GLD, MELI explicó **80,4 %** de la varianza de ese bloque con los pesos observados. La cuenta completa también incluía posiciones en USD, efectivo y una call sobre GGAL. Los resultados del bloque y la beta frente a QQQ son cálculos descriptivos. Una predicción a minutos requiere estimar y probar el modelo con datos a esa frecuencia.

### Cómo se decide una orden

Al financiar la operación con efectivo estable en ARS al horizonte evaluado, el beneficio marginal esperado ajustado por riesgo se aproxima por:

$$
g_i=\widehat\mu_i-\widehat\mu_{\rm efectivo}-\lambda(\widehat\Sigma w)_i.
$$

La regla compra si $g_i>c_i^{\rm compra}$, vende si $g_i<-c_i^{\rm venta}$ y mantiene si queda entre ambos umbrales. Cada costo por lado incluye la distancia desde el precio medio hasta la punta, comisiones y deslizamiento adicional. La penalización usa la covarianza con la **cartera actual**, así que un activo con buen pronóstico puede quedar fuera si concentra una exposición que ya se tiene.

Si $x$ es el cambio de peso financiado desde efectivo, el cálculo univariado que incorpora tamaño es:

$$
\max_x\ \left[xg_i-\frac{\lambda}{2}\widehat\Sigma_{ii}x^2
-c_i^{\rm compra}(x)_+-c_i^{\rm venta}(-x)_+\right].
$$

El importe resultante se acota por presupuesto, tamaño de posición y profundidad ejecutable. Para operaciones simultáneas se usa la covarianza completa sobre el vector de cambios de peso. Si la estrategia exige liquidar al final del horizonte, se estima también el costo de esa salida. [Optimización con retorno, riesgo y costos](https://web.stanford.edu/~boyd/papers/cvx_portfolio.html)

Ejemplo ilustrativo con GOOGL. En la última captura, el medio spread era **15 pb**. Si el retorno esperado sobre efectivo fuera **45 pb** y la penalización fuera **20 pb**, $g_i$ sería **25 pb**. La compra requeriría menos de **10 pb** adicionales entre comisión y deslizamiento. Los 45 y 20 pb son supuestos de ejemplo. Con la comisión de 50 pb por lado observada en el simulador, ese pronóstico quedaría por debajo del umbral de entrada.

Para el horizonte intradiario, la primera implementación evaluada fue una regresión ridge sobre retorno relativo, desequilibrio y volumen. Una alternativa para operaciones ya decididas es modelar la probabilidad de ejecución de una orden límite y comparar el precio esperado al esperar, incluida la salida del plan si la orden queda pendiente. Para estudiar mercado real con datos diarios, otra hipótesis es momentum con baja rotación frente a comprar y mantener, con costos, retornos ajustados y una prueba temporal. La evidencia publicada sobre momentum proviene de otros universos y hay resultados discrepantes. [Ridge](https://scikit-learn.org/stable/modules/generated/sklearn.linear_model.Ridge.html) · [Costos y decisiones de ejecución](https://www.nber.org/papers/w15205) · [Moskowitz, Ooi y Pedersen](https://fairmodel.econ.yale.edu/ec439/jpde.pdf) · [Huang y coautores](https://ideas.repec.org/a/eee/jfinec/v135y2020i3p774-794.html)

## Prueba contra BotChino

### Reglas comparadas

La propuesta de BotChino selecciona, cada 30 minutos y por moneda, el instrumento con mayor caída de la ventana que cumpla condiciones de volumen, spread y concentración. Compra en el ask mediante una orden límite y mantiene lo adquirido. El tamaño parte del efectivo disponible dividido por los bloques restantes. Se multiplica por 1,5 si la cuenta quedó por debajo de la trayectoria objetivo y por 0,5 si quedó por encima o en el objetivo. Una caída de 2 % o más agrega otro factor de 1,5. El tope por tramo es 40 % de la caja disponible y el tope por instrumento es 30 % del capital inicial. Los mínimos del texto eran ARS 100.000 y USD 100.

La trayectoria propuesta va de $V_0$ a una meta $O$ entre $T_0$ y $T_F$:

$$
V_{\rm objetivo}(t)=V_0\left(\frac{O}{V_0}\right)^{(t-T_0)/(T_F-T_0)}.
$$

Pasar de ARS 10 millones a ARS 100 millones exige **900 % de retorno** sobre el patrimonio, salvo aportes adicionales. Con inicio a las 12:00 y final a las 16:55, la trayectoria ya exigía **ARS 26,1 millones a las 14:02**. Cambiar efectivo por una posición al ask reduce al momento el valor medido sobre el precio medio por el medio spread y la comisión. La trayectoria cuantifica el atraso. Para justificar aumentar posiciones se necesita una estimación que relacione la caída con el retorno futuro después de costos. [Análisis del value averaging con flujos](https://openaccess.city.ac.uk/id/eprint/6298/)

### Reproducción en papel del 12 de diciembre

Se usaron **26 acciones de BCBA** en ARS, con entradas posibles a las 14:02, 14:33 y 15:02, y una liquidación común a las 15:22. Ambas variantes partieron de ARS 10 millones en efectivo, con un presupuesto habilitado de ARS 1,5 millones en el primer bloque y ARS 500.000 adicionales en cada bloque posterior. Ese fue el supuesto elegido para interpretar el presupuesto escalonado del texto. Se simuló compra hasta la cantidad visible en la mejor punta vendedora. La valuación final recorrió las puntas compradoras visibles y aplicó **0,5 % por lado**. La última liquidación solo fue una marca para comparar las dos carteras en la misma unidad. [Registros del MCP](../HALLAZGOS.md#histórico-automático) · [Fuente de la comisión de simulación](../operador_simulado.py)

| Bloque | BotChino | Regla de retorno, riesgo y costos |
| --- | --- | --- |
| 14:02 | TGNO4, caída previa de 0,80 %. Compra teórica de ARS 371.229,68 antes de comisión | Espera por falta de ventanas cerradas para estimar el retorno |
| 14:33 | ALUA, caída previa de 0,92 %. Compra teórica de ARS 477.932,72 antes de comisión | Mejor pronóstico de 12,4 pb frente a ~70 pb de entrada. Mantiene |
| 15:02 | BHIP, caída previa de 0,72 %. Compra teórica de ARS 125.101,74 antes de comisión | Mejor pronóstico de 24,4 pb frente a ~70 pb de entrada. Mantiene |
| **Patrimonio neto a las 15:22** | **ARS 9.988.984,92** | **ARS 10.000.000,00** |
| **Resultado neto** | **−ARS 11.015,08 (−0,110 %)** | **ARS 0,00** |

Las comisiones modeladas de BotChino, contando la liquidación hipotética, sumaron **ARS 9.736,25**. Con comisión cero y los mismos criterios de ejecución, el resultado de BotChino fue **−ARS 1.291,24**. Con la caja completa disponible desde el primer bloque y la comisión de 0,5 % por lado, fue **−ARS 23.939,11**. Cambiar el presupuesto o la comisión puede cambiar la cantidad comprada.

En ALUA, el ask de entrada fue **ARS 872,14**, el bid final **ARS 874,48** y el bid de equilibrio con comisiones **ARS 880,91**. La suba observada alcanzó para un resultado positivo antes de comisiones en esa posición. La pérdida neta fue **ARS 3.503,42**.

Ridge se entrenó en orden temporal con ventanas cuyo resultado ya se conocía al decidir. Hubo tres ventanas cerradas para la segunda decisión y seis para la tercera. Esas ventanas pueden superponerse y comparten la sesión. Como el modelo quedó en efectivo, el resultado observado se explica por el filtro de entrada. La penalización por riesgo queda por evaluar en una cartera con posiciones.

En USD, cerca de las 15:30, DIAC fue el peor de **DIAC, EEMC y METAD** con una caída de **0,89 %** a 30 minutos. En el escenario aislado con el presupuesto acumulado de ese bloque todavía disponible, habrían sido 50 unidades a **USD 23,59**. El visor de ranking no estuvo disponible y faltaron cortes comparables para medir una salida USD. Esto fue un cálculo de entrada, separado del replay completo en ARS.

## La call de GGAL y el estado operativo

### Qué mostró el MCP

La serie celeste señalada en el gráfico era **GFGC5000DI**, una call sobre GGAL con ejercicio **ARS 5.000** y vencimiento el **18 de diciembre de 2026**. Cerca de las 15:49, el MCP informó bid **ARS 232,055**, ask **ARS 236,743**, medio **ARS 234,399** y spread cercano a **2 %**. La ficha mostraba mínimo **ARS 210,003** y máximo **ARS 260,007**. GGAL cotizaba cerca de **ARS 4.972,41** al mismo corte.

La última ejecución de la opción que se pudo corroborar era de aproximadamente **14:29**, unos 80 minutos antes. La cinta devolvió cuatro registros de ejecución que sumaban 13.000 unidades y una fila final cuyo precio coincidía con el medio del libro y cuyo volumen coincidía con el nominal acumulado publicado por el feed. Esa fila no quedó corroborada como ejecución nueva. El rango publicado sirve de referencia para una orden límite. Para saber si el extremo era capturable hace falta una punta ejecutable, profundidad y una ejecución efectiva.

Para medir el 10–15 % solicitado se tomó el medio del libro como referencia. El 10 % por debajo daba **ARS 210,9591** y el 15 % por debajo **ARS 199,23915**. Se plantearon **ARS 210,00** como límite de compra, aproximadamente 10,4 % por debajo del medio, y **ARS 260,00** como límite de venta posterior. La salida se consideró para la cantidad que llegara a comprarse y quedara disponible. El MCP informaba **0 unidades disponibles de inmediato** de la posición existente.

La opción tiene una respuesta asimétrica al subyacente. Por unidad y al vencimiento, el pago teórico antes de costos es:

$$
C_T=\max(S_T-5.000,0).
$$

Antes del vencimiento, su precio también depende del tiempo restante y de la volatilidad implícita. Para incluirla en Monte Carlo se simulan el precio de GGAL y los factores relevantes, se revalúa la opción en cada trayectoria y se descuenta el costo de una salida según el libro. La misma serie de rendimientos de acciones usada en la regresión de treinta minutos no representa por sí sola el precio ejecutable de la call.

### Estado de las consultas y de las órdenes

- **Cuenta del simulador.** El historial del 12 de diciembre mostró depósitos de **ARS 10.000.000 y USD 10.000** a las 12:39. Las compras terminadas conciliaban con los importes comprometidos por moneda. La consulta reportaba **8 compras terminadas, 1 cancelada y 0 órdenes pendientes**, con efectivo disponible de **ARS 4.511.277,78** y **USD 7.502,89** en ese corte.
- **Modo del conector.** IOL primero devolvió `read_only` y después confirmó `automatic` como modo activo y guardado. Son observaciones de esa sesión.
- **EEMC.** Cerca de las 15:46, con el presupuesto acumulado interpretado para el bloque de las 15:30, se verificó que quedaban **USD 502,89** de margen y **ARS 0** bajo ese tope. Se consultaron los tres CEDEAR locales en USD de la cartera. EEMC fue la mayor caída de esa muestra, **−0,54 %**. El MCP validó una compra límite T+1 de hasta **USD 201,15** a **USD 11,10**. La validación quedó sin colocar y el pedido posterior pasó a la call de GGAL.
- **GFGC5000DI.** El usuario indicó **ARS 1.000.000** como tope adicional. La preparación quedó planteada como una compra límite a **ARS 210** con el millón como tope total incluyendo comisiones. Después el usuario pidió **«aguarda»**, antes de llamar al MCP para validar o colocar esa compra. **Estado final documentado: en pausa, sin orden de compra ni de venta enviada por el asistente.**

El flujo de IOL distingue consulta, validación, colocación y consulta de estado. Una validación previa prepara la solicitud. La colocación devuelve el identificador que permite verificar ejecución parcial, total, cancelación o rechazo. Para reanudar un caso pausado se verifica el estado de la cuenta, la vigencia del precio, el saldo y las unidades disponibles antes de reutilizar la decisión. [Documentación del MCP de IOL](https://mcp.invertironline.com/documentacion-tecnica)
