// Ajustes de la UI para la nube: modo simulador visible, tabla de estrategias, feed de agentes e histórico.
(() => {
  const $ = (id) => document.getElementById(id)
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c])
  const money = (n) => (n >= 0 ? "+" : "−") + "$" + Math.abs(n).toLocaleString("es-AR", { maximumFractionDigits: 0 })
  const css = document.createElement("style")
  css.textContent = `.cloud-badge{display:inline-flex;gap:8px;align-items:center;padding:4px 10px;border-radius:999px;background:#1f6f3f22;color:#2e9d5b;font-weight:600;font-size:13px}
.cloud-tbl{width:100%;border-collapse:collapse;font-size:14px}.cloud-tbl th,.cloud-tbl td{padding:6px 8px;text-align:right;border-bottom:1px solid #8883}.cloud-tbl th:first-child,.cloud-tbl td:first-child{text-align:left}
.v-gana{color:#2e9d5b;font-weight:600}.v-pierde{color:#d0453a;font-weight:600}.v-bloq{color:#8a7a2a;font-weight:600}
.cfeed{display:grid;gap:8px;max-height:70vh;overflow:auto}.cfeed div{padding:8px 10px;border-radius:8px;background:#8881;font-size:14px}.cfeed small{opacity:.7;margin-right:8px}`
  document.head.append(css)

  // 3) Modo: simulador (paper); operar con cuenta deshabilitado en la nube.
  const conn = $("conn")
  if (conn) for (const c of [...conn.children]) c.hidden = true
  if (conn) conn.insertAdjacentHTML("afterbegin", `<div class="head"><h2>Modo <span class="cloud-badge">● Simulador (paper)</span></h2>
    <button class="btn" disabled title="Deshabilitado en la nube">Operar con cuenta</button></div>
    <p class="sub">Las órdenes reales están apagadas en esta versión en la nube: toda operación es simulada sobre los datos del simulador HackaIOL.</p>`)
  for (const b of document.querySelectorAll('[data-conn="operate"], #kill')) { b.disabled = true; b.title = "Órdenes reales apagadas en la nube" }

  // 2) Operación: tabla por estrategia, con y sin gate.
  const op = document.querySelector('[data-pane="operacion"]')
  if (op) {
    const sec = document.createElement("section")
    sec.innerHTML = `<div class="head"><h2>¿Funcionan las estrategias? <small>sesión de hoy completa · neto de comisiones y spread</small></h2></div><div class="scroll" id="cloudStrat">Cargando…</div>`
    op.prepend(sec)
    fetch("/cortex/api/strategies/summary").then((r) => r.json()).then((s) => {
      const vclass = (v) => (v === "gana" ? "v-gana" : v === "pierde" ? "v-pierde" : "v-bloq")
      const rows = s.shadow.map((a) => {
        const g = s.gate.find((x) => x.strategyId === a.strategyId) || {}
        const cell = (x) => `<td class="num ${x.net >= 0 ? "pos" : "neg"}">${money(x.net)}</td><td>${x.trades}</td><td>${x.winRate == null ? "—" : x.winRate + "%"}</td><td class="${vclass(x.verdict)}">${esc(x.verdict)}</td>`
        return `<tr><td><b>${esc(a.strategyId)}</b></td>${cell(a)}${cell(g)}</tr>`
      }).join("")
      $("cloudStrat").innerHTML = `<table class="cloud-tbl"><thead><tr><th rowspan=2>Estrategia</th><th colspan=4>Sin gate (opera todo)</th><th colspan=4>Con gate de costo</th></tr>
        <tr><th>P&L neto</th><th>Operaciones</th><th>Win rate</th><th>Veredicto</th><th>P&L neto</th><th>Operaciones</th><th>Win rate</th><th>Veredicto</th></tr></thead><tbody>${rows}</tbody></table>
        <p class="sub">Con gate, una señal sólo se ejecuta si el movimiento esperado cubre spread + comisiones; si no hay operaciones es porque el costo las bloqueó.</p>`
    }).catch(() => { $("cloudStrat").textContent = "No disponible." })
  }

  // 4) Agentes: feed en vivo de la sala en lugar de la oficina local.
  const ag = document.querySelector('[data-pane="agentes"] section')
  if (ag) {
    for (const c of [...ag.children]) c.remove()
    const ORG = [["Account Manager", "Resume la cuenta para el cliente"], ["Performance Analyst", "Explica qué estrategia gana o pierde"], ["Risk", "Vigila exposición y costo"], ["Quant", "Usa list_strategies, evaluate_strategy y propone cambios"]]
    ag.insertAdjacentHTML("afterbegin", `<div class="head"><h2>Agentes en vivo <small>organigrama · claude-sonnet-5-5 con herramientas · sesiones de 6 llamadas que arrancan limpias</small></h2><a href="/cortex/live" target="_blank">Abrir En vivo ↗</a></div>
      <div id="corg" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:8px;margin:8px 0">${ORG.map(([n, r]) => `<div data-ag="${n}" style="border:1px solid #2a2f36;border-radius:8px;padding:8px"><b>${n}</b><br><small>${r}</small><br><small class="st" style="opacity:.8">en espera</small></div>`).join("")}</div>
      <div style="opacity:.75;font-size:12px;margin:4px 0 8px">Los agentes hablan cuando corre el replay: En vivo → activar agentes → Play. Disparan cada 30 velas, tras 3 pérdidas seguidas o con “Probar agentes”.</div>
      <div class="cfeed" id="cfeed"><div>Esperando eventos de agentes…</div></div>`)
    const setSt = (n, t) => { const c = ag.querySelector(`[data-ag="${n}"] .st`); if (c) c.textContent = t }
    const feed = $("cfeed")
    const add = (html) => { if (feed.dataset.started !== "1") { feed.innerHTML = ""; feed.dataset.started = "1" } const d = document.createElement("div"); d.innerHTML = html; feed.prepend(d) }
    const open = () => {
      const es = new EventSource("/cortex/api/live/stream")
      es.onmessage = (m) => {
        const e = JSON.parse(m.data)
        if (e.agent) setSt(e.agent, e.type === "agent_status" ? "pensando…" : e.type === "agent_tool" ? "usando " + e.tool : "habló " + new Date(e.at || Date.now()).toLocaleTimeString("es-AR"))
        if (e.type === "agent_status") add(`<small>${esc(e.model)}</small><small>${esc(e.trigger)}</small><b>${esc(e.agent)}</b> pensando… (llamada ${e.calls}/6)`)
        else if (e.type === "agent_message") add(`<small>${e.source === "modelo" ? esc(e.model) : "reglas"}</small><small>${esc(e.trigger)}</small><b>${esc(e.agent)}:</b> ${esc(e.text)}${e.proposal ? `<br><i>Propuesta (no aplicada): ${esc(e.proposal)}</i>` : ""}`)
        else if (e.type === "agent_tool") add(`<small>herramienta</small><b>${esc(e.agent)}</b> → <code>${esc(e.tool)}</code>(${esc(JSON.stringify(e.input || {}))}): <span style="opacity:.75">${esc(e.summary)}</span>`)
        else if (e.type === "proposal") add(`<small>propuesta ${esc(e.id)} · pendiente</small><b>${esc(e.agent)}</b>: ${esc(e.strategyId)}.${esc(e.param)} ${esc(JSON.stringify(e.from))} → ${esc(JSON.stringify(e.to))}<br><i>${esc(e.hypothesis)}</i>`)
        else if (e.type === "reset") { feed.innerHTML = ""; feed.dataset.started = "0" }
      }
      es.onerror = () => { if (es.readyState === 2) setTimeout(open, 2000) }
    }
    open()
  }

  // 5) Histórico: evaluate_strategy precomputado (data/lab.json).
  const tabs = $("tabs"), main = document.querySelector("main")
  if (tabs && main) {
    const a = document.createElement("a"); a.href = "?tab=historico"; a.dataset.tab = "historico"; a.textContent = "Histórico"
    tabs.append(a)
    const pane = document.createElement("div"); pane.className = "tab"; pane.dataset.pane = "historico"
    pane.innerHTML = `<section><div class="head"><h2>Histórico <small>backtest de src/lab por estrategia y versión · 1d = último año, 1m = sesión de hoy</small></h2></div><div class="scroll" id="hist">Cargando…</div></section>`
    main.insertBefore(pane, $("source"))
    fetch("/cortex/lab.json").then((r) => r.json()).then((lab) => {
      const rows = Object.entries(lab.evals).map(([k, v]) => {
        const [id, sym, tf] = k.split("|"), st = lab.strategies.find((x) => x.id === id) || {}, m = v.metrics
        if (!v.ok || !m) return `<tr><td>${esc(id)}</td><td>v${esc(st.version)}</td><td>${sym}</td><td>${tf}</td><td colspan=5>${esc(v.error || "sin datos")}</td></tr>`
        return `<tr><td>${esc(id)}</td><td>v${esc(v.version ?? st.version)}</td><td>${sym}</td><td>${tf}</td><td class="num ${m.netPnl >= 0 ? "pos" : "neg"}">${money(m.netPnl)}</td><td>${m.netPct}%</td><td>${m.trades}</td><td>${m.winRatePct}%</td><td>${m.costGateBlocked}</td></tr>`
      }).join("")
      $("hist").innerHTML = `<table class="cloud-tbl"><thead><tr><th>Estrategia</th><th>Versión</th><th>Papel</th><th>TF</th><th>P&L neto</th><th>%</th><th>Ops</th><th>Win rate</th><th>Bloq. gate</th></tr></thead><tbody>${rows}</tbody></table>`
    }).catch(() => { $("hist").textContent = "No disponible." })
  }
})()
