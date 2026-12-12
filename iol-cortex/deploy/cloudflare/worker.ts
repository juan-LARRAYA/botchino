export default {
  async fetch(request: Request) {
    if (request.method === "GET" && new URL(request.url).pathname === "/health")
      return Response.json({ status: "ok", mode: "scaffold", replay: false })
    return Response.json({ error: "Servicio de replay sin configurar." }, { status: 503 })
  },
}
