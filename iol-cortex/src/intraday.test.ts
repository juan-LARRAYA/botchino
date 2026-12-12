import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { loadCandles } from "./live/bars"
import { loadSeries } from "./lab/data"
import { causalMid, intradayCsv } from "./intraday"

test("PAMP suma 177642 en scanner, live y lab sin duplicar el acumulado en la vela final", () => {
  const bars = causalMid(intradayCsv(readFileSync("data/market/2026-12-12/PAMP.intraday.csv", "utf8")))
  expect(bars.reduce((n, b) => n + b.volume, 0)).toBe(177642)
  expect(bars.at(-1)?.volume).toBe(333)
  expect(loadCandles().PAMP).toEqual(bars)
  expect(loadSeries("PAMP", "1m")?.bars).toEqual(bars)
})
