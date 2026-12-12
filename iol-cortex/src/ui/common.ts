import type { Snapshot, Strategy } from '../contracts'
export type Patch = Partial<Pick<Snapshot, 'strategies' | 'cursor' | 'hooks'>>
export type Update = (patch: Patch) => Promise<boolean>
export type Provider = { id: string; label: string; available: boolean }
export async function api<T>(endpoint: string, data?: unknown): Promise<T> {
  const res = await fetch(
    '/api/' + endpoint,
    data === undefined
      ? { cache: 'no-store' }
      : {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
        },
  )
  return readResponse<T>(res)
}

export async function readResponse<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => {
    throw new Error(res.status === 413 ? 'La solicitud es demasiado grande.' : 'Respuesta inválida del servidor (' + res.status + ').')
  })
  if (!res.ok || body?.error) throw new Error(body?.error || 'Falló la consulta al servidor')
  return body
}
const fmt = new Intl.NumberFormat('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const num = (n: number) => fmt.format(n)
export const money = (n: number) => (n < 0 ? '−' : '') + '$' + num(Math.abs(n))
export const pnl = (n: number) => (n > 0 ? '+' : '') + money(n)
export const tone = (n: number) => (n > 0 ? 'gain' : n < 0 ? 'loss' : '')
const zone = 'America/Argentina/Buenos_Aires'
const clock = new Intl.DateTimeFormat('es-AR', {
  timeZone: zone,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})
const day = new Intl.DateTimeFormat('es-AR', {
  timeZone: zone,
  day: '2-digit',
  month: 'short',
  year: 'numeric',
})
export const hour = (t: number) => clock.format(t * 1000)
export const date = (t: number) => day.format(t * 1000)
export const stamp = (t: number) => date(t) + ' · ' + hour(t)
export const color = (s: Strategy) => (s.kind === 'breakout' ? '#bd9bff' : '#65c7ff')
export function stats(d: Snapshot, s: Strategy) {
  const result = d.results.find((r) => r.id === s.id)
  const trades = d.fills.filter((f) => f.strategyId === s.id)
  const fees = trades.reduce((a, f) => a + f.fee, 0)
  return { result, trades, fees }
}
