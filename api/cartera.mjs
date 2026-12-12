// Cartera del usuario para el panel: qué tiene, cuándo lo compró y por qué.
//   GET /api/cartera  (con sesión) -> { papeles: [...], insights: [...] }
// Contrato y lugar para extenderlo: docs/CARTERA.md
import crypto from "node:crypto";
import { iol, hoy, resumenCuenta } from "../bot/iol.mjs";
import { sql, preparar } from "../bot/db.mjs";
import { carteraResumida } from "./datos.mjs";

// misma cookie de sesión que /api/cuenta
const SECRETO = () => process.env.SESION_SECRETO || process.env.WA_APP_SECRET || "botchino";
function sesion(request) {
  const c = (request.headers.get("cookie") ?? "").match(/(?:^|;\s*)bc=([^;]+)/)?.[1];
  if (!c) return null;
  const [tel, vence, firma] = decodeURIComponent(c).split(".");
  const ok = firma === crypto.createHmac("sha256", SECRETO()).update(`${tel}.${vence}`).digest("base64url");
  return tel && Number(vence) > Date.now() && ok ? tel : null;
}

// El porqué de cada compra sale de la propuesta que Botchino mandó por WhatsApp (el texto antes de "*Comprar").
async function porques() {
  if (!(await preparar())) return {};
  const filas = await sql`select texto, creado from eventos where tipo = 'propuesta' order by creado desc limit 200`;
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
  if (!sesion(request)) return Response.json({ error: "sin sesión" }, { status: 401 });
  try {
    const desde = new Date(Date.now() - 3 * 3600e3 - 30 * 86400e3).toISOString().slice(0, 10);
    const [c, ops, motivos] = await Promise.all([resumenCuenta(), iol.operaciones(desde, hoy()).catch(() => []), porques().catch(() => ({}))]);
    const compras = {};
    for (const o of ops ?? []) {
      if (!/compra/i.test(o.type ?? "") || !["completed", "finished"].includes(o.status)) continue;
      (compras[o.symbol] ??= []).push({ fecha: o.execution_date || o.order_date, cantidad: Number(o.executed?.qty ?? 0), precio: Number(o.executed?.price ?? 0) });
    }
    const papeles = carteraResumida(c).map((x) => ({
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
