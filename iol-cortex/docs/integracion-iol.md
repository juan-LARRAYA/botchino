# Conectar IOL Cortex al simulador de la hackatón

El adaptador se importa desde `src/execution/adapter.ts`. El servidor y las estrategias existentes siguen sin enviarle órdenes. No hay comando de compra en la CLI. Usá una única instancia por cuenta y un único proceso executor para evitar que dos decisiones consuman el mismo saldo.

## 1. Probar sin red desde la raíz del repo

```sh
bun src/execution/cli.ts check
bun src/execution/cli.ts dry-run GGAL buy 1 limit 5000
bun src/execution/cli.ts dry-run GGAL buy 1 market
bun test src/execution
bun run typecheck
```

`sim` parte de 200.000 ARS en memoria. Usa el último precio de la captura local del 12/12/2026 y las constantes de spread, comisión y redondeo del motor. No avanza el replay. Los límites que no cruzan quedan pendientes hasta que se cancelan. Reiniciar la instancia borra sus posiciones. `dry-run` fuerza modo offline incluso si el YAML dice paper. Ambos registran la estimación local en `out/execution/orders.jsonl`. El token se sustituye por un marcador. Los precios de ejemplo sirven para probar el formato.

## 2. Confirmar la señal del simulador con IOL

**Bloqueante antes de habilitar paper.** La [documentación de IOL](https://api.iolinversiones.com/llms.txt) describe `GET /broker/accounts/AR/balances` sin garantizar un indicador de entorno. El adaptador exige `meta.environment === "simulator"` en esa respuesta. Es una condición de seguridad propuesta que se probó con un fake. No se verificó que IOL la ofrezca. El campo `account` de positions identifica el país.

Confirmá con el organizador el dominio y el indicador de servidor que distingue la cuenta simulada. Si difieren, adaptá la validación de dominio en `config.ts`, el chequeo de solo lectura en `paper.ts` y el fake de pruebas al contrato confirmado. Sin evidencia inequívoca, mantené `mode: sim`. Nunca reemplaces esa verificación por una variable local ni uses credenciales de producción.

## 3. Preparar el entorno

Inyectá desde el gestor de secretos de la sesión `IOL_ACCESS_TOKEN` vigente o el par `IOL_USERNAME` y `IOL_PASSWORD` exclusivo del simulador. Con el par, el cliente obtiene un bearer mediante `POST /auth/token` con grant password. No guardes credenciales en archivos, incluido .env. Arrancá Bun con `--no-env-file` para impedir la carga automática.

```sh
export IOL_ENV=simulator
export IOL_OPEN_DATE="$(TZ=America/Argentina/Buenos_Aires date +%F)"
# Ingresá el patrimonio real de apertura de la jornada en ARS, sin separadores de miles.
read IOL_OPEN_EQUITY_ARS
export IOL_OPEN_EQUITY_ARS
bun --no-env-file src/execution/cli.ts check
```

Renová fecha y patrimonio cada jornada. El cálculo usa el total de efectivo T1 en pesos más las posiciones valuadas en ARS. Confirmá que esos campos sean comparables al patrimonio de apertura y que no haya aportes, retiros ni otras órdenes pendientes. El cliente rechaza saldo comprometido T1. Revisá los límites de `config/execution.yaml` con el dueño. Los valores iniciales son supuestos locales. El porcentaje está en puntos porcentuales. Las validaciones usan estimaciones previas al envío. Una orden market puede ejecutarse a otro precio.

## 4. Primera orden mínima, solo en el simulador confirmado

Poné `kill_switch: true`, cambiá `mode` a `iol-paper`, mantené `account: simulator` y volvé a ejecutar check. Check solo inspecciona configuración y presencia de variables. Para probar la lectura con el corte activo, ejecutá

```sh
bun --no-env-file -e 'import {createExecutionAdapter} from "./src/execution/adapter"; console.log(await createExecutionAdapter().quote("GGAL"))'
```

Si la lectura confirma el entorno, verificá lote mínimo, símbolo BCBA, plazo T1 y precio límite autorizado por el dueño. Solo entonces desactivá el corte y ejecutá check otra vez. El ejemplo asume que el lote mínimo es una acción y requiere un precio aprobado en `PAPER_LIMIT_ARS`. La llamada a place **envía** la orden al simulador.

```ts
import { createExecutionAdapter } from "./src/execution/adapter"
import { loadConfig } from "./src/execution/config"

if (loadConfig().mode !== "iol-paper") throw Error("Revisá el modo")
const broker = createExecutionAdapter()
const receipt = await broker.place({
  symbol: "GGAL", side: "buy", quantity: 1, type: "limit",
  price: Number(process.env.PAPER_LIMIT_ARS)
})
console.log(receipt)
console.log(await broker.status(receipt.id))
```

El adaptador coteja comisión supuesta y comisión más IVA y derechos de mercado de `POST /broker/orders/estimate`. El POST de colocación usa el mismo cuerpo y una clave UUID v4. El estado se busca por `order_id` en `GET /broker/accounts/activities/operations` de hoy. Si la orden no figura o hay timeout, conciliá con IOL antes de reintentar. Cada nueva llamada a place genera otra clave.

## 5. Cortar

Cambiá `kill_switch` a `true` y guardá. Se relee al inicio de cada colocación y después de la estimación. No revierte solicitudes en tránsito ni cancela pendientes. Consultá el estado y usá `await broker.cancel(receipt.id)` para una pendiente confirmada. La cancelación exige la misma verificación remota y sigue disponible con el corte activo. Al terminar, volvé a `mode: sim`, recreá el adaptador y eliminá las variables sensibles de la sesión.
