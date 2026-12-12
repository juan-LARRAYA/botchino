import { Database } from "bun:sqlite"
import { mkdirSync } from "node:fs"
import html from "./ui/index.html"
import { createDesk } from "./backend/desk"
import { api } from "./backend/api"

mkdirSync(".data", { recursive: true, mode: 0o700 })
const desk = createDesk(new Database(process.env.CORTEX_DB ?? ".data/cortex.sqlite"))
export const server = Bun.serve({
  hostname: "127.0.0.1",
  port: Number(process.env.PORT ?? 3000),
  development: false,
  maxRequestBodySize: 64 * 1024,
  idleTimeout: 120,
  routes: {
    "/": html,
    "/api/*": (req, server) => api(desk, req, server.port!)
  },
  fetch: () => Response.json({ error: "Ruta inexistente." }, { status: 404 }),
  error: () => Response.json({ error: "Error interno." }, { status: 500 })
})
console.log("IOL Cortex · " + server.url)
