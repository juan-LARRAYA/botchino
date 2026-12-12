const $ = s => document.querySelector(s)
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c])
const hhmm = iso => iso ? new Date(iso).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }) : "—"
const STATUS = { idle: "idle", trabajando: "trabajando", esperando: "esperando", deshabilitado: "deshabilitado" }
const COLORS = { orquestador: "#5fe0b5", analista: "#f3c26b", riesgo: "#ff8b87", quant: "#7fb2ff", trading: "#b89cff", contexto: "#65717f", usuario: "#9aa8b8" }
const CHANNELS = ["todos", "trading", "quant", "risk", "retrospectives", "system"]
const SUGGEST = ["revertí ggal-v2", "abrí una retro", "retro sobre GGAL", "@risk ¿cuánta exposición tenemos?", "@quant top del scanner", "@trading ¿qué está activo?", "cambiá Ruptura window a 8 porque filtra falsas rupturas"]

const ui = { run: "corrida", tab: "feed", strategy: "todas", cfgAgent: null, channel: "todos", team: "todas", agent: null, seen: new Set(), first: true, data: null }

function initials(name) { return name.replace(/[^\p{L} ]/gu, "").split(" ").filter(Boolean).slice(0, 2).map(w => w[0]).join("").toUpperCase() || "·" }
function agentName(id) { if (!ui.data) return id; if (id === "orquestador") return ui.data.orchestrator.name; for (const t of ui.data.teams) for (const a of t.agents) if (a.id === id) return a.name; return id }
function teamOf(id) { for (const t of ui.data?.teams ?? []) if (t.agents.some(a => a.id === id)) return t.id; return id === "orquestador" ? "orquestador" : null }

function nodeHtml(a, st, root = false) {
  const s = st?.status ?? "idle"
  return `<div class="node${root ? " root" : ""}${ui.agent === a.id ? " sel" : ""}" data-agent="${esc(a.id)}" title="${esc(a.source)}">
    <i class="dot ${STATUS[s] ?? "idle"}" aria-label="${esc(s)}"></i>
    <div><div class="who"><b>${esc(a.name)}</b><em>${esc(root ? "orquestador" : "#" + a.channel)}</em></div>
    <div class="doing">${esc(st?.doing ?? "")}</div>
    <div class="stat">${esc(s)}${st?.lastAt ? " · " + hhmm(st.lastAt) : ""}${st?.lastSource ? " · " + esc(st.lastSource) : ""}</div>
    ${st?.choice ? `<button class="model${st.choice.provider !== "none" ? " llm" : ""}" data-cfg="${esc(a.id)}" title="Cambiar modelo (config/agents.yaml)">${esc(st.choice.provider)}${st.choice.model ? " · " + esc(st.choice.model) : ""} <span class="sc">${st.choice.provider !== "none" ? `${st.used}/${st.choice.budget_per_round} · ` : ""}${esc(st.choice.scope)}</span></button>` : ""}</div></div>`
}

function renderTree(d) {
  const st = Object.fromEntries(d.agents.map(a => [a.id, a]))
  let html = nodeHtml(d.orchestrator, st.orquestador, true)
  for (const t of d.teams) {
    html += `<div class="team${t.enabled ? "" : " off"}"><div class="team-name"><span>${esc(t.name)}</span><small>${esc(t.source.startsWith("config") ? "teams.yaml" : "sistema")}${t.enabled ? "" : " · apagado"}</small></div>`
    html += t.agents.map(a => nodeHtml(a, st[a.id])).join("")
    html += `</div>`
  }
  $("#tree").innerHTML = html
  const n = d.agents.length
  $("#agent-count").textContent = `${n} agentes · ${d.teams.length} equipos`
}

function msgHtml(m) {
  const isUser = m.kind === "usuario"
  const color = COLORS[m.agent] ?? "#9aa8b8"
  const isNew = !ui.first && !ui.seen.has(m.id)
  return `<li class="msg${isNew ? " new" : ""}">
    <time>${hhmm(m.at)}</time>
    <div class="avatar" style="background:${color}">${esc(initials(isUser ? "Vos" : m.author))}</div>
    <div><div class="line1"><b>${esc(m.author)}</b><span class="ch">#${esc(m.channel)}</span>
      ${isUser ? `<span class="tag user">usuario</span>` : `<span class="tag ${m.mode === "modelo" ? "modelo" : ""}">${esc(m.mode)}</span>`}</div>
      <p>${esc(m.text)}</p>
      ${m.evidence ? `<button class="ev" data-ev="${esc(m.id)}">evidencia · ${esc(m.evidence.source)}</button>` : ""}${m.session ? `<button class="sess" data-session="${esc(m.session)}" title="Sesión nueva · contexto: memoria + evento">sesión nueva · contexto: memoria + evento · ${esc(m.session.slice(-12))}</button>` : ""}
    </div></li>`
}

function renderFeed(d) {
  const list = d.feed.filter(m =>
    (ui.run === "todo" || !d.runStartedAt || m.at >= d.runStartedAt) &&
    (ui.channel === "todos" || m.channel === ui.channel) &&
    (ui.team === "todas" || teamOf(m.agent) === ui.team) &&
    (!ui.agent || m.agent === ui.agent))
  const el = $("#feed")
  const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 60
  el.innerHTML = list.length ? list.map(msgHtml).join("") : `<li class="empty">${ui.run === "corrida" ? "Sin mensajes en esta corrida todavía. «Todo» muestra el historial." : "Sin mensajes para este filtro."}</li>`
  if (atBottom || ui.first) el.scrollTop = el.scrollHeight
}

function renderThread(d) {
  const el = $("#thread")
  const hello = `<li class="hello">Soy el <b>Account Manager</b>. Puedo abrir una retro, pasarle un mensaje a un equipo o registrar un cambio de estrategia como propuesta. Respondo con ${d.llm ? "<b>modelo</b> (OFFICE_LLM=1) y datos reales" : "<b>reglas</b> sobre datos reales"}.</li>`
  el.innerHTML = hello + d.thread.map(m => `<li class="bubble ${m.kind === "usuario" ? "me" : "bot"}">
    <div class="bm"><time>${hhmm(m.at)}</time>${m.kind === "usuario" ? "vos" : `<span class="tag ${m.mode === "modelo" ? "modelo" : ""}">${esc(m.mode)}</span>`}</div>
    <p>${esc(m.text)}</p>${m.evidence ? `<button class="ev" data-ev="${esc(m.id)}">evidencia · ${esc(m.evidence.source)}</button>` : ""}</li>`).join("")
  el.scrollTop = el.scrollHeight
}

function renderChrome(d) {
  $("#mode-pill").textContent = "orquestador · " + (d.llm ? "modelo" : "reglas")
  $("#mode-pill").classList.toggle("model", d.llm)
  $("#sources").textContent = `desk ${hhmm(d.sources.desk)} · matrix ${d.sources.matrix ? hhmm(d.sources.matrix) : "—"}${d.rosterError ? " · teams.yaml: " + d.rosterError : ""}`
  const sel = $("#team-filter")
  const opts = [["todas", "Todos los equipos"], ["orquestador", "Account Manager"], ...d.teams.map(t => [t.id, t.name])]
  if (sel.options.length !== opts.length) sel.innerHTML = opts.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join("")
  sel.value = ui.team
}

async function refresh() {
  try {
    const r = await fetch("/api/office", { cache: "no-store" })
    const d = await r.json()
    ui.data = d
    renderChrome(d); renderTree(d); renderFeed(d); renderThread(d); renderSessions(d)
    d.feed.forEach(m => ui.seen.add(m.id)); ui.first = false
    $(".live").classList.remove("stale")
  } catch { $(".live").classList.add("stale") }
}

$("#channels").innerHTML = CHANNELS.map(c => `<button class="chip" role="tab" data-ch="${c}" aria-selected="${c === ui.channel}">${c === "todos" ? "todos" : "#" + c}</button>`).join("")
$("#channels").addEventListener("click", e => {
  const b = e.target.closest("[data-ch]"); if (!b) return
  ui.channel = b.dataset.ch
  document.querySelectorAll("#channels .chip").forEach(c => c.setAttribute("aria-selected", c === b))
  renderFeed(ui.data)
})
$("#team-filter").addEventListener("change", e => { ui.team = e.target.value; renderFeed(ui.data) })
$("#tree").addEventListener("click", e => {
  const n = e.target.closest("[data-agent]"); if (!n) return
  ui.agent = ui.agent === n.dataset.agent ? null : n.dataset.agent
  renderTree(ui.data); renderFeed(ui.data)
})
document.addEventListener("click", e => {
  const b = e.target.closest("[data-ev]"); if (!b || !ui.data) return
  const m = [...ui.data.feed, ...ui.data.thread].find(x => x.id === b.dataset.ev); if (!m?.evidence) return
  $("#ev-source").textContent = m.evidence.source + " · " + m.author + " · " + hhmm(m.at)
  $("#ev-path").textContent = m.evidence.path
  $("#ev-data").textContent = typeof m.evidence.data === "string" ? m.evidence.data : JSON.stringify(m.evidence.data, null, 2)
  $("#evidence").showModal()
})

$("#suggest").innerHTML = SUGGEST.map(s => `<button type="button">${esc(s)}</button>`).join("")
$("#suggest").addEventListener("click", e => { const b = e.target.closest("button"); if (b) send(b.textContent) })
$("#composer").addEventListener("submit", e => { e.preventDefault(); send($("#input").value) })

async function send(text) {
  text = text.trim(); if (!text) return
  const btn = $("#composer button"); btn.disabled = true; $("#input").value = ""
  try { await fetch("/api/command", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) }) }
  finally { btn.disabled = false; $("#input").focus(); refresh() }
}

function dur(ms) { return ms == null ? "—" : ms < 1000 ? ms + " ms" : (ms / 1000).toFixed(1) + " s" }
function renderSessions(d) {
  $("#session-count").textContent = d.sessions.length || ""
  const sel = $("#strategy-filter")
  const opts = ["todas", ...d.strategies]
  if (sel.options.length !== opts.length) sel.innerHTML = opts.map(v => `<option value="${esc(v)}">${v === "todas" ? "Todas las estrategias" : esc(v)}</option>`).join("")
  sel.value = ui.strategy
  const rows = d.sessions.filter(s => ui.strategy === "todas" || s.strategies.includes(ui.strategy))
  $("#session-rows").innerHTML = rows.length ? rows.map(s => `<tr data-session="${esc(s.id)}">
    <td class="mono"><time>${hhmm(s.startedAt)}</time></td><td><b>${esc(s.agentName)}</b></td>
    <td class="mono">${esc(s.provider)}${s.model ? "<br>" + esc(s.model) : ""}<br><span style="color:var(--dim)">${esc(s.executedWith ?? "en curso")}</span></td>
    <td>${esc(s.trigger)}</td><td class="mono">${dur(s.durationMs)}</td><td><div class="res">${esc(s.result ?? "en curso…")}</div></td></tr>`).join("")
    : `<tr><td colspan="6" class="empty">Sin sesiones todavía. Abrí una retro o escribile a un equipo.</td></tr>`
}
document.querySelectorAll(".tab").forEach(t => t.addEventListener("click", () => {
  ui.tab = t.dataset.tab
  document.querySelectorAll(".tab").forEach(x => x.setAttribute("aria-selected", x === t))
  $("#feed").hidden = ui.tab !== "feed"; $("#feed-filters").hidden = ui.tab !== "feed"
  $("#sessions").hidden = ui.tab !== "sessions"; $("#session-filters").hidden = ui.tab !== "sessions"
}))
$("#run-filter").addEventListener("click", e => {
  const b = e.target.closest("[data-run]"); if (!b) return
  ui.run = b.dataset.run
  $("#run-filter").querySelectorAll("[data-run]").forEach(x => x.setAttribute("aria-pressed", x === b))
  if (ui.data) renderFeed(ui.data)
})
$("#strategy-filter").addEventListener("change", e => { ui.strategy = e.target.value; renderSessions(ui.data) })
document.addEventListener("click", async e => {
  const b = e.target.closest("[data-session]"); if (!b) return
  const id = b.dataset.session
  const r = await fetch("/api/sessions/" + encodeURIComponent(id))
  $("#ev-source").textContent = "out/sessions/" + id + "/summary.md"
  $("#ev-path").textContent = "Sesión " + id
  $("#ev-data").textContent = r.ok ? await r.text() : "Sesión en curso o sin resumen todavía."
  $("#evidence").showModal()
})
$("#tree").addEventListener("click", e => {
  const b = e.target.closest("[data-cfg]"); if (!b) return
  e.stopPropagation()
  const st = ui.data.agents.find(a => a.id === b.dataset.cfg)
  ui.cfgAgent = b.dataset.cfg
  const f = $("#cfg-form")
  f.provider.innerHTML = ui.data.providers.map(p => `<option>${p}</option>`).join("")
  f.provider.value = st.choice.provider; f.model.value = st.choice.model ?? ""; f.budget_per_round.value = st.choice.budget_per_round
  f.scope.value = st.choice.scope === "equipo" ? "team" : st.choice.scope === "default" ? "default" : "agent"
  $("#cfg-title").textContent = agentName(ui.cfgAgent)
  $("#cfg-note").textContent = `Sesión nueva por despertar. claude-code requiere CORTEX_CLAUDE=1, codex CORTEX_CODEX=1 y perfil ~/.iol-cortex-codex; ambos además OFFICE_LLM=1 (ahora ${ui.data.llm ? "activo" : "apagado → se ejecuta con reglas"}).`
  $("#cfg-err").textContent = ""
  $("#cfg").showModal()
}, true)
$("#cfg-close").addEventListener("click", () => $("#cfg").close())
$("#cfg-form").addEventListener("submit", async e => {
  e.preventDefault()
  const f = e.target
  const scope = f.scope.value
  const id = scope === "team" ? teamOf(ui.cfgAgent) : ui.cfgAgent
  const r = await fetch("/api/agents-config", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ scope, id, provider: f.provider.value, model: f.model.value.trim() || null, budget_per_round: Number(f.budget_per_round.value) }) })
  const j = await r.json()
  if (!j.ok) { $("#cfg-err").textContent = j.error; return }
  $("#cfg").close(); refresh()
})

refresh()
setInterval(refresh, 2000)
