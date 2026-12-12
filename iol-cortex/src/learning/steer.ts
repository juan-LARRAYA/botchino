import { loadAgentsConfig, cliModel } from "../agents/config"

export const fields = ["stop", "target", "window", "gate", "cooldown", "exposure", "frequency"] as const
type Key = (typeof fields)[number]
type Direction = "increase" | "decrease" | "vary"
export type Steering = Partial<Record<Key, Direction>> & { symbol?: string }

export function validateSteer(value: unknown): Steering {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("Se esperaba un objeto")
  for (const [key, d] of Object.entries(value)) {
    if (key === "symbol" && typeof d === "string" && /^[A-Z][A-Z0-9.]{0,15}$/.test(d)) continue
    if (!fields.includes(key as Key) || !["increase", "decrease", "vary"].includes(d))
      throw Error("Instrucción fuera del esquema")
  }
  return value as Steering
}

export function parseSteer(text: string): Steering {
  const normalized = text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
  const out: Steering = {}
  const symbol = normalized.match(/\bpapel\s+([a-z][a-z0-9.]{0,15})/)?.[1].replace(/\.+$/, "")
  if (symbol) out.symbol = symbol.toUpperCase()
  const patterns: Record<Key, RegExp> = {
    stop: /\bstops?\b/,
    target: /\b(objetivos?|targets?|take profit)\b/,
    window: /\bventanas?\b/,
    gate: /\b(gates?|costos?)\b/,
    cooldown: /\b(cooldown|pausas?)\b/,
    exposure: /\b(exposicion|topes?)\b/,
    frequency: /\b(operaciones|trades|entradas)\b/,
  }
  for (const clause of normalized.split(/[,;\n]|\b(?:y|pero|con)\b/)) {
    const down = /\b(menos|menor\w*|reduc\w*|baj\w*|estrech\w*|cort\w*|ajustad\w*|chic\w*|sin)\b/.test(clause)
    const up = /\b(mas|mayor\w*|ampli\w*|sub\w*|aument\w*|larg\w*|alt\w*)\b/.test(clause)
    for (const k of fields) if (patterns[k].test(clause)) out[k] = down ? "decrease" : up ? "increase" : "vary"
  }
  return out
}

// La única salida admisible del modelo son dimensiones y direcciones, nunca una decisión ni umbrales.
export async function interpret(text: string) {
  const rules = parseSteer(text)
  const fallback = { parsed: rules, source: "reglas" }
  if (!text.trim()) return fallback
  const choice = loadAgentsConfig(import.meta.dir + "/../../config/agents.yaml").teams.improve
  if (!choice?.budget_per_round) return fallback
  const prompt = JSON.stringify({
    pregunta:
      "Traducí la intención del usuario a un único objeto JSON sin Markdown. Sólo incluí las claves solicitadas. Campos permitidos: " +
      fields.join(", ") +
      ". Valores: increase, decrease o vary. Para papel X usá symbol con el ticker en mayúsculas. Nunca decidas una promoción.",
    texto: text,
  })
  try {
    let result: string
    if (choice.provider === "claude-code" && process.env.CORTEX_CLAUDE === "1")
      result = await (await import("../agents/claude")).runClaude(prompt, cliModel(choice))
    else if (choice.provider === "codex" && process.env.CORTEX_CODEX === "1")
      result = await (await import("../agents/codex")).codex.ask(prompt, cliModel(choice))
    else return fallback
    const parsed = validateSteer(JSON.parse(result))
    if (parsed.symbol !== rules.symbol || !Object.keys(parsed).length) return fallback
    return { parsed, source: choice.provider + "/" + cliModel(choice) }
  } catch {
    return { ...fallback, source: "reglas (modelo no disponible o JSON inválido)" }
  }
}
