# BotChino VCA en IOL Cortex

Simulación local determinística del 12 de diciembre de 2026, hora argentina. El punto de entrada de la mesa es `bun run desk` en http://127.0.0.1:3418/. Elegí **Estrategia → BotChino VCA**. La mesa conserva GGAL al abrir. El panel ofrece **Importar capturas JSON**, **Ver ejemplo sintético** y **Limpiar**. Si ya hay una versión anterior de la mesa en ese puerto, usá `PORT=3439 bun run desk` y abrí http://127.0.0.1:3439/. También se puede servir sólo el panel con `bun src/botchino/route.ts` en http://127.0.0.1:3429/botchino.

## Uso sin mesa

Desde la raíz del proyecto, con las dependencias ya instaladas, ejecutá cualquiera de estos comandos.

```sh
bun src/botchino/cli.ts src/botchino/synthetic.json
bun src/botchino/cli.ts capturas.json --json > informe-vca.json
bun src/botchino/cli.ts --visor > rankings.json
bun src/botchino/cli.ts rankings.json
bun test src/botchino
bun run typecheck
```

El ejemplo contiene datos ficticios. Abre dos reservas locales de 1.250.000 ARS y 1.250 USD. Ninguna se da por ejecutada. No hay evidencia de rendimiento ni de cobertura real del mercado. Ambas metas iniciales requieren +900% en la jornada, un resultado muy improbable.

El único acceso de red de la CLI es el modo explícito `--visor`. Hace dos GET a `127.0.0.1:4600/api/ranking?minutos=30&moneda=ARS&top=15&spreadMax=1` y su equivalente USD. Devuelve `rankings` y `errors`, con código de salida 1 si falla alguna consulta. Al verificarlo, el puerto no respondía. La CLI y el panel aceptan la respuesta individual del visor o el archivo combinado para **inspección**. Para simular se requieren capturas completas. El panel procesa los archivos en memoria y no los envía al servidor.

## Cómo continuar una simulación

Usá [synthetic.json](./synthetic.json) como guía de estructura. Guardá las capturas reales en un archivo distinto y quitá la marca `synthetic`. El archivo con `frames` es el historial persistente. Agregá una captura al final y volvé a importarlo entero. El informe de salida incluye objetivos, órdenes, bitácora y motivo del freno. Es una vista derivada, no se usa como entrada. Repetir el historial produce el mismo estado y los mismos identificadores. No hay base compartida ni escrituras automáticas.

- Cada `at` lleva hora ART `HH:mm:ss` del día configurado. El reloj avanza por captura, sin temporizador. Se omiten repeticiones JSON idénticas. Dos versiones distintas con la misma hora o un retroceso frenan el proceso.
- `account.ARS` y `account.USD` describen el estado **después** de los eventos de esa captura y **antes** de las nuevas reservas. `available.t0` excluye el dinero reservado. `positions` contiene por símbolo `cost` acumulado y `value` marcado a mercado en esa moneda, normalizados a importe monetario incluso para bonos. Importes con hasta dos decimales.
- `rankings.ARS` y `rankings.USD` contienen las respuestas crudas del visor. `quotes.ARS.SIMBOLO` o su par USD requieren `market` BCBA, `term` t1, `at` y `asks` como lista de precios positivos. El ask del ranking no sustituye a esta consulta. La antigüedad máxima de ranking y punta es 60 segundos, sin datos futuros.
- Sólo `allowSimulation: true` permite crear reservas en esa captura. Es un control local de reproducción. La estrategia no participa del campeonato, no se promociona ni modifica la gobernanza de Cortex. No hay ruta de envío al broker, MCP, validaciones remotas ni credenciales.
- `updates` es opcional. Por ejemplo, `[{"id":"1-USD-1","status":"partial","filled":250}]` indica **importe total acumulado**, nunca cantidad ni incremento. Sobre el ejemplo inicial, el disponible seguiría en 8.750 USD, con 1.000 reservados y posición DEMOU de costo 250. El valor de mercado debe venir de la captura. Se admiten `partial`, `filled`, `rejected`, `cancelled` tras solicitud y `confirmation` para frenar. Las transiciones inválidas o saldos sin explicar descartan la captura completa y detienen el replay. Corregí el archivo de origen y repetí.

## Paridad y decisiones

Referencias de lectura de juan-LARRAYA/botchino en main, [operador/PROMPT.md](https://github.com/juan-LARRAYA/botchino/blob/main/operador/PROMPT.md) y [visor/server.mjs, líneas 283–317](https://github.com/juan-LARRAYA/botchino/blob/main/visor/server.mjs#L283-L317). Parámetros locales en [config/botchino.yaml](../../config/botchino.yaml).

| Regla | Cobertura local | Diferencia o supuesto |
| --- | --- | --- |
| Bloques y horarios | Seis bloques de 30 min desde las 14, ARS antes de USD, máximo una compra por moneda más un reintento, guardia de seis altas por bloque. | Desde las 16:50 inclusive sólo se actualizan estados y valoraciones. Desde las 17 se ignoran capturas. La hora de replay reemplaza al reloj real. |
| V0, T0, O y camino | Inicio en la primera captura válida del horario. V = disponible + reservas + valor de posiciones. Camino exponencial hasta las 16:55. Objetivos de 100 millones ARS y 100 mil USD. Antes de las 16 se multiplican por 100 al alcanzarlos. Desde las 16 mantener es irreversible. | Inicio vacío de 10 millones ARS y 10 mil USD. Sólo T0, sin comisiones, saldos T1 adicionales ni liquidaciones pendientes del visor. No verifica independientemente la marca de mercado. |
| Monto | Disponible dividido por bloques restantes incluyendo el actual, ×1,5 debajo del camino o ×0,5 en igualdad o por encima, ×1,5 adicional si el líder filtrado cae al menos 2%. | Se toma la caída del líder antes del filtro de liquidez. Redondeo hacia abajo al centavo. |
| Límites | 40% de caja, 30% de V0 por papel, mínimos de 100 mil ARS y 100 USD. Se puede promediar. | La exposición usa el mayor de costo y valor actual. Una orden activa bloquea nuevas altas en esa moneda. El reintento consume el remanente del presupuesto original. |
| Ranking | Se importan hasta 15 candidatos ordenados por variación creciente, volumen positivo, caída estricta y monto de compra ≤ 3 veces el negociado. Se registran top 5 y ventanas cortas. | El visor compara el último tick con el último previo al corte o el primero disponible. Usa diferencia de volumen acumulado y monto redondeado de volumen por último precio. Se consumen sus cifras sin reconstruir ticks ni inferir nominales. El visor descarta spread mayor a 1% sobre bid. Aquí se exige estrictamente menos de 1% según el prompt. |
| Orden | Sólo compra por importe, límite al menor ask fresco BCBA T1. Se registran id, motivo, estado y reserva. | Sin fills inferidos, sin cálculo de lotes ni comprobación de profundidad. Ausencia de universo o puntas impide el alta. Las confirmaciones externas frenan ambas monedas. |
| Cancelación | A los 90 segundos o primera captura posterior se solicita cancelación local. Se conserva el saldo reservado hasta evento confirmado, incluso si llegan parciales. | Un único reintento en la captura de cancelación, mismo bloque y papel, nueva punta, ranking aún elegible, mínimos y topes vigentes. Si vence el segundo se pide cancelar y no hay tercero. Sin nuevas capturas el estado queda pendiente. |
| Estado y auditoría | Historial reproducible, resumen breve y salida JSON con bitácora por captura y bloque. | No genera los archivos del operador original. No hay ejecución autónoma ni acceso a la cuenta. |
