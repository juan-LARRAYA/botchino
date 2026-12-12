import { expect, test } from "bun:test"
import type { Strategy } from "../contracts"
import { defaultStrategies } from "./index"
import { exportPine } from "./pine"

const breakout = defaultStrategies.find(s => s.kind === "breakout")!
const vwap = defaultStrategies.find(s => s.kind === "vwap")!

test("Pine v6 determinístico, sin interpolar identificadores ni nombres", () => {
  for (const s of [breakout, vwap]) {
    const code = exportPine(s)
    expect(code.startsWith("//@version=6\nindicator(")).toBeTrue()
    const hostile = '")\nstrategy.entry("injected")\n//'
    expect(exportPine({ ...s, name: hostile, id: hostile })).toBe(code)
    expect(code).not.toMatch(/strategy[.(]|request\.|lookahead|offset\s*=|\[-|alert\(/)
    expect(code).toContain("timeframe.isintraday and barstate.isconfirmed")
    expect(code).toContain("if newDay or pendingExit")
    expect(code.indexOf("reference := open")).toBeLessThan(code.indexOf("pendingEntry := entrySignal"))
    for (const signal of ["entrySignal", "stopSignal", "takeSignal"]) {
      expect(code).toContain(`bool ${signal} = visible and`)
      expect(code).toContain(`plotshape(${signal},`)
    }
  }
})

test("ruptura excluye el máximo actual, recuperación compara dos ventanas válidas", () => {
  const a = exportPine(breakout), b = exportPine(vwap)
  expect(a).toContain("ta.highest(high[1], lengthInput)")
  expect(a).toContain("dayBars > lengthInput and close > level")
  expect(a).not.toContain("hlc3")
  expect(b).toContain("math.sum(hlc3 * nz(volume), lengthInput)")
  expect(b).toContain("missing == 0 and volSum > 0 ? amount / volSum : na")
  expect(b).toContain("close[1] <= level[1] and close > level")
  expect(b).not.toContain("ta.highest")
})

test("respeta configuración y límites inclusivos", () => {
  const code = exportPine({ ...vwap, window: 1000, budget: 1234.56, stopPct: 0.01, takePct: 100, enabled: false })
  for (const literal of ["input.bool(false,", "input.int(1000,", "input.float(1234.56,", "input.float(0.01,", "input.float(100,"])
    expect(code).toContain(literal)
  expect(exportPine({ ...breakout, window: 2, budget: 0.01 })).toContain("input.int(2,")
})

test("rechaza valores fuera de rango y entradas manipuladas en runtime", () => {
  for (const patch of [
    { kind: "__proto__" }, { enabled: "true" }, { window: 1 }, { window: 2.5 }, { window: 1001 },
    { window: "2)\nplot(close)" }, { budget: 0 }, { budget: 1.001 }, { budget: Infinity },
    { budget: Number.MAX_SAFE_INTEGER + 1 }, { takePct: NaN }, { stopPct: 0.001 },
    { stopPct: 101 }, { takePct: 0 }, { takePct: "2" },
  ]) expect(() => exportPine({ ...breakout, ...patch } as Strategy)).toThrow()
})
