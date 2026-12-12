# Ficha de los datos de HackaIOL

El 12 de diciembre de 2026 se descargaron precios de mercado para DIAC, EEMC, GLD, GOOGL, MELI y METAD. Se usaron las herramientas del MCP de IOL y se conservaron símbolo, mercado, moneda, hora de consulta y plazo cuando corresponde. El intradiario y los libros de esa jornada corresponden a la sesión del simulador. Las barras diarias se consultaron por separado. Los ajustes históricos por eventos corporativos quedan por verificar.

Los CSV del análisis y las respuestas crudas se guardaron en una carpeta local `output/datos-iol-portafolio-2026-12-12/`. Los registros del gateway del proyecto están en `registros/` y las salidas auxiliares en `datos/`. Esta rama contiene código, documentación y resultados agregados. Para reproducir las cifras exactas se necesitan las capturas archivadas o un conjunto equivalente que conserve los campos indicados.

## Cotizaciones

24 capturas T+1, cuatro por especie entre las 14:49 y las 14:51 de Buenos Aires. Cada fila contiene hora de solicitud y de recepción, hora de la última operación, hasta cinco niveles de bid y ask con cantidades, precio medio, spread y desequilibrio de la primera punta. Con esas capturas se verificó la fórmula de retorno ejecutable de ejemplos como GOOGL. Los 396 cruces del ensayo de 10–14 minutos provienen de un conjunto diferente de capturas del gateway.

## Intradiario

2.057 operaciones después de retirar una fila de control por CEDEAR. En cada símbolo, esa fila coincidió en volumen con el total de la cotización inicial y con la suma de las operaciones anteriores. Se utilizaron las marcas de operación para formar ventanas y las de recepción para comprobar la información disponible al decidir.

La regla de volumen por mercado y el tratamiento de filas de cierre están documentados en los [hallazgos del monitor](../HALLAZGOS.md#formato-del-intradiario--1412). Un tratamiento aplicado a los CEDEAR del ejemplo no se extrapola a opciones sin conciliar unidades y operaciones.

## OHLCV diario

2.713 barras. Pasaron ambos controles 2.146. Hubo 490 registros de OHLC inconsistente y 370 con volumen cero, con superposición entre los grupos. En los CSV se conservaron los valores originales y se añadieron los indicadores `ohlc_consistente` y `volumen_positivo`. Al estimar retornos diarios, se verificó que ambos extremos pertenecieran a la misma secuencia de ruedas.

## Benchmark QQQ

QQQ en BCBA, en ARS, se descargó como referencia provisional. De 474 barras del 2 de enero de 2025 al 11 de diciembre de 2026, 469 pasaron los dos controles. Se usaron 120 retornos alineados para el ejercicio de beta y covarianza. QQQ sigue al Nasdaq-100. El universo de diez empresas de mayor capitalización por mercado queda como un ejercicio diferente que necesita membresía histórica y capitalización al momento de decidir. [Ficha del fondo](https://www.invesco.com/qqq-etf/en/about.html)

## Respuestas originales

Se guardaron 36 respuestas de mercado del primer lote con las marcas de solicitud y recepción. La consulta posterior de QQQ quedó separada. Para integrar un replay con otro conjunto de datos, verificar moneda, plazo, tamaño de lote, calendario, latencia y la diferencia entre precio medio, último precio y ejecución. [Arquitectura y esquema de datos](../STACK.md)
