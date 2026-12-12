import { expect, test } from "bun:test"
import { defaultHooks as hooks, defaultStrategies as strategies, feeRate, halfSpread, maxDrawdown, money, portfolio, priorHigh, rollingVwap, replayCapture, runReplay } from "./index"
import fixture from "./ggal.json"

const replay = (cursor = 99999) => runReplay({ cursor, strategies, hooks })
const full = replay()

test("GGAL conserva los dos prints del mismo segundo y descarta el acumulado", () => {
  const trades = fixture.trades.slice(0, -1)
  expect(trades.length).toBe(458)
  expect(fixture.trades.at(-1)?.volume).toBe(113476)
  expect(trades.reduce((v, t) => v + t.volume, 0)).toBe(113476)
  expect(full.bars).toHaveLength(92)
  expect(full.bars.reduce((v, b) => v + b.volume, 0)).toBe(113476)
  const mids = trades.map((t, i) => {
    const prices = trades.slice(0, i + 1).filter(x => x.time >= t.time - 60).map(x => x.price)
    return { ...t, price: (Math.max(...prices) + Math.min(...prices)) / 2 }
  })
  for (const b of full.bars) {
    const group = mids.filter(t => t.time >= b.time && t.time < b.time + 60)
    expect(b.time % 60).toBe(0)
    expect(b).toEqual({ time: b.time, open: group[0]!.price, close: group.at(-1)!.price,
      high: Math.max(...group.map(t => t.price)), low: Math.min(...group.map(t => t.price)),
      volume: group.reduce((v, t) => v + t.volume, 0) })
  }
})

test("indicadores respetan ventanas y calentamiento", () => {
  const bars = [1, 3, 6].map((price, i) => ({ time: i, open: price, close: price, high: price, low: price, volume: i + 1 }))
  expect(priorHigh(bars, 1, 2)).toBeNull()
  expect(priorHigh(bars, 2, 2)).toBe(3)
  expect(rollingVwap(bars, 0, 2)).toBeNull()
  expect(rollingVwap(bars, 2, 2)).toBe(4.8)
  expect(maxDrawdown([{ time: 1, value: 120 }, { time: 2, value: 90 }], 100)).toBe(25)
})

test("cada cursor reproduce exactamente el prefijo, inclusive eventos y patrimonio", () => {
  expect(replay(-1)).toEqual(replay(0))
  for (let cursor = 0; cursor <= full.total; cursor++) {
    const s = replay(cursor)
    const end = s.bars.at(-1)?.time ?? 0
    expect(s.bars).toEqual(full.bars.slice(0, cursor))
    expect(s.events).toEqual(full.events.filter(e => e.time <= end))
    expect(s.fills).toEqual(full.fills.filter(f => f.time <= end))
    s.results.forEach((r, j) => expect(r.equity).toEqual(full.results[j]!.equity.slice(0, cursor)))
  }
  const other = replay()
  other.bars[0]!.open = 0
  expect(replay()).toEqual(full)
})

test("cada ejecución requiere señal anterior, respeta cupo y concilia al centavo", () => {
  expect(new Set(full.fills.map(f => f.id)).size).toBe(full.fills.length)
  for (const s of strategies) {
    const r = full.results.find(r => r.id === s.id)!
    const fills = full.fills.filter(f => f.strategyId === s.id)
    expect(fills.some(f => f.side === "buy")).toBeTrue()
    expect(fills.some(f => f.side === "sell")).toBeTrue()
    let cash = s.budget, qty = 0
    for (const [i, b] of full.bars.entries()) {
      const f = fills.find(f => f.time === b.time)
      if (f) {
        expect(full.events.some(e => e.time === full.bars[i - 1]!.time && e.type === "signal" && e.strategyId === s.id)).toBeTrue()
        const sign = f.side === "buy" ? 1 : -1
        expect(f.price).toBe(money(b.open * (1 + sign * halfSpread)))
        expect(f.fee).toBe(money(f.price * f.qty * feeRate))
        expect(Number.isInteger(f.qty) && f.qty > 0).toBeTrue()
        if (sign > 0) {
          expect(qty).toBe(0)
          expect(f.qty * f.price + f.fee).toBeLessThanOrEqual(s.budget)
        } else expect(f.qty).toBe(qty)
        qty += sign * f.qty
        cash = money(cash - sign * f.qty * f.price - f.fee)
        expect(cash).toBeGreaterThanOrEqual(0)
      }
      expect(r.equity[i]?.value).toBe(money(cash + qty * money(b.close * (1 - halfSpread))))
    }
    expect(r.cash).toBe(cash)
    expect(r.qty).toBe(qty)
    expect(r.net).toBe(money(r.equity.at(-1)!.value - s.budget))
  }
  const total = portfolio(full.results)
  expect(total.net).toBe(-5648.25)
  expect(total.drawdownPct).toBe(2.82)
  expect(total.equity.at(-1)?.value).toBe(money(total.cash + total.qty * money(full.bars.at(-1)!.close * (1 - halfSpread))))
})

test("prioridad de venta cancela compras opuestas y no abre cortos", () => {
  const bars = [100, 100, 101, 103, 104].map((close, i) => ({
    time: 60 * i, open: i === 3 ? 101 : close, high: close, low: close, close, volume: 1,
  }))
  const s = replayCapture({ cursor: 5, hooks, strategies: strategies.map((x, i) => ({
    ...x, kind: "breakout", window: 2 + i,
  })) }, bars, "prioridad")
  expect(s.events.some(e => e.type === "blocked")).toBeTrue()
  for (const f of s.fills) expect(s.fills.some(x => x.time === f.time && x.side !== f.side)).toBeFalse()
  for (const e of s.events.filter(e => e.type === "blocked")) {
    expect(s.fills.some(f => f.time === e.time && f.side === "sell")).toBeTrue()
  }
})

test("sin cupo o apagadas no operan", () => {
  const s = runReplay({ cursor: 99999, hooks, strategies: strategies.map((x, i) => ({ ...x, enabled: i === 0, budget: 1 })) })
  expect(s.fills).toHaveLength(0)
  expect(s.events.some(e => e.strategyId === strategies[1]!.id)).toBeFalse()
  expect(portfolio(s.results).net).toBe(0)
})

test("hooks por estrategia, sin recursión ni efectos sobre la ejecución", () => {
  const muted = runReplay({ cursor: 99999, strategies, hooks: hooks.map(h => ({ ...h, enabled: false })) })
  expect(muted.fills).toEqual(full.fills)
  expect(muted.results).toEqual(full.results)
  expect(new Set(full.events.map(e => e.id)).size).toBe(full.events.length)
  for (const h of hooks) {
    const output = full.events.filter(e => e.type === h.action)
    expect(output.length).toBeGreaterThan(0)
    expect(output.every(e => h.event === "signal:" + e.strategyId && e.channel === h.channel)).toBeTrue()
    expect(muted.events.some(e => e.type === h.action)).toBeFalse()
  }
  expect(full.events.at(-2)?.type).toBe("summary")
  expect(() => runReplay({ cursor: 9, strategies: [...strategies, strategies[0]!], hooks })).toThrow("ID duplicado")
})

test("retrospectiva única al final, con dos simulaciones independientes", () => {
  expect(replay(full.total - 1).events.some(e => e.type === "spread")).toBeFalse()
  expect(full.events.filter(e => e.type === "spread")).toHaveLength(1)
  const event = full.events.at(-1)!
  expect(event.type).toBe("spread")
  expect(event.text).toContain("Escenarios hipotéticos")
  expect(event.text).toContain("0,50% por lado")
  expect(event.text).toContain("0,40% → neto −$5648,25 (sin posición abierta)")
  expect(event.text).toContain("0,80% → neto −$17545,55 (18 GGAL abiertas)")
  expect(event.text).toContain("−$11897,30")
  expect(event.text).toContain("foto puntual de GGAL")
  expect(event.text).toContain("no representa una serie histórica")
  expect(full.fills).toHaveLength(10)
  const flat = runReplay({ cursor: 99999, hooks, strategies: strategies.map(s => ({ ...s, enabled: false })) })
  expect(flat.events.at(-1)?.text.match(/neto \$0,00 \(sin posición abierta\)/g)).toHaveLength(2)
})

test("última vela parcial ejecuta la señal previa pero no dispara un stop con su último precio", () => {
  const bars = [100, 100, 101, 90].map((close, i) => ({
    time: 60 * i, open: i === 3 ? 101 : close, high: i === 3 ? 101 : close, low: close, close, volume: 1,
  }))
  const input = { hooks, strategies: [{ ...strategies[0], window: 2 }] }
  const prev = replayCapture({ ...input, cursor: 3 }, bars, "parcial")
  const end = replayCapture({ ...input, cursor: 4 }, bars, "parcial")
  expect(prev.events.at(-2)?.type).toBe("signal")
  expect(end.fills).toHaveLength(1)
  expect(end.fills[0]).toMatchObject({ side: "buy", time: 180, price: money(101 * (1 + halfSpread)) })
  expect(end.events.some(e => e.time === 180 && e.type === "signal")).toBeFalse()
  expect(end.events.slice(0, prev.events.length)).toEqual(prev.events)
})
