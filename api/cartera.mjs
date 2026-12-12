// Cartera del usuario para el panel: qué tiene, cuándo lo compró y por qué.
//   GET /api/cartera  (con sesión) -> { papeles: [...], insights: [...] }
// Contrato y lugar para extenderlo: docs/CARTERA.md
import { sesion } from "../bot/codigo.mjs";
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

export async function GET(request) {
  const usuario = sesion(request);
  if (!usuario) return Response.json({ error: "sin sesión" }, { status: 401 });
  try {
    const tel = usuario.replace(/^549/,"54");
    if (new URL(request.url).searchParams.has("historial")) {
      await preparar();
      const eventos=await sql`select tipo,texto,creado from eventos where telefono=${tel} and tipo in ('entra','sale') and texto !~ '^[0-9]{6}$' order by id desc limit 20`;
      return Response.json(eventos.reverse(),{headers:{"Cache-Control":"private, no-store"}});
    }
    const desde = new Date(Date.now() - 3 * 3600e3 - 30 * 86400e3).toISOString().slice(0, 10);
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
