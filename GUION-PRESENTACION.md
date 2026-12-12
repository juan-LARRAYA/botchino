# Bochino · Pitch de 90 segundos

Abrí [la presentación](https://botchino-press.vercel.app). Usá **F** para pantalla completa, las flechas para avanzar o retroceder y **7** para saltar al QR. En celular, deslizá a los costados.

## 1 · Producto — 10 segundos

Somos Bochino. Llevamos tu cartera de IOL a WhatsApp. Son las diez y media. Antes de abrir el broker, Bochino ya te escribió. Tu cartera sube un 0,83%. YPF es la que más subió, con un 2,08%.

## 2 · Problema — 12 segundos

Imaginá que abrís la cuenta y ves que subió casi un punto. Buenísimo. Pero ¿cuánto dependés de una sola empresa? Para contestar esa pregunta tenés que cruzar precios, cantidades y tu propio plan.

## 3 · Estrategia — 18 segundos

Le pediste a Bochino que te avise si una empresa supera el 30% de tu cartera. Claude revisa tu plan y detecta que Mercado Libre pesa el 40%. Bochino te explica qué significa eso. Si esa empresa baja un 5% y las demás no se mueven, tu cartera baja un 2%.

## 4 · Decisión — 16 segundos

Bochino te pregunta “¿Qué te parece si hoy compramos cuatro acciones de Galicia?”. Ya calculó el costo con comisión. Podés revisar la propuesta, explorar una venta o esperar. Vos tenés la última palabra.

*Mostrá las tres alternativas. Tocá “Mostrame la compra”. El peso de MELI bajaría al 38,5%, todavía por encima del límite del 30%. El ejemplo es interactivo y no envía órdenes.*

## 5 · Prueba — 10 segundos

En HackaIOL conectamos IOL con WhatsApp y ganamos el primer puesto en la Side Mission de Bot de Trading. Hoy el piloto corre sobre la cuenta del equipo.

## 6 · Negocio — 12 segundos

Empezamos con gente que ya invierte en IOL y quiere seguir su plan sin estar pendiente del mercado. El piloto es gratis con tu Claude. Queremos validar un plan de cinco dólares al mes para consultas a demanda.

## 7 · Cierre — 12 segundos

Nuestro próximo paso es que cada persona pueda conectar su propia cuenta. Mientras tanto, escaneen el QR y prueben la demo de Bochino. ¿Qué regla le dejarían a su asistente?

## Si preguntan cómo funciona

- Vercel recibe las consultas de WhatsApp y consulta la API del simulador de IOL. El backend calcula los valores y dibuja los gráficos.
- OpenAI interpreta pedidos en lenguaje natural. Claude usa el conector MCP para revisar la estrategia y proponer operaciones. El usuario confirma por WhatsApp.
- El QR abre la web del producto. WhatsApp depende de las restricciones del número de prueba de Meta. Se puede mostrar el mercado desde la web sin iniciar sesión.
- Las cifras de la presentación son ilustrativas y el premio corresponde a la competencia del hackathon.

Para ensayar sin internet, abrí `presentacion/index.html` localmente. Los recursos del pitch están en la misma carpeta.
