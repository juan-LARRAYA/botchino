# HackaIOL · El costo de entrar y salir

En el simulador del 12/12/2026, a las 15:31, IOL mostraba ganancias en **5 de 7 posiciones**. Al estimar la venta al bid y descontar las dos comisiones, **las 7 perdían**.

## Lo medido

- Comisión de **0,50 % por lado** sobre el monto ejecutado, un cargo por orden, sin mínimo ni IVA. Ida y vuelta aproximada `k = spread + 2 × comisión`.
- Acciones locales, 40 pb de spread y **1,40 %** de costo total. CEDEAR, 27–30 pb y **1,27–1,30 %**. Opción GFGC5000DI, 200 pb y **3 %**.
- El último precio rebotaba entre puntas (autocorrelación a un minuto de −0,49). Sobre el medio, PAMP, YPFD, GGAL, COME y CEDEAR mostraron 21–35 pb/min de volatilidad frente a 5–7 pb/min en el grupo tranquilo. Ninguna señal probada a uno o cinco minutos cubrió los costos. Cambiar el objetivo o el piso modificó la distribución de resultados sin mejorar su promedio.

Para cantidad `q`, precio promedio de compra `a` y comisión `c`, IOL muestra `valuación − q × a`. El neto al salir es `q × [bid × (1 − c) − a × (1 + c)]`. El bid de equilibrio es `a × (1 + c) / (1 − c)`.

Fuentes privadas de la sesión en [ESTRATEGIA.md](https://github.com/juan-LARRAYA/botchino/blob/prueba2/mercado-hackaiol/ESTRATEGIA.md) y [HALLAZGOS.md](https://github.com/juan-LARRAYA/botchino/blob/prueba2/mercado-hackaiol/HALLAZGOS.md), rama `prueba2`.

## Qué hizo Cortex en la captura

La matriz y el lab de 1 minuto exigen que la mediana histórica del movimiento absoluto a 60 velas supere **2 × k** (margen elegido de 1 × k). Sin historial suficiente, bloquean la entrada. Es una medida de amplitud, sin pronóstico de dirección. Usamos el medio de las puntas o, sin libro histórico, el punto medio de los extremos de los últimos 60 segundos. En vivo aproxima la valuación de IOL con ese medio y estima el bid con el spread de la foto.

| Simulación local | Neto ARS original → 60 velas | Cierres | Entradas bloqueadas |
|---|---:|---:|---:|
| Matriz automática | 0 → 0 | 0 → 0 | 353 → 353 |
| Misma matriz sin filtro | −10.801,69 → −17.769,69 | 92 → 47 | 0 → 0 |
| Lab Ruptura v1 · PAMP 1 min | +1.201,94 → 0 | 1 → 0 | 0 → 20 |
| Lab Ruptura v1 · GGAL 1 min | −19,64 → 0 | 2 → 0 | 0 → 23 |
| Replay GGAL de 92 velas, sin filtro | −2.062,99 → −5.648,25 | 8 → 5 | 0 → 0 |
| Diagnóstico GGAL de 127 velas, sin filtro | −9.625,16 → −14.803,07 | 17 → 11 | 0 → 0 |

### Efecto de bajar de 120 a 60 velas

| Matriz automática | Historial insuficiente | Movimiento ≤ 2 × k | Total |
|---|---:|---:|---:|
| Original, 20 velas y comisión de 0,05 % | 30 | 323 | 353 |
| 120 velas y comisión de 0,50 % | 284 | 69 | 353 |
| 60 velas y comisión de 0,50 % | **133** | **220** | **353** |

Con una hora de horizonte pudimos evaluar **151 señales más**. Ninguna superó el umbral de costo y margen. Entre 120 y 60 velas se mantuvieron los netos, cierres y bloqueos totales de la tabla. El filtro también dejó pasar de largo una ganancia en PAMP.

Mismos archivos del 12/12 y perfil agresivo en la matriz. Antes se cobraba 0,05 % por lado y el lab carecía de filtro. El neto de cartera marca las abiertas al bid estimado sin simular su venta. La comparación con la sombra incluye la selección por ventaja. Son resultados de una sesión parcial del simulador, sin validación independiente.
