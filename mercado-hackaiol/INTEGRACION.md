# Guía para integrar la rama prueba2

Esta rama reúne el trabajo local de HackaIOL que culminó en el commit `82b60ec`, la documentación de Claude y la investigación posterior sobre Monte Carlo, costos de ejecución y decisiones de cartera. El componente se conserva en `mercado-hackaiol/` para que otra IA pueda compararlo con las implementaciones de BotChino y seleccionar qué partes integrar.

## Qué aporta esta rama

| Componente | Archivos de entrada | Qué se puede reutilizar |
| --- | --- | --- |
| Captura de mercado | [gateway_mcp.py](gateway_mcp.py), [api_iol.py](api_iol.py), [universo.json](universo.json) | Cotizaciones, puntas, cinta, identificación de volúmenes y muestreo escalonado por símbolo |
| Transporte y datos | [stack/docker-compose.yml](stack/docker-compose.yml), [generar_flujo.py](stack/generar_flujo.py), [STACK.md](STACK.md) | MQTT, Node-RED, InfluxDB, esquema de medidas y rutas locales de lectura |
| Tableros | [generar_tableros.py](stack/generar_tableros.py), [tableros Grafana](stack/grafana/dashboards/) | Mercado en vivo, costo ejecutable, cartera, verificación y resultados en papel |
| Estrategias en papel | [operador_simulado.py](operador_simulado.py), [rango_ventanas.py](stack/rango_ventanas.py), [montecarlo_estrategias.py](stack/montecarlo_estrategias.py) | Comparación de rango, comprar y mantener, costos y proyecciones simuladas |
| Investigación | [ESTRATEGIA.md](ESTRATEGIA.md), [HALLAZGOS.md](HALLAZGOS.md), [Monte Carlo y regla de compraventa](docs/monte-carlo-inversiones.md), [Ficha de datos](docs/datos-iol.md) | Evidencia de una sesión de HackaIOL, fórmulas, supuestos, pruebas y límites |

## Base matemática para comparar alternativas

Si el mercado muestra bid $b$ y ask $a$, el precio medio es $m=(a+b)/2$. El último precio puede oscilar entre ambas puntas aunque el medio cambie poco. Para una compra en $a_0$ y una venta en $b_1$ con comisión proporcional $c$ por lado:

$$
r_{\mathrm{neto}}=\frac{b_1(1-c)}{a_0(1+c)}-1,\qquad
b_{\mathrm{equilibrio}}=a_0\frac{1+c}{1-c}.
$$

Con $c=0{,}005$ y cerca de 40 puntos básicos de spread, la sesión simulada mostró un costo de ida y vuelta de unos **140 pb** para acciones locales. Al comparar un piso $L$ y un techo $U$, sustituirlos en esa fórmula solo mide la ganancia **si se ejecutan ambas puntas**. El valor esperado debe incluir la probabilidad de entrada, la probabilidad de salida tras entrar, las ejecuciones parciales y el resultado si hay que liquidar sin tocar el techo. La profundidad visible y la latencia intervienen antes de contabilizar una ejecución. [Medición y ejemplos](ESTRATEGIA.md#fórmulas)

La variante ajustada a cartera evalúa $g_i=\widehat\mu_i-\widehat\mu_{\rm efectivo}-\lambda(\widehat\Sigma w)_i$. Comprar requiere superar el costo por lado. Vender requiere que $g_i$ quede por debajo del negativo de ese costo. Los retornos esperados y la covarianza deben corresponder al mismo horizonte que la operación. Para simular carteras completas, se remuestrean bloques de fechas manteniendo juntos los shocks de todos los activos. [Modelo y ejemplo de la cartera](docs/monte-carlo-inversiones.md#proceso-estocástico-y-regla-de-compraventa)

| Prueba del 12 de diciembre de 2026 | Resultado | Alcance |
| --- | --- | --- |
| Comprar en ask y vender en bid 10–14 minutos después | 15 de 396 cruces positivos antes de comisiones, media −40,6 pb | Seis intervalos compartidos por 66 instrumentos del simulador |
| BotChino frente al filtro de costos | BotChino perdió ARS 11.015,08 sobre ARS 10 millones. El filtro siguió en efectivo | Tres bloques en pesos. Abstenerse explica la diferencia |
| Rango con filtro de tendencia | Media −0,30 % en ocho operaciones con ventana de 30 min. Con 60 min no hubo entradas | Una sola sesión simulada |
| Ejemplo YPFD | Una prueba puntual dio +ARS 3.573,83 netos frente a +ARS 8.585 de valuación de IOL | Resultado de la prueba de papel reportada en el chat |

## Flujo de órdenes que otra IA debe poder verificar

1. **Propuesta.** Guardar símbolo, especie y moneda, precios, cantidad, plazo, costo estimado, presupuesto y hora de corte. Una propuesta queda fuera de la base de posiciones.
2. **Validación.** El MCP puede devolver un identificador de validación o un enlace de confirmación. La toma de datos y la aceptación de la validación son anteriores al envío.
3. **Colocación.** Registrar el identificador de orden que devuelva IOL y leer el estado por ese identificador. Distinguir pendiente, parcial, ejecutada, cancelada y rechazada ante cada consulta. Ante una respuesta incierta, conciliar el estado antes de reintentar.
4. **Salida.** Al comprobar una ejecución parcial o total de la compra, verificar cuántas unidades ejecutadas están habilitadas en el plazo de la venta. La cantidad nueva para el techo es la menor entre el disponible y las unidades compradas de esa orden menos las cantidades de salida ya ejecutadas o reservadas. Se valida y registra la venta con su propio identificador.
5. **Reentrada.** El operador en papel puede volver al piso después de cerrar su posición. Una repetición en IOL requiere una política explícita de saldo, reintentos, horario y autorización para operar en el entorno verificado.

### Estado verificado de las tres propuestas

| Compra límite en BCBA | Cantidad | Piso | Techo de salida propuesto |
| --- | ---: | ---: | ---: |
| YPFD | 85 | ARS 5.846,40 | ARS 5.945,00 |
| GOOGL | 61 | ARS 8.064,51 | ARS 8.189,70 |
| METAD | 16 | USD 29,80 | USD 30,42 |

Claude registró las validaciones y dejó el operador en papel consultando cada 10 segundos. El conector usado en el chat pide una herramienta de validación conjunta para varias órdenes y no la expuso en esa sesión. La documentación del proyecto no contiene los identificadores de validación. En la consulta posterior, IOL informó **0 órdenes pendientes** y el historial del día no mostró esas órdenes a los precios indicados. La venta al techo quedaba condicionada a una compra ejecutada y con disponibilidad verificable. La propuesta independiente sobre GFGC5000DI quedó pausada antes del envío. [Detalle de las propuestas en el estudio de estrategia](ESTRATEGIA.md#órdenes-por-rango-del-12-de-diciembre-a-las-1615)

## Cómo evaluar e integrar con las ramas del equipo

- Revisar qué resuelven las ramas contemporáneas `main`, `iol-cortex`, `feat/claude-chat`, `feat/agente-whatsapp` y `feat/onboarding-claro`. En `main` ya aparecen `comun/estrategia.js`, `api/mcp.mjs`, `bot/iol.mjs` y `iol-cortex/`. Comparar entradas, escalas de precio, régimen simulado y salidas antes de elegir una implementación.
- Integrar por componente. Priorizar una única representación de orden y ejecución. La UI, el backtest y el agente deben distinguir precio último, medio, puntas y precio real de cada ejecución.
- Verificar cruces parciales y límites en el operador en papel. En el código actual, el disparo de rango compara la mejor punta con el límite. El cálculo posterior puede recorrer niveles que quedan fuera del límite o completar el remanente con el último nivel. Una prueba de integración debe exigir que las cantidades solo se asignen a niveles visibles dentro del precio autorizado y distinguir los casos con profundidad insuficiente.
- Repetir el replay en orden temporal con efectivo y comprar y mantener como referencias. Incluir comisión, spread, profundidad, latencia, parciales y cierre al bid. Medir retorno neto, rotación, exposición y peor caída. La probabilidad teórica de tocar un piso no valida la tasa de ejecución.
- Probar en modo de lectura o en papel primero. Seguir [STACK.md](STACK.md#puesta-en-marcha) para la captura y las consultas. Mantener los ejemplos de credenciales en `stack/.env.example` y la configuración efectiva, los tokens y los registros de cuenta en el entorno local.

Los archivos de sesión locales se describen en la [ficha de datos](docs/datos-iol.md). La guía señala qué validaciones aún faltan incluso cuando una rama ya trae una estrategia, un tablero o un cliente de IOL funcionando.
