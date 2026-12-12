# Mercado HackaIOL

`tablero.html` permite explorar el histórico capturado. El selector admite velas de 5, 10 y 15 segundos, 1 minuto y 5 minutos. La vista revisa cada 5 segundos si se publicó una captura nueva. La captura general está programada en el chat cada 10 minutos hasta las 17:00 de Argentina del 12 de diciembre de 2026. Las horas de la vista corresponden a Argentina.

`universo.json` contiene los símbolos comprobados. `registros/` conserva las respuestas del MCP. `dashboard.py` combina las capturas por instrumento sin volver a sumar observaciones repetidas y publica el tablero y los CSV. Para regenerarlos, se ejecuta `python3 -B mercado-hackaiol/dashboard.py` desde la raíz del proyecto.

## Análisis con pandas

`datos/movimientos.csv` conserva precio, fecha con zona horaria, volumen original y volumen incremental cuando el formato de la fuente puede determinarse. `datos/velas_1m.csv` contiene OHLCV agregado por minuto. `datos/metricas.csv` incluye retorno de rueda, retorno a 5 y 15 minutos, volatilidad de retornos de 1 minuto, caída máxima desde un pico observado, spread, VWAP observado y monto negociado.

El siguiente ejemplo ordena las acciones por retorno a 15 minutos, muestra el spread y calcula correlaciones con al menos diez retornos de un minuto compartidos. Se ejecuta desde la raíz del proyecto.

```python
from pathlib import Path

import pandas as pd

directorio = Path("mercado-hackaiol/datos")
metricas = pd.read_csv(directorio / "metricas.csv")
comparables = metricas.dropna(subset=["retorno15", "spread", "volatilidad"])
print(comparables.nlargest(10, "retorno15")[
    ["id", "retorno15", "spread", "volatilidad", "drawdown", "observaciones"]
])

velas = pd.read_csv(directorio / "velas_1m.csv", parse_dates=["fecha_hora"])
velas["id"] = velas["mercado"] + ":" + velas["simbolo"]
cierres = velas.pivot(index="fecha_hora", columns="id", values="close").asfreq("1min")
retornos = cierres.pct_change(fill_method=None)
correlaciones = retornos.corr(min_periods=10)
```

El monto negociado se compara dentro de la misma moneda. El feed entrega precios y cantidades negociadas. Para incorporar capitalización se necesita también el número de acciones en circulación.

## Captura rápida opcional

El lector `en_vivo.py` puede consultar una lista de símbolos o todo el universo mediante OAuth en el MCP del simulador. La conexión habilitada en el chat tiene sus propias credenciales. Esta vía requiere que IOL acepte la autorización del cliente Python para el entorno de HackaIOL.

`gateway_mcp.py` reemplaza a este lector para la captura en vivo; `STACK.md` explica su uso. Para usar `en_vivo.py`, con `pandas`, `plotly` y `fastmcp` instalados en `~/envs/ciencia`, se reemplaza `URL_MCP_DEL_SIMULADOR` por `https://mcp.invertironline.com` y se ejecuta el comando siguiente desde la raíz del proyecto. La captura se detiene a la hora definida en `universo.json` (17:00 de Argentina) o con Ctrl+C.

```sh
python3 -B mercado-hackaiol/en_vivo.py --servidor URL_MCP_DEL_SIMULADOR --segundos 10 BCBA:GGAL
python3 -B mercado-hackaiol/en_vivo.py --servidor URL_MCP_DEL_SIMULADOR --segundos 10 --todos
```

El lector archiva las consultas y actualiza el tablero. La consola muestra la duración real y la cobertura de cada ronda. Si la ronda tarda más que el intervalo objetivo, la siguiente empieza cuando termina la anterior. `--historico-cada` fija por separado la recuperación del intradiario que alimenta las velas y toma 60 segundos por defecto.

## InfluxDB

`python3 -B mercado-hackaiol/exportar_influx.py` genera `datos/influx.lp` a partir de los registros y movimientos locales. Las cotizaciones usan la hora de captura como timestamp y guardan también la hora de origen. Las velas usan el comienzo de su ventana y una etiqueta `revision` con el corte de los datos. La precisión se expresa en nanosegundos. Al importar otra revisión, conviene filtrar la revisión elegida en las consultas para evitar contar dos veces las velas. [Referencia de line protocol de InfluxDB](https://docs.influxdata.com/influxdb3/core/reference/line-protocol/)
