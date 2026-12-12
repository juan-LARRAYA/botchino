// Selección de instrumentos en pesos con datos del simulador de IOL.
import { universo, resumenCuenta, carteraResumida } from "../bot/iol.mjs";

// El volumen nominal de bonos no es comparable con el de acciones o CEDEARs.
const acciones = { YPFD:"YPF", GGAL:"Galicia", PAMP:"Pampa Energía", BMA:"Banco Macro", ALUA:"Aluar", TXAR:"Ternium", BYMA:"BYMA", BBAR:"BBVA", CEPU:"Central Puerto", TGSU2:"TGS" };
const bonos = { AL35:"Bonar 2035", AL30:"Bonar 2030", GD30:"Global 2030", GD35:"Global 2035" };
const cedears = { NVDA:"Nvidia", SPY:"S&P 500", MELI:"Mercado Libre", TSLA:"Tesla", AAPL:"Apple", MSFT:"Microsoft", GOOGL:"Google", META:"Meta", AMZN:"Amazon", KO:"Coca-Cola", QQQ:"Nasdaq 100" };

export function destacados(mapa) {
  function ordenar(grupo) {
    return Object.entries(grupo).flatMap(([s, etiqueta]) => {
      const i = mapa.get(s);
      return i?.moneda === "ARS" && Number.isFinite(i.last) && i.last > 0 && i.vol > 0
        ? [{ ...i, etiqueta }] : [];
    }).sort((a,b) => b.vol - a.vol);
  }
  const locales = ordenar(acciones).slice(0,7);
  const exterior = ordenar(cedears).slice(0,7);
  const deuda = ordenar(bonos);
  const salida = [];
  for (let i=0; i<7; i++) {
    salida.push(locales[i], exterior[i]);
    if (i%2 === 0) salida.push(deuda[i/2]);
  }
  return salida.filter(Boolean);
}

export async function GET() {
  try {
    const [mapa, c] = await Promise.all([universo(), resumenCuenta()]);
    const operados = destacados(mapa);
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
