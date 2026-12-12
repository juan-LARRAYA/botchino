import { expect, test } from 'bun:test'
import { readResponse, hour, money, pnl, stats, tone } from './common'
import { defaultStrategies, defaultHooks, runReplay } from '../engine'

test('Usa hora de Buenos Aires y separadores argentinos', () => {
  expect(hour(Date.UTC(2026, 11, 12, 16, 48) / 1000)).toBe('13:48')
  expect(money(-4916.62)).toBe('−$4.916,62')
  expect(pnl(51)).toBe('+$51,00')
  expect(tone(0)).toBe('')
})
test('Cada tarjeta cuenta sólo sus ejecuciones y comisiones hasta el cursor', () => {
  for (const cursor of [0, 60, 99999]) {
    const data = runReplay({ cursor, strategies: defaultStrategies, hooks: defaultHooks })
    const cards = data.strategies.map((s) => stats(data, s))
    expect(cards.flatMap((c) => c.trades).length).toBe(data.fills.length)
    expect(cards.reduce((sum, c) => sum + c.fees, 0)).toBeCloseTo(
      data.fills.reduce((sum, f) => sum + f.fee, 0),
      2,
    )
    for (const c of cards) {
      expect(c.result?.equity.length).toBe(data.cursor)
      expect(c.trades.every((f) => f.strategyId === c.result?.id && f.time <= data.bars.at(-1)!.time)).toBe(
        true,
      )
    }
  }
})

test('Muestra errores legibles si el servidor no responde JSON', async () => {
  await expect(readResponse(new Response('body too large', { status: 413 }))).rejects.toThrow('demasiado grande')
  await expect(readResponse(new Response('falló', { status: 502 }))).rejects.toThrow('502')
  expect(await readResponse(Response.json(null))).toBeNull()
})
