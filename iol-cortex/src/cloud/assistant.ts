// Core determinístico del asistente para la nube (sin fs). Intents por palabras clave sobre las cotizaciones
// del simulador y el estado del replay. Nunca inventa números ni envía órdenes reales.
const NAMES: Record<string, string> = { GGAL: "Grupo Financiero Galicia", YPFD: "YPF", PAMP: "Pampa Energía", ALUA: "Aluar", TXAR: "Ternium Argentina", BMA: "Banco Macro" }
const ALIAS: Record<string, string> = { galicia: "GGAL", ypf: "YPFD", pampa: "PAMP", aluar: "ALUA", ternium: "TXAR", macro: "BMA" }
const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim()
const num = (n: number, d = 2) => n.toLocaleString("es-AR", { minimumFractionDigits: d, maximumFractionDigits: d })
const pct = (n: number) => (n >= 0 ? "+" : "−") + Math.abs(n).toLocaleString("es-AR", { maximumFractionDigits: 1, minimumFractionDigits: 1 }) + "%"

export type Msg = { userId: string; channel: "web" | "whatsapp"; text: string; name?: string }
export type Reply = { reply: string; actions: { type: string; [k: string]: unknown }[] }

export function createAssistant(quotes: Record<string, any>, live: () => any) {
  return async function handleMessage(m: Msg): Promise<Reply> {
    const t = norm(m.text)
    const words = t.split(/[^a-z0-9]+/)
    const sym = Object.keys(NAMES).find((s) => words.includes(s.toLowerCase())) ?? Object.entries(ALIAS).find(([a]) => t.includes(a))?.[1]
    if (sym && quotes[sym]) {
      const q = quotes[sym]
      return { reply: `${NAMES[sym]} (${sym}): último $${num(q.last)} (${pct(q.variationPct)} vs. cierre $${num(q.prevClose)}). Rango $${num(q.low)}–$${num(q.high)}. Compra $${num(q.bid?.price ?? 0)} / venta $${num(q.ask?.price ?? 0)}. Datos del simulador HackaIOL.`, actions: [{ type: "cotizacion", symbol: sym }] }
    }
    if (/(resumen|estado|como va|pnl|p&l|ganancia|cartera)/.test(t)) {
      const s = live()
      return { reply: `Reproducción en vivo: vela ${s.index}/${s.total}, gate de costo ${s.gate ? "activo" : "apagado"}. Seguila en /cortex/live. Todo es simulado: no se envían órdenes reales.`, actions: [{ type: "resumen" }] }
    }
    if (/(compra|vend|orden|operar)/.test(t))
      return { reply: "En la nube Cortex opera sólo en simulación (dry-run): no envío órdenes reales. Puedo darte cotizaciones o el resumen de la reproducción.", actions: [{ type: "orden.rechazada" }] }
    return { reply: `Hola${m.name ? " " + m.name : ""}, soy el asistente de IOL Cortex. Preguntame por un papel (GGAL, YPF, Pampa, Aluar, Ternium, Macro) o pedime un "resumen".`, actions: [{ type: "conversación" }] }
  }
}
