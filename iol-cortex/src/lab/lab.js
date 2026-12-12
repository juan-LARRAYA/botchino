"use strict"
const $ = (id) => document.getElementById(id)
const fmt = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 })
const ars = (n) => (n == null ? "—" : (n < 0 ? "−$" : "$") + fmt.format(Math.abs(n)))
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c])
const sign = (n) => (n > 0 ? "positive" : n < 0 ? "negative" : "")
const PALETTE = ["#5fe0b5", "#7fb4ff", "#f4c06a", "#c79bff", "#ff8b87", "#6fd3e8", "#e3e88f", "#ffa9d6", "#9aa9b9", "#b7f08a"]
const state = { strategies: [], symbols: {}, strategy: null, version: null, tf: "1d", months: 12, charts: [] }
const changeText = (c) => (c && Object.keys(c).length ? Object.entries(c).map(([k, v]) => `${k} ${v.from}→${v.to}`).join(", ") : "—")
const slug = (s) => "s-" + s.replace(/\s+/g, "-")
const day = (t) => new Date((t - 3 * 3600) * 1000).toISOString().slice(0, 10)
const timeFmt = (t) => {
  const d = new Date((t - 3 * 3600) * 1000).toISOString()
  return state.tf === "1m" ? d.slice(11, 16) : d.slice(8, 10) + "/" + d.slice(5, 7) + "/" + d.slice(2, 4)
}

async function init() {
  const [strategies, symbols] = await Promise.all([fetch("/api/strategies").then((r) => r.json()), fetch("/api/symbols").then((r) => r.json())])
  state.strategies = strategies
  state.symbols = symbols
  const pick = strategies.find((s) => s.engine === "learning") ?? strategies[0]
  selectStrategy(pick.id, pick.versions.at(-1).id)
  bind()
  setPreset(12)
  run()
}

function renderTree() {
  $("tree").innerHTML = state.strategies
    .map((s) => {
      const open = s.id === state.strategy.id
      const active = s.versions.find((v) => v.status === "activa")
      const items = open
        ? `<ul class="versions" role="listbox">${[...s.versions]
            .reverse()
            .map(
              (v) => `<li role="option" data-v="${esc(v.id)}" aria-selected="${v.id === state.version}">
            <div class="row1"><span>${esc(v.id)}${v.parent != null ? ` <small>← v${v.parent}</small>` : ""}</span><span class="pill ${slug(v.status)}">${esc(v.status)}</span></div>
            <div class="chg">${esc(changeText(v.change))}</div>
            <div class="by">${esc(v.author)} · ${esc(v.decision)}</div></li>`,
            )
            .join("")}</ul>`
        : ""
      return `<div class="strat ${open ? "open" : ""}"><button data-s="${esc(s.id)}"><span>${esc(s.name)}</span><small>${s.versions.length} v · ${esc(active?.id ?? "—")}</small></button>${items}</div>`
    })
    .join("")
}

function selectStrategy(id, version) {
  state.strategy = state.strategies.find((s) => s.id === id)
  state.version = version ?? state.strategy.versions.at(-1).id
  const s = state.strategy
  $("title").innerHTML = `${esc(s.name)} <small>${esc(s.engine)} · ${esc(s.kind)} · ${esc(state.version)}</small>`
  renderTree()
  renderSymbols()
}

function renderSymbols() {
  const s = state.strategy
  const all = state.symbols[state.tf] ?? []
  const list = s.symbols === "*" ? all : all.filter((x) => s.symbols.includes(x))
  const prev = $("symbol").value
  $("symbol").innerHTML = list.length ? list.map((x) => `<option>${x}</option>`).join("") : `<option value="">sin datos</option>`
  $("symbol").value = list.includes(prev) ? prev : list.includes("GGAL") ? "GGAL" : list[0] ?? ""
}

function setPreset(m) {
  state.months = m
  document.querySelectorAll("#presets button").forEach((b) => b.setAttribute("aria-pressed", String(Number(b.dataset.m) === m)))
  // Hoy es parcial: el diario termina ayer.
  const to = new Date(Date.now() - 3 * 3600e3 - 86400e3)
  const from = new Date(to)
  from.setUTCMonth(from.getUTCMonth() - m)
  $("to").value = to.toISOString().slice(0, 10)
  $("from").value = from.toISOString().slice(0, 10)
}

function bind() {
  $("tree").addEventListener("click", (e) => {
    const v = e.target.closest("[data-v]")
    const s = e.target.closest("[data-s]")
    if (v) { state.version = v.dataset.v; selectStrategy(state.strategy.id, state.version); run() }
    else if (s) { selectStrategy(s.dataset.s); run() }
  })
  $("tf").addEventListener("click", (e) => {
    const b = e.target.closest("button")
    if (!b) return
    state.tf = b.dataset.tf
    document.querySelectorAll("#tf button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)))
    $("presets").style.display = state.tf === "1d" ? "" : "none"
    if (state.tf === "1m") { $("from").value = ""; $("to").value = "" } else setPreset(state.months)
    renderSymbols()
    run()
  })
  $("presets").addEventListener("click", (e) => {
    const b = e.target.closest("button")
    if (b) { setPreset(Number(b.dataset.m)); run() }
  })
  $("form").addEventListener("submit", (e) => { e.preventDefault(); run() })
  $("progress").addEventListener("click", (e) => {
    const tr = e.target.closest("tr[data-v]")
    if (tr) { state.version = tr.dataset.v; selectStrategy(state.strategy.id, state.version); run() }
  })
}

async function run() {
  const symbol = $("symbol").value
  if (!symbol) return warn([], "Sin datos " + (state.tf === "1d" ? "diarios" : "de 1 minuto") + " para esta estrategia")
  $("run").disabled = true
  const s = state.strategy
  const idx = s.versions.findIndex((v) => v.id === state.version)
  const n = Number($("last").value)
  const versions = s.versions.slice(Math.max(0, idx - n + 1), idx + 1).map((v) => v.id)
  const body = { strategyId: s.id, symbol, timeframe: state.tf, from: $("from").value || undefined, to: $("to").value || undefined, versions: versions.join(","), selected: state.version }
  try {
    const r = await fetch("/api/compare", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((x) => x.json())
    if (r.error && !r.rows) throw Error(r.error)
    render(r)
  } catch (e) {
    warn([], e.message)
  } finally {
    $("run").disabled = false
  }
}

function warn(list, error) {
  $("warnings").innerHTML = (error ? `<div class="warn err">${esc(error)}</div>` : "") + list.map((w) => `<div class="warn">⚠ ${esc(w)}</div>`).join("")
}

function chart(id, opts = {}) {
  return LightweightCharts.createChart($(id), {
    autoSize: true,
    layout: { background: { color: "#12181f" }, textColor: "#9aa9b9", fontSize: 11, attributionLogo: false },
    localization: { timeFormatter: timeFmt, priceFormatter: (n) => "$" + fmt.format(n) },
    timeScale: { timeVisible: state.tf === "1m", secondsVisible: false, tickMarkFormatter: timeFmt, borderColor: "#26313c" },
    rightPriceScale: { borderColor: "#26313c" },
    grid: { vertLines: { color: "#1a222b" }, horzLines: { color: "#222c36" } },
    ...opts,
  })
}

const delta = (d) => `<td class="${sign(d)}">${d == null ? "—" : (d > 0 ? "▲ " : d < 0 ? "▼ " : "") + ars(d)}</td>`

function render(r) {
  const sel = r.selected
  const errors = r.rows.filter((x) => x.error).map((x) => `${x.versionId}: ${x.error}`)
  warn(sel?.dataWarnings ?? [], errors[0])
  $("updated").textContent = `${r.symbol} · ${r.timeframe} · ${r.from} → ${r.to}`
  const m = sel?.metrics
  $("kpis").innerHTML = m
    ? `<span>${esc(sel.versionId)}</span><span>neto <b class="${sign(m.netPnl)}">${ars(m.netPnl)}</b> (${fmt.format(m.netPct)}%)</span><span>ops <b>${m.trades}</b></span>${sel.timeframe === "1m" ? `<span>bloqueos por costo <b>${m.costGateBlocked}</b></span>` : ""}<span>ganadoras <b>${fmt.format(m.winRatePct)}%</b></span><span>comisiones <b>${ars(m.fees)}</b></span><span>DD <b>${fmt.format(m.maxDrawdownPct)}%</b></span><span>exposición <b>${fmt.format(m.avgExposurePct)}%</b></span>`
    : ""
  $("chartNote").textContent = sel?.ok ? `${sel.versionId} · ${sel.fills.length} fills · ${m.bars} velas` : ""
  for (const c of state.charts) c.remove()
  state.charts = []
  // Precio + marcadores de la versión seleccionada
  if (sel?.ok) {
    const pc = chart("price")
    const candles = pc.addSeries(LightweightCharts.CandlestickSeries, {
      upColor: "#3fbf95", downColor: "#e0706b", borderVisible: false, wickUpColor: "#3fbf95", wickDownColor: "#e0706b", priceLineVisible: false,
    })
    candles.setData(sel.priceSeries.map((b) => ({ time: b.time, open: b.open, high: b.high, low: b.low, close: b.close })))
    const seen = new Set()
    const dense = sel.fills.length > 40
    const markers = sel.fills
      .map((f) => ({
        time: f.time,
        position: f.side === "buy" ? "belowBar" : "aboveBar",
        color: f.side === "buy" ? "#5fe0b5" : f.pnl > 0 ? "#7fb4ff" : "#ff8b87",
        shape: f.side === "buy" ? "arrowUp" : "arrowDown",
        text: dense ? "" : f.side === "buy" ? "C" : f.pnl != null ? (f.pnl >= 0 ? "+" : "−") + fmt.format(Math.abs(Math.round(f.pnl))) : "V",
      }))
      .filter((x) => { const k = x.time + x.shape; if (seen.has(k)) return false; seen.add(k); return true })
      .sort((a, b) => a.time - b.time)
    LightweightCharts.createSeriesMarkers(candles, markers)
    pc.timeScale().fitContent()
    state.charts.push(pc)
  }
  // Equity superpuesta (neto vs capital, para comparar versiones con distinto capital)
  const ec = chart("equity")
  const legend = []
  r.curves.forEach((c, i) => {
    const row = r.rows.find((x) => x.versionId === c.versionId)
    const cap = row?.metrics?.capital ?? 0
    const color = PALETTE[i % PALETTE.length]
    const isSel = c.versionId === sel?.versionId
    const s = ec.addSeries(LightweightCharts.LineSeries, { color, lineWidth: isSel ? 3 : 1.5, priceLineVisible: false, lastValueVisible: isSel, title: isSel ? c.versionId : "" })
    s.setData(c.equity.map((p) => ({ time: p.time, value: Math.round((p.value - cap) * 100) / 100 })))
    legend.push(`<span><i style="background:${color}"></i>${esc(c.versionId)} ${ars(row?.metrics?.netPnl)}</span>`)
  })
  ec.timeScale().fitContent()
  state.charts.push(ec)
  $("legend").innerHTML = `<span>Neto acumulado por versión:</span>` + legend.join("")
  // Posición (valor al bid) de la seleccionada
  if (sel?.ok) {
    const xc = chart("position", { rightPriceScale: { borderColor: "#26313c", scaleMargins: { top: 0.1, bottom: 0 } } })
    const h = xc.addSeries(LightweightCharts.HistogramSeries, { color: "#5fe0b555", priceLineVisible: false, lastValueVisible: false })
    h.setData(sel.position.map((p) => ({ time: p.time, value: p.value })))
    xc.timeScale().fitContent()
    state.charts.push(xc)
  }
  // Tabla de progreso
  $("progress").innerHTML =
    `<thead><tr><th>Versión</th><th>Estado</th><th>Cambio</th><th>Neto</th><th>Ops</th><th>% ganadoras</th><th>Comisiones</th><th>Drawdown</th><th>Exposición</th><th>Δ vs padre</th><th>Δ vs anterior</th></tr></thead><tbody>` +
    r.rows
      .map((x) => {
        const m = x.metrics
        return `<tr data-v="${esc(x.versionId)}" class="${x.versionId === sel?.versionId ? "sel" : ""}">
        <td>${esc(x.versionId)}${x.parent != null ? ` <small>← v${x.parent}</small>` : ""}</td>
        <td><span class="pill ${slug(x.status)}">${esc(x.status)}</span></td>
        <td class="chg">${esc(changeText(x.change))}</td>
        ${m ? `<td class="${sign(m.netPnl)}">${ars(m.netPnl)}</td><td>${m.trades}</td><td>${fmt.format(m.winRatePct)}%</td><td>${ars(m.fees)}</td><td>${fmt.format(m.maxDrawdownPct)}%</td><td>${fmt.format(m.avgExposurePct)}%</td>${delta(x.deltaParent)}${delta(x.deltaNet)}` : `<td colspan="8" class="negative">${esc(x.error)}</td>`}
      </tr>`
      })
      .join("") +
    "</tbody>"
}

init().catch((e) => warn([], e.message))
