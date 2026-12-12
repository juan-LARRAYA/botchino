import { useLayoutEffect, useRef } from 'react'
import {
  createChart,
  createSeriesMarkers,
  AreaSeries,
  LineSeries,
  CandlestickSeries,
  HistogramSeries,
  ColorType,
  CrosshairMode,
  type UTCTimestamp,
} from 'lightweight-charts'
import { priorHigh, rollingVwap } from '../engine/indicators'
import type { Result, Snapshot, Strategy } from '../contracts'
import { color, hour, money, num, stamp } from './common'

const up = '#38d6ac',
  down = '#ff746f'
const time = (t: number) => t as UTCTimestamp

function init(host: HTMLDivElement, mini: boolean) {
  const chart = createChart(host, {
    autoSize: true,
    layout: {
      background: { type: ColorType.Solid, color: 'transparent' },
      textColor: '#a0a5af',
      fontSize: 11,
      attributionLogo: !mini,
    },
    grid: { vertLines: { visible: false }, horzLines: { visible: !mini, color: '#292c30' } },
    rightPriceScale: {
      visible: !mini,
      borderVisible: false,
      scaleMargins: { top: 0.1, bottom: mini ? 0.08 : 0.24 },
    },
    timeScale: {
      lockVisibleTimeRangeOnResize: true,
      visible: !mini,
      timeVisible: true,
      borderVisible: false,
      minBarSpacing: 0.05,
      tickMarkFormatter: (t: unknown) => hour(Number(t)),
    },
    localization: { timeFormatter: (t: unknown) => stamp(Number(t)), priceFormatter: num },
    crosshair: {
      mode: CrosshairMode.Normal,
      horzLine: { visible: !mini, labelVisible: false },
      vertLine: { labelVisible: false },
    },
    handleScroll: !mini,
    handleScale: !mini,
  })
  return chart
}
function tooltip(chart: ReturnType<typeof init>, box: HTMLDivElement, describe: (t: number) => string) {
  chart.subscribeCrosshairMove(({ point, time }) => {
    const text = point && time ? describe(Number(time)) : ''
    box.hidden = !text
    if (!point || !text) return
    box.textContent = text
    box.style[point.x > chart.paneSize().width / 2 ? 'left' : 'right'] = '8px'
    box.style[point.x > chart.paneSize().width / 2 ? 'right' : 'left'] = 'auto'
  })
}
export function Market({ data, filter }: { data: Snapshot; filter: string }) {
  const host = useRef<HTMLDivElement>(null),
    tip = useRef<HTMLDivElement>(null)
  const render = useRef<(d: Snapshot, f: string) => void>(() => {})
  useLayoutEffect(() => {
    const chart = init(host.current!, false)
    const candles = chart.addSeries(CandlestickSeries, {
      upColor: up,
      downColor: down,
      wickUpColor: up,
      wickDownColor: down,
      borderVisible: false,
    })
    const volume = chart.addSeries(HistogramSeries, {
      priceScaleId: 'vol',
      priceFormat: { type: 'volume' },
      lastValueVisible: false,
      priceLineVisible: false,
    })
    volume.priceScale().applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } })
    const indicator = chart.addSeries(LineSeries, {
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
    })
    const markers = createSeriesMarkers(candles, [])
    let describe = (t: number) => ''
    tooltip(chart, tip.current!, (t) => describe(t))
    let previous = -1
    render.current = (d, f) => {
      const fills = d.fills.filter((x) => !f || x.strategyId === f).sort((a, b) => a.time - b.time)
      const strategy = (id: string) => d.strategies.find((s) => s.id === id)
      candles.setData(d.bars.map((b) => ({ ...b, time: time(b.time) })))
      volume.setData(
        d.bars.map((b) => ({
          time: time(b.time),
          value: b.volume,
          color: (b.close >= b.open ? up : down) + '55',
        })),
      )
      const selected = strategy(f)
      const points = new Map<number, number>()
      if (selected) {
        const calc = selected.kind === 'vwap' ? rollingVwap : priorHigh
        indicator.applyOptions({ color: color(selected) })
        d.bars.forEach((bar, index) => {
          const value = calc(d.bars, index, selected.window)
          if (value !== null) points.set(bar.time, value)
        })
      }
      indicator.setData(Array.from(points, ([t, value]) => ({ time: time(t), value })))
      markers.setMarkers(
        fills.map((x) => {
          const buy = x.side === 'buy',
            s = strategy(x.strategyId)
          return {
            time: time(x.time),
            color: s ? color(s) : '#fff',
            position: buy ? 'belowBar' : 'aboveBar',
            shape: buy ? 'arrowUp' : 'arrowDown',
            size: 1.1,
          }
        }),
      )
      describe = (t) => {
        const b = d.bars.find((b) => b.time === t)
        if (!b) return ''
        return [
          stamp(t) + ' ART',
          'A ' + num(b.open) + '  C ' + num(b.close),
          'Máx ' + num(b.high) + '  Mín ' + num(b.low),
          'Vol ' + b.volume.toLocaleString('es-AR'),
          ...(points.has(t)
            ? [(selected?.kind === 'vwap' ? 'VWAP ' : 'Máximo previo ') + money(points.get(t)!)]
            : []),
          ...fills
            .filter((x) => x.time === t)
            .map(
              (x) =>
                strategy(x.strategyId)?.name +
                ' · ' +
                (x.side === 'buy' ? 'Compra' : 'Venta') +
                ' ' +
                x.qty +
                ' × ' +
                money(x.price),
            ),
        ].join('\n')
      }
      tip.current!.hidden = true
      if (d.cursor !== previous && d.bars.length) {
        chart.timeScale().setVisibleLogicalRange({ from: -1, to: Math.max(25, d.bars.length + 1) })
      }
      previous = d.cursor
    }
    return () => chart.remove()
  }, [])
  useLayoutEffect(() => render.current(data, filter), [data, filter])
  return (
    <div className="market">
      <div className="canvas" ref={host} />
      <div className="tip" hidden ref={tip} />
      {!data.bars.length && <span className="empty">Iniciá el replay para ver las velas.</span>}
    </div>
  )
}

export function Equity({ result, strategy }: { result: Result; strategy: Strategy }) {
  const host = useRef<HTMLDivElement>(null),
    tip = useRef<HTMLDivElement>(null)
  const render = useRef<(r: Result) => void>(() => {})
  useLayoutEffect(() => {
    const chart = init(host.current!, true),
      c = color(strategy)
    const series = chart.addSeries(AreaSeries, {
      lineColor: c,
      lineWidth: 2,
      topColor: c + '40',
      bottomColor: c + '01',
      priceLineVisible: false,
      lastValueVisible: false,
    })
    let points: Result['equity'] = []
    tooltip(chart, tip.current!, (t) => {
      const p = points.find((p) => p.time === t)
      return p ? hour(t) + ' · ' + money(p.value) : ''
    })
    render.current = (r) => {
      points = r.equity
      tip.current!.hidden = true
      series.setData(points.map((p) => ({ ...p, time: time(p.time) })))
      chart.timeScale().fitContent()
    }
    return () => chart.remove()
  }, [strategy.kind])
  useLayoutEffect(() => render.current(result), [result])
  return (
    <div className="equity" aria-label={'Capital de ' + strategy.name}>
      <div className="canvas" ref={host} />
      <div className="tip" hidden ref={tip} />
    </div>
  )
}
