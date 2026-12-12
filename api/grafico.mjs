import { cotizacionGrafica } from "../bot/grafico.mjs";
export async function GET(request) {
  const simbolo = (new URL(request.url).searchParams.get("simbolo") || "").toUpperCase();
  if (!/^[A-Z0-9]{1,10}$/.test(simbolo)) return new Response(null,{status:400});
  try {
    const {png,caption} = await cotizacionGrafica(simbolo);
    return new Response(png,{headers:{"Content-Type":"image/png","Cache-Control":"public, s-maxage=30","X-Resumen":encodeURIComponent(caption)}});
  } catch { return new Response(null,{status:404}); }
}
