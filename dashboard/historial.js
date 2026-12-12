const historial=document.getElementById("historial");
const lista=document.getElementById("movimientos");
const filtro=document.getElementById("activo");
const fecha=new Intl.DateTimeFormat("es-AR",{day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23",timeZone:"America/Argentina/Buenos_Aires"});
const numero=new Intl.NumberFormat("es-AR",{maximumFractionDigits:3});
function fila(o){
  const item=document.createElement("details");
  const titulo=document.createElement("summary");
  const fechaLocal=/Z$|[+-]\d\d:\d\d$/.test(o.fecha)?o.fecha:o.fecha+"-03:00";
  const campos=[(o.compra?"Compra":"Venta")+(o.parcial?" parcial":""),o.simbolo,fecha.format(new Date(fechaLocal)),numero.format(o.cantidad)+" × "+(o.moneda==="USD"?"US$ ":"$ ")+numero.format(o.precio)];
  for(const campo of campos){
    const span=document.createElement("span");
    span.textContent=campo;
    titulo.append(span);
  }
  item.className=o.compra?"compra":"venta";
  const motivo=document.createElement("p");
  motivo.textContent=o.motivo||"No se registró el motivo de esta operación.";
  let temporal=false;
  item.onpointerenter=e=>{
    if(e.pointerType==="mouse"&&!item.open){temporal=true;item.open=true}
  };
  item.onpointerleave=()=>{if(temporal)item.open=false;temporal=false};
  titulo.onclick=e=>{if(temporal){temporal=false;e.preventDefault()}};
  item.append(titulo,motivo);
  return item;
}
async function cargar(){
  const r=await fetch("/api/cartera?operaciones=1",{cache:"no-store"});
  if(r.status===401)return;
  historial.hidden=false;
  if(!r.ok) throw Error();
  const ops=await r.json();
  if(!ops.length){lista.textContent="No hubo operaciones ejecutadas en los últimos 30 días.";return}
  for(const s of [...new Set(ops.map(o=>o.simbolo))].sort())filtro.add(new Option(s,s));
  function pintar(){
    const grupo=ops.filter(o=>!filtro.value||o.simbolo===filtro.value);
    lista.replaceChildren(...grupo.map(fila));
    lista.scrollTop=0;
  }
  filtro.onchange=pintar;
  pintar();
}
cargar().catch(()=>{historial.hidden=false;lista.textContent="No pudimos consultar el historial de IOL. Volvé a intentar en unos minutos."});
