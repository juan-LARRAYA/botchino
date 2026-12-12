# Plan del monitor de mercado HackaIOL

## Objetivo

Construir una terminal de consulta y análisis para el mercado simulado de HackaIOL. La terminal debe permitir ver qué se mueve, cuánto se negocia y cómo se compara cada acción con las demás. Los datos deben poder reconstruirse y analizarse después en Python y pandas. El MCP de IOL es la fuente de datos de mercado del proyecto. El alcance actual es de lectura.

La meta es mantener todo el universo verificado con el menor número de solicitudes: la cinta intradiaria entrega cada operación y permite velas de 5 segundos, y la cotización se pide con más frecuencia solo para los instrumentos en foco. Las alertas y el ranking deben ayudar a detectar liquidez, movimientos rápidos y cambios de riesgo para que una persona evalúe una decisión en el simulador.

## Alcance confirmado

- Sesión del 12 de diciembre de 2026 en `America/Argentina/Buenos_Aires`. La consulta histórica parte de las 12:30. El primer dato recibido para el universo confirmado fue a las 12:49:12. La hora real de apertura del simulador sigue por confirmar.
- El archivo `universo.json` lista 66 acciones que devolvieron cotización y actividad simulada en BCBA, NASDAQ, NYSE y AMEX. La cobertura es una lista comprobada, con 26, 17, 22 y 1 instrumentos respectivamente. El MCP consulta por símbolo y no expone el catálogo completo del evento.
- La tarea local de Codex reconsulta el universo cada 10 minutos hasta el cierre confirmado a las 17:00 de Argentina. Archiva los resultados en `registros/` y actualiza el tablero y las salidas de Python. La primera captura programada completó las 66 consultas de cotización y las 66 intradiarias.
- La duración de las velas y la frecuencia de captura son independientes. Se reconstruyen velas de 5 y 10 segundos cuando hay observaciones. Se comprobó la actualización rápida de dos acciones con el MCP conectado durante una prueba corta. El lector Python admite `--todos` y rondas de 5 o 10 segundos. Requiere autorización OAuth separada ante el servidor del simulador. La autorización y la prueba de rendimiento en vivo con las 66 acciones quedan pendientes.

## Flujo propuesto

```mermaid
flowchart LR
    U[Mercado, símbolo, fecha y plazo] --> A[Captura programada de Codex]
    A --> M[MCP de IOL · cotizaciones e intradiario]
    V[Lector rápido por OAuth · pendiente de autorizar] --> M
    M --> R[Registro original JSONL]
    R --> P[Consolidación y métricas en Python]
    P --> T[Tablero local y CSV para pandas]
    P --> J[JSON con fecha de captura]
    J --> N[Node-RED · cuatro conjuntos GET]
    N --> G[Grafana · paneles de mercado]
    P --> L[Line protocol · cotizaciones y velas]
    L --> I[InfluxDB · instancia pendiente]
    I --> G
```

La tarea de Codex concentra las consultas al MCP. Node-RED distribuye una misma publicación de Python a los consumidores. Esto permite que cada consulta de un tablero lea los datos disponibles en disco sin iniciar llamadas adicionales a IOL.

## Contratos de entrada y salida

| Etapa | Entradas | Salidas |
|---|---|---|
| `get_asset_quote` | `market`, `symbol`, `term=t1` | Precio, moneda, hora, variación, puntas, unidades acumuladas y monto negociado acumulado |
| `get_intraday_prices` | `market`, `symbol`, `from_date`, `to_date` | Lista de observaciones con `time`, `price` y `volume` por sesión |
| Archivo original | Instrumento, instante de captura y las dos respuestas del MCP | Una línea JSON por instrumento y captura con `market`, `symbol`, `capturedAt`, `quote` e `intraday` |
| Python | `universo.json`, `registros/*.jsonl` y comienzo del recorte | CSV de movimientos, velas de un minuto, métricas por acción y agregados de volumen. JSON de mercados, acciones y velas. Tablero HTML |
| Node-RED | JSON local y `GET /hackaiol/datos/:conjunto` | El conjunto `mercados`, `acciones`, `velas` o `alertas` bajo la clave `datos`, con `capturado_en` |
| InfluxDB | Line protocol exportado de las capturas y movimientos | Series en `hackaiol_cotizaciones` y `hackaiol_velas`, con tiempo, sesión, mercado, símbolo, moneda e intervalo de vela |
| Grafana | Fuente JSON configurada para las rutas locales de Node-RED | Paneles de actividad por mercado y moneda, ranking por acción y series intradiarias |

`STACK.md` describe el stack en vivo: gateway MCP, Mosquitto, Node-RED, InfluxDB y Grafana, con los tópicos y las medidas. `FLUJO.md` detalla las rutas de Node-RED. `USO.md` muestra cómo consultar las salidas con pandas.

## Métricas y reglas de cálculo

- **Volumen por acción.** Guardar las unidades y el monto negociados que devuelve la última cotización válida. Cada cotización es un acumulado de la rueda.
- **Volumen por mercado.** Sumar una única cotización por acción para cada par `(mercado, moneda)`. Mostrar cuántas acciones aportan datos al agregado y cuántas tienen volumen positivo. El agregado cubre el universo seguido.
- **Velas.** Agregar los precios intradiarios en ventanas de 5, 10 y 15 segundos, 1 y 5 minutos. Dejar vacías las ventanas sin observaciones. Exportar OHLCV de un minuto en CSV y de 5 y 10 segundos y un minuto en line protocol. Las rondas rápidas de cotización actualizan último precio, puntas y acumulados entre recuperaciones del intradiario.
- **Volumen intradiario.** El feed ha devuelto valores incrementales y acumulados. Python conserva `volumen_fuente`, deduce la codificación cuando la serie coincide con un acumulado de referencia y deja el incremental vacío cuando el formato queda indeterminado. Revisar esta inferencia con IOL antes de usar el VWAP o el volumen por vela como referencia de operación.
- **Comparación.** Variación de rueda, retorno a 5 y 15 minutos, desvío de retornos de un minuto, caída máxima observada, spread en puntos básicos y VWAP observado. Comparar dos acciones con cierres comunes y usar retornos de minutos consecutivos para la correlación. Mantener ARS y USD separados al ordenar por monto.
- **Capitalización y participantes.** Capitalización requiere acciones en circulación además del precio. La cuenta de participantes únicos requiere ese dato del organizador o identificadores adecuados. Ambas métricas quedan pendientes con las respuestas actuales del MCP. Las observaciones intradiarias y sus volúmenes sirven como medidas distintas de actividad.
- **Ranking y alertas.** Se puede ordenar por monto, unidades negociadas, retorno, volatilidad, spread y caída desde el máximo. En cada corte se compara el retorno de cinco minutos de una acción con la mediana de las demás de su mismo mercado. Solo se usan dos cierres de minuto coincidentes y al menos cinco pares. El disparo inicial exige 3,5 desviaciones robustas basadas en la desviación absoluta mediana y al menos 0,5 puntos porcentuales de distancia a la mediana. Los umbrales están en `universo.json`. Evaluar luego actividad, spread, antigüedad y umbrales fuera del tramo usado para ajustarlos.
- **Altas de símbolos.** El ciclo comprueba una lista explícita de ocho candidatos con `get_asset_info`. Para incluir un símbolo en el universo se exige tipo `ACCIONES`, cotización y observaciones intradiarias de la sesión simulada. `altas_confirmadas` conserva símbolo, mercado y hora de verificación. El sondeo de una lista de candidatos tiene cobertura limitada mientras el MCP no exponga el catálogo.
- **Trazabilidad.** Guardar respuestas originales por captura. Unir las observaciones superpuestas por instrumento y fecha sin volver a sumar un mismo acumulado. Ante una consulta fallida, conservar las lecturas válidas previas y mostrar la hora de la cotización por instrumento.

## Estado y revisión pendiente

| Función | Estado | Verificación pendiente |
|---|---|---|
| Captura programada | Activa para esta sesión y comprobada en el primer ciclo | Confirmar la continuidad con el equipo conectado y el cierre a las 17:00 |
| Tablero y CSV | Generados con datos del simulador. El ranking y los volúmenes se publican en HTML visible aunque fallen los gráficos | Verificar renderizado completo y autorrefresco en el navegador que usa el equipo |
| Volumen | Incluido por acción y agregado por mercado y moneda | Contrastar acumulados y reglas intradiarias con la definición del organizador |
| Node-RED | Stack local en Docker (`stack/`). Recibe las emisiones MQTT del gateway, escribe en InfluxDB y expone `/hackaiol/datos/:conjunto` y `/hackaiol/verificacion`. Rutas probadas: cuatro conjuntos válidos y 404 ante uno desconocido | Medir la escritura continua durante una rueda completa |
| InfluxDB | Instancia 2.7 local con el bucket `mercado`. Las capturas archivadas se cargaron con `gateway_mcp.py --reproducir`: 16.584 puntos sin fallas | Comparar totales y cierres con los CSV al final de la rueda |
| Grafana | Tableros "Mercado en vivo" y "Verificación del mercado" provisionados sobre InfluxDB con Flux. Las 26 consultas corren sin errores | Ajustar paneles con datos de una rueda completa |
| Captura en vivo | `gateway_mcp.py` consulta `https://mcp.invertironline.com` con OAuth propio y emite un tópico MQTT por instrumento. El objetivo de cotizar las 66 acciones cada 5 o 10 s se reemplazó por pedidos escalonados: foco cada 10 s, resto cada 30 s e intradiario cada 60 s solo si hubo operaciones nuevas. Las velas de 5 s salen completas de la cinta intradiaria. Unas 3,4 solicitudes por segundo frente a 7,7 y 14,3. Con `--api`, el screener de la API REST de IOL cotiza el universo cada 5 s con dos solicitudes y el MCP queda para cinta, libro, monto y portafolio | Medir con la API real la duración de ronda, la cobertura de paneles y las fallas |
| Símbolos nuevos | El ciclo comprueba una lista corta e informa las altas confirmadas | Obtener un catálogo del simulador o una lista de novedades del organizador |
| Alertas de suba y baja | Cálculo comparativo por mercado y comparación de señales entre capturas programadas | Calibrar umbrales y verificar la entrega de un aviso con movimiento real |

## Orden de trabajo para continuar

1. Verificar que el tablero carga en el navegador del equipo y muestra el último corte, los cuatro agregados y las 66 acciones antes de evaluar las interacciones.
2. Validar el significado del volumen de cada observación, la posible fila de cierre con acumulado, los límites del MCP y el inicio real de cada instrumento. Comparar las sumas contra la cotización y conservar muestras de errores.
3. Importar el flujo de Node-RED y comprobar las cuatro respuestas válidas, una ruta desconocida y el comportamiento con un archivo ausente. Una vez operativas, conectar Grafana a los endpoints y verificar que su refresco solo lea lo publicado.
4. Autorizar el cliente del simulador y probar 10 segundos con una lista pequeña. Ampliar a las 66 acciones tras medir duración, fallas y retrasos, y evaluar luego los 5 segundos. Solo para cotizaciones, 66 símbolos cada 10 segundos equivalen a 6,6 solicitudes por segundo y cada 5 a 13,2; el intradiario suma solicitudes aparte. El lector actual limita la concurrencia, espera el fin de la ronda y amplía la pausa ante fallas. Confirmar con IOL la capacidad permitida o la disponibilidad de un feed agrupado si una ronda excede la cadencia objetivo.
5. Importar una revisión de la exportación en InfluxDB y comparar los totales y cierres con los CSV. Para una vela corregida, guardar una nueva revisión y elegir explícitamente cuál consultar en Grafana. Evaluar almacenamiento incremental si el histórico crece hasta afectar la cadencia.
6. Con los datos consolidados, calcular métricas por mercado y comparar indicadores en ventanas con suficientes observaciones. Evaluar hipótesis en un tramo separado del utilizado para ajustar los parámetros.

## Reproducción local

Instalar las dependencias de `requirements.txt` en un entorno Python. Con las capturas locales bajo `registros/`, ejecutar `python3 -B dashboard.py` desde este directorio. La tarea de Codex escribe allí las respuestas del MCP. El historial bruto y los archivos generados quedan en el equipo y están excluidos del repositorio. El flujo de Node-RED, el catálogo de símbolos, los programas y este plan están versionados.
