import { createExecutionAdapter, type Order } from "./adapter"
import { credentials, loadConfig, missing } from "./config"

async function main() {
  const [command, symbol, side, qty, type, price, ...extra] = Bun.argv.slice(2)
  const c = loadConfig()
  if (command === "check") {
    console.log("Modo", c.mode, "| Cuenta", c.account, "| API", c.base_url)
    console.log("Límites", c.max_order_ars, "ARS/orden,", c.max_position_pct + "% por posición,", c.max_daily_loss_ars, "ARS de pérdida diaria")
    console.log("Símbolos", c.allowed_symbols.join(", "), "| kill_switch", c.kill_switch)
    console.log("Credenciales en entorno", credentials(process.env) ? "sí" : "no")
    const gaps = missing(process.env)
    if (c.mode !== "iol-paper") gaps.push("mode iol-paper")
    if (c.kill_switch) gaps.push("desactivar kill_switch")
    gaps.push("confirmación remota del simulador (check es local)")
    console.log("Falta para iol-paper", gaps.join(", "))
    return
  }
  if (command !== "dry-run" || !symbol || !["buy", "sell"].includes(side) || extra.length ||
      !(type === "limit" ? price !== undefined : type === "market" && price === undefined))
    throw Error("Uso: check | dry-run SYM buy|sell qty limit precio | dry-run SYM buy|sell qty market")
  const order = { symbol: symbol.toUpperCase(), side, quantity: Number(qty),
    ...(type === "limit" ? { type, price: Number(price) } : { type }) } as Order
  const adapter = createExecutionAdapter({ config: () => ({ ...loadConfig(), mode: "dry-run" }) })
  console.log(JSON.stringify((await adapter.place(order)).request, null, 2))
}

main().catch(e => { console.error(e.message); process.exitCode = 1 })
