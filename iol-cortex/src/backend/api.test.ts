import { expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { api } from "./api"
import { createDesk } from "./desk"
import type { DeskSnapshot as Snapshot } from "../contracts"

function setup() {
  const db = new Database(":memory:")
  const desk = createDesk(db)
  const request = (path: string, body?: unknown, headers?: Record<string, string>) =>
    api(desk, new Request("http://localhost:3000/api/" + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { host: "localhost:3000", "content-type": "application/json", ...headers },
      body: JSON.stringify(body)
    }), 3000)
  return { db, desk, request, initial: desk.read().snapshot }
}

test("valida IDs, capital, campos y montos sin modificar el replay", async () => {
  const { request, initial } = setup()
  const [a,b] = initial.strategies
  for (const body of [{}, { cursor: -1 }, { cursor: 1.5 }, { cash: 1 }, { hooks: [initial.hooks[0], initial.hooks[0]] },
    { strategies: [a,a] }, ...[{id:"fake"}, {budget:0}, {budget:200001}, {window:0}, {takePct:-1}].map(x =>
      ({ strategies: [{...a,...x},b] }))]) {
    expect((await request("state", body)).status).toBe(400)
  }
  expect(await (await request("state")).json()).toMatchObject(initial)
})

test("la ronda en curso bloquea ediciones y las versiones sobreviven a la reapertura", async () => {
  const { request, initial, db } = setup()
  const strategies = structuredClone(initial.strategies)
  strategies[0].window++
  await request("state", { cursor: 61 })
  expect((await request("state", { strategies, cursor: 0 })).status).toBe(409)
  await request("state", { cursor: 99999 })
  const updated = await (await request("state", { strategies })).json() as Snapshot
  expect(updated.cursor).toBe(60)
  expect(updated.strategies.map(s => s.version)).toEqual([2,1])
  expect((await request("state", { strategies })).status).toBe(409)
  expect(createDesk(db).read().snapshot).toEqual(updated)
  expect(db.query("SELECT count(*) AS n FROM versions").get()).toEqual({ n: 2 })
})

test("repetir un replay no duplica eventos ni anticipa datos al volver", async () => {
  const { request, db, initial } = setup()
  const final = await (await request("state", { cursor: 99999 })).json() as Snapshot
  expect(final.cursor).toBe(initial.total)
  expect(await (await request("state", { cursor: 60 })).json()).toEqual(initial)
  await request("state", { cursor: 99999 })
  expect(db.query("SELECT count(*) AS n FROM events").get()).toEqual({ n: final.events.length })
})

test("protege origen, host y tipo de contenido", async () => {
  const { request } = setup()
  expect((await request("state", { cursor: 2 }, { origin: "https://example.com" })).status).toBe(403)
  expect((await request("state", undefined, { host: "example.com" })).status).toBe(403)
  expect((await request("state", {}, { "content-type": "text/plain" })).status).toBe(415)
})

test("consulta local vinculada al cursor y la versión", async () => {
  const { request, db } = setup()
  expect((await request("providers")).status).toBe(200)
  expect((await request("chat", { provider: "local", message: " " })).status).toBe(400)
  const answer = await (await request("chat", { provider: "local", message: "Resumen" })).json() as { text:string }
  expect(answer.text).toContain("60")
  expect(db.query("SELECT revision,cursor,answer FROM messages").get()).toEqual({ revision:1, cursor:60, answer:answer.text })
})

test("recupera configuraciones incompatibles sin borrar la revisión, eventos ni mensajes", async () => {
  for (const bad of ["{", "{}", "id", "budget"]) {
    const { db, initial, request } = setup()
    await request("chat", { provider: "local", message: "Historial" })
    const { strategies, hooks } = structuredClone(initial)
    if (bad === "id") hooks[0].id = "old"
    if (bad === "budget") strategies[0].budget = 200000
    const raw = bad.startsWith("{") ? bad : JSON.stringify({ strategies, hooks })
    db.prepare("UPDATE versions SET config=? WHERE revision=1").run(raw)
    const restored = createDesk(db)
    expect(restored.read().snapshot).toMatchObject({ revision: 2, cursor: 60, hooks: initial.hooks })
    expect(restored.update({ cursor: 61 }).cursor).toBe(61)
    expect(createDesk(db).read().revision).toBe(2)
    expect(db.query("SELECT config FROM versions WHERE revision=1").get()).toEqual({ config: raw })
    expect(db.query("SELECT count(*) n FROM events WHERE revision=1").get()).toEqual({ n: initial.events.length })
    expect(db.query("SELECT question FROM messages WHERE revision=1").get()).toEqual({ question: "Historial" })
    db.close()
  }
})

test("hooks con revisión y retrospectiva de importes negativos", async () => {
  const { request, initial } = setup()
  const hooks = structuredClone(initial.hooks)
  hooks[0].event = "review"
  expect((await request("state", { hooks })).status).toBe(409)
  const saved = await (await request("state", { hooks, revision: initial.revision })).json() as Snapshot
  expect(saved.revision).toBe(2)
  expect((await request("state", { hooks: initial.hooks, revision: initial.revision })).status).toBe(409)
  const end = await (await request("state", { cursor: 99999 })).json() as Snapshot
  expect(end.events.some(e => e.type === "notify" && e.text.includes("neto −$"))).toBe(true)
  expect(end.events.some(e => e.text.includes("$-"))).toBe(false)
})

test("historial acotado por revisión y cursor, sin consultar modelos", async () => {
  const { request, db } = setup()
  expect((await request("chat", { provider: "shell", message: "test" })).status).toBe(400)
  await request("chat", { provider: "local", message: "Resumen" })
  expect(createDesk(db).history()).toHaveLength(1)
  await request("state", { cursor: 0 })
  expect(await (await request("chat")).json()).toEqual([])
  await request("state", { cursor: 60 })
  expect(await (await request("chat")).json()).toHaveLength(1)
})

test("un reloj sin clientes, pausa, reconexión, final y reinicio sin duplicados", async () => {
  const { request, desk, db, initial } = setup()
  const control = async (action: string, speed?: number) =>
    (await (await request("control", { action, speed })).json()) as Snapshot
  expect((await request("control", { action: "speed", speed: 100 })).status).toBe(400)
  try {
    await request("state", { cursor: initial.total - 4 })
    await control("play", 8)
    await control("play")
    await Bun.sleep(150)
    const paused = await control("pause")
    expect(paused.cursor).toBeGreaterThan(initial.total - 4)
    expect(paused.playing).toBe(false)
    await Bun.sleep(160)
    expect(desk.read().snapshot.cursor).toBe(paused.cursor)
    const reopened = createDesk(db)
    expect(reopened.read().snapshot).toMatchObject({ cursor: paused.cursor, playing: false })
    await control("play")
    for (let i = 0; i < 30 && desk.read().snapshot.playing; i++) await Bun.sleep(50)
    const clients = await Promise.all([1,2].map(async () => (await request("state")).json() as Promise<Snapshot>))
    expect(clients[0]).toEqual(clients[1])
    expect(clients[0]).toMatchObject({ cursor: initial.total, playing: false })
    expect(await (await request("state?since=" + clients[0].token)).json()).toBeNull()
    expect(db.query("SELECT count(*) n FROM events").get()).toEqual({ n: clients[0].events.length })
    expect((await control("reset")).cursor).toBe(0)
  } finally {
    desk.control({ action: "pause" })
    db.close()
  }
})
