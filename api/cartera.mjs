// Cartera del usuario para el panel: qué tiene, cuándo lo compró y por qué.
//   GET /api/cartera  (con sesión) -> { papeles: [...], insights: [...] }
// Contrato y lugar para extenderlo: docs/CARTERA.md
import { sesionActiva } from "../bot/whatsapp.mjs";
import { iol, hoy, resumenCuenta, carteraResumida } from "../bot/iol.mjs";
import { sql, preparar } from "../bot/db.mjs";

// El porqué de cada compra sale de la propuesta que Botchino mandó por WhatsApp (el texto antes de "*Comprar").
async function porques(tel) {
  if (!(await preparar())) return {};
  const filas = await sql`select texto, creado from eventos where telefono = ${tel} and tipo = 'propuesta' order by creado desc limit 200`;
  const out = {};
  for (const f of filas) {
    const m = /\*(?:Comprar|Vender) [\d.]+ ([A-Z0-9.]+)\*/.exec(f.texto ?? "");
    if (!m || out[m[1]]) continue;
    const porque = f.texto.slice(0, m.index).trim();
    if (porque) out[m[1]] = { porque, fecha: f.creado };
  }
  return out;
}

// Extractos de operador/bitacora.md. Validar fecha, lado, orden y activo antes de mostrarlos.
const cierre="Compra de cierre en tramos. Se eligió por la caída de los últimos 30 minutos y el volumen disponible.";
const bitacora={
  "24519:DIAC":"Bajó 1,14 % y lideró las caídas en dólares de esa ronda.",
  "24520:MELI":"Bajó 1,13 % y había volumen suficiente. La primera orden quedó sin ejecutar y se actualizó el precio.",
  "24544:GOOGL":"Lideró las caídas en pesos de la ronda con una baja del 1,65 %.",
  "24545:EEMC":"Encabezó las caídas en dólares de la ronda con una baja del 1,25 %.",
  "24622:GFGC5000DI":"Se probó una orden chica antes de ampliar la posición en opciones.",
  "24630:GFGC5000DI":"Se amplió la posición en opciones tras la orden de prueba. Se ejecutó en varios tramos.",
  "24655:GLD":"Encabezó las bajas en pesos de la ronda con una caída del 1,27 %.",
  "24656:METAD":"Encabezó las bajas en dólares de la ronda con una caída del 1,61 %.",
  "25037:COME":"Bajó 0,87 %. Solo se consiguieron 746 acciones al precio límite y se canceló el resto.",
  "25038:METAD":"Se amplió la posición después de una baja del 0,96 % para promediar el precio de compra.",
  "25039:SPY":"Bajó 0,77 % y tenía volumen suficiente para ejecutar la compra.",
  "25046:SPY":"Lideró las bajas en pesos de la ronda con una caída del 1,19 %.",
  "25047:QQQC":"Lideró las bajas en dólares de la ronda con una caída del 1 %.",
  "25048:SPY":cierre,"25049:QQQC":cierre,"25052:MSFTD":cierre
};
async function movimientos(tel,desde) {
  const ops=await iol.operaciones(desde,hoy());
  const motivos=new Map();
  if(sql){
    const filas=await sql`select texto from eventos where telefono=${tel} and tipo='motivo' order by id desc limit 300`;
    for(const f of filas){
      const m=JSON.parse(f.texto);
      motivos.set(m.id+":"+m.simbolo,m.motivo);
    }
  }
  return ops.filter(o=>Number(o.executed?.qty)>0 && /^(compra|venta|buy|sell)$/i.test(o.type)).map(o=>{
    const fecha=o.execution_date||o.order_date;
    const compra=/compra|buy/i.test(o.type);
    const clave=o.order_id+":"+o.symbol;
    const nota=compra && fecha?.startsWith("2026-12-12") ? bitacora[clave] : null;
    return {fecha,compra,parcial:!["completed","finished"].includes(o.status),simbolo:o.symbol,moneda:o.currency,cantidad:Number(o.executed.qty),precio:Number(o.executed.price),
      motivo:motivos.get(clave)||nota||null};
  }).sort((a,b)=>String(b.fecha).localeCompare(String(a.fecha)));
}

export async function GET(request) {
  const usuario = await sesionActiva(request);
  if (!usuario) return Response.json({ error: "sin sesión" }, { status: 401 });
  try {
    const tel = usuario.replace(/^549/,"54");
    if (new URL(request.url).searchParams.has("historial")) {
      await preparar();
      const eventos=await sql`select tipo,texto,creado from eventos where telefono=${tel} and tipo in ('entra','sale') and texto !~ '^[0-9]{6}$' order by id desc limit 20`;
      return Response.json(eventos.reverse(),{headers:{"Cache-Control":"private, no-store"}});
    }
    const desde = new Date(Date.now() - 3 * 3600e3 - 30 * 86400e3).toISOString().slice(0, 10);
    if(new URL(request.url).searchParams.has("operaciones"))
      return Response.json(await movimientos(tel,desde),{headers:{"Cache-Control":"private, no-store"}});
    const [c, ops, motivos] = await Promise.all([resumenCuenta(), iol.operaciones(desde, hoy()).catch(() => []), porques(tel).catch(() => ({}))]);
    const compras = {};
    for (const o of ops ?? []) {
      if (!/compra/i.test(o.type ?? "") || !["completed", "finished"].includes(o.status)) continue;
      (compras[o.symbol] ??= []).push({ fecha: o.execution_date || o.order_date, cantidad: Number(o.executed?.qty ?? 0), precio: Number(o.executed?.price ?? 0) });
    }
    const instrumentos=new Map((c.posiciones?.positions??[]).map(p=>[p.instrument?.symbol,p]));
    const papeles = carteraResumida(c).map((x) => ({
      nombre: instrumentos.get(x.s)?.instrument?.name, cantidad: instrumentos.get(x.s)?.quantity,
      simbolo: x.s, moneda: x.moneda, valor: x.valor, peso: x.peso, ganancia: x.ganancia,
      compras: (compras[x.s] ?? []).sort((a, b) => String(b.fecha).localeCompare(String(a.fecha))),
      porque: motivos[x.s]?.porque ?? null,
    }));
    // insights: lugar reservado para el análisis del equipo (ver docs/CARTERA.md)
    return Response.json({ resumen: c.resumen, papeles, insights: [] }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return Response.json({ error: e.message }, { status: 502 });
  }
}
