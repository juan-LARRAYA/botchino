import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { parse, stringify } from "yaml"
import { evaluateStrategy, loadRegistry } from "../lab"
import { defaultSources } from "../lab/registry"
import { ask, modelsEnabled } from "./model"

export const KINDS = ["breakout", "vwap_reclaim", "mean_reversion", "ema_trend"] as const
const SYMBOLS = ["GGAL", "YPFD", "BMA", "PAMP", "ALUA", "TXAR"]
const PATH = "config/strategies.yaml"
export type Draft = { id: string; kind: string; params: Record<string, number>; symbols: string[] }

/** Valida contra el schema de config/strategies.yaml y devuelve la entrada v1 inactiva. */
export function validate(d: Draft) {
  const id = String(d.id ?? "").trim()
  if (!/^[\p{L}\w\- ]{2,40}$/u.test(id)) throw Error("nombre inválido")
  if (!KINDS.includes(d.kind as any)) throw Error("kind inválido: " + d.kind)
  const params: Record<string, number> = {}
  for (const [k, v] of Object.entries(d.params ?? {})) if (Number.isFinite(Number(v))) params[k] = Number(v)
  const need = d.kind === "ema_trend" ? ["fast", "slow"] : d.kind === "mean_reversion" ? ["window", "k"] : ["window"]
  for (const k of need) if (!(params[k] > 0)) throw Error("falta param " + k)
  if (params.stop_pct !== undefined && (params.stop_pct <= 0 || params.stop_pct > 5)) throw Error("stop_pct fuera de rango (0-5)")
  const symbols = (d.symbols ?? []).map((s) => String(s).toUpperCase()).filter((s) => SYMBOLS.includes(s))
  if (!symbols.length) throw Error("elegí al menos un papel")
  return {
    id, version: 1, kind: d.kind, params,
    applies_to: { markets: ["BCBA"], symbols, exclude: [] },
    capital: 100000, max_position_pct: 50, max_daily_loss_pct: 1.5, enabled: false,
  }
}

export function addInactive(d: Draft) {
  const entry = validate(d)
  const text = readFileSync(PATH, "utf8")
  if ((parse(text).strategies as { id: string }[]).some((s) => s.id === entry.id)) throw Error("ya existe " + entry.id)
  copyFileSync(PATH, PATH + ".bak")
  const block = stringify([entry]).replace(/^/gm, "  ")
  writeFileSync(PATH, text.trimEnd() + "\n" + block)
  return entry
}

export function evaluate(d: Draft) {
  const entry = validate(d)
  const dir = mkdtempSync(join(tmpdir(), "cortex-new-"))
  const yaml = join(dir, "strategies.yaml")
  writeFileSync(yaml, stringify({ account: { capital: 1000000, max_exposure_pct: 60 }, strategies: [{ ...entry, enabled: true }] }))
  const reg = loadRegistry({ ...defaultSources(), strategiesYaml: yaml, versionsJson: join(dir, "v.json") }, false)
  const symbol = entry.applies_to.symbols[0]
  const to = new Date().toISOString().slice(0, 10)
  const from = new Date(Date.now() - 183 * 864e5).toISOString().slice(0, 10)
  const run = (tf: "1d" | "1m", extra = {}) => {
    try {
      const r = evaluateStrategy({ strategyId: entry.id, symbol, timeframe: tf, ...extra }, reg)
      return r.ok ? r.metrics : { error: r.error }
    } catch (e) {
      return { error: e instanceof Error ? e.message : "error" }
    }
  }
  return { symbol, daily6m: run("1d", { from, to }), today1m: run("1m") }
}

function template(text: string): Draft {
  const t = text.toLowerCase()
  const banks = /banc/.test(t) ? ["GGAL", "BMA"] : /petr|energ|ypf/.test(t) ? ["YPFD", "PAMP"] : SYMBOLS.slice(0, 4)
  if (/ca[ií]da|rebote|barat|revers/.test(t)) return { id: "Caídas", kind: "mean_reversion", params: { window: 15, k: 2, stop_pct: 0.8 }, symbols: banks }
  if (/ruptura|m[aá]ximo|breakout/.test(t)) return { id: "Rupturas", kind: "breakout", params: { window: 8, stop_pct: 0.6, target_pct: 1.2 }, symbols: banks }
  if (/vwap/.test(t)) return { id: "VWAP nueva", kind: "vwap_reclaim", params: { window: 12, stop_pct: 0.7, target_pct: 1.4 }, symbols: banks }
  return { id: "Tendencia nueva", kind: "ema_trend", params: { fast: 6, slow: 20, stop_pct: 0.8, target_pct: 1.6 }, symbols: banks }
}

const SCHEMA = 'JSON {"mensaje": "<máx 35 palabras>", "estrategia": {"id": "<nombre corto>", "kind": "breakout|vwap_reclaim|mean_reversion|ema_trend", "params": {"window"?: n, "k"?: n, "fast"?: n, "slow"?: n, "stop_pct": n, "target_pct"?: n}, "symbols": ["GGAL","YPFD","BMA","PAMP","ALUA","TXAR" (subconjunto)]}}'

/** Quant (Sonnet) propone → Risk (Opus) ajusta límites → Account Manager (Sonnet) arma la final. */
export async function requestStrategy(text: string) {
  const request = String(text).slice(0, 400)
  const debate: { agent: string; model: string | null; source: string; text: string; ms?: number }[] = []
  let draft = template(request)
  if (!(await modelsEnabled())) {
    debate.push({ agent: "Plantilla", model: null, source: "reglas", text: "Modelos no habilitados: plantilla determinística por palabras clave (" + draft.kind + ")." })
  } else {
    const steps = [
      { agent: "Quant", model: "claude-sonnet-5-5", task: "Proponé una estrategia para este pedido del usuario: " + JSON.stringify(request) },
      { agent: "Risk", model: "claude-opus-5-5", task: "Criticá y ajustá límites (stop_pct, ventanas, papeles) de esta propuesta del Quant" },
      { agent: "Account Manager", model: "claude-sonnet-5-5", task: "Armá la versión final para el cliente a partir de la propuesta y la crítica de Risk" },
    ]
    for (const s of steps) {
      const prompt = "Rol: " + s.agent + " de IOL Cortex. " + s.task + ". Pedido: " + JSON.stringify(request) + ". Borrador actual: " + JSON.stringify(draft) + ". Debate previo: " + JSON.stringify(debate.map((d) => d.agent + ": " + d.text)) + ". Devolvé exactamente " + SCHEMA
      const r = await ask(s.model, prompt)
      if (r.ok && r.json?.estrategia) {
        try {
          validate(r.json.estrategia)
          draft = r.json.estrategia
        } catch (e) {
          debate.push({ agent: s.agent, model: s.model, source: "modelo", text: "(propuesta inválida: " + (e as Error).message + ")" })
        }
        debate.push({ agent: s.agent, model: s.model, source: "modelo", ms: r.ms, text: String(r.json.mensaje ?? "") })
      } else debate.push({ agent: s.agent, model: null, source: "reglas", text: "Claude falló (" + (r.error ?? "sin JSON") + "): se mantiene el borrador." })
    }
  }
  const strategy = validate(draft)
  return { draft: { id: strategy.id, kind: strategy.kind, params: strategy.params, symbols: strategy.applies_to.symbols }, debate, metrics: evaluate(draft) }
}
