import { rules } from "./config"

export async function botchinoResponse() {
  const build = await Bun.build({
    entrypoints: [import.meta.dir + "/panel.ts"],
    target: "browser",
    format: "iife",
    define: { BOTCHINO_RULES: JSON.stringify(rules) },
  })
  if (!build.success) return new Response("Panel BotChino no disponible", { status: 500 })
  const html = await Bun.file(import.meta.dir + "/panel.html").text()
  const js = await build.outputs[0].text()
  return new Response(html.replace("</body>", () => "<script>" + js + "</script></body>"), {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy":
        "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'self'",
    },
  })
}

if (import.meta.main) {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: Number(process.env.PORT ?? 3429),
    fetch: (req) =>
      req.method === "GET" && new URL(req.url).pathname === "/botchino"
        ? botchinoResponse()
        : new Response(null, { status: 404 }),
  })
  console.log(server.url + "botchino")
}
