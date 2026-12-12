import { replay, preview, type Rules } from "./engine"
import demo from "./synthetic.json"
declare const BOTCHINO_RULES: Rules

const get = (id: string) => document.getElementById(id)!
const status = get("status"),
  cards = get("cards"),
  history = get("history")
const empty = status.textContent
const fmt = (n: number) => n.toLocaleString("es-AR", { maximumFractionDigits: 2 })
function add(parent: HTMLElement, tag: string, text = "", cls = "") {
  const el = document.createElement(tag)
  el.textContent = text
  el.className = cls
  parent.append(el)
  return el
}
function reset() {
  cards.replaceChildren()
  history.replaceChildren()
  status.className = ""
  status.textContent = empty
  ;(get("file") as HTMLInputElement).value = ""
}
function render(input: typeof demo & Parameters<typeof preview>[0]) {
  reset()
  if (!input.frames) {
    const rankings = preview(input)
    if (!rankings.length) throw Error("Sin ranking")
    status.textContent =
      "Sólo ranking importado · Faltan saldo T0, cartera y puntas BCBA T1. Sin órdenes."
    for (const data of rankings) {
      const card = add(cards, "section")
      add(card, "h2", data.currency + " · " + data.generated)
      for (const r of data.rows)
        add(
          card,
          "div",
          r.simbolo +
            " · " +
            r.variacionVentanaPct +
            "% · " +
            r.ventanaRealMin +
            " min · Negociado " +
            fmt(r.montoVentana),
          "line",
        )
      if (!data.rows.length) add(card, "p", "Sin universo elegible")
      for (const note of data.notes) add(card, "p", note)
    }
    return
  }
  const { goals, orders, journal, stopped } = replay(input.frames, BOTCHINO_RULES)
  status.textContent =
    (input.synthetic === true ? "EJEMPLO SINTÉTICO" : "CAPTURAS IMPORTADAS") +
    " · " +
    (stopped ? "FRENO · " + stopped : "Órdenes locales " + orders.length + " · Sin ejecución automática")
  if (stopped) status.className = "error"
  const last = journal.findLast((j) => j.entries.length === 2)
  for (const e of last?.entries ?? []) {
    const card = add(cards, "section")
    const goal = goals[e.currency]!
    add(card, "h2", e.currency + " · Bloque " + last!.block + " · " + last!.at)
    add(card, "strong", fmt(e.V))
    add(card, "p", "Camino " + fmt(e.path) + " · Objetivo " + fmt(e.target))
    add(card, "small", "Inicio " + goal.T0 + " · V0 " + fmt(goal.V0))
    add(card, "div", "Disponible " + fmt(e.available) + " · Reserva " + fmt(e.reserved), "line")
    add(card, "p", e.notes.join(" · "))
  }
  if (orders.length) {
    const labels = {
      open: "abierta",
      partial: "parcial",
      cancelRequested: "cancelación pendiente",
      cancelled: "cancelada",
      rejected: "rechazada",
      filled: "ejecutada",
      confirmation: "requiere confirmación",
    }
    add(history, "h2", "Órdenes simuladas")
    for (const o of orders)
      add(
        history,
        "div",
        o.id +
          " · " +
          o.symbol +
          " · " +
          fmt(o.amount) +
          " " +
          o.currency +
          " · Límite T1 " +
          o.limit_price +
          " · " +
          labels[o.status] +
          " · Ejecutado " +
          fmt(o.filled),
        "line",
      )
  }
  if (journal.length) add(history, "h2", "Bitácora")
  for (const j of journal.reverse()) {
    const box = add(history, "details") as HTMLDetailsElement
    box.open = j === last
    add(box, "summary", j.at + " ART · Bloque " + j.block)
    for (const event of j.events) add(box, "p", event)
    for (const e of j.entries) {
      add(box, "b", e.currency + " · Valor " + fmt(e.V) + " / camino " + fmt(e.path))
      add(box, "p", e.notes.join(" · "))
      for (const [i, r] of e.top.entries())
        add(
          box,
          "div",
          i +
            1 +
            ". " +
            r.simbolo +
            " · " +
            r.variacionVentanaPct +
            "% · " +
            r.ventanaRealMin +
            " min · Negociado " +
            fmt(r.montoVentana),
          "line",
        )
    }
  }
}
get("demo").onclick = () => render(demo)
get("clear").onclick = reset
get("file").onchange = async (event) => {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (!file) return
  try {
    render(JSON.parse(await file.text()))
  } catch {
    reset()
    status.textContent = "Archivo inválido. Se requiere JSON de capturas."
    status.className = "error"
  }
}
