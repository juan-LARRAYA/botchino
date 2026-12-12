import { Effect, Schema } from "effect"
import { ask, providers } from "../agents"
import { chatSchema, controlSchema, createDesk, patchSchema, RequestError } from "./desk"

function failure(cause: unknown) {
  return cause instanceof RequestError ? cause : new RequestError("Falló la mesa local.", 500)
}

const json = (data: unknown, status = 200) => Response.json(data, {
  status, headers: { "Cache-Control": "no-store", "Cross-Origin-Resource-Policy": "same-origin" }
})

export function api(desk: ReturnType<typeof createDesk>, req: Request, port: number) {
  const host = req.headers.get("host")
  const origin = req.headers.get("origin")
  if (![ "127.0.0.1:" + port, "localhost:" + port ].includes(host ?? "") ||
      (origin !== null && origin !== "http://" + host) || req.headers.get("sec-fetch-site") === "cross-site")
    return json({ error: "Acceso solo desde la mesa local." }, 403)

  const path = new URL(req.url).pathname
  const program = Effect.gen(function* () {
    if (path === "/api/state" && req.method === "GET") {
      const state = desk.read().snapshot
      const token = [state.revision, state.cursor, state.playing, state.speed, state.clockError].join("-")
      return json(new URL(req.url).searchParams.get("since") === token ? null : { ...state, token })
    }
    if (path === "/api/chat" && req.method === "GET")
      return json(yield* Effect.try({ try: () => desk.history(), catch: failure }))
    if (path === "/api/providers" && req.method === "GET")
      return json(yield* Effect.tryPromise({ try: providers, catch: failure }))
    if (path !== "/api/state" && path !== "/api/chat" && path !== "/api/control")
      return yield* Effect.fail(new RequestError("Ruta inexistente.", 404))
    if (req.method !== "POST") return yield* Effect.fail(new RequestError("Método inválido.", 405))
    if (req.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json")
      return yield* Effect.fail(new RequestError("Enviá JSON.", 415))
    const data = yield* Effect.tryPromise({
      try: () => req.json(), catch: () => new RequestError("JSON inválido.")
    })
    if (path === "/api/control") {
      const command = yield* Schema.decodeUnknown(controlSchema, { onExcessProperty: "error" })(data).pipe(
        Effect.mapError(() => new RequestError("Control de replay inválido."))
      )
      return json(yield* Effect.try({ try: () => desk.control(command), catch: failure }))
    }
    if (path === "/api/state") {
      const patch = yield* Schema.decodeUnknown(patchSchema, { onExcessProperty: "error" })(data).pipe(
        Effect.mapError(() => new RequestError("Revisá el cursor, los identificadores, los montos y los porcentajes."))
      )
      return json(yield* Effect.try({ try: () => desk.update(patch), catch: failure }))
    }
    const input = yield* Schema.decodeUnknown(chatSchema, { onExcessProperty: "error" })(data).pipe(
      Effect.mapError(() => new RequestError("Elegí un proveedor y escribí una consulta de hasta 1200 caracteres."))
    )
    // Each CLI verifies its own session immediately before running.
    const context = desk.read()
    const answer = yield* Effect.tryPromise({
      try: () => ask({ ...input, snapshot: context.snapshot }),
      catch: () => new RequestError("El agente no respondió. Revisá el modelo o probá con el analista local.", 502)
    })
    yield* Effect.try({ try: () => desk.record(context, input, answer.text), catch: failure })
    return json(answer)
  })
  return Effect.runPromise(program.pipe(Effect.catchAll(e => Effect.succeed(json({ error: e.message }, e.status)))))
}
