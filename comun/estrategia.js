// Cuestionario de estrategia (lo usan /empezar y /panel): 4 preguntas y una nota opcional.
const PREGUNTAS_EST = [
  { k: "metodo", t: "¿Cómo querés ir comprando?", o: [
    ["dca", "Siempre lo mismo", "Dollar cost averaging: el mismo monto en cada revisión, sin mirar el precio."],
    ["vca", "Más cuando cae", "Value cost averaging: más si la cartera va por debajo del plan o algo cae, menos si va por arriba."],
  ] },
  { k: "ia", t: "¿Le apostás a la inteligencia artificial?", o: [
    ["si", "Pro IA", "Más peso en NVDA, MSFT, GOOGL, META y AMD."],
    ["no", "Sin apuesta", "Sin sobreponderar empresas de IA."],
  ] },
  { k: "arg", t: "¿Y a la Argentina?", o: [
    ["si", "Pro Argentina", "Acciones argentinas y bonos soberanos primero."],
    ["no", "Poco riesgo local", "CEDEARs y activos del exterior primero."],
  ] },
  { k: "frecuencia", t: "¿Cada cuánto revisamos tu cartera y compramos?", o: [
    ["30m", "Cada 30 min", ""], ["1h", "Cada hora", ""], ["1d", "Una vez por día", ""], ["1w", "Una vez por semana", ""],
  ] },
];
const FRECUENCIA_TEXTO = { "30m": "cada 30 minutos", "1h": "cada hora", "1d": "todos los días hábiles a las 11", "1w": "todos los lunes a las 11" };

const CSS_EST = `
  .est-p { margin:0 0 28px; border:0; padding:0; }
  .est-p legend { font-size:15px; font-weight:500; color:#fff; margin-bottom:12px; padding:0; }
  .est-o { display:grid; grid-template-columns:1fr 1fr; gap:8px; }
  .est-o.cuatro { grid-template-columns:repeat(4,1fr); }
  .est-o label { display:block; margin:0; border:1px solid var(--line); border-radius:6px; padding:12px 14px; cursor:pointer; transition:border-color .15s, background .15s; }
  .est-o label:hover { border-color:#5c5c5c; }
  .est-o input { position:absolute; opacity:0; pointer-events:none; }
  .est-o b { display:block; font-size:14px; font-weight:500; color:var(--fg); }
  .est-o small { display:block; margin-top:4px; font-size:12px; line-height:1.45; color:var(--dim); }
  .est-o.cuatro label { text-align:center; padding:12px 6px; }
  .est-o label:has(input:checked) { border-color:#fff; background:#0d0d0d; }
  .est-o label:has(input:focus-visible) { outline:1px solid #ededed; outline-offset:2px; }
  .est-nota { margin-top:4px; }
  .est-nota textarea { min-height:72px !important; height:72px; }
  @media (max-width:520px) { .est-o, .est-o.cuatro { grid-template-columns:1fr 1fr; } }
`;

function armarEstrategia(cont, pref = {}) {
  if (!document.getElementById("css-est")) { const s = document.createElement("style"); s.id = "css-est"; s.textContent = CSS_EST; document.head.appendChild(s); }
  cont.innerHTML = PREGUNTAS_EST.map((q) => `<fieldset class="est-p"><legend>${q.t}</legend><div class="est-o ${q.o.length === 4 ? "cuatro" : ""}">${q.o.map(([v, n, d]) =>
    `<label><input type="radio" name="est-${q.k}" value="${v}" ${pref?.[q.k] === v ? "checked" : ""} /><b>${n}</b>${d ? `<small>${d}</small>` : ""}</label>`).join("")}</div></fieldset>`).join("") +
    `<div class="est-nota"><label for="est-notas" style="font-size:14px;color:var(--mut);display:block;margin-bottom:8px">Algo más (opcional)</label><textarea id="est-notas" placeholder="Por ejemplo: nada de bonos que venzan después de 2030.">${pref?.notas ?? ""}</textarea></div>`;
  return () => ({
    preferencias: Object.fromEntries(PREGUNTAS_EST.map((q) => [q.k, cont.querySelector(`input[name="est-${q.k}"]:checked`)?.value])),
    notas: cont.querySelector("#est-notas").value,
  });
}

// Arma el pedido para la tarea programada de Claude a partir de las respuestas.
function pedidoClaude(p = {}) {
  const cada = FRECUENCIA_TEXTO[p.frecuencia] ?? "todos los días hábiles a las 11";
  const metodo = p.metodo === "dca"
    ? "Dollar cost averaging: en cada revisión comprá el mismo monto (hasta el 5% de lo disponible en cada moneda), sin intentar adivinar el precio."
    : p.metodo === "vca"
      ? "Value cost averaging: si mi cartera va por debajo de lo planeado o un papel que me interesa cayó fuerte, comprá más (hasta el 10% de lo disponible); si va por arriba, comprá poco o nada."
      : "Comprá de a poco, sin jugar todo de golpe.";
  const ia = p.ia === "si" ? "Quiero exposición a inteligencia artificial: priorizá CEDEARs como NVDA, MSFT, GOOGL, META y AMD." : p.ia === "no" ? "No sobreponderes empresas de inteligencia artificial." : "";
  const arg = p.arg === "si" ? "Soy pro Argentina: priorizá acciones argentinas (GGAL, YPFD, PAMP, BMA) y bonos soberanos (AL30, GD30)." : p.arg === "no" ? "Quiero poco riesgo argentino: priorizá CEDEARs y activos del exterior." : "";
  const notas = p.notas?.trim() ? `Además: ${p.notas.trim()}` : "";
  return [
    "Sos mi asesor de inversiones. Usá los conectores Botchino e IOL.",
    "",
    "Cómo quiero invertir:",
    "- " + metodo,
    ia && "- " + ia,
    arg && "- " + arg,
    notas && "- " + notas,
    "",
    "Cada vez que corras:",
    "1. Leé mi estrategia con ver_estrategia (si cambió en Botchino, manda la nueva) y mi cartera con ver_cartera.",
    "2. Mirá con ver_precio los papeles que encajan con mi estrategia.",
    "3. Decidí si toca comprar y cuánto, según el método de arriba.",
    "4. Si toca, proponeme la orden con proponer_orden y el porqué en una o dos frases. Nunca ejecutes nada sin mi SI por WhatsApp.",
    "5. Mandame con mandar_whatsapp un resumen de tres líneas: cómo está la cartera, qué miraste y qué propusiste.",
    "",
    `Programá esta tarea para que corra ${cada}. Empezá ahora con la primera revisión.`,
  ].filter((x) => x !== "" || true).filter((x, i, a) => x || a[i - 1]).join("\n");
}
