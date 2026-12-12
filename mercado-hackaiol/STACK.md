# Stack en vivo del mercado HackaIOL

El monitor replica la arquitectura del stack de la granja (`rpi-granja-stack`): un gateway publica por MQTT, Node-RED procesa y guarda en InfluxDB, y Grafana muestra los datos. En la granja el gateway es un ESP32 que escucha crotales BLE; aquí es `gateway_mcp.py`, que consulta el MCP y la API REST de IOL y emite un tópico por instrumento.

## Diagrama de flujo

```mermaid
flowchart LR
    MCP[MCP de IOL · mcp.invertironline.com] -->|OAuth, solo lectura: cinta, libro, monto, portafolio| GW[gateway_mcp.py]
    APIIOL[API REST de IOL · api.iolinversiones.com] -->|token, solo lectura: screener cada 5 s| GW
    GW -->|hackaiol/cotizacion/MERCADO/SIMBOLO| MQ[Mosquitto :1883]
    GW -->|hackaiol/operaciones/MERCADO/SIMBOLO| MQ
    GW -->|hackaiol/gateway/estado| MQ
    GW --> REG[registros/vivo-FECHA.jsonl]
    REG --> PY[dashboard.py]
    PY --> TAB[tablero.html y CSV]
    PY -->|hackaiol/alertas| MQ
    MQ --> NR[Node-RED :1880]
    NR --> IDB[InfluxDB :8086 · bucket mercado]
    NR --> API[GET /hackaiol/verificacion y /hackaiol/datos]
    IDB --> GR[Grafana :3000]
```

## Servicios

| Servicio | Puerto | Función |
|---|---|---|
| Mosquitto | 1883, 9001 (websocket) | Recibe las emisiones del gateway |
| Node-RED | 1880 | Convierte cada emisión a line protocol y la escribe en InfluxDB; expone la API local |
| InfluxDB 2.7 | 8086 | Guarda cotizaciones, libro, operaciones, salud del gateway y alertas |
| Grafana | 3000 | Tableros "Mercado en vivo", "Decisión", "Portafolio" y "Verificación del mercado" |

Todos los puertos quedan atados a `127.0.0.1`. Las credenciales locales están en `stack/.env`, fuera del repositorio; `stack/.env.example` muestra las variables necesarias. Grafana permite ver los tableros sin iniciar sesión; para editarlos se usa el usuario de `stack/.env`.

## Emisiones MQTT

| Tópico | Contenido | Retenido |
|---|---|---|
| `hackaiol/cotizacion/<MERCADO>/<SIMBOLO>` | Último precio, variación, apertura, máximo, mínimo, unidades y monto acumulados, cinco puntas, spread y antigüedad de la cotización en origen. El campo `fuente` vale `api` cuando llega del screener, sin libro ni monto | Sí |
| `hackaiol/operaciones/<MERCADO>/<SIMBOLO>` | Operaciones nuevas del intradiario con precio, volumen original y volumen incremental cuando la codificación es identificable | No |
| `hackaiol/gateway/estado` | Ronda, duración, cotizaciones recibidas, intradiarios pedidos, latencia p50 y p95 y fallas por tipo | Sí |
| `hackaiol/alertas` | Movimientos atípicos frente a la mediana del mercado, calculados por `dashboard.py` | Sí |
| `hackaiol/portafolio` | Efectivo de cada cuenta (pesos y dólares: total, disponible y comprometido en compras a liquidar), dólar MEP, totales en pesos y en dólares, cada posición en la moneda con que se compró (cantidad, promedio, valuación, ganancia y peso) y la actividad de los últimos 30 días: operaciones ejecutadas con la comisión de cada una, canceladas, pendientes y comisiones pagadas por moneda | Sí |
| `hackaiol/pedido/portafolio` | Pedido de actualización del portafolio; lo publican el botón de Node-RED y el de Grafana, y lo escucha el gateway | No |
| `hackaiol/simulacion/<ESTRATEGIA>/<MERCADO>/<SIMBOLO>` | Estado por minuto de cada cartera de `operador_simulado.py`: efectivo, cantidad, comisiones, spread pagado, resultado como lo muestra IOL y resultado neto, con la operación del minuto si la hubo | Sí |

Cualquier programa puede suscribirse a estos tópicos para usar los datos en vivo, por ejemplo `mosquitto_sub -h 127.0.0.1 -t 'hackaiol/cotizacion/BCBA/#'` o un cliente MQTT en Python.

## Medidas en InfluxDB

| Medida | Etiquetas | Campos | Tiempo |
|---|---|---|---|
| `cotizacion` | mercado, simbolo, moneda | precio, variacion, apertura, maximo, minimo, cierre_anterior, unidades, monto, bid, ask, cantidades y profundidad de cada lado, spread_pb, retraso_fuente_s, hora_cotizacion_ms | Captura del gateway |
| `libro` | mercado, simbolo, moneda, lado, posicion | precio, cantidad | Captura del gateway |
| `operacion` | mercado, simbolo, moneda | precio, volumen_fuente, volumen, tipo_volumen, lado (+1 comprador, −1 vendedor, 0 sin dato), volumen_compra, volumen_venta | Hora de la operación; las operaciones del mismo segundo se separan por milisegundos |
| `portafolio` | — | pesos_total, pesos_disponible, pesos_comprometido, dolares_total, dolares_disponible, dolares_comprometido, cartera_pesos, cartera_dolares, ganancia_pesos, ganancia_dolares, total_ars, total_usd, cartera_ars, ganancia_ars, ganancia_pct, tipo_cambio, posiciones, operaciones, compras, ventas, canceladas, pendientes, comisiones_pesos, comisiones_dolares, comisiones_ars, operado_pesos, operado_dolares | Lectura del portafolio |
| `operacion_cuenta` | mercado, simbolo, tipo, lado, moneda | id, cantidad, precio, monto (con comisión), comision | Hora de la operación en IOL |
| `simulacion` | estrategia, mercado, simbolo, moneda | capital, efectivo, cantidad, precio, bid, ask, operaciones, comisiones, spread_pagado, resultado_iol, resultado_neto, rentabilidad_iol_pct, rentabilidad_neta_pct, comisiones_pct, antiguedad_cotizacion_s | Minuto del operador simulado |
| `simulacion_operacion` | estrategia, mercado, simbolo, moneda, lado | cantidad, precio, monto, comision, medio, con_libro, excede_mejor_punta | Minuto del operador simulado |
| `posicion` | mercado, simbolo, tipo, moneda (la de compra) | cantidad, precio, precio_promedio, valuacion, ganancia, ganancia_pct (en esa moneda), valuacion_ars, peso_pct, variacion_diaria_pct, antiguedad_cotizacion_s | Lectura del portafolio |
| `gateway` | — | ronda, duracion_s, objetivo_s, cotizadas, total, intradiarios, operaciones_nuevas, solicitudes, latencia_p50_s, latencia_p95_s, fallas | Fin de la ronda |
| `alerta`, `alertas_corte` | mercado, simbolo, direccion | retorno_pct, mediana_pares_pct, z_robusto, pares; evaluadas y senales por corte | Corte de `dashboard.py` |

InfluxDB reemplaza un punto con la misma serie y el mismo instante. Por eso reiniciar el gateway o reproducir capturas no duplica datos.

## Puesta en marcha

1. Levantar el stack desde la carpeta `stack/`:

   ```bash
   docker compose up -d
   ```

2. Iniciar el gateway con el entorno compartido `~/envs/ciencia`. Con `--api`, el universo se cotiza por el screener de la API de IOL; requiere `IOL_USUARIO` e `IOL_CLAVE` en `stack/.env`, que escribe el titular de la cuenta. Como inicia sesión con esa contraseña, lo arranca el titular:

   ```bash
   ~/envs/ciencia/bin/python -B gateway_mcp.py --todos --api --foco BCBA:GGAL,NASDAQ:AAPL
   ```

   Sin `--api`, todo se pide al MCP con el reparto descrito más abajo.

   Para comparar estrategias sin operar, el operador simulado usa las cotizaciones que publica el gateway. No envía órdenes a IOL:

   ```bash
   ~/envs/ciencia/bin/python -B operador_simulado.py --cartera BCBA:PAMP:100000 --cartera BCBA:METAD:100
   ```

   Con `--reanudar` retoma el estado guardado en `datos/simulacion.json`.

   La primera vez se abre el navegador para autorizar el acceso en IOL. El token queda en `~/.config/hackaiol/oauth` con permisos solo para el usuario, y las siguientes ejecuciones lo reutilizan. El gateway se detiene a la hora de cierre de `universo.json` o con Ctrl+C.

3. Abrir Grafana en `http://127.0.0.1:3000` y Node-RED en `http://127.0.0.1:1880`.

Para cargar en InfluxDB las capturas ya archivadas en `registros/`, sin consultar el MCP:

```bash
~/envs/ciencia/bin/python -B gateway_mcp.py --reproducir
```

## Gateway

- **Solo lectura.** El código permite únicamente `get_asset_quote`, `get_intraday_prices`, `get_asset_info`, `get_portfolio` y `get_activities` del MCP, y el screener y los catálogos de la API. Cualquier otra herramienta o ruta, incluidas las de órdenes, se rechaza antes de enviarse.
- **Portafolio.** Se lee al iniciar, cada 5 min (`--portafolio-cada`) y con cada pedido por `hackaiol/pedido/portafolio`, con dos llamadas a `get_portfolio`: en pesos y en dólar MEP. Cada posición toma los valores de la vista de su moneda de compra, que es la exacta. Con la misma lectura, `get_activities` trae los movimientos de los últimos 30 días: el monto de cada compra o venta ya incluye la comisión, así que la comisión es la diferencia con cantidad × precio. Los movimientos no traen el símbolo; se toma de la orden con el mismo número. Las posiciones entran al foco y se cotizan en cada ronda, aunque no estén en `universo.json`.
- **Lado de cada operación.** La regla del tick asigna a quien inició la operación: una suba frente a la operación anterior es compradora; una baja, vendedora; sin cambio de precio se conserva el último lado. El MCP no informa cuántas órdenes ni cuántas personas hay detrás.
- **Pedidos según lo que cambia.** El MCP no ofrece consultas agrupadas: cada solicitud trae un solo instrumento. Las operaciones y las velas de 5 s salen del intradiario, que entrega la cinta completa de la sesión, así que no hace falta cotizar todo el universo cada pocos segundos para reconstruirlas. La cotización solo actualiza último precio, puntas y acumulados.
- **Ronda de 10 s** (`--segundos-foco`). En cada ronda se cotiza el foco: los instrumentos de `--foco` más los que tienen una alerta activa. El resto se cotiza cada 30 s (`--segundos`), repartido entre rondas para no generar ráfagas.
- **Intradiario cada 60 s como máximo** (`--historico-cada`), también repartido entre rondas. Si la cotización posterior a la última cinta muestra las mismas unidades acumuladas, no hubo operaciones nuevas y el intradiario no se pide.
- **Carga resultante sin la API.** Con 66 instrumentos y dos en foco, el gateway hace unas 3,4 solicitudes por segundo. Cotizar las 66 cada 10 s con intradiario cada 60 s requería 7,7, y cada 5 s, 14,3. La primera ronda pide todo para cargar la sesión completa.
- **Con la API (`--api`).** La ronda dura 5 s (`--segundos-api`). Al iniciar, el gateway recorre los tipos de acciones y CEDEAR y sus paneles, y elige el menor conjunto de paneles que cubre el universo y las tenencias (en general, dos). En cada ronda esos paneles traen último precio, máximo, mínimo, variación, volumen y mejor punta de todos los instrumentos cubiertos. El MCP queda para la cinta (cada 60 s como máximo y solo si el volumen de la API cambió), el libro de cinco niveles y el monto: el foco cada 10 s (`--segundos-foco`) y el resto cada 120 s (`--segundos-libro`). Los instrumentos que ningún panel cubre se piden con la cotización individual de la API cada 15 s (`--segundos-api-individual`): trae precio, variación, rango, monto acumulado y hora de la última operación, pero no puntas. Su libro sale del MCP cada 60 s (`--segundos-libro-individual`). Si la hora de la última operación ya está en la cinta guardada, la cinta no se pide. La cotización individual no admite AMEX, así que esos instrumentos siguen solo por el MCP cada 30 s. Ante un 429, las cotizaciones individuales se suspenden 60 s. Al iniciar, el gateway muestra los tipos, paneles y mercados que encontró. En EE.UU., si la API informa otro mercado o uno genérico, el instrumento se asocia por símbolo.
- **Primera ronda con la API.** El MCP solo cotiza el foco y los instrumentos sin panel, y baja todas las cintas. Para clasificar el volumen de cada cinta se usan las unidades de la API de esa misma ronda. Como punto de partida se toma la codificación medida en la sesión (BCBA incremental, EE.UU. acumulado), que la comparación con las unidades confirma o corrige. Si la corrige, la cinta se reenvía.
- **Token de la API.** Se pide con usuario y contraseña una sola vez y se renueva con `refresh_token` antes de vencer y ante un 401. Si la API rechaza las credenciales, el gateway no reintenta (para no bloquear la cuenta) y sigue solo con el MCP. `api_iol.py` permite únicamente consultas GET al screener, a la cotización individual y a los catálogos de tipos y paneles.
- **Concurrencia y fallas.** Hay como máximo 6 solicitudes simultáneas. Una cotización fallida queda pendiente y se reintenta en la ronda siguiente. Ante una ronda sin ninguna cotización, la pausa crece hasta 60 s.
- **Volumen.** La regla de `dashboard.py` se mantiene: el volumen se clasifica como incremental o acumulado al compararlo con las unidades de la cotización. Si no coincide, se conserva la última clasificación del instrumento y, sin ninguna, el volumen incremental queda vacío.
- **Tablero local.** El gateway mantiene en `registros/vivo-<fecha>.jsonl` la última respuesta de cada instrumento y regenera `tablero.html` y los CSV cada 15 s en un hilo aparte.

## Flujo de Node-RED

La pestaña "HackaIOL · mercado en vivo" tiene cinco grupos numerados que se leen de izquierda a derecha:

1. **Llegan las emisiones del gateway.** Un nodo MQTT por tipo de emisión.
2. **Se convierten en puntos.** Una función por emisión arma el line protocol; la de portafolio también muestra el resumen en su estado.
3. **Se guardan en InfluxDB.** Las líneas se juntan en lotes de medio segundo y se escriben con una sola solicitud.
4. **Portafolio.** El botón del nodo "Actualizar portafolio" publica el pedido al gateway. La ruta `GET /hackaiol/portafolio/actualizar` hace lo mismo desde el botón de Grafana y vuelve al tablero.
5. **Operador simulado.** Recibe el estado por minuto de cada cartera simulada y lo guarda con sus operaciones.

La pestaña "HackaIOL · API local" agrupa las rutas de lectura: `/hackaiol/datos/:conjunto`, `/hackaiol/verificacion` y `/hackaiol/portafolio`.

## Tableros

- **Mercado en vivo.** Velas, libro, cotización, ranking, volumen por mercado, alertas y salud del gateway.
- **Decisión.** Retornos del precio medio a 5, 15 y 60 min, costo de ida y vuelta (spread más las dos comisiones de 0,5 %), retorno a 15 min medido en ese costo, z de 30 min, operaciones y volumen comprador y vendedor, desequilibrio, volumen relativo y libro. Para el instrumento elegido: precio medio con VWAP y promedio de compra, barras de volumen por lado con flujo neto acumulado, desequilibrio del libro y operaciones por lado. El selector de tiempo recalcula las tablas al cierre elegido. Se actualiza cada 30 s porque la tabla de presión recorre la rueda completa.
- **Portafolio.** Total en pesos y en dólares MEP; una fila por moneda con disponible, comprometido (compras que liquidan en T1), neto al vender y ganancia neta (precio de compra actual, después de la comisión de compra y la de venta); posiciones en la moneda de compra con lo pagado, el precio de equilibrio y la suba que falta para alcanzarlo, con la antigüedad de su última operación para detectar precios de IOL que no se mueven; operaciones ejecutadas (compras, ventas y canceladas), comisiones pagadas en cada moneda y en total, tabla de operaciones con su comisión, comisiones acumuladas; evolución del total y de la ganancia por moneda.
- **Verificación del mercado.** Coherencia entre cotizaciones y operaciones guardadas.
- **Simulación: IOL frente a lo real.** Para cada cartera del operador simulado y cada estrategia (operar cada minuto o mantener): operaciones, lo cobrado por IOL, spread pagado, resultado y rentabilidad como los muestra IOL y netos, y la brecha entre ambas; evolución de las dos rentabilidades, comisiones acumuladas como porcentaje del capital y operaciones simuladas.

Los tableros y el flujo se generan con `stack/generar_tableros.py` y `stack/generar_flujo.py`. `stack/probar_consultas.py` corre cada consulta Flux contra InfluxDB para detectar errores antes de abrir Grafana. `stack/probar_hipotesis.py` prueba con los datos guardados las hipótesis de mercado que no necesitan operar (autocorrelación, libro, flujo, z y alcance del precio de equilibrio). `stack/montecarlo_estrategias.py` simula estrategias con los costos medidos y guarda el resultado en `datos/montecarlo_estrategias.csv`. `stack/medir_orden.py` mide una ejecución propia contra las puntas, la cinta y el precio medio. Las conclusiones están en [ESTRATEGIA.md](ESTRATEGIA.md).

## Verificación

- El tablero "Verificación del mercado" cruza, por instrumento, la antigüedad de la cotización, la cantidad de operaciones guardadas, la codificación del volumen y la diferencia entre las unidades de la cotización y la suma del volumen intradiario.
- `GET http://127.0.0.1:1880/hackaiol/verificacion` devuelve el estado de cada emisión recibida por Node-RED, las escrituras correctas y fallidas en InfluxDB y la última ronda del gateway.
- Los paneles "Gateway" muestran la duración de cada ronda frente al objetivo, la latencia p95, las solicitudes por ronda y los intradiarios omitidos. Con esos datos se decide si conviene acortar la ronda del foco o ampliar la lista.
