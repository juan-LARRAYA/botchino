(() => {
  const fmt = (n,d=2) => Number(n).toLocaleString("es-AR",{minimumFractionDigits:d,maximumFractionDigits:d});
  const esc = s => String(s??"").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
  const fecha = t => new Date(t).toLocaleString("es-AR",{dateStyle:"short",timeStyle:"short",timeZone:"America/Argentina/Buenos_Aires"});
  let moneda="ARS";
  function dibujar(cont,d) {
    const pesos=moneda==="ARS";
    const dinero = n => (pesos?"$ ":"US$ ")+fmt(n,pesos?0:2);
    const total=d.resumen[moneda];
    const lista=d.papeles.filter(x=>x.moneda===moneda);
    const filas=lista.map(x=>{
      const ult=x.compras?.[0];
      const unidades=x.cantidad==null?"":Number(x.cantidad).toLocaleString("es-AR")+" unidades";
      return `<details class="activo"><summary class="posicion">
        <span><b>${esc(x.simbolo)} ⌄</b><small>${esc(x.nombre||unidades)}</small></span>
        <span class="peso"><i><em style="width:${Math.min(100,Math.max(0,x.peso))}%"></em></i>${fmt(x.peso,1)}%</span>
        <span class="valor"><b>${dinero(x.valor)}</b><small class="${x.ganancia>0?"positivo":x.ganancia<0?"negativo":""}">${x.ganancia>0?"+":""}${fmt(x.ganancia)}%</small></span>
      </summary><div class="compra">${unidades} · ${ult?"Última compra el "+fecha(ult.fecha)+" a "+dinero(ult.precio):"Sin compras registradas en los últimos 30 días"}${x.porque?"<br>"+esc(x.porque):""}</div></details>`;
    }).join("");
    cont.innerHTML=`<div class="cab-pos"><h2>Tu cartera</h2><div class="monedas">${["ARS","USD"].map(m=>`<button aria-pressed="${moneda===m}">${m}</button>`).join("")}</div></div>
      <div class="capital"><div>Total de la cuenta<b>${dinero(total.total)}</b></div><div>Invertido<b>${dinero(total.papeles)}</b></div><div>Disponible<b>${dinero(total.caja)}</b></div></div>
      <h2>Tenencias · ${lista.length}</h2><p class="sub">Peso sobre lo invertido en ${moneda} y resultado desde la compra. Tocá un activo para ver el detalle.</p>
      ${filas||'<p class="sub">No hay inversiones en esta moneda.</p>'}<div id="cartera-insights"></div>`;
    cont.querySelectorAll(".monedas button").forEach(b=>b.onclick=()=>{moneda=b.textContent;dibujar(cont,d)});
    window.BotchinoCartera.insights?.(document.getElementById("cartera-insights"),d);
  }
  async function cargar(ruta){
    const r=await fetch(ruta,{cache:"no-store"});
    if(r.status===401)location.replace("/empezar?entrar=1");
    if(!r.ok) throw Error();
    return r.json();
  }
  async function pintar(cont){
    try { dibujar(cont,await cargar("/api/cartera")); }
    catch { cont.textContent="No pudimos leer IOL. Tocá Actualizar para volver a intentar."; }
  }
  const hilo=document.getElementById("hilo"),mensajes=document.getElementById("mensajes");
  hilo.ontoggle=async()=>{
    if (!hilo.open) return;
    mensajes.textContent="Cargando conversación…";
    try {
      const lista=await cargar("/api/cartera?historial=1");
      mensajes.replaceChildren();
      for(const e of lista) {
        const p=document.createElement("p"),hora=document.createElement("small");
        p.className=e.tipo==="entra"?"yo":"sol";
        p.textContent=e.texto;hora.textContent=fecha(e.creado);p.append(hora);mensajes.append(p);
      }
      if(!lista.length) mensajes.textContent="Todavía no hay mensajes con este número.";
      mensajes.scrollTop=mensajes.scrollHeight;
    } catch { mensajes.textContent="No se pudo leer el historial."; }
  };
  window.BotchinoCartera={...window.BotchinoCartera,pintar};
})();