"use strict"
const $ = (id) => document.getElementById(id)
const fmt = new Intl.NumberFormat("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const whole = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 0 })
const clock = new Intl.DateTimeFormat("es-AR", {
  timeZone: "America/Argentina/Buenos_Aires",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
})
const time = (t) => clock.format(new Date(t * 1000))
const escapeHTML = (v) =>
  String(v).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;")
const key = (p) => p.market + ":" + p.symbol
const money = (n) => (n == null ? "—" : (n < 0 ? "−$" : "$") + fmt.format(Math.abs(n)))
const signed = (n) => (n == null ? "—" : n > 0 ? "+" + money(n) : money(n))
const pct = (n) => (n == null ? "—" : fmt.format(n * 100) + "%")
const tone = (n) => (n > 0 ? "positive" : n < 0 ? "negative" : "")
const net = (n) => `<span class="${tone(n)}">${signed(n)}</span>`
const colors = ["#69dbb5", "#f6bb69", "#ba9bff", "#65baff", "#f58ba9", "#d7ed7e"]
const hidden = new Set()
let tab = new URLSearchParams(location.search).get("tab") || "vivo"
let report,
  selected,
  sort = 0,
  priceChart,
  equityChart,
  saving = false,
  view = new URLSearchParams(location.search).get("vista") === "gate" ? "gate" : "shadow"
const shadow = () => view === "shadow"
const color = (id) => colors[report.strategies.findIndex((s) => s.id === id) % colors.length]
const dot = (id) => `<i class="dot" style="--c:${color(id)}"></i>${escapeHTML(id)}`
const same = (a, b) => b && key(a) === key(b) && a.strategyId === b.strategyId
const active = (c) => c.eligible || c.skipReason === "paused"
// La vista sombra superpone la corrida sin gate sobre la celda o el total.
const v = (x) => (shadow() && x.shadow ? { ...x, ...x.shadow } : x)
const events = () => (shadow() ? report.shadowEvents ?? [] : report.events)

function kpi() {
  const { account, byStrategy } = report.totals
  const s = account.shadow
  $("avoided").textContent = money(account.avoidedLoss)
  $("avoided").className = account.avoidedLoss < 0 ? "negative" : ""
  $("avoidedSub").innerHTML =
    `<span>Sombra <b class="${tone(s.netPnl)}">${signed(s.netPnl)}</b></span>` +
    `<span><b>${s.trades}</b> ops.</span>` +
    `<span>Comisión <b>${money(s.fees)}</b></span>` +
    `<span>Bloqueos <b>${account.costGateBlocked}</b></span>`
  const max = Math.max(1, ...report.strategies.map((x) => Math.abs(byStrategy[x.id].avoidedLoss)))
  $("byStrategy").innerHTML = report.strategies
    .map((x) => {
      const t = byStrategy[x.id]
      const w = (100 * Math.abs(t.avoidedLoss)) / max
      return `<div class="bar-row"><span>${dot(x.id)}</span>
        <div><div class="track"><div class="fill" style="width:${w}%;--c:${t.avoidedLoss >= 0 ? color(x.id) : "var(--red)"}"></div></div>
        <span class="ops">${t.shadow.trades} ops. sombra · ${t.costGateBlocked} bloqueos</span></div>
        <span class="val ${t.avoidedLoss < 0 ? "negative" : ""}">${money(t.avoidedLoss)}</span></div>`
    })
    .join("")
}

function overview() {
  const { analysis, universe } = report
  const a = v(report.totals.account)
  const { mode, symbols, auto } = universe.selection
  const manual = mode === "manual"
  for (const b of $("mode").children) b.setAttribute("aria-pressed", String(b.dataset.mode === mode))
  const sorted = [...analysis].sort((x, y) => (y.edge ?? -Infinity) - (x.edge ?? -Infinity))
  const operating = sorted.filter((r) => r.selected && r.passed).length
  $("rank").textContent =
    (manual ? "Manual" : "Auto · top " + auto.top_n + " por ventaja neta") +
    " · " +
    sorted.length +
    " papeles · " +
    operating +
    " operando · " +
    universe.markets.filter((m) => m.enabled).map((m) => m.id).join(", ")
  const state = (r) =>
    r.discarded
      ? ["Descartado", "bad"]
      : r.selected && r.passed
        ? ["Operando", "ok"]
        : r.passed
          ? ["Fuera del top", "warn"]
          : ["Bloqueado por costo", "warn"]
  $("universe").innerHTML = sorted
    .map((r) => {
      const checked = symbols.includes(r.symbol) || symbols.includes(key(r))
      const control = manual ? `<input type="checkbox" value="${escapeHTML(key(r))}" ${checked ? "checked" : ""}>` : ""
      const [label, cls] = state(r)
      return `<div class="chip ${cls === "ok" ? "on" : ""}"><label>${control}${escapeHTML(r.symbol)} <small>${escapeHTML(r.market)}</small></label>
        <span class="mono">Ventaja <span class="${tone(r.edge)}">${pct(r.edge)}</span> · Costo ${pct(r.cost)}</span>
        <span class="st"><span class="pill ${cls}">${label}</span></span></div>`
    })
    .join("")
  $("analysis").innerHTML =
    `<thead><tr><th>Papel</th><th>Mov. ${report.horizonBars} velas</th><th>Spread</th><th>Ida y vuelta</th><th>Ventaja neta</th><th>Ask 5 niv.</th><th>Volumen</th><th class="left">Motivo</th></tr></thead><tbody>` +
    sorted
      .map(
        (r) => `<tr><td><b>${escapeHTML(r.symbol)}</b> · ${escapeHTML(r.market)}</td>
        <td>${pct(r.expected)}</td><td>${pct(r.spread)}</td><td>${pct(r.cost)}</td><td class="${tone(r.edge)}">${pct(r.edge)}</td>
        <td>${whole.format(r.depth)} u.</td><td>${whole.format(r.volume)} u.</td>
        <td class="left">${escapeHTML(r.reason || "—")}</td></tr>`,
      )
      .join("") +
    "</tbody>"
  const metrics = [
    ["Capital", money(a.capital)],
    ["Neto del día", net(a.netPnl)],
    ["Operaciones", a.trades + " ops."],
    ["Comisiones", money(a.fees)],
    shadow() ? ["Caída máxima", fmt.format(a.maxDrawdownPct) + "%"] : ["Exposición", money(a.exposure)],
    shadow() ? ["Exposición fin", money(a.exposure)] : ["Bloqueos de costo", a.costGateBlocked],
  ]
  $("metrics").innerHTML = metrics.map(([k, x]) => `<div><small>${k}</small><strong>${x}</strong></div>`).join("")
  $("source").textContent =
    "Captura IOL · Spread de foto fija · Comisión " +
    pct(report.feeRate) +
    " por lado · Ejecución a la apertura siguiente · Valuación al bid · ARS"
}

function status(c) {
  if (!c.eligible) return ["Pausada", ""]
  if (c.halted) return ["Pérdida diaria", "bad"]
  if (c.position) return ["En posición", "ok"]
  if (c.trades) return ["Operó", "ok"]
  if (!shadow() && c.costGateBlocked) return ["Bloqueada por costo", "warn"]
  return ["Esperando señal", ""]
}

function rows() {
  const cells = report.cells
    .filter(active)
    .map(v)
    .sort((a, b) => sort * (a.netPnl - b.netPnl))
  $("active").textContent =
    cells.length +
    " combinaciones · " +
    cells.filter((c) => c.trades || c.position).length +
    " con actividad · " +
    cells.filter((c) => c.position).length +
    " posiciones"
  $("sort").textContent = "Neto " + (sort === 1 ? "↑" : sort === -1 ? "↓" : "↕")
  $("rows").innerHTML =
    cells
      .map((c) => {
        const p = c.position,
          last = c.lastSignals.at(-1)
        const [label, cls] = status(c)
        const index = report.cells.findIndex((x) => same(x, c))
        return `<tr tabindex="0" data-index="${index}" aria-selected="${!!same(c, selected)}">
      <td>${dot(c.strategyId)} <small style="display:inline">v${escapeHTML(c.version)}</small></td><td class="left">${escapeHTML(c.symbol)}</td>
      <td class="left"><span class="pill ${cls}">${label}</span></td>
      <td>${net(c.netPnl)}</td><td>${c.trades}</td><td>${c.trades ? pct(c.wins / c.trades) : "—"}</td>
      <td>${p ? p.qty + " u." : "—"}</td><td>${money(p?.entry)}</td><td>${p ? net(p.unrealized) : "—"}</td>
      <td>${money(p?.stop)}</td><td>${money(p?.target)}</td><td>${money(c.fees)}</td>
      <td class="left">${last ? time(last.time) + " · " + escapeHTML(last.reason) : "—"}</td></tr>`
      })
      .join("") || '<tr><td colspan="13" class="left">Sin estrategias para esta selección</td></tr>'
}

function chart(id) {
  return LightweightCharts.createChart($(id), {
    autoSize: true,
    layout: { background: { color: "#12181f" }, textColor: "#9aa9b9", fontSize: 11 },
    localization: { timeFormatter: time, priceFormatter: (n) => "$" + fmt.format(n) },
    timeScale: { timeVisible: true, secondsVisible: false, tickMarkFormatter: time, borderColor: "#26313c" },
    rightPriceScale: { borderColor: "#26313c" },
    grid: { vertLines: { color: "#1a222b" }, horzLines: { color: "#222c36" } },
  })
}
function line(chart, data, color, width = 2) {
  const series = chart.addSeries(LightweightCharts.LineSeries, {
    color,
    lineWidth: width,
    priceLineVisible: false,
    lastValueVisible: false,
  })
  series.setData(data)
  return series
}
function price() {
  priceChart?.remove()
  priceChart = null
  $("legend").replaceChildren()
  $("title").textContent = "Sin papel seleccionado"
  if (!selected || !report.series[key(selected)]) return
  const cells = report.cells.filter((c) => c.eligible && key(c) === key(selected)).map(v)
  const data = report.series[key(selected)]
  $("title").textContent = selected.symbol + " · " + money(data.at(-1)?.value)
  priceChart = chart("price")
  const series = line(priceChart, data, "#b9d5ed")
  const markers = [],
    levels = []
  let fills = 0
  for (const c of cells) {
    const id = c.strategyId
    const button = document.createElement("button")
    button.innerHTML = dot(id) + ` <span class="mono">${c.fills.length}</span>`
    button.title = c.fills.length + " ejecuciones"
    button.setAttribute("aria-pressed", String(!hidden.has(id)))
    button.onclick = () => {
      if (hidden.has(id)) hidden.delete(id)
      else hidden.add(id)
      price()
    }
    $("legend").append(button)
    if (hidden.has(id)) continue
    for (const f of c.fills) {
      fills++
      const buy = f.side === "buy"
      markers.push({
        time: f.time,
        position: buy ? "belowBar" : "aboveBar",
        shape: buy ? "arrowUp" : "arrowDown",
        color: color(id),
        size: 1.4,
      })
    }
    if (!shadow())
      for (const e of report.events)
        if (same(e, c) && e.type === "Costo")
          markers.push({ time: e.time, position: "belowBar", shape: "circle", size: 0.5, color: color(id) })
    if (c.position)
      for (const [title, level] of [
        ["Stop", c.position.stop],
        ["Obj.", c.position.target],
      ]) {
        if (level == null) continue
        levels.push(level)
        series.createPriceLine({ price: level, color: color(id), lineStyle: 2, title: id + " " + title })
      }
  }
  $("legendText").textContent =
    (shadow() ? "▲ Compra · ▼ Venta · ┄ Stop / objetivo" : "▲ Compra · ▼ Venta · ● Entrada bloqueada por costo") +
    " · " +
    fills +
    " ejecuciones · Medio 60 s · Velas 1 min · ART"
  if (levels.length)
    series.applyOptions({
      autoscaleInfoProvider: (original) => {
        const info = original()
        if (info?.priceRange) {
          info.priceRange.minValue = Math.min(info.priceRange.minValue, ...levels)
          info.priceRange.maxValue = Math.max(info.priceRange.maxValue, ...levels)
        }
        return info
      },
    })
  LightweightCharts.createSeriesMarkers(
    series,
    markers.sort((a, b) => a.time - b.time),
  )
  requestAnimationFrame(() => priceChart?.timeScale().fitContent())
}

function equity() {
  equityChart?.remove()
  equityChart = chart("equity")
  const { account, byStrategy } = report.totals
  function plot(t, color, width) {
    line(
      equityChart,
      t.equity.map((p) => ({ time: p.time, value: p.value - t.capital })),
      color,
      width,
    )
  }
  $("equityKeys").innerHTML =
    report.strategies
      .map((s) => {
        const t = v(byStrategy[s.id])
        plot(t, color(s.id), 2)
        return `<span>${dot(s.id)} ${net(t.netPnl)}</span>`
      })
      .join("") + `<span><b>Cuenta</b> ${net(v(account).netPnl)}</span>`
  plot(v(account), "#eef4fa", 3)
  requestAnimationFrame(() => equityChart?.timeScale().fitContent())
}

function options(id, title, values) {
  const field = $(id),
    old = field.value
  field.replaceChildren(new Option(title, ""), ...values.map((x) => new Option(x, x)))
  if (values.includes(old)) field.value = old
  field.onchange = feed
}
function feed() {
  const filtered = events().filter(
    (e) =>
      (!$("strategy").value || e.strategyId === $("strategy").value) &&
      (!$("paper").value || e.symbol === $("paper").value) &&
      (!$("type").value || e.type === $("type").value),
  )
  $("feed").innerHTML = filtered.length
    ? "<table><thead><tr><th>ART</th><th>Estrategia</th><th>Papel</th><th>Evento</th><th>Motivo</th></tr></thead><tbody>" +
      filtered
        .slice()
        .reverse()
        .map(
          (e) =>
            `<tr><td>${time(e.time)}</td><td>${dot(e.strategyId)}</td><td>${escapeHTML(e.symbol)}</td><td class="${e.type === "Costo" ? "watch" : e.type === "Ejecución" ? "positive" : ""}">${escapeHTML(e.type)}</td><td>${escapeHTML(e.reason)}</td></tr>`,
        )
        .join("") +
      "</tbody></table>"
    : "<small>Sin eventos</small>"
}

function matrix() {
  const {
    universe: { symbols },
    strategies,
    cells,
    totals,
  } = report
  const tint = (n) => (n > 0 ? "#5fe0b51c" : n < 0 ? "#ff8b871a" : "transparent")
  const tile = (raw) => {
    if (raw.eligible === false) return `<td><small>${escapeHTML(raw.skipReason)}</small></td>`
    const c = v(raw)
    const extra = shadow()
      ? ""
      : `<small class="positive">evita ${money(raw.avoidedLoss)}</small>` +
        (raw.costGateBlocked ? `<small class="watch">⊘ ${raw.costGateBlocked}</small>` : "")
    return `<td class="cell" style="--t:${tint(c.netPnl)}">${net(c.netPnl)}<small>${c.trades} ops.</small>${extra}</td>`
  }
  $("matrixHint").textContent = shadow() ? "Neto · ops. · ARS" : "Neto · ops. · pérdida evitada · ⊘ bloqueos"
  $("matrix").innerHTML =
    "<table><thead><tr><th>Estrategia</th>" +
    symbols.map((p) => "<th>" + escapeHTML(p.symbol) + "<small>" + escapeHTML(p.market) + "</small></th>").join("") +
    "<th>Total</th></tr></thead><tbody>" +
    strategies
      .map(
        (s) =>
          "<tr><td>" +
          dot(s.id) +
          "</td>" +
          cells
            .filter((c) => c.strategyId === s.id)
            .map(tile)
            .join("") +
          tile(totals.byStrategy[s.id]) +
          "</tr>",
      )
      .join("") +
    "</tbody><tfoot><tr><td>Cuenta</td>" +
    symbols.map((p) => tile(totals.bySymbol[key(p)])).join("") +
    tile(totals.account) +
    "</tr></tfoot></table>"
  $("scope").innerHTML = strategies
    .map((s) => {
      const { markets, symbols, exclude } = s.applies_to
      const scope =
        markets.join(", ") +
        " · " +
        (symbols === "*" ? "Todos" : symbols.join(", ")) +
        (exclude.length ? " excepto " + exclude.join(", ") : "")
      const on = s.enabled !== false
      return `<div><button class="switch" data-toggle="${escapeHTML(s.id)}" aria-pressed="${on}">${on ? "Activa" : "Desactivada"}</button>${dot(s.id)} · <span class="mono">${money(s.capital)}</span><small>${escapeHTML(scope)}</small><small>Posición ≤ ${s.max_position_pct}% · Pérdida ≤ ${s.max_daily_loss_pct}%</small></div>`
    })
    .join("")
}

const CAP_PARTS = [
  ["deployed", "Desplegado", "var(--mint)"],
  ["reserve", "Reserva", "var(--amber)"],
  ["idleToCaucion", "En caución", "#7aa7ff"],
  ["idleCash", "Efectivo", "var(--faint)"],
]
function capital() {
  const c = report.capital
  if (!c) return ($("capital").hidden = true)
  $("capital").hidden = false
  const a = c.allocation
  for (const b of $("riskProfile").children) b.setAttribute("aria-pressed", String(b.dataset.profile === c.profile))
  const parts = { ...a, reserve: a.cashReserve + a.reservedForSignals }
  $("capBar").innerHTML = CAP_PARTS.map(
    ([k, label, col]) => `<span title="${label} ${money(parts[k])}" style="width:${(100 * parts[k]) / a.capital}%;background:${col}"></span>`,
  ).join("")
  $("capKeys").innerHTML = CAP_PARTS.map(
    ([k, label, col]) => `<span><i style="background:${col}"></i>${label} <b>${money(parts[k])}</b></span>`,
  ).join("")
  const asOf = new Date(c.caucion.as_of).toLocaleString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", hourCycle: "h23", dateStyle: "short", timeStyle: "short" })
  $("capitalHint").textContent = "Perfil " + c.profile + " · capital " + money(a.capital)
  const operating = conn?.mode === "operate"
  $("capInfo").innerHTML =
    `<span>Caución ${a.termDays} día · TNA <b>${a.tna.toFixed(1)}%</b> (neta ${a.netTna.toFixed(1)}%, costo ${c.caucion.cost_pct_annual}% anual supuesto) · dato ${escapeHTML(c.caucion.source)} ${asOf}</span>` +
    `<span>Rendimiento estimado <b>${money(a.expectedDailyYieldArs)}</b>/día · <b>${money(c.periodYieldArs)}</b> en el período (${c.days} día${c.days === 1 ? "" : "s"})</span>` +
    `<span>Cuenta con caución <b class="${tone(c.withCaucion)}">${signed(c.withCaucion)}</b> vs efectivo parado <b class="${tone(c.idleCash)}">${signed(c.idleCash)}</b></span>` +
    `<span>Reserva: ${money(a.cashReserve)} efectivo libre + ${money(a.reservedForSignals)} para señales · máx. por papel ${money(a.maxPositionArs)}</span>` +
    (a.reason ? `<span class="why">No va a caución: ${escapeHTML(a.reason)}</span>` : "") +
    (c.proposedOrder && operating
      ? `<span class="order">Orden de caución propuesta (dry-run, no se ejecuta): colocar ${money(c.proposedOrder.amount)} a ${c.proposedOrder.termDays} día al ${c.proposedOrder.tna}% TNA</span>`
      : "")
}
$("riskProfile").addEventListener("click", async (e) => {
  const profile = e.target.closest("button")?.dataset.profile
  if (!profile || profile === report?.capital?.profile) return
  try {
    const res = await fetch("/api/risk", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ profile }) })
    if (!res.ok) throw Error((await res.json().catch(() => ({}))).error ?? "No se pudo cambiar el perfil")
    report = null
    await refresh()
  } catch (err) {
    $("err").textContent = err.message
  }
})

function render() {
  document.body.classList.toggle("shadow", shadow())
  for (const b of $("view").children) b.setAttribute("aria-pressed", String(b.dataset.view === view))
  kpi()
  capital()
  overview()
  rows()
  matrix()
  options(
    "strategy",
    "Todas las estrategias",
    report.strategies.map((s) => s.id),
  )
  options(
    "paper",
    "Todos los papeles",
    report.universe.symbols.map((p) => p.symbol),
  )
  options("type", "Todos los eventos", [...new Set(events().map((e) => e.type))])
  feed()
  if (tab === "operacion") {
    price()
    equity()
  }
  papers()
}

async function refresh() {
  try {
    const response = await fetch("/matrix.json", { cache: "no-store" })
    if (!response.ok) throw Error("Sin reporte · Ejecutá bun run matrix")
    const data = await response.json()
    $("err").textContent = ""
    if (report?.generatedAt === data.generatedAt) return
    report = data
    const busiest = [...data.cells]
      .filter((c) => c.eligible)
      .sort((a, b) => (b.shadow?.fills.length ?? 0) - (a.shadow?.fills.length ?? 0))[0]
    selected = data.cells.find((c) => c.eligible && same(c, selected)) ?? busiest
    $("updated").textContent =
      "Corrida " +
      new Date(data.generatedAt).toLocaleString("es-AR", {
        timeZone: "America/Argentina/Buenos_Aires",
        hourCycle: "h23",
      }) +
      " ART"
    render()
  } catch (err) {
    $("err").textContent = err.message
  }
}

async function save(mode, symbols) {
  if (saving) return
  saving = true
  const controls = document.querySelectorAll("#mode button,#universe input")
  controls.forEach((b) => (b.disabled = true))
  try {
    const res = await fetch("/api/selection", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode, symbols }),
    })
    if (!res.ok) throw Error("No se pudo guardar la selección")
    await refresh()
  } catch (err) {
    overview()
    $("err").textContent = err.message
  } finally {
    saving = false
    controls.forEach((b) => (b.disabled = false))
  }
}
$("universe").onchange = () =>
  save(
    "manual",
    [...document.querySelectorAll("#universe input:checked")].map((el) => el.value),
  )
$("mode").onclick = (e) => {
  const mode = e.target.closest("button")?.dataset.mode
  if (report && mode && report.universe.selection.mode !== mode) save(mode, report.universe.selection.symbols)
}
$("view").onclick = (e) => {
  const next = e.target.closest("button")?.dataset.view
  if (!report || !next || next === view) return
  view = next
  render()
}
$("sort").onclick = () => {
  sort = sort === -1 ? 1 : -1
  rows()
}
$("rows").onclick = (e) => {
  const row = e.target.closest("tr[data-index]")
  if (!row) return
  selected = report.cells[Number(row.dataset.index)]
  hidden.delete(selected.strategyId)
  rows()
  price()
}
$("rows").onkeydown = (e) => {
  if (e.key === "Enter") e.target.click()
}
refresh()
setInterval(() => {
  if (!saving) refresh()
}, 3000)

// ── Estrategias: activar / desactivar ─────────────────────────────
$("scope").onclick = async (e) => {
  const b = e.target.closest("[data-toggle]")
  if (!b || saving) return
  const id = b.dataset.toggle
  const enabled = b.getAttribute("aria-pressed") !== "true"
  b.disabled = true
  try {
    const res = await fetch("/api/strategy", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, enabled }),
    })
    if (!res.ok) throw Error("No se pudo cambiar " + id)
    await refresh()
  } catch (err) {
    $("err").textContent = err.message
  } finally {
    b.disabled = false
  }
}

// ── Conexión: Simulación ↔ Operar (paper IOL) ──────────────────────
let conn = null
async function connPost(payload) {
  const res = await fetch("/api/connection", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  })
  const data = await res.json().catch(() => null)
  if (data) conn = data
  renderConn()
  if (!res.ok) throw Error(data?.error ?? "Error de conexión")
}
async function loadConn() {
  try {
    conn = await (await fetch("/api/connection", { cache: "no-store" })).json()
    renderConn()
  } catch {}
}
function renderConn() {
  if (!conn) return
  if (report) capital()
  const operating = conn.mode === "operate"
  const open = operating || $("conn").dataset.want === "1"
  $("conn").classList.toggle("open", open)
  for (const b of $("connMode").children)
    b.setAttribute("aria-pressed", String(b.dataset.conn === (open ? "operate" : "sim")))
  $("kill").setAttribute("aria-pressed", String(conn.killed))
  $("kill").textContent = conn.killed ? "■ CORTE ACTIVO" : "■ CORTE"
  $("connForm").hidden = operating
  $("disconnect").hidden = !operating
  $("connStatus").textContent = operating
    ? (conn.dryRun ? "Dry-run · " : "Usuario " + (conn.user ?? "—") + " · ") +
      (conn.ready ? (conn.killed ? "listo, corte activo" : "operando") : "bloqueado")
    : "Sin conexión · credenciales solo en memoria del server"
  const info = []
  if (operating && conn.verification === "unconfirmed")
    info.push(`<div class="warn-box"><b>⚠ ${escapeHTML(conn.detail)}</b>
      <label class="check"><input type="checkbox" id="confirmSim" ${conn.confirmed ? "checked" : ""}> Confirmo que es la cuenta simulador de HackaIOL, sin dinero real</label>
      <small>Igual, el adaptador rechaza cada orden mientras IOL no confirme el simulador.</small></div>`)
  else if (operating && conn.verification === "failed") info.push(`<div class="warn-box"><b>✕ ${escapeHTML(conn.detail)}</b></div>`)
  else if (operating) info.push(`<div class="ok-box">✓ ${escapeHTML(conn.detail)}</div>`)
  $("connInfo").innerHTML = info.join("")
  const l = conn.limits
  $("limits").innerHTML =
    `<span>Orden ≤ ${money(l.max_order_ars)}</span><span>Posición ≤ ${l.max_position_pct}%</span>` +
    `<span>Pérdida diaria ≤ ${money(l.max_daily_loss_ars)}</span><span>Cuenta ${escapeHTML(l.account)}</span>` +
    `<span>Papeles ${l.allowed_symbols.map(escapeHTML).join(", ")}</span>`
  $("orders").innerHTML = conn.orders.length
    ? "<table><thead><tr><th>Hora</th><th>Estrategia</th><th>Papel</th><th>Lado</th><th>Cant.</th><th>Límite</th><th>Estimado</th><th class='left'>Estado</th></tr></thead><tbody>" +
      conn.orders
        .slice()
        .reverse()
        .map(
          (o) => `<tr><td>${new Date(o.at).toLocaleTimeString("es-AR", { hourCycle: "h23" })}</td><td>${dot(o.strategyId)}</td><td>${escapeHTML(o.symbol)}</td>
        <td>${o.side === "buy" ? "Compra" : "Venta"}</td><td>${o.quantity} u.</td><td>${money(o.price)}</td><td>${money(o.estimate)}</td>
        <td class="left"><span class="pill ${o.reason ? "bad" : "ok"}">${escapeHTML(o.status)}</span> ${escapeHTML(o.reason ?? "")}${o.environmentCheck ? ' <span class="pill warn">' + escapeHTML(o.environmentCheck) + "</span>" : ""}</td></tr>`,
        )
        .join("") +
      "</tbody></table>"
    : operating
      ? "<small>Sin órdenes. Solo señales nuevas de la última vela, de estrategias activas en papeles elegibles.</small>"
      : ""
}
$("connMode").onclick = async (e) => {
  const want = e.target.closest("button")?.dataset.conn
  if (!want) return
  if (want === "sim") {
    $("conn").dataset.want = "0"
    if (conn?.mode === "operate") await connPost({ action: "disconnect" }).catch(() => {})
  } else $("conn").dataset.want = "1"
  renderConn()
}
$("connForm").onsubmit = async (e) => {
  e.preventDefault()
  const f = new FormData(e.target)
  const payload = {
    action: "connect",
    username: f.get("username"),
    password: f.get("password"),
    token: f.get("token"),
    openEquity: Number(f.get("openEquity")),
    dryRun: f.get("dryRun") === "on",
  }
  e.target.reset()
  try {
    await connPost(payload)
    $("err").textContent = ""
  } catch (err) {
    $("err").textContent = err.message
  }
}
$("disconnect").onclick = () => connPost({ action: "disconnect" }).catch(() => {})
$("connInfo").onchange = (e) => {
  if (e.target.id === "confirmSim") connPost({ action: "confirm", value: e.target.checked }).catch(() => {})
}
$("kill").onclick = () => connPost({ action: "kill", value: !conn?.killed }).catch(() => {})
loadConn()
setInterval(loadConn, 5000)

// ── Evaluar estrategia ─────────────────────────────────────────────
let versions = [],
  evalCharts = []
const iso = (d) => d.toISOString().slice(0, 10)
function range(months) {
  const to = new Date()
  const from = new Date(to)
  from.setMonth(from.getMonth() - months)
  $("evalForm").from.value = iso(from)
  $("evalForm").to.value = iso(to)
}
function fillVersions() {
  const s = versions.find((v) => v.id === $("evStrategy").value)
  $("evVersion").replaceChildren(
    new Option("Última", "latest"),
    ...(s?.versions ?? []).map((v) => new Option("v" + v.version + " · " + v.status, v.version)),
  )
  const syms = s && s.symbols !== "*" ? s.symbols : (report?.universe.symbols ?? []).map((p) => p.symbol)
  const old = $("evSymbol").value
  $("evSymbol").replaceChildren(...syms.map((x) => new Option(x, x)))
  if (syms.includes(old)) $("evSymbol").value = old
}
async function loadVersions() {
  versions = await (await fetch("/api/versions")).json().catch(() => [])
  if (!versions.length && report) versions = report.strategies.map((s) => ({ id: s.id, symbols: "*", versions: [] }))
  $("evStrategy").replaceChildren(...versions.map((v) => new Option(v.id, v.id)))
  fillVersions()
}
$("evStrategy").onchange = fillVersions
$("evalForm").onclick = (e) => {
  const m = e.target.dataset?.m
  if (m) range(Number(m))
}
function verdict(m, gates, hold) {
  const checks = [
    ["Ops. ≥ " + gates.min_closed_trades, m.trades >= gates.min_closed_trades],
    ["Neto ≥ " + gates.min_delta_pct + "%", m.netPct >= gates.min_delta_pct],
    ["Caída ≤ " + gates.max_drawdown_pct + "%", m.maxDrawdownPct <= gates.max_drawdown_pct],
    ["Supera comprar y mantener", hold == null || m.netPct > hold],
  ]
  return { ready: checks.every(([, ok]) => ok), checks }
}
function evalPlot(r) {
  evalCharts.forEach((c) => c.remove())
  evalCharts = []
  const bars = r.priceSeries ?? []
  if (!bars.length) return
  const pc = chart("evalChart"),
    ec = chart("evalEquity")
  evalCharts = [pc, ec]
  if (r.timeframe === "1d") {
    const day = (t) => new Date(t * 1000).toLocaleDateString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", day: "2-digit", month: "2-digit", year: "2-digit" })
    for (const c of evalCharts) c.applyOptions({ localization: { timeFormatter: day }, timeScale: { tickMarkFormatter: day } })
  }
  const price = line(pc, bars.map((b) => ({ time: b.time, value: b.close })), "#b9d5ed")
  LightweightCharts.createSeriesMarkers(
    price,
    r.fills.map((f) => ({
      time: f.time,
      position: f.side === "buy" ? "belowBar" : "aboveBar",
      shape: f.side === "buy" ? "arrowUp" : "arrowDown",
      color: f.side === "buy" ? "#5fe0b5" : "#ff8b87",
      size: 1.2,
    })),
  )
  const cap = r.metrics.capital
  line(ec, r.equity.map((p) => ({ time: p.time, value: p.value - cap })), "#5fe0b5", 2)
  const first = bars[0].close
  line(ec, bars.map((b) => ({ time: b.time, value: money2(cap * (b.close / first - 1)) })), "#f4c06a", 2)
  requestAnimationFrame(() => evalCharts.forEach((c) => c.timeScale().fitContent()))
}
const money2 = (n) => Math.round(n * 100) / 100
$("evalForm").onsubmit = async (e) => {
  e.preventDefault()
  const f = new FormData(e.target)
  const v = f.get("version")
  const payload = {
    strategyId: f.get("strategyId"),
    version: v === "latest" ? undefined : Number(v),
    symbol: f.get("symbol"),
    from: f.get("from") || undefined,
    to: f.get("to") || undefined,
    timeframe: f.get("timeframe"),
  }
  const note =
    f.get("source") === "iol"
      ? conn?.mode === "operate"
        ? "API IOL: el adaptador no expone velas históricas; se usan datos locales · "
        : "API IOL requiere sesión conectada; se usan datos locales · "
      : ""
  $("evalOut").innerHTML = "<small>Evaluando…</small>"
  $("evalMetrics").innerHTML = ""
  try {
    const res = await fetch("/api/evaluate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
    const r = await res.json()
    if (!r.ok || !r.metrics) throw Error(r.error ?? "Sin resultado")
    const m = r.metrics
    const bars = r.priceSeries ?? []
    const hold = bars.length ? ((bars.at(-1).close / bars[0].close - 1) * 100) : null
    const { ready, checks } = verdict(m, r.gates, hold)
    $("evalOut").innerHTML =
      `<span class="verdict ${ready ? "ok" : "no"}">${ready ? "✓ Lista para operar" : "✕ No todavía"}</span>` +
      `<div class="gates">${checks.map(([k, ok]) => `<span class="pill ${ok ? "ok" : "bad"}">${ok ? "✓" : "✕"} ${escapeHTML(k)}</span>`).join("")}</div>`
    const cells = [
      ["Neto", net(m.netPnl)],
      ["Neto %", `<span class="${tone(m.netPct)}">${fmt.format(m.netPct)}%</span>`],
      ["Comprar y mantener", hold == null ? "—" : `<span class="${tone(hold)}">${fmt.format(hold)}%</span>`],
      ["Operaciones", m.trades + " ops."],
      ["Ganadoras", fmt.format(m.winRatePct) + "%"],
      ["Comisiones", money(m.fees)],
      ["Caída máxima", fmt.format(m.maxDrawdownPct) + "%"],
      ["Exposición media", fmt.format(m.avgExposurePct) + "%"],
    ]
    $("evalMetrics").innerHTML = cells.map(([k, x]) => `<div><small>${k}</small><strong>${x}</strong></div>`).join("")
    $("evalHint").textContent =
      note +
      r.strategyId + " v" + r.version + " · " + r.symbol + " · " + r.from + " → " + r.to + " · " +
      (r.timeframe === "1d" ? "diario" : "1 min") + " · fuente " + r.source +
      " · ▲ entrada ▼ salida · verde estrategia, amarillo comprar y mantener (ARS)" +
      (r.dataWarnings?.length ? " · ⚠ " + r.dataWarnings.join(" · ") : "")
    evalPlot(r)
  } catch (err) {
    $("evalOut").innerHTML = `<div class="warn-box">✕ ${escapeHTML(err.message)}</div>`
    evalCharts.forEach((c) => c.remove())
    evalCharts = []
  }
}


// ── Pestañas (estado en la URL) ───────────────────────────────────
const TABS = ["vivo", "operacion", "universo", "estrategias", "improve", "agentes", "convs"]
function showTab(next, push) {
  tab = TABS.includes(next) ? next : "vivo"
  if (tab === "vivo" && !$("live").src) $("live").src = "/live.html"
  else if (tab === "vivo") try { $("live").contentWindow.autoplay?.() } catch {}
  for (const a of $("tabs").children) a.setAttribute("aria-current", a.dataset.tab === tab ? "page" : "false")
  for (const el of document.querySelectorAll("[data-pane]")) el.classList.toggle("on", el.dataset.pane === tab)
  document.body.className = document.body.className.replace(/\bt-\S+/g, "").trim() + " t-" + tab
  document.body.classList.toggle("shadow", shadow() && tab === "operacion")
  if (push) {
    const u = new URL(location.href)
    u.searchParams.set("tab", tab)
    history.pushState(null, "", u)
  }
  if (tab === "agentes" && !$("office").src) {
    const url = "http://127.0.0.1:3420/"
    $("office").src = url
    $("officeLink").href = url
  }
  if (report && tab === "operacion") {
    price()
    equity()
  }
  if (tab === "estrategias") versionTree()
  if (tab === "convs") setTimeout(() => pollConvs(), 0)
}
$("tabs").onclick = (e) => {
  const a = e.target.closest("a[data-tab]")
  if (!a) return
  e.preventDefault()
  showTab(a.dataset.tab, true)
}
window.onpopstate = () => showTab(new URLSearchParams(location.search).get("tab"), false)
showTab(tab, false)

// ── Universo: papeles, alta y asignación ─────────────────────────
const statusLabel = { active: "Activo", candidate: "Candidato", paused: "Pausado", retired: "Retirado" }
function applies(s, p) {
  const a = s.applies_to
  return a.markets.includes(p.market) && !a.exclude.includes(p.symbol) && (a.symbols === "*" || a.symbols.includes(p.symbol))
}
function papers() {
  if (!report) return
  const { universe, strategies, analysis } = report
  $("uniCount").textContent = universe.symbols.length + " papeles · " + universe.symbols.filter((p) => p.status === "active").length + " activos"
  $("papers").innerHTML =
    "<thead><tr><th>Papel</th><th class='left'>Mercado</th><th class='left'>Estado</th><th>Ventaja neta</th><th class='left'>Gate</th><th class='left'>Estrategias</th></tr></thead><tbody>" +
    universe.symbols
      .map((p) => {
        const r = analysis.find((x) => key(x) === key(p))
        const st = p.status === "candidate" && (!r || r.reason === "sin datos") ? "Pendiente de datos" : statusLabel[p.status] ?? p.status
        const cls = p.status === "active" ? "ok" : p.status === "candidate" ? "warn" : ""
        return `<tr><td><b>${escapeHTML(p.symbol)}</b></td><td class="left">${escapeHTML(p.market)}</td>
          <td class="left"><span class="pill ${cls}">${escapeHTML(st)}</span></td>
          <td class="${tone(r?.edge)}">${pct(r?.edge)}</td>
          <td class="left">${r ? (r.passed ? '<span class="pill ok">Pasa</span>' : '<span class="pill warn">' + escapeHTML(r.reason || "No pasa") + "</span>") : "—"}</td>
          <td class="left">${strategies.filter((s) => applies(s, p)).map((s) => dot(s.id)).join(" &nbsp;") || "—"}</td></tr>`
      })
      .join("") +
    "</tbody>"
  $("assign").innerHTML =
    "<thead><tr><th>Estrategia</th>" +
    universe.symbols.map((p) => "<th>" + escapeHTML(p.symbol) + "</th>").join("") +
    "</tr></thead><tbody>" +
    strategies
      .map(
        (s) =>
          "<tr><td>" +
          dot(s.id) +
          "</td>" +
          universe.symbols
            .map(
              (p) =>
                `<td><input type="checkbox" data-s="${escapeHTML(s.id)}" data-p="${escapeHTML(p.symbol)}" ${applies(s, p) ? "checked" : ""} aria-label="${escapeHTML(s.id + " en " + p.symbol)}"></td>`,
            )
            .join("") +
          "</tr>",
      )
      .join("") +
    "</tbody>"
}
async function post(path, payload) {
  const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw Error(data.error ?? "Error " + res.status)
  return data
}
$("assign").onchange = async (e) => {
  const c = e.target
  if (!c.dataset.s) return
  c.disabled = true
  try {
    await post("/api/assign", { strategyId: c.dataset.s, symbol: c.dataset.p, on: c.checked })
    $("err").textContent = ""
    await refresh()
  } catch (err) {
    c.checked = !c.checked
    $("err").textContent = err.message
  } finally {
    c.disabled = false
  }
}
$("addForm").onsubmit = async (e) => {
  e.preventDefault()
  const f = new FormData(e.target)
  try {
    const r = await post("/api/universe/add", { symbol: f.get("symbol"), market: f.get("market") })
    $("addOut").textContent = "✓ " + r.symbol + " agregado como candidato · " + r.data
    e.target.reset()
    await refresh()
  } catch (err) {
    $("addOut").textContent = "✕ " + err.message
  }
}

// ── Estrategias: árbol de versiones y comparación ────────────────
let registry = []
async function versionTree() {
  if (!registry.length) registry = await (await fetch("/api/registry")).json().catch(() => [])
  const st = registry.find((s) => s.id === $("evStrategy").value) ?? registry[0]
  if (!st) return
  $("verTitle").textContent = st.id + " · " + st.versions.length + " versiones"
  $("versions").innerHTML =
    '<div class="tree">' +
    st.versions
      .slice()
      .reverse()
      .map((v) => {
        const change = v.change ? Object.entries(v.change).map(([k, c]) => k + " " + c.from + "→" + c.to).join(" · ") : "base"
        return `<div class="node ${v.status === "activa" ? "activa" : ""}"><b>v${v.version}</b><span class="pill ${v.status === "activa" ? "ok" : v.status === "rechazada" ? "bad" : "warn"}">${escapeHTML(v.status)}</span><span>${escapeHTML(change)}${v.author ? " · " + escapeHTML(v.author) : ""}</span></div>`
      })
      .join("") +
    "</div>"
}
$("evStrategy").addEventListener("change", versionTree)
$("evalForm").addEventListener("submit", async () => {
  const f = new FormData($("evalForm"))
  $("compare").innerHTML = ""
  try {
    const r = await post("/api/compare", { strategyId: f.get("strategyId"), symbol: f.get("symbol"), from: f.get("from"), to: f.get("to"), timeframe: f.get("timeframe") })
    const rows = r.rows ?? r.versions ?? []
    if (!rows.length) return
    $("compare").innerHTML =
      "<table><thead><tr><th>Versión</th><th class='left'>Estado</th><th>Neto</th><th>Neto %</th><th>Ops.</th><th>Caída</th></tr></thead><tbody>" +
      rows
        .map((x) => {
          const m = x.metrics ?? x
          return `<tr><td>v${escapeHTML(x.version ?? "")}</td><td class="left">${escapeHTML(x.status ?? "")}</td><td>${net(m.netPnl)}</td><td>${m.netPct == null ? "—" : fmt.format(m.netPct) + "%"}</td><td>${m.trades ?? "—"}</td><td>${m.maxDrawdownPct == null ? "—" : fmt.format(m.maxDrawdownPct) + "%"}</td></tr>`
        })
        .join("") +
      "</tbody></table>"
  } catch {}
})

// ── Improve ───────────────────────────────────────────────────────
function impFill() {
  $("impStrategy").replaceChildren(...versions.map((v) => new Option(v.id, v.id)))
  impSymbols()
  const t = new Date(),
    f = new Date(t)
  f.setMonth(f.getMonth() - 12)
  $("impForm").from.value = iso(f)
  $("impForm").to.value = iso(t)
}
function impSymbols() {
  const s = versions.find((v) => v.id === $("impStrategy").value)
  const syms = s && s.symbols !== "*" ? s.symbols : (report?.universe.symbols ?? []).map((p) => p.symbol)
  $("impSymbol").replaceChildren(...syms.map((x) => new Option(x, x)))
}
$("impStrategy").onchange = impSymbols
const decisionLabel = { promoted: "Promovida", rejected: "Rechazada", not_selected: "No elegida", pending_approval: "Pendiente de aprobación" }
function mtx(x) {
  return x ? `${signed(x.netPnl)} · ${x.trades} ops. · caída ${fmt.format(x.maxDrawdownPct)}%` : "—"
}
function showImprove(run, steer) {
  const its = run.iterations ?? []
  const total = run.input?.iterations ?? its.length
  $("improveOut").innerHTML =
    `<div class="head" style="margin-top:12px"><b>${escapeHTML(run.runId ?? "")}</b><span class="pill ${run.status === "completed" ? "ok" : "warn"}">${escapeHTML(run.status ?? "en curso")} · ${its.length}/${total}</span></div>` +
    (steer ? `<div class="warn-box">Steering: “${escapeHTML(steer)}” · ${escapeHTML(run.steerParsed ? "interpretado (" + (run.steerSource ?? "reglas") + "): " + Object.entries(run.steerParsed).filter(([, v]) => v != null && v !== "").map(([k, v]) => k + " " + (typeof v === "object" ? JSON.stringify(v) : v)).join(" · ") : "esperando interpretación")}</div>` : "") +
    its
      .map(
        (it) => `<div class="iter"><b>Iteración ${it.iteration}</b> · campeón ${escapeHTML(it.champion?.id ?? "")} · <span class="pill ${it.decision === "promoted" ? "ok" : it.decision === "pending_approval" ? "warn" : "bad"}">${escapeHTML(decisionLabel[it.decision] ?? it.decision)}</span>
        <small>${escapeHTML(it.reason ?? "")}</small>
        <div class="scroll"><table><thead><tr><th>Challenger</th><th class="left">Agente</th><th class="left">Cambio</th><th>Entrenamiento</th><th>Prueba</th><th class="left">Decisión</th></tr></thead><tbody>
        ${(it.challengers ?? [])
          .map(
            (c) => `<tr><td>${escapeHTML(c.id)}</td><td class="left">${escapeHTML(c.author)}</td><td class="left">${escapeHTML(Object.entries(c.changes ?? {}).map(([k, v]) => k + " " + v.from + "→" + v.to).join(" · "))}</td>
            <td>${mtx(c.train)}</td><td>${mtx(c.test)}</td><td class="left">${escapeHTML(decisionLabel[c.decision] ?? c.decision)}</td></tr>`,
          )
          .join("")}</tbody></table></div></div>`,
      )
      .join("") +
    (run.status === "completed"
      ? `<div class="${run.active?.id !== run.initial?.id ? "ok-box" : "warn-box"}"><b>Versión final: ${escapeHTML(run.active?.id ?? "—")}</b> · ${escapeHTML(run.summary ?? "")}</div>` +
        (its.some((i) => i.decision === "pending_approval")
          ? `<button class="btn" id="approve" data-run="${escapeHTML(run.runId)}">Aprobar versión</button>`
          : "")
      : "")
}
$("impForm").onsubmit = async (e) => {
  e.preventDefault()
  const f = new FormData(e.target)
  const steer = String(f.get("steer") ?? "")
  const payload = {
    strategyId: f.get("strategyId"),
    symbol: f.get("symbol"),
    iterations: Math.min(10, Math.max(1, Number(f.get("iterations")) || 3)),
    from: f.get("from"),
    to: f.get("to"),
    timeframe: f.get("timeframe"),
    steer,
  }
  const btn = e.target.querySelector("button[type=submit]")
  btn.disabled = true
  $("improveOut").innerHTML = "<small>Corriendo " + payload.iterations + " iteraciones…</small>"
  try {
    let run = await post("/api/improve", payload)
    showImprove(run, steer)
    for (let i = 0; run.runId && run.status !== "completed" && run.status !== "failed" && i < 300; i++) {
      await new Promise((r) => setTimeout(r, 1500))
      run = await (await fetch("/api/improve/" + encodeURIComponent(run.runId))).json()
      showImprove(run, steer)
    }
  } catch (err) {
    $("improveOut").innerHTML = `<div class="warn-box">✕ ${escapeHTML(err.message)}</div>`
  } finally {
    btn.disabled = false
  }
}
$("improveOut").onclick = async (e) => {
  const b = e.target.closest("#approve")
  if (!b) return
  try {
    await post("/api/approve", { runId: b.dataset.run })
    b.textContent = "✓ Aprobada"
  } catch (err) {
    b.textContent = "Aprobación no disponible (" + err.message + ")"
  }
}

range(12)
setTimeout(
  () =>
    loadVersions().then(() => {
      impFill()
      versionTree()
      $("evalForm").requestSubmit()
    }),
  800,
)
// ?run=<runId> reabre una corrida de improve guardada.
const runParam = new URLSearchParams(location.search).get("run")
if (runParam)
  fetch("/api/improve/" + encodeURIComponent(runParam))
    .then((r) => (r.ok ? r.json() : null))
    .then((run) => run && showImprove(run, run.steer))


// ── Limpiar para demo: archiva ruido (no aprendizaje) en out/archive/<ts>/ ──
{
  const esc = (x) => String(x).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c])
  const post = (q) => fetch("/api/reset" + q, { method: "POST" }).then((r) => r.json())
  $("resetBtn").onclick = async () => {
    $("resetBody").textContent = "Calculando…"
    $("resetGo").disabled = true
    $("resetDlg").showModal()
    try {
      const r = await post("?dryRun=1")
      $("resetDest").textContent = r.archive + "/"
      $("resetBody").innerHTML =
        `<h4>Se archiva (${r.moved.length})</h4><ul>${r.moved.map((m) => `<li><code>${esc(m.path)}</code>${m.kind === "dir" ? " (carpeta)" : ""}</li>`).join("") || "<li>Nada en disco para archivar.</li>"}</ul>` +
        `<h4>Se limpia en memoria</h4><ul>${r.memory.map((m) => `<li>${esc(m)}</li>`).join("")}</ul>` +
        `<h4>Se conserva (aprendizaje, no ruido)</h4><ul>${r.kept.map((m) => `<li><code>${esc(m)}</code></li>`).join("")}</ul>`
      $("resetGo").disabled = false
    } catch {
      $("resetBody").textContent = "No se pudo consultar /api/reset."
    }
  }
  $("resetCancel").onclick = () => $("resetDlg").close()
  $("resetGo").onclick = async () => {
    $("resetGo").disabled = true
    const r = await post("").catch(() => null)
    $("resetDlg").close()
    $("updated").textContent = r ? "Limpio · " + r.moved.length + " rutas → " + r.archive : "Falló la limpieza"
    for (const id of ["live", "office"]) if ($(id).src) $(id).src = $(id).src
  }
}

// Conversaciones del asistente (3422, CORS): lista compacta, click abre el hilo en el asistente.
async function pollConvs() {
  if (tab !== "convs") return
  try {
    const list = await fetch("http://127.0.0.1:3422/api/assistant/conversations").then((r) => r.json())
    const e = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c])
    $("convs").innerHTML = "<thead><tr><th>Canal</th><th>Usuario</th><th>Último</th><th>Msjs</th><th>Intent</th><th>Tareas</th><th>Onboarding</th></tr></thead><tbody>" +
      list.map((c) => `<tr style="cursor:pointer" data-id="${e(c.userId)}"><td>${c.channel === "whatsapp" ? "WhatsApp" : "web"}</td><td>${e(c.nombre ? c.nombre + " " : "")}${e(c.numeroEnmascarado ?? c.userId)}</td><td>${new Date(c.ultimoMensaje).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" })} · ${e(c.ultimoTexto.slice(0, 40))}</td><td>${c.cantidad}</td><td>${e(c.ultimoIntent)}</td><td>${c.tareasAbiertas}</td><td>${e(c.onboarding)}</td></tr>`).join("") + "</tbody>"
  } catch { $("convs").innerHTML = "<tr><td>Asistente (3422) no disponible.</td></tr>" }
}
$("convs").onclick = (ev) => { const r = ev.target.closest("tr[data-id]"); if (r) window.open("http://127.0.0.1:3422/?c=" + encodeURIComponent(r.dataset.id), "cortex-asistente") }
setInterval(pollConvs, 3000); pollConvs()
