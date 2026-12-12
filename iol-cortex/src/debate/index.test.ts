import { expect, test } from "bun:test"
import type { Round } from "../rounds"
import { createDebate as factory } from "./index"
import type { Member } from "./roster"

function defaults(): Member[] {
  return ["Analista", "Riesgo"].map(name => ({
    id: name.toLowerCase(), role: name.toLowerCase(), name, team: "Mesa", enabled: true,
    tools: ["replay.metrics", "replay.strategies", ...(name === "Riesgo" ? ["debate.proposal"] : [])],
    hooks: ["round:end"],
  }))
}

const createDebate: typeof factory = (query, env, ms, roster = defaults) => factory(query, env, ms, roster)

const round: Round = {
  id: 1, title: "Ensayo", hypothesis: "inicial", decision: "final", notes: [],
  snapshot: {
    bars: [], hooks: [], events: [], fills: [], cursor: 1, total: 1, source: "test",
    strategies: [{ id: "s", name: "Prueba", version: 2, kind: "vwap", enabled: true,
      budget: 100, window: 4, stopPct: 1, takePct: 2 }],
    results: [{ id: "s", net: -3, cash: 97, qty: 0, drawdownPct: 3, equity: [] }],
  },
}
const env = { CORTEX_DEBATE_PROVIDER: "claude", CORTEX_CLAUDE: "1" }
const reply = { text: JSON.stringify({ action: "Pérdida\n\u202e\x1b acotada", fact: 0, evidence: "inventada" }) }

test("selección por evento, permiso mínimo y prioridad en YAML", async () => {
  const [a, r] = defaults()
  const members = [{ ...a, enabled: false }, { ...a, tools: [] }, { ...a, hooks: ["blocked"] },
    { ...a, name: "Ana", hooks: ["fill"] }, a, { ...r, hooks: [] }]
  const sample = structuredClone(round)
  sample.snapshot.events.push({ id: "1", time: 1, actor: "Mesa", channel: "board", type: "fill", text: "dato" })
  const run = createDebate(async () => reply, env, 100, () => members)
  expect((await run(sample)).map(n => n.team)).toEqual(["Ana"])
})

test("sólo Riesgo con permiso recibe hooks y sin debate.proposal no conoce la hipótesis", async () => {
  const [a, r] = defaults()
  const sample = structuredClone(round)
  sample.snapshot.hooks.push({ id: "h", name: "Alerta", enabled: true, action: "notify", event: "fill", channel: "mesa" })
  const received: [number, boolean][] = []
  const run = createDebate(async ({ message, snapshot }) => {
    received.push([snapshot.hooks.length, message.includes("Pérdida acotada")])
    return reply
  }, env, 100, () => [a, { ...r, tools: [...a.tools, "replay.hooks"] }])
  expect(await run(sample)).toHaveLength(2)
  expect(received).toEqual([[0, false], [1, false]])
})

test("configuración inválida o sin destinatarios no consulta", async () => {
  let calls = 0
  for (const roster of [() => { throw Error("inválido") }, () => [], () => defaults().map(m => ({ ...m, tools: [] }))]) {
    expect(await createDebate(async () => { calls++; return reply }, env, 100, roster)(round)).toEqual([])
  }
  expect(calls).toBe(0)
})

test("sin selección explícita, permiso o modelo válido no consulta", async () => {
  let calls = 0
  for (const config of [{}, { CORTEX_CLAUDE: "1" }, { CORTEX_DEBATE_PROVIDER: "claude" },
    { ...env, CORTEX_DEBATE_MODEL: "otro" }, { ...env, CORTEX_DEBATE_PROVIDER: "codex" }]) {
    expect(await createDebate(async () => { calls++; return reply }, config)(round)).toEqual([])
  }
  expect(calls).toBe(0)
})

test("Riesgo recibe la hipótesis saneada y sólo se muestran métricas verificables", async () => {
  const requests: string[] = []
  const run = createDebate(async input => {
    requests.push(input.model + " " + input.message)
    return requests.length === 1 ? reply : { text: '{"action":"Falta muestra","fact":0}' }
  }, env)
  const [notes, concurrent] = await Promise.all([run(round), run(round)])
  expect(notes).toEqual(concurrent)
  expect(await run(round)).toEqual(notes)
  expect(requests).toHaveLength(2)
  expect(requests[0]).toStartWith("haiku ")
  expect(requests[1]).toContain("Pérdida acotada")
  const evidence = "Prueba v2 · neto -3.00 · caída 3.00%"
  expect(notes).toEqual([
    { team: "Analista", action: "Pérdida acotada", evidence },
    { team: "Riesgo", action: "Falta muestra", evidence },
  ])
})

test("Codex sin respuesta válida de Riesgo descarta el intercambio entero", async () => {
  for (const text of ["error", '{"action":"ok","fact":1}', '{"action":" ","fact":0}',
    JSON.stringify({ action: "a".repeat(161), fact: 0 })]) {
    const models: (string | undefined)[] = []
    const run = createDebate(async input => {
      models.push(input.model)
      return models.length === 1 ? reply : { text }
    }, { CORTEX_DEBATE_PROVIDER: "codex", CORTEX_CODEX: "1" })
    expect(await run(round)).toEqual([])
    expect(models).toEqual(["gpt-5.4", "gpt-5.4"])
  }
})

test("timeout o proveedor ausente corta la ronda sin reintentos", async () => {
  for (const hangs of [true, false]) {
    let calls = 0
    const run = createDebate(async () => {
      calls++
      if (hangs) return new Promise<never>(() => {})
      throw new Error("sin sesión")
    }, env, 10)
    expect(await run(round)).toEqual([])
    expect(await run(round)).toEqual([])
    expect(calls).toBe(1)
  }
})
