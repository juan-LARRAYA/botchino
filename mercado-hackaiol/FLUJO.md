# Flujo de datos de HackaIOL

```mermaid
flowchart LR
    U[Universo de símbolos y mercados] --> C[Captura programada cada 10 min]
    C --> Q[MCP de IOL · cotización e intradiario]
    Q --> R[Respuestas originales JSONL]
    R --> P[Python · consolidación y métricas]
    P --> T[Tablero local]
    P --> A[CSV para pandas]
    P --> J[Series y métricas JSON]
    J --> N[Node-RED · rutas GET]
    N --> G[Grafana · fuente JSON]
```

| Etapa | Entradas | Salidas |
|---|---|---|
| Cotización MCP | `market`, `symbol`, `term=t1` | Último precio, fecha de la cotización, variación, puntas, unidades y monto acumulado en la rueda, moneda |
| Intradiario MCP | `market`, `symbol`, `from_date`, `to_date` | Observaciones de precio y volumen con fecha y hora |
| Archivo original | Respuestas del MCP, hora de captura y símbolo | Registros JSONL por captura, con las dos respuestas originales |
| Python | JSONL, universo de acciones e inicio del período | Operaciones consolidadas, velas OHLCV, métricas por acción y agregados por mercado y moneda |
| Node-RED | Solicitud GET y archivos JSON publicados por Python | JSON de mercados, acciones, velas o alertas con `capturado_en` y `datos` |
| Grafana | Una fuente que pueda leer los endpoints JSON | Paneles de monto, unidades y series por instrumento |

## Flujo de Node-RED

El flujo activo vive en `stack/nodered/flows.json` y se carga solo al levantar el stack de `STACK.md`. Además de estas rutas, recibe las emisiones MQTT del gateway y las escribe en InfluxDB. `flujo-node-red.json` conserva solo las rutas, para importarlas en otra instancia; en ese caso, `HACKAIOL_DIR` debe apuntar a la ruta absoluta de `mercado-hackaiol`. Ambos flujos usan nodos incluidos en Node-RED. [Documentación de endpoints de Node-RED](https://cookbook.nodered.org/http/create-an-http-endpoint)

- `GET /hackaiol/datos/mercados` entrega acciones seguidas, acciones con datos y con volumen, unidades y monto por mercado y moneda.
- `GET /hackaiol/datos/acciones` entrega cotización, métricas de rueda y hora de captura por símbolo.
- `GET /hackaiol/datos/velas` entrega velas de un minuto con apertura, máximo, mínimo, cierre y volumen.
- `GET /hackaiol/datos/alertas` entrega movimientos atípicos, cantidad de acciones comparables y altas confirmadas.
- `GET /hackaiol/verificacion` entrega la última emisión recibida de cada instrumento, su antigüedad, las escrituras en InfluxDB y la última ronda del gateway. Solo existe en el flujo de `stack/`.

El recolector programado usa el MCP de IOL. Node-RED lee los datos consolidados y su fecha de captura. Los archivos `datos/mercados.json`, `datos/acciones.json`, `datos/velas.json` y `datos/alertas.json` se renuevan al procesar cada captura. Grafana puede usar `datos` como raíz cuando se configure una fuente JSON con acceso a estas rutas.

Los montos se suman por moneda y mercado. Cada total toma una sola cotización acumulada por acción. Las velas usan las observaciones intradiarias y los CSV conservan la trazabilidad hacia los archivos originales.
