// Datos en vivo para la landing: los papeles más operados y el valor de la cuenta del equipo.
import { universo, resumenCuenta, carteraResumida } from "../bot/iol.mjs";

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
