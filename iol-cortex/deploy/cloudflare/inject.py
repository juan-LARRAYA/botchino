# Agrega al live.html de la nube el render de agent_tool y proposal (eventos de tool use).
import sys
p = sys.argv[1]; s = open(p).read()
add = '''    case "agent_tool": feed("agent", `<div class="meta"><span>${hhmm(e.clock)}</span><span class="tag modelo">herramienta</span><span>${esc(e.tool)}</span></div><b>${esc(e.agent)}</b> → ${esc(e.tool)}(${esc(JSON.stringify(e.input || {}))}): <span style="opacity:.75">${esc(e.summary)}</span>`); break
    case "proposal": feed("agent", `<div class="meta"><span>${hhmm(e.clock)}</span><span class="tag modelo">propuesta ${esc(e.id)}</span><span>pendiente de aprobación</span></div><b>${esc(e.agent)}</b>: ${esc(e.strategyId)}.${esc(e.param)} ${esc(JSON.stringify(e.from))} → ${esc(JSON.stringify(e.to))}<div class="prop">${esc(e.hypothesis)}</div>`); break
'''
s = s.replace('    case "end":', add + '    case "end":', 1)


# Tarjetas: posiciones desde pnl.open (fuente autoritativa en cada vela), no sólo desde eventos "position".
old = 'const qty = Object.entries(positions).filter(([k, v]) => k.endsWith("|" + s) && v.qty).map(([k, v]) => k.split("|")[0] + " " + v.qty)'
new = 'const qty = (pnl.open || []).filter((o) => o.symbol === s && o.qty).map((o) => o.strategy + " " + o.qty)'
assert old in s; s = s.replace(old, new)
# SSE con watchdog: si no llega nada en 25 s (el DO manda ping cada 10 s), reabre la conexión.
old = 'new EventSource("/cortex/api/live/stream").onmessage = (m) => {'
assert old in s
s = s.replace(old, '''let es, seen = Date.now()
function connect() {
  try { es && es.close() } catch {}
  es = new EventSource("/cortex/api/live/stream")
  es.addEventListener("ping", () => { seen = Date.now() })
  es.onmessage = onMsg
  es.onerror = () => { if (es.readyState === 2) setTimeout(connect, 1500) }
}
setInterval(() => { if (Date.now() - seen > 25000) { seen = Date.now(); connect() } }, 5000)
setTimeout(connect, 0)
function onMsg(m) {
  seen = Date.now()''')
open(p, 'w').write(s)
