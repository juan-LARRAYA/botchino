import { existsSync, writeFileSync } from "node:fs"
import { expect, test } from "bun:test"
import type { Snapshot } from "../contracts"
import { ask, providers } from "./index"
import { checkClaudeSession, createClaude } from "./claude"
import { serverModel } from "./server-model"

const snapshot: Snapshot = {
  bars: [], cursor: 0, total: 10, source: "private", fills: [], events: [],
  strategies: [{ id: "a", name: "Ruptura", kind: "breakout", enabled: true, version: 1,
    window: 5, stopPct: 2, takePct: 3, budget: 500 }],
  results: [{ id: "a", net: -3.5, cash: 100, qty: 2, drawdownPct: 4, equity: [] }],
  hooks: [{ id: "b", name: "Aviso", enabled: false, event: "fill", action: "notify", channel: "mesa" }],
}
const input = { provider: "local", message: "¿Qué hooks hay?", snapshot }
test("Codex bloqueado sin opt-in incluso con modelo explícito", async () => {
  const original = process.env.CORTEX_CODEX
  try {
    delete process.env.CORTEX_CODEX
    expect((await providers()).find(p => p.id === "codex")?.available).toBe(false)
    await expect(ask({ ...input, provider: "codex", model: "gpt-5.4" })).rejects.toThrow("perfil")
  } finally {
    if (original === undefined) delete process.env.CORTEX_CODEX
    else process.env.CORTEX_CODEX = original
  }
})
test("Claude sólo acepta sesión local reconocida y no reenvía identidad", async () => {
  let temporary = ""
  expect(await checkClaudeSession(async (_, args, input, cwd) => {
    temporary = cwd
    writeFileSync(cwd + "/test.log", "prueba")
    expect(args.slice(-3)).toEqual(["auth", "status", "--json"])
    expect(args).toContain("--safe-mode")
    expect(input).toBe("")
    expect(cwd).not.toBe(process.cwd())
    return JSON.stringify({ loggedIn: true, authMethod: "claude.ai", email: "dummy@example.com" })
  })).toBe(true)
  expect(existsSync(temporary)).toBe(false)
  for (const raw of ["invalid", "null", "{}", '{"loggedIn":false}', '{"loggedIn":true,"authMethod":"api_key"}'])
    expect(await checkClaudeSession(async () => raw)).toBe(false)
  const offline = () => checkClaudeSession(async () => { throw new Error("private") })
  let ran = false
  const run = createClaude(offline, async () => { ran = true; return "" })
  await expect(run("x")).rejects.toThrow("sin sesión")
  expect(ran).toBe(false)
})
test("análisis reproducible y acotado", async () => {
  const { text } = await ask(input)
  expect(text).toBe((await ask(input)).text)
  expect(text).toContain("Aviso (pausado)")
  expect(text).toContain("Ruptura")
  expect(text).toContain("Neto -3,5")
  expect(text).not.toContain("private")
  expect((await providers()).find(p => p.id === "local")?.available).toBe(true)
})
test("rechaza entradas fuera del contrato", async () => {
  for (const provider of ["constructor", "shell"])
    await expect(ask({ ...input, provider })).rejects.toThrow()
  for (const message of [" ", "x".repeat(1201)])
    await expect(ask({ ...input, message })).rejects.toThrow()
})
test("Claude recibe datos por stdin, sin herramientas ni directorio de proyecto", async () => {
  const payload = "/leer --tools Bash"
  const run = createClaude(() => true, async (_, args, data, cwd) => {
    expect(data).toBe(payload)
    expect(args).not.toContain(payload)
    expect(args).toContain("--safe-mode")
    expect(args[args.indexOf("--tools") + 1]).toBe("")
    expect(cwd).not.toBe(process.cwd())
    return JSON.stringify({ is_error: false, result: "ok" })
  })
  await expect(run(payload, "--tools")).rejects.toThrow("sonnet")
  for (let i = 0; i < 10; i++) expect(await run(payload)).toBe("ok")
  await expect(run(payload)).rejects.toThrow("agotaron")
})
test("falla cerrado y oculta errores del proveedor", async () => {
  const fail = async () => { throw new Error("private") }
  await expect(createClaude(() => false, fail)("x")).rejects.toThrow("deshabilitado")
  await expect(createClaude(() => true, fail)("x")).rejects.toThrow("respuesta válida")
  await expect(serverModel("dummy", fail)("x")).rejects.toThrow("proveedor remoto")
})
