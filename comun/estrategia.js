// El perfil resume preferencias declaradas. No reproduce la clasificación oficial de IOL.
export const PERFIL = [
  ["objetivo","¿Para qué querés invertir?", { cuidar:"Preservar mis ahorros", ingreso:"Recibir ingresos", crecer:"Hacer crecer mis ahorros" }],
  ["horizonte","¿Cuándo pensás usar este dinero?", { corto:"Corto plazo · menos de 1 año", medio:"Mediano plazo · de 1 a 3 años", largo:"Largo plazo · más de 3 años" }],
  ["liquidez","¿Cuánto podrías necesitar retirar de inmediato?", { todo:"Todo o casi todo", parte:"Una parte", nada:"Nada por ahora" }],
  ["experiencia","¿Qué experiencia tenés con inversiones?", { inicio:"Estoy empezando", basica:"Conozco algunos productos", avanzada:"Ya operé con distintos instrumentos" }],
  ["riesgo","Si tu inversión baja de valor, ¿qué pérdida aceptarías?", { bajo:"Prefiero evitar pérdidas", medio:"Aceptaría pérdidas moderadas", alto:"Aceptaría pérdidas importantes" }]
];
export function resumenPerfil(p = {}) {
  if (!PERFIL.every(([k,,op]) => Object.hasOwn(op,p[k]))) return "";
  return PERFIL.map(([k,,op]) => op[p[k]]).join(" · ");
}
const PREGUNTAS_EST = [
  { k: "metodo", t: "¿Cómo querés ir comprando?", o: [
    ["dca", "Monto fijo", "Proponer la misma suma en cada revisión."],
    ["vca", "Más cuando cae", "Proponer más si el valor baja y menos si sube."],
  ] },
  { k: "ia", t: "¿Querés priorizar empresas de inteligencia artificial?", o: [
    ["si", "Sí, priorizarlas", "Por ejemplo, Nvidia y Microsoft."],
    ["no", "Sin preferencia", "Considerar otros sectores por igual."],
  ] },
  { k: "arg", t: "¿Qué mercado querés priorizar?", o: [
    ["si", "Argentina", "Acciones argentinas y bonos soberanos primero."],
    ["no", "Exterior", "Empresas y otros activos del exterior."],
  ] },
  { k: "frecuencia", t: "¿Cada cuánto querés que Claude revise tus inversiones?", o: [
    ["30m", "Cada 30 min", ""], ["1h", "Cada hora", ""], ["1d", "Una vez por día", ""], ["1w", "Una vez por semana", ""],
  ] },
];
const FRECUENCIA_TEXTO = { "30m": "cada 30 minutos", "1h": "cada hora", "1d": "todos los días hábiles a las 11", "1w": "todos los lunes a las 11" };

const CSS_EST = `
  .est-perfil { margin-bottom:28px; }
  .est-perfil h2 { font-size:20px; margin:0 0 10px; color:#fff; }
  .est-perfil label { color:#eee; display:block; margin:16px 0; font:500 16px/1.5 Geist,system-ui,sans-serif; }
  .est-perfil select { display:block; margin-top:7px; width:100%; min-height:48px; padding:8px; background:#101010; color:white; border:1px solid #777; border-radius:7px; font:400 16px Geist,system-ui,sans-serif; }
  .est-perfil p { color:#c7c7c7; font-size:16px; }
  .est-perfil output:not(:empty) { display:block; border-left:3px solid #25d366; padding:8px 14px; color:#eee; line-height:1.65; }
  .est-p { min-width:0; margin:0 0 28px; border:0; padding:0; }
  .est-p legend { font-size:17px; font-weight:500; color:#fff; margin-bottom:12px; padding:0; }
  .est-o { display:grid; grid-template-columns:1fr 1fr; gap:8px; }
  .est-o.cuatro { grid-template-columns:repeat(2,1fr); }
  .est-o label { display:block; margin:0; border:1px solid #707070; border-radius:6px; padding:12px 14px; cursor:pointer; transition:border-color .15s, background .15s; }
  .est-o label:hover { border-color:#5c5c5c; }
  .est-o input { float:left; width:18px; min-height:0; height:18px; margin:2px 8px 2px 0; accent-color:#25d366; }
  .est-o b { display:block; font-size:16px; font-weight:500; color:var(--fg); }
  .est-o small { display:block; margin-top:4px; font-size:15px; line-height:1.45; color:#c8c8c8; }
  .est-o.cuatro label { text-align:center; padding:12px 6px; }
  .est-o label:has(input:checked) { border-color:#25d366; background:#0b2115; }
  .est-o label:has(input:focus-visible) { outline:1px solid #ededed; outline-offset:2px; }
  .est-nota { margin-top:4px; }
  .est-nota textarea { min-height:72px !important; height:72px; }
  @media (max-width:520px) { .est-o { grid-template-columns:1fr; } .est-o.cuatro { grid-template-columns:1fr 1fr; } }
`;

export function armarEstrategia(cont, pref = {}) {
  if (!document.getElementById("css-est")) { const s = document.createElement("style"); s.id = "css-est"; s.textContent = CSS_EST; document.head.appendChild(s); }
  const perfil = PERFIL.map(([k,pregunta,op]) =>
    `<label>${pregunta}<select name="${k}" required><option value="">Elegí una opción</option>${Object.entries(op).map(([v,n]) =>
      `<option value="${v}" ${pref?.[k] === v ? "selected" : ""}>${n}</option>`).join("")}</select></label>`).join("");
  cont.innerHTML = `<div class="est-perfil"><h2>Tu perfil de inversión</h2>
    <p>Es una guía de Botchino para Claude. El test oficial de IOL se completa por separado.</p>
    ${perfil}<output aria-live="polite"></output></div>
    <div class="est-perfil"><h2>Qué querés que revise Claude</h2><p>La frecuencia indica cada cuánto se revisa la cartera, aunque pienses invertir por varios años.</p></div>` + PREGUNTAS_EST.map((q) => `<fieldset class="est-p"><legend>${q.t}</legend><div class="est-o ${q.o.length === 4 ? "cuatro" : ""}">${q.o.map(([v, n, d]) =>
    `<label><input required type="radio" name="est-${q.k}" value="${v}" ${pref?.[q.k] === v ? "checked" : ""} /><b>${n}</b>${d ? `<small>${d}</small>` : ""}</label>`).join("")}</div></fieldset>`).join("") +
    `<div class="est-nota"><label for="est-notas" style="font-size:16px;color:var(--mut);display:block;margin-bottom:8px">Algo más (opcional)</label><textarea id="est-notas" placeholder="Por ejemplo: nada de bonos que venzan después de 2030."></textarea></div>`;
  cont.querySelector("#est-notas").value = pref?.notas ?? "";
  const leerPerfil = () => Object.fromEntries(PERFIL.map(([k]) => [k,cont.querySelector(`select[name="${k}"]`).value]));
  cont.onchange = () => { cont.querySelector("output").textContent = resumenPerfil(leerPerfil()); };
  cont.onchange();
  return () => ({
    preferencias: { ...leerPerfil(), ...Object.fromEntries(PREGUNTAS_EST.map((q) => [q.k, cont.querySelector(`input[name="est-${q.k}"]:checked`)?.value])) },
    notas: cont.querySelector("#est-notas").value,
  });
}

// Arma el pedido para la tarea programada de Claude a partir de las respuestas.
export function pedidoClaude(p = {}) {
  const cada = FRECUENCIA_TEXTO[p.frecuencia] ?? "todos los días hábiles a las 11";
  const metodo = p.metodo === "dca"
    ? "Dollar cost averaging: en cada revisión proponé el mismo monto (hasta el 5% de lo disponible en cada moneda), sin intentar adivinar el precio."
    : p.metodo === "vca"
      ? "Value cost averaging: si mi cartera va por debajo de lo planeado o un papel que me interesa cayó fuerte, proponé más (hasta el 10% de lo disponible); si va por arriba, proponé poco o nada."
      : "Pedime que elija el monto.";
  const ia = p.ia === "si" ? "Quiero exposición a inteligencia artificial: priorizá CEDEARs como NVDA, MSFT, GOOGL, META y AMD." : p.ia === "no" ? "No sobreponderes empresas de inteligencia artificial." : "";
  const arg = p.arg === "si" ? "Soy pro Argentina: priorizá acciones argentinas (GGAL, YPFD, PAMP, BMA) y bonos soberanos (AL30, GD30)." : p.arg === "no" ? "Quiero poco riesgo argentino: priorizá CEDEARs y activos del exterior." : "";
  const notas = p.notas?.trim() ? `Además: ${p.notas.trim()}` : "";
  return [
    "Usá los conectores Botchino e IOL para analizar el simulador. No ejecutes órdenes. Solo yo puedo confirmar por WhatsApp.",
    resumenPerfil(p) ? "Mi perfil orientativo de Botchino: " + resumenPerfil(p) : "Antes de sugerir compras, preguntame por mi horizonte y tolerancia al riesgo.",
    "Explicá en lenguaje sencillo los riesgos, la comisión y el total. Si mi estrategia no encaja con mi perfil o falta información, preguntame antes de proponer una operación.",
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
