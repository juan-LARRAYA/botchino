"use strict";

const $ = id => document.getElementById(id);
const esc = value => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const number = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 });
const pesos = new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS" });
const money = n => pesos.format(n);
const tone = n => n > 0 ? "positive" : n < 0 ? "negative" : "";
const pnl = n => `<span class="num ${tone(n)}">${n > 0 ? "+" : ""}${money(n)}</span>`;
const clock = new Intl.DateTimeFormat("es-AR", {
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", timeZone: "America/Argentina/Buenos_Aires"
});
const time = date => isNaN(Date.parse(date)) ? esc(date) : clock.format(new Date(date));
const empty = text => `<p class="empty">${text}</p>`;
const nameOf = strategy => strategy.id.endsWith("v" + strategy.version)
  ? esc(strategy.id) : `${esc(strategy.id)} v${esc(strategy.version)}`;
const metric = (label, value, note) =>
  `<div><small>${label}</small><strong class="num">${value}</strong><small>${note}</small></div>`;

function summary(totals) {
  if (!totals) return empty("Resumen no disponible.");
  const round = totals.perRound.at(-1);
  return metric("Neto champion", pnl(totals.activeNet), "Versiones activas")
    + metric("v1 con libro real " + totals.spreadPct.toFixed(2).replace(".", ",") + "%", pnl(totals.controlNet), "Motor original a prints " + money(totals.originalNet))
    + metric("Diferencia", pnl(totals.delta), "Champion vs. control")
    + metric("Neto última ronda", round ? pnl(round.activeNet) : "—", "Versión activa")
    + metric("Ronda actual", esc(round?.round ?? "—"), esc(round?.activeId ?? "Sin rondas"));
}

function showRules(r, next) {
  $("approval").hidden = !r;
  $("approval").textContent = r?.approval === "manual" ? "Aprobación manual" : "Aprobación automática";
  $("rules").hidden = !r;
  if (!r) return;
  const pct = n => number.format(n) + "%";
  $("rules").innerHTML = `<h2>Reglas de la mesa <small>Aprobación ${r.approval === "manual" ? "manual" : "automática"}</small></h2>
    <div><p><b>Admisión</b> Intradiario con movimiento mediano a ${r.horizon_bars} velas &gt; ${number.format(r.cost_multiple)} × costo de ida y vuelta. Ask top-5 ≥ ${number.format(r.depth_multiple)} × cantidad a comprar.</p>
    <p><b>Promoción</b> ≥ ${r.min_closed_trades} cierres, mejora &gt; ${pct(r.min_delta_pct)} de ${money(r.capital)} (${money(r.capital*r.min_delta_pct/100)}) y aumento de caída ≤ ${number.format(r.max_dd_worsening_pp)} pp.</p>
    <p><b>Prueba</b> ${r.probation_rounds} ${r.probation_rounds === 1 ? "ronda" : "rondas"} contra la versión anterior. Revertir si la desventaja supera ${pct(r.rollback_delta_pct)} del capital o la caída supera ${pct(r.max_drawdown_pct)}. Si no gana ni se revierte, sigue en prueba. Performance Analyst y Risk revierten si la anterior gana más en el acumulado de las últimas ${r.rollback_lookback_rounds} rondas.</p></div>
    <small>Próxima ronda · ${esc(next.id)} · ${next.status==="probation" ? "en prueba" : "champion"}</small>
    ${next.predecessorId ? `<p><button id="rollback">${next.rollbackPending ? "Aprobar reversión" : r.approval==="manual" ? "Solicitar reversión" : "Volver"} a ${esc(next.predecessorId)}</button> <small role="status">${next.rollbackPending ? "Pendiente de aprobación" : ""}</small></p>` : ""}`;
  if ($("rollback")) $("rollback").onclick = async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const response = await fetch("/api/rollback", {method:"POST",headers:{"Content-Type":"application/json","If-Match":next.rollbackKey},
        body:JSON.stringify({strategyId:next.id,action:next.rollbackPending ? "approve" : undefined})});
      if (!response.ok) throw Error();
      button.nextElementSibling.textContent = response.status === 202 ? "Pendiente de aprobación" : "Reversión aplicada";
    } catch {
      button.nextElementSibling.textContent = "No se pudo revertir. Actualizá el informe.";
      button.disabled = false;
    }
  };
}

function losses(causes) {
  const max = Math.max(1, ...causes.map(c => Math.abs(c.amount)));
  return causes.map(c => `<div class="cause">
    <b>${esc(c.cause)}</b><span class="num">${money(c.amount)}</span>
    <div class="track"><div style="width:${100 * Math.abs(c.amount) / max}%"></div></div>
    <small>${esc(c.evidence)}</small></div>`).join("") || empty("Sin causas registradas.");
}

function scanner(rows) {
  if (!rows.length) return empty("Sin activos evaluados.");
  const labels = { candidate: "Candidato", watch: "Observar", avoid: "Evitar" };
  return `<table><thead><tr><th>Activo</th><th title="Movimiento mediano dividido por el mínimo requerido">% del mínimo</th><th>Señal</th><th>Motivo</th></tr></thead>
    <tbody>${rows.map(row => {
      const why = esc([...new Set([...(row.gates ?? []), ...row.reasons])].join(" · "));
      return `<tr><th>${esc(row.symbol)}</th><td class="num">${Number.isFinite(row.moveVsRequiredPct) ? number.format(row.moveVsRequiredPct) + "%" : "—"}</td>
        <td><span class="signal ${esc(row.verdict)}">${esc(labels[row.verdict])}</span></td>
        <td><details><summary title="${why}">${esc(row.reasons[0] || "Ver motivos")}</summary>${why}</details></td></tr>`;
    }).join("")}</tbody></table>`;
}

function changeDetails(report) {
  if (!report) return "";
  const b = report.bootstrap;
  const metrics = (id, m) => `<p><b>${esc(id)}</b> · neto ${pnl(m.netPnl)} · ${m.trades} cierres · comisiones ${money(m.fees)} · caída máxima ${number.format(m.maxDrawdownPct)}%</p>`;
  return `<details class="change">
    <summary>${esc(report.verdict)} · ver informe</summary>
    <p>${esc(report.reason)}</p>
    <small>${esc(report.evidence)}</small>
    ${b ? `<h4>Walk-forward · R${report.round}</h4>
      ${metrics(report.previousId, report.previous)}${metrics(report.proposedId, report.proposed)}
      <h4>Bootstrap de cierres netos</h4>
      ${b.resamples ? `<p>Probabilidad de superar a ${esc(report.previousId)} · ${number.format(b.probabilityBetter*100)}%</p>
        <p>Intervalo del 95% para Δ · ${money(b.deltaInterval95[0])} a ${money(b.deltaInterval95[1])}</p>
        <small>${b.resamples} remuestreos independientes por versión · semilla ${b.seed}. Solo cierres. El neto de cartera incluye abiertas al bid.</small>` : "<p>Sin cierres en una o ambas versiones.</p>"}
      <h4>Sensibilidad del Δ al spread</h4>
      ${report.sensitivity.map(s => `<p>${s.spreadPct.toFixed(2).replace(".", ",")}% · ${pnl(s.delta)}</p>`).join("")}
      ${report.signChanged ? '<strong class="watch">Frágil · cambia el signo</strong>' : ""}` : ""}
  </details>`;
}

function pendingCards(proposals) {
  if (!proposals?.length) return "";
  return `<div class="round"><div class="base"><b>Próxima ronda</b><small>Propuestas sin evaluar</small></div><div>${proposals.map(({id,changeReport:r}) =>
    `<article><div><b>${esc(id)}</b> · ${esc(r.author)}<p>${esc(r.hypothesis)}</p>${changesOf(r)}${changeDetails(r)}</div></article>`).join("")}</div></div>`;
}

const changesOf = c => Object.entries(c.changes).map(([key, change]) =>
  `<code>${esc(key)} ${esc(JSON.stringify(change.from))} → ${esc(JSON.stringify(change.to))}</code>`).join(" ");

function challenger(c) {
  const [label, color] = {
    promoted: ["Promovido", "positive"],
    rejected: ["Rechazado", "negative"],
    waiting: ["En espera", "watch"],
    pending_approval: ["Pendiente de aprobación", "watch"],
    reverted: ["Revertido", "negative"],
    no_effect: ["Sin efecto", ""],
  }[c.decision] ?? ["Sin decisión", ""];
  const insufficient = c.decision === "waiting" && c.reason.startsWith("Evidencia insuficiente");
  const reason = c.decision === "no_effect"
    ? c.reason.replace(/^sin efecto: la regla no se activó\./i, "La regla no se activó.")
    : c.reason;
  const buttons = c.approvalKey ? `<div data-trial="${esc(c.id)}" data-key="${esc(c.approvalKey)}">
    <button data-action="approve">Aprobar</button> <button data-action="revert">Revertir</button>
    <small role="status"></small></div>` : "";
  return `<article>
    <div><b>${nameOf(c)}</b> · ${esc(c.author)}<p>${esc(c.hypothesis)}</p>${changesOf(c)}
      ${c.changeReport ? changeDetails(c.changeReport) : `<small>${esc(c.evidence)}</small>`}</div>
    <div><small>Δ vs. champion</small>${pnl(c.deltaVsChampion)}<small>Neto ${money(c.result.netPnl)} · ${esc(c.result.trades)} ${c.result.trades === 1 ? "operación cerrada" : "operaciones cerradas"}</small></div>
    <div><b class="${color}">${label}${insufficient ? ": " + esc(reason.toLowerCase()) : ""}</b>
      ${insufficient ? "" : `<p>${esc(reason)}</p>`}${(c.gates ?? []).map(g => `<small class="${g.startsWith("Falla") ? "watch" : ""}">${esc(g)}</small>`).join("")}${buttons}</div>
  </article>`;
}

$("rounds").addEventListener("click", async event => {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  const group = button.closest("[data-trial]");
  const action = button.dataset.action;
  const status = group.querySelector("[role=status]");
  const buttons = group.querySelectorAll("button");
  buttons.forEach(b => b.disabled = true);
  try {
    const response = await fetch("/api/decision", {method:"POST",headers:{"Content-Type":"application/json","If-Match":group.dataset.key},
      body: JSON.stringify({challengerId:group.dataset.trial,action})});
    if (!response.ok) throw Error();
    status.textContent = (action === "approve" ? "Aprobación" : "Reversión") + " guardada. Se aplica al ejecutar bun run learn.";
  } catch {
    status.textContent = "No se guardó la decisión. Actualizá el informe y reintentá.";
  } finally {
    buttons.forEach(b => b.disabled = false);
  }
});

function rounds(rows) {
  return [...rows].reverse().map(r => `<div class="round">
    <div class="base"><b>Ronda ${esc(r.round)}</b><small>${r.status === "probation" ? "En prueba" : "Champion inicial"}</small>
      <strong>${nameOf(r.champion)}</strong>${pnl(r.championResult.netPnl)}
      <small>${esc(r.championResult.trades)} operaciones</small>
      ${r.predecessor ? `<small>Anterior · ${esc(r.predecessor.id)} · ${pnl(r.predecessor.result.netPnl)} · Δ ${pnl(r.predecessor.delta)} ${esc(r.review?.reason)}</small>` : ""}</div>
    <div>${r.challengers.map(challenger).join("") || empty("Sin propuestas evaluadas en esta ronda.")}</div>
  </div>`).join("") || empty("Esperando la primera ronda.");
}

let chart;
let trades = [];
function plot() {
  chart?.remove();
  chart = null;
  const selected = trades.filter(t => t.symbol === $("symbol").value && Number.isFinite(Date.parse(t.t)))
    .sort((a,b) => Date.parse(a.t) - Date.parse(b.t));
  if (!selected.length || !window.LightweightCharts) {
    $("chart").classList.add("unavailable");
    $("chart").textContent = selected.length ? "Gráfico no disponible." : "Sin ejecuciones en esta ronda.";
    return;
  }
  $("chart").classList.remove("unavailable");
  $("chart").replaceChildren();
  const L = window.LightweightCharts;
  chart = L.createChart($("chart"), {
    autoSize: true, layout: { background: { color: "#13191f" }, textColor: "#acbac8" },
    grid: { vertLines: { visible: false }, horzLines: { color: "#25303a" } },
    localization: { priceFormatter: money, timeFormatter: t => clock.format(new Date(t * 1000)) },
    timeScale: { timeVisible: true, tickMarkFormatter: t => clock.format(new Date(t * 1000)) },
  });
  const series = chart.addSeries(L.LineSeries, { color: "#83baff", lineWidth: 2, priceLineVisible: false });
  // One quote per second, retaining all fills as individually priced markers.
  const quotes = new Map();
  const markers = selected.map(t => {
    const time = Math.floor(Date.parse(t.t) / 1000);
    quotes.set(time, { time, value: t.price });
    const buy = t.side === "buy";
    return { time, position: buy ? "belowBar" : "aboveBar", color: buy ? "#65dfb8" : "#ff8b87",
      shape: buy ? "arrowUp" : "arrowDown", text: selected.length * 80 < $("chart").clientWidth ? money(t.price) : "" };
  });
  series.setData([...quotes.values()]);
  L.createSeriesMarkers(series, markers);
  chart.timeScale().fitContent();
}
$("symbol").onchange = plot;

function render(data, example) {
  const rows = [...data.rounds].sort((a,b) => a.round - b.round);
  const last = rows.at(-1);
  $("example").hidden = !example;
  $("updated").innerHTML = "Informe · " + time(data.generatedAt) + " ART";
  $("summary").innerHTML = summary(data.summary);
  showRules(data.governance,data.next);
  $("loss").innerHTML = losses(data.diagnosis.causes);
  $("control").textContent = data.diagnosis.strategy;
  $("scanner").innerHTML = scanner(data.scanner);
  $("rounds").innerHTML = rounds(rows) + pendingCards(data.next?.proposals);
  $("latest").textContent = last ? "Ronda " + last.round : "";
  $("events").innerHTML = last?.events.map(e => `<li><code>${esc(e.type)}</code>
    <time>${time(e.t)}</time><p>${esc(e.detail)}</p></li>`).join("") || "<li>Sin eventos.</li>";
  $("memory").innerHTML = [...data.memory].reverse().map(m => `<div class="lesson">
    <small>Ronda ${esc(m.round)} · ${m.appliedInRound == null ? "Pendiente" : "Aplicada en R" + esc(m.appliedInRound)}</small>
    <b>${esc(m.lesson)}</b><p>${esc(m.evidence)}</p></div>`).join("") || empty("Sin lecciones registradas.");
  $("source").textContent = data.source.note;
  trades = last?.trades ?? [];
  const previous = $("symbol").value;
  const symbols = [...new Set(trades.map(t => t.symbol))];
  $("symbol").replaceChildren(...symbols.map(s => new Option(s, s)));
  if (symbols.includes(previous)) $("symbol").value = previous;
  $("symbol").hidden = symbols.length === 0;
  $("legend").innerHTML = last ? `Ronda ${esc(last.round)} · ${nameOf(last.champion)} · ART　<span class="positive">↑ Compra</span>　<span class="negative">↓ Venta</span>` : "";
  $("desk").hidden = false;
  plot();
}

$("strategy").onchange = () => {
  const selected = $("strategy").value === "botchino";
  $("learning").hidden = selected;
  $("botchino").hidden = !selected;
  $("updated").hidden = selected;
  if (selected && !$("botchino").firstElementChild) {
    const panel = document.createElement("iframe");
    panel.title = "BotChino VCA";
    panel.src = "/botchino";
    $("botchino").append(panel);
  }
};

let previousReport;
async function refresh() {
  try {
    const response = await fetch("/api/desk", { cache: "no-store" });
    if (!response.ok) throw Error(response.status);
    const example = response.headers.get("X-Desk-Example") === "true";
    const body = await response.text();
    if (previousReport !== example + body) {
      render(JSON.parse(body), example);
      previousReport = example + body;
    }
    $("status").hidden = true;
  } catch (error) {
    console.warn(error);
    $("status").textContent = "No se pudo actualizar el informe. Reintentando…";
    $("status").hidden = false;
  } finally {
    setTimeout(refresh, 3000);
  }
}
refresh();

async function setupImprove() {
  const form = $("improve"), output = $("improve-result"), button = form.querySelector("button");
  const field = name => form.elements.namedItem(name);
  const fill = (name, values, preferred) => {
    field(name).replaceChildren(...values.map(s => new Option(s,s)));
    if (values.includes(preferred)) field(name).value = preferred;
  };
  try {
    const response = await fetch("/api/improve");
    if (!response.ok) throw Error();
    const {strategies, symbols} = await response.json();
    fill("strategyId", strategies.map(s=>s.id), "Ruptura");
    function updateSymbols() {
      const allowed = strategies.find(s=>s.id === field("strategyId").value).symbols;
      const options = symbols[field("timeframe").value].filter(s => allowed === "*" || allowed.includes(s));
      fill("symbol",options,field("symbol").value || "GGAL");
      button.disabled = !options.length;
    }
    field("strategyId").onchange = updateSymbols;
    field("timeframe").onchange = () => {
      const date = new Date(Date.now()-3*3600000);
      field("to").value = date.toISOString().slice(0,10);
      if (field("timeframe").value === "1d") date.setUTCFullYear(date.getUTCFullYear()-1);
      field("from").value = date.toISOString().slice(0,10);
      updateSymbols();
    };
    field("timeframe").onchange();
  } catch {
    output.textContent = "No se pudo cargar el catálogo del laboratorio.";
    return;
  }
  form.onsubmit = async event => {
    event.preventDefault();
    const input = Object.fromEntries(new FormData(form));
    input.iterations = Number(input.iterations);
    button.disabled = true;
    output.textContent = "Comparando versiones en orden cronológico…";
    try {
      const response = await fetch("/api/improve",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(input)});
      const r = await response.json();
      if (!response.ok) throw Error(r.error);
      output.innerHTML = `<b>${esc(r.input.strategyId)} · ${esc(r.input.symbol)} · ${esc(r.summary)}</b>
        ${r.steer ? `<p>${esc(r.steer)} · ${esc(r.steerSource)} · <code>${esc(JSON.stringify(r.steerParsed))}</code></p>` : ""}
        <small>${r.ranges.train.bars} velas de entrenamiento · ${r.ranges.test.bars} de prueba · ${esc(r.note)}</small>
        ${r.iterations.map(i=>`<details><summary>Iteración ${i.iteration} · ${esc(i.selectedId)} · Δ ${pnl(i.deltaVsChampion)} · ${esc(i.reason)}</summary>
          <small>Vigente ${esc(i.champion.id)} · entrenamiento ${money(i.train.netPnl)} · prueba ${money(i.test.netPnl)} (${i.test.bars} velas)</small>
          ${i.challengers.map(c=>`<p><b>${esc(c.id)}</b> · ${esc(c.author)} · ${changesOf(c)} · entrenamiento ${money(c.train.netPnl)} · prueba ${money(c.test.netPnl)} · ${esc(c.changeReport.verdict)}</p>`).join("")}
        </details>`).join("")}
        <a href="/api/improve/${esc(r.runId)}" target="_blank" rel="noopener">Informe completo en JSON</a>`;
    } catch (error) { output.textContent = error.message; }
    finally { button.disabled = false; }
  };
}
setupImprove();
