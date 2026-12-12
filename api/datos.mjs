// Datos en vivo para la landing: los papeles más operados y el valor de la cuenta del equipo.
import { universo, resumenCuenta } from "../bot/iol.mjs";

export async function GET() {
  try {
    const [mapa, c] = await Promise.all([universo(), resumenCuenta()]);
    const lista = [...mapa.values()];
    const operados = lista.filter((i) => i.last && i.vol).sort((a, b) => b.vol - a.vol).slice(0, 18);
    const ggal = mapa.get("GGAL") ?? null;
    const cartera = carteraResumida(c);
    return Response.json(
      { operados, ggal, cuenta: { resumen: c.resumen, papeles: c.posiciones?.positions?.length ?? 0 }, cartera },
      { headers: { "Cache-Control": "s-maxage=15, stale-while-revalidate=60" } },
    );
  } catch (e) {
    return Response.json({ error: e.message }, { status: 502 });
  }
}

// cada papel con su valor, su peso dentro de lo invertido en su moneda y cuánto gana o pierde
export function carteraResumida(c) {
  const filas = (c.posiciones?.positions ?? []).map((p) => {
    const q = Number(p.quantity), pc = Number(p.cost_basis?.average_entry_price), costo = Number(p.cost_basis?.total_cost);
    const valor = q * Number(p.market_value?.current_price) * (q && pc ? costo / (q * pc) : 1);
    return { s: p.instrument?.symbol, moneda: String(p.instrument?.currency).toUpperCase(), valor, ganancia: costo ? (valor / costo - 1) * 100 : 0 };
  });
  const tot = {};
  for (const f of filas) tot[f.moneda] = (tot[f.moneda] ?? 0) + f.valor;
  return filas.map((f) => ({ ...f, peso: tot[f.moneda] ? (f.valor / tot[f.moneda]) * 100 : 0 })).sort((x, y) => y.valor - x.valor);
}
