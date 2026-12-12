export type Side = "buy" | "sell"
export type Bar = { time: number, open: number, high: number, low: number, close: number, volume: number }
export type Strategy = {
  id: string, name: string, kind: "breakout" | "vwap", enabled: boolean,
  budget: number, window: number, stopPct: number, takePct: number, version: number
}
export type Hook = {
  id: string, name: string, event: string, action: "notify" | "analyze", channel: string, enabled: boolean
}
export type Fill = { id: string, strategyId: string, time: number, side: Side, price: number, qty: number, fee: number }
export type DeskEvent = {
  id: string, time: number, channel: string, actor: string, text: string, type: string, strategyId?: string
}
export type Result = {
  id: string, net: number, cash: number, qty: number, drawdownPct: number, equity: { time: number, value: number }[]
}
export type Snapshot = {
  bars: Bar[], strategies: Strategy[], hooks: Hook[], fills: Fill[], events: DeskEvent[],
  results: Result[], cursor: number, total: number, source: string
}

export type DeskSnapshot = Snapshot & { revision: number, playing: boolean, speed: number, clockError: boolean, token?: string }
