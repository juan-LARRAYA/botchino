// El perfil resume preferencias declaradas. No reproduce la clasificación oficial de IOL.
export const PERFIL = [
  ["objetivo","¿Para qué querés invertir?", { cuidar:"Preservar mis ahorros", ingreso:"Recibir ingresos", crecer:"Hacer crecer mis ahorros" }],
  ["horizonte","¿Cuándo pensás usar este dinero?", { corto:"Corto plazo · menos de 1 año", medio:"Mediano plazo · de 1 a 3 años", largo:"Largo plazo · más de 3 años" }],
  ["liquidez","¿Cuánto podrías necesitar retirar de inmediato?", { todo:"Todo o casi todo", parte:"Una parte", nada:"Nada por ahora" }],
  ["experiencia","¿Qué experiencia tenés con inversiones?", { inicio:"Estoy empezando", basica:"Conozco algunos productos", avanzada:"Ya operé con distintos instrumentos" }],
  ["riesgo","Si tu inversión baja de valor, ¿qué pérdida aceptarías?", { bajo:"Prefiero evitar pérdidas", medio:"Aceptaría pérdidas moderadas", alto:"Aceptaría pérdidas importantes" }]
];
export function resumenPerfil(p = {}) {
  const base = [
    frecuenciaTexto(p) && "Revisión " + frecuenciaTexto(p),
    p.metodo==="dca" ? "Monto fijo" : p.metodo==="vca" ? "Más cuando cae" : "",
    p.ia==="si" ? "Priorizar empresas de IA" : p.ia==="no" ? "Sin prioridad para IA" : ""
  ];
  return [...base,...PERFIL.map(([k,,op]) => Object.hasOwn(op,p[k]) ? op[p[k]] : "")].filter(Boolean).join(" · ");
}
const PREGUNTAS_EST = [
  { k: "metodo", t: "¿Cómo querés comprar?", o: [
    ["dca", "Monto fijo", "Proponer la misma suma en cada revisión."],
    ["vca", "Más cuando cae", "Proponer más si el valor baja y menos si sube."],
  ] },
  { k: "ia", t: "¿Priorizamos empresas de IA?", o: [
    ["si", "Sí, priorizarlas", "Por ejemplo, Nvidia y Microsoft."],
    ["no", "No, sin prioridad", "Todos los sectores por igual."],
  ] },
  { k: "arg", t: "¿Qué mercado querés priorizar?", o: [
    ["si", "Argentina", "Acciones argentinas y bonos soberanos primero."],
    ["no", "Exterior", "Empresas y otros activos del exterior."],
  ] },
  { k: "frecuencia", t: "¿Cada cuánto revisa Claude?", o: [
    ["1h", "Cada hora", ""], ["1d", "Una vez al día", "A las 11:00"],
    ["1w", "Una vez a la semana", "Lunes a las 11:00"], ["1mo", "Una vez al mes", "Día 1 a las 11:00"],
    ["personal", "Personalizado", ""],
  ] },
];
export const FRECUENCIAS = {
  "30m":"cada 30 minutos", "1h":"cada hora", "1d":"todos los días a las 11:00",
  "1w":"todos los lunes a las 11:00", "1mo":"el día 1 de cada mes a las 11:00", personal:null
};
const unidades = { min:["minuto","minutos"], h:["hora","horas"], d:["día","días"], w:["semana","semanas"], mo:["mes","meses"] };
export function frecuenciaTexto(p) {
  if (p.frecuencia !== "personal") return Object.hasOwn(FRECUENCIAS,p.frecuencia) ? FRECUENCIAS[p.frecuencia] : null;
  const { intervalo:n, unidad:u } = p;
  if (!Number.isInteger(n) || n<1 || n>999 || typeof u!=="string" || !Object.hasOwn(unidades,u)) return null;
  return n===1 ? "cada "+unidades[u][0] : "cada "+n+" "+unidades[u][1];
}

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
  .est-o.frecuencia { grid-template-columns:repeat(2,1fr); }
  .est-o label { display:block; margin:0; border:1px solid #707070; border-radius:6px; padding:12px 14px; cursor:pointer; transition:border-color .15s, background .15s; }
  .est-o label:hover { border-color:#5c5c5c; }
  .est-o input { float:left; width:18px; min-height:0; height:18px; margin:2px 8px 2px 0; accent-color:#25d366; }
  .est-o b { display:block; font-size:16px; font-weight:500; color:var(--fg); }
  .est-o small { display:block; margin-top:4px; font-size:15px; line-height:1.45; color:#c8c8c8; }
  .est-o.frecuencia label:last-child { grid-column:1/-1; }
  .est-intervalo:not([hidden]) { display:grid; align-items:center; grid-template-columns:auto minmax(68px,1fr) minmax(110px,2fr); gap:10px; margin-top:12px; }
  .est-intervalo input,.est-intervalo select { min-width:0; width:100%; height:48px; background:#101010; border:1px solid #777; border-radius:7px; padding:8px; font:inherit; color:white; }
  .est-horario { display:block; margin-top:10px; color:#bbb; font-size:14px; }
  .est-o label:has(input:checked) { border-color:#25d366; background:#0b2115; }
  .est-o label:has(input:focus-visible) { outline:1px solid #ededed; outline-offset:2px; }
  .est-extra { border-block:1px solid #474747; margin-bottom:18px; }
  .est-extra summary { cursor:pointer; padding:16px 0; color:white; font-size:16px; }
  .est-extra summary span { color:#bcbcbc; }
  .est-extra[open] { padding-bottom:18px; }
  .est-nota { margin-top:4px; }
  .est-nota textarea { min-height:72px !important; height:72px; }
  @media (max-width:520px) { .est-o { grid-template-columns:1fr; } .est-o.frecuencia { grid-template-columns:1fr 1fr; } }
`;

export function armarEstrategia(cont, pref = {}) {
  if (pref?.frecuencia === "30m") pref = {...pref,frecuencia:"personal",intervalo:30,unidad:"min"};
  if (!document.getElementById("css-est")) { const s = document.createElement("style"); s.id = "css-est"; s.textContent = CSS_EST; document.head.appendChild(s); }
  const perfil = PERFIL.map(([k,pregunta,op]) =>
    `<label>${pregunta}<select name="${k}"><option value="">Elegí una opción</option>${Object.entries(op).map(([v,n]) =>
      `<option value="${v}" ${pref?.[k] === v ? "selected" : ""}>${n}</option>`).join("")}</select></label>`).join("");
  const grupo = k => {
    const q = PREGUNTAS_EST.find(q=>q.k===k);
    return `<fieldset class="est-p"><legend>${q.t}</legend><div class="est-o ${k==="frecuencia"?"frecuencia":""}">${q.o.map(([v,n,d])=>
      `<label><input ${k==="arg"?"":"required"} type="radio" name="est-${k}" value="${v}" ${pref?.[k]===v?"checked":""}><b>${n}</b>${d?`<small>${d}</small>`:""}</label>`).join("")}</div></fieldset>`;
  };
  cont.innerHTML = grupo("frecuencia")+grupo("metodo")+grupo("ia")+
    `<details class="est-extra"><summary>Completar perfil de inversión <span>(opcional)</span></summary>
      <div class="est-perfil">${perfil}<output aria-live="polite"></output></div>
      ${grupo("arg")}
      <div class="est-nota"><label for="est-notas">Otras preferencias</label><textarea id="est-notas" maxlength="600" placeholder="Por ejemplo, solo inversiones en pesos."></textarea></div>
    </details>`;
  const frecuencia = cont.querySelector(".est-o.frecuencia");
  frecuencia.insertAdjacentHTML("afterend", `<div class="est-intervalo" hidden>
    <span>Cada</span><input aria-label="Cantidad de unidades" type="number" min="1" max="999" step="1" required inputmode="numeric">
    <select aria-label="Unidad de tiempo">${Object.entries(unidades).map(([k,u])=>`<option value="${k}">${u[1]}</option>`).join("")}</select>
  </div><small class="est-horario">Hora de Argentina. Solo se programa la revisión.</small>`);
  const ajustes = frecuencia.nextElementSibling;
  const intervalo = ajustes.querySelector("input"), unidad = ajustes.querySelector("select");
  intervalo.value = pref?.intervalo ?? 2;
  unidad.value = pref?.unidad ?? "h";
  function actualizar() {
    const personal = frecuencia.querySelector("input:checked")?.value === "personal";
    ajustes.hidden = intervalo.disabled = unidad.disabled = !personal;
    for (const opt of unidad.options) opt.textContent = unidades[opt.value][intervalo.valueAsNumber===1 ? 0 : 1];
  }
  frecuencia.addEventListener("change",actualizar);
  intervalo.oninput = actualizar;
  actualizar();
  cont.querySelector("#est-notas").value = pref?.notas ?? "";
  const leerPerfil = () => Object.fromEntries(PERFIL.map(([k]) => [k,cont.querySelector(`select[name="${k}"]`).value]));
  cont.onchange = () => { cont.querySelector("output").textContent = resumenPerfil(leerPerfil()); };
  cont.onchange();
  return () => ({
    preferencias: { ...leerPerfil(), ...(ajustes.hidden ? {} : { intervalo:intervalo.valueAsNumber, unidad:unidad.value }), ...Object.fromEntries(PREGUNTAS_EST.map((q) => [q.k, cont.querySelector(`input[name="est-${q.k}"]:checked`)?.value])) },
    notas: cont.querySelector("#est-notas").value,
  });
}

// Arma el pedido para la tarea programada de Claude a partir de las respuestas.
export function pedidoClaude(p = {}) {
  const cada = frecuenciaTexto(p);
  if (!cada || !["dca","vca"].includes(p.metodo) || !["si","no"].includes(p.ia)) return "";
  const metodo = p.metodo === "dca"
    ? "Dollar cost averaging: en cada revisión proponé el mismo monto (hasta el 5% de lo disponible en cada moneda), sin intentar adivinar el precio."
    : p.metodo === "vca"
      ? "Value cost averaging: si mi cartera va por debajo de lo planeado o un papel que me interesa cayó fuerte, proponé más (hasta el 10% de lo disponible); si va por arriba, proponé poco o nada."
      : "Pedime que elija el monto.";
  const ia = p.ia === "si" ? "Quiero exposición a inteligencia artificial: priorizá CEDEARs como NVDA, MSFT, GOOGL, META y AMD." : p.ia === "no" ? "No sobreponderes empresas de inteligencia artificial." : "";
  const arg = p.arg === "si" ? "Soy pro Argentina: priorizá acciones argentinas (GGAL, YPFD, PAMP, BMA) y bonos soberanos (AL30, GD30)." : p.arg === "no" ? "Quiero poco riesgo argentino: priorizá CEDEARs y activos del exterior." : "";
  const notas = p.notas?.trim() ? `Además: ${p.notas.trim()}` : "";
  const extra = resumenPerfil(Object.fromEntries(PERFIL.map(([k])=>[k,p[k]])));
  return [
    `Revisá mi cartera del simulador IOL ${cada} (hora de Argentina). Hacé la primera revisión ahora y confirmame si pudiste programar las siguientes.`,
    metodo, ia, arg, extra, notas,
    "Consultá mi cartera con ver_cartera y las cotizaciones con ver_precio. Usá mis preferencias de este mensaje. Si falta un dato clave para proponer una compra, preguntame antes.",
    "Mandame por WhatsApp un resumen con mandar_whatsapp. Si corresponde, usá proponer_orden y explicá el motivo, el riesgo, la comisión y el total. No ejecutes órdenes. Solo puedo confirmar por WhatsApp con SI."
  ].filter(Boolean).join("\n\n");
}
