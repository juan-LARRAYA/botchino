// Sección "Tu cartera" del panel: gráfico chico de qué tenés, cuándo lo compraste y por qué.
// Punto de extensión para el equipo: ver docs/CARTERA.md. Todo lo de esta sección vive en este archivo,
// en api/cartera.mjs y en el bloque <section id="cartera"> de panel/index.html.
(function () {
  const fmt = (n, d = 2) => Number(n).toLocaleString("es-AR", { minimumFractionDigits: d, maximumFractionDigits: d });
  const sig = (m) => (m === "USD" ? "US$" : "$");
  const dia = (f) => (f ? String(f).slice(8, 10) + "/" + String(f).slice(5, 7) + " " + String(f).slice(11, 16) : "");
  const css = `
    .cart-g { display:grid; gap:2px; margin:4px 0 20px; }
    .cart-b { display:grid; grid-template-columns:72px 1fr 52px; gap:12px; align-items:center; font-size:13px; padding:5px 0; }
    .cart-b .n { color:var(--fg); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
    .cart-b .p { height:6px; background:var(--hair); border-radius:3px; overflow:hidden; }
    .cart-b .p i { display:block; height:100%; background:#5c5c5c; border-radius:3px; }
    .cart-b:first-child .p i { background:var(--wa); }
    .cart-b .v { text-align:right; font-family:"Geist Mono", monospace; color:#fff; }
    .cart-l .fila { align-items:start; }
    .cart-l .q { font-family:"Geist Mono", monospace; font-size:13px; color:#fff; text-align:right; white-space:nowrap; }
    .cart-l .q small { display:block; color:var(--dim); font-size:12px; }
    .cart-l .porque { margin-top:6px; font-size:13px; color:var(--mut); border-left:1px solid var(--line); padding-left:10px; white-space:pre-line; }
    .cart-i { margin-top:20px; }
  `;

  // Los compañeros pueden reemplazar esta función (window.BotchinoCartera.insights = (cont, datos) => {...})
  // para dibujar su análisis. Recibe el contenedor vacío y la respuesta de /api/cartera.
  function insightsPorDefecto(cont, datos) {
    if (!datos.insights?.length) { cont.innerHTML = ""; return; }
    cont.innerHTML = datos.insights.map((i) => `<div class="fila"><div><b>${i.titulo ?? ""}</b><p>${i.texto ?? ""}</p></div></div>`).join("");
  }

  async function pintar(cont) {
    if (!document.getElementById("css-cart")) { const s = document.createElement("style"); s.id = "css-cart"; s.textContent = css; document.head.appendChild(s); }
    const r = await fetch("/api/cartera");
    if (!r.ok) { cont.innerHTML = r.status === 401 ? "" : `<p class="sub">No pude leer tu cartera ahora.</p>`; return; }
    const d = await r.json();
    if (!d.papeles.length) { cont.innerHTML = `<p class="sub">Todavía no tenés papeles. Cuando Botchino te proponga una compra y respondas SI, aparece acá.</p>`; return; }
    const grafico = d.papeles.slice(0, 6).map((x) => `<div class="cart-b"><span class="n">${x.simbolo}</span><span class="p"><i style="width:${Math.max(2, x.peso).toFixed(1)}%"></i></span><span class="v">${fmt(x.peso, 0)}%</span></div>`).join("");
    const lista = d.papeles.map((x) => {
      const ult = x.compras[0];
      return `<div class="fila"><div><b>${x.simbolo}</b><p>${ult ? `Comprado el ${dia(ult.fecha)} · ${fmt(ult.cantidad, 0)} a ${sig(x.moneda)} ${fmt(ult.precio)}` : "Sin compras en los últimos 30 días"}</p>${x.porque ? `<div class="porque">${x.porque}</div>` : ""}</div>
        <span class="q">${sig(x.moneda)} ${fmt(x.valor, x.moneda === "USD" ? 2 : 0)}<small>${x.ganancia >= 0 ? "+" : ""}${fmt(x.ganancia)}%</small></span></div>`;
    }).join("");
    cont.innerHTML = `<div class="cart-g">${grafico}</div><div class="cart-l">${lista}</div><div class="cart-i" id="cartera-insights"></div>`;
    (window.BotchinoCartera.insights || insightsPorDefecto)(document.getElementById("cartera-insights"), d);
  }

  window.BotchinoCartera = window.BotchinoCartera || {};
  window.BotchinoCartera.pintar = pintar;
})();
