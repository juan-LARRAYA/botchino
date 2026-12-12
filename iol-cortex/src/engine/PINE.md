# Indicadores de TradingView

Desde la UI, importá directamente el módulo apto para navegador. El generador es puro y devuelve el texto completo de un indicador Pine Script v6 por estrategia.

```ts
import { exportPine } from "../engine/pine"

const source = exportPine(strategy)
```

Copiá el resultado en un script vacío del Pine Editor de TradingView y elegí **Añadir al gráfico**. Usá GGAL en BYMA/BCBA, en pesos, con velas estándar de un minuto. Para comparar las dos plantillas, agregá cada una por separado. Si la estrategia estaba apagada, activá **Mostrar señales** en los parámetros del indicador. La línea celeste de referencia queda visible aunque apagues las señales.

El generador admite ventanas enteras de 2 a 1000, stop y objetivo de 0,01% a 100%, cupo positivo en centavos hasta el entero seguro máximo de JavaScript y estado booleano. Lanza una excepción ante una configuración inválida. El nombre, ID y versión no se copian al código.

## Lectura del gráfico

- Ruptura marca el cierre que supera el máximo de las N velas anteriores. Recuperación compara cada cierre con su propio VWAP móvil de N velas, ponderado por volumen con precio típico (máximo + mínimo + cierre) / 3. Requiere pasar de abajo o igual a arriba. Se omiten ventanas con volumen faltante o total cero.
- El triángulo inferior indica una señal de entrada al cierre confirmado. La apertura de la vela siguiente fija la referencia visual. Las líneas roja y verde muestran el stop y el objetivo. El triángulo superior marca el primer cierre que alcanza o cruza uno de esos niveles. La referencia se libera en la próxima apertura. No se crean órdenes ni se conecta una cuenta.
- Cada día del gráfico reinicia la ventana, las señales pendientes y la referencia. El indicador sólo se muestra en intervalos intradía y usa las barras disponibles en el gráfico. La sesión elegida, el proveedor, los ajustes y la resolución pueden cambiar las señales. El replay usa una captura acotada del simulador de IOL y omite señales en la última vela parcial. TradingView toma como confirmadas las barras históricas y espera el cierre de la vela en tiempo real.
- La ventana de datos muestra unidades enteras teóricas al cierre según el cupo. El indicador trabaja de manera independiente, sin saldo acumulado, prioridad entre estrategias, comisión ni spread. El replay sí aplica límites de caja, conflictos entre órdenes, comisión de 0,05% por lado y spread hipotético. Pueden cambiar los precios de referencia y las salidas. Las líneas de riesgo no garantizan precios de ejecución ante saltos o falta de liquidez.

## Verificación

Las pruebas locales verifican la generación de código y los parámetros. La compilación y la representación visual en TradingView quedan sin verificar.

La documentación oficial explica los [parámetros de entrada](https://www.tradingview.com/pine-script-docs/concepts/inputs/), la [confirmación de velas](https://www.tradingview.com/pine-script-docs/concepts/bar-states/), las [referencias históricas](https://www.tradingview.com/pine-script-docs/language/operators/), las [ventanas por día](https://www.tradingview.com/pine-script-docs/faq/functions/), las [sumas móviles](https://www.tradingview.com/pine-script-docs/faq/techniques/) y las [marcas en el gráfico](https://www.tradingview.com/pine-script-docs/visuals/text-and-shapes/).
