import { useState } from 'react'
import { exportPine } from '../engine/pine'
import { portfolio } from '../engine/indicators'
import { stringify } from 'yaml'
import type { Snapshot, Strategy } from '../contracts'
import { color, hour, money, num, pnl, stats, tone, type Update } from './common'
import { Market, Equity } from './Charts'
import { channelName } from './Board'

type Props = { data: Snapshot; update: Update; busy: boolean }
function Name({ s }: { s: Strategy }) {
  return (
    <span className="name">
      <i style={{ background: color(s) }} />
      {s.name}
    </span>
  )
}
export function Metrics({ data, open }: { data: Snapshot; open: () => void }) {
  return (
    <div className="cards">
      {data.strategies.map((s) => {
        const { result: r, fees, trades } = stats(data, s)
        return (
          <section key={s.id} className="panel card">
            <div className="row">
              <Name s={s} />
              <button onClick={open} aria-label={'Editar estrategias · ' + s.name} className="quiet">
                {s.enabled ? 'v' + s.version : 'Pausada'} ↗
              </button>
            </div>
            {r && (
              <>
                <div className="row amounts">
                  <div>
                    <small>P&amp;L neto</small>
                    <h2 className={tone(r.net)}>{pnl(r.net)}</h2>
                  </div>
                  <Equity strategy={s} result={r} />
                </div>
                <div className="row numbers">
                  <div>
                    <small>Caída máx.</small>
                    {num(r.drawdownPct)}%
                  </div>
                  <div>
                    <small>Comisiones</small>
                    {money(fees)}
                  </div>
                  <div>
                    <small>GGAL</small>
                    {r.qty}
                  </div>
                  <div>
                    <small>Ejec.</small>
                    {trades.length}
                  </div>
                </div>
              </>
            )}
          </section>
        )
      })}
    </div>
  )
}
export function Terminal({ data, open }: { data: Snapshot; open: () => void }) {
  const [filter, set] = useState('')
  const last = data.bars.at(-1),
    start = data.bars[0]?.open
  const change = last && start ? (last.close / start - 1) * 100 : 0
  return (
    <>
      <section className="panel plot">
        <div className="row header">
          <div className="row">
            <b className="ticker">GGAL</b>
            <span className="tag">1 min{data.cursor === data.total ? ' · parcial' : ''}</span>
            <small>BCBA · ARS</small>
          </div>
          <div className="row">
            <b className="price">{last ? money(last.close) : '—'}</b>
            {last && (
              <span className={tone(change)}>
                {change > 0 ? '+' : ''}
                {num(change)}%
              </span>
            )}
          </div>
        </div>
        <Market data={data} filter={filter} />
        <div className="legend">
          <span>↑ Compra &nbsp; ↓ Venta</span>
          {data.strategies.map((s) => (
            <button
              key={s.id}
              onClick={() => set(filter === s.id ? '' : s.id)}
              aria-pressed={filter === s.id}
              title="Ver indicador y filtrar ejecuciones"
            >
              <Name s={s} />
            </button>
          ))}
        </div>
      </section>
      <Metrics data={data} open={open} />
    </>
  )
}
function Toggle({
  label,
  on,
  disabled,
  click,
}: {
  label: string
  on: boolean
  disabled: boolean
  click: () => void
}) {
  return (
    <button
      className="toggle"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={click}
    >
      <span />
    </button>
  )
}
function PineLink({ s }: { s: Strategy }) {
  try {
    const source = exportPine(s)
    return (
      <a download={`cortex-${s.kind}-v${s.version}.pine`}
        href={'data:text/plain;charset=utf-8,' + encodeURIComponent(source)}>
        Descargar Pine ↓
      </a>
    )
  } catch {
    return <small role="alert">Pine no está disponible para esta configuración.</small>
  }
}

function Editor({ data, s, update, busy }: { s: Strategy } & Props) {
  const [draft, set] = useState(s)
  const [yaml, view] = useState(false)
  const save = (next: Strategy) =>
    update({ strategies: data.strategies.map((x) => (x.id === s.id ? next : x)) })
  return (
    <section className="panel editor">
      <div className="row">
        <Name s={s} />
        <span className="tag">v{s.version}</span>
        <Toggle
          on={s.enabled}
          label={s.name}
          disabled={busy || JSON.stringify(s) !== JSON.stringify(draft)}
          click={() => void save({ ...s, enabled: !s.enabled })}
        />
      </div>
      <ol>
        <li>
          {s.kind === 'breakout'
            ? 'Cierre sobre el máximo de las ' + draft.window + ' velas previas'
            : 'Cruce ascendente del VWAP móvil de ' + draft.window + ' velas al cierre'}
        </li>
        <li>Compra en la próxima apertura, según saldo y cupo</li>
        <li>
          Stop de {num(draft.stopPct)}% u objetivo de {num(draft.takePct)}% al cierre
        </li>
        <li>Venta en la apertura siguiente</li>
      </ol>
      <form
        onReset={() => set(s)}
        onSubmit={(e) => {
          e.preventDefault()
          void save(draft)
        }}
      >
        <div className="fields">
          {(
            [
              ['budget', 'Cupo en ARS'],
              ['window', 'Ventana en velas'],
              ['stopPct', 'Stop (%)'],
              ['takePct', 'Objetivo (%)'],
            ] as const
          ).map(([key, label]) => (
            <label key={key}>
              {label}
              <input
                type="number"
                required
                min={key === 'window' ? 2 : 0.01}
                max={key === 'window' ? 1000 : key === 'budget' ? undefined : 100}
                step={key === 'window' ? 1 : 0.01}
                defaultValue={s[key]}
                onChange={(e) => set({ ...draft, [key]: Number(e.target.value) })}
              />
            </label>
          ))}
        </div>
        <div className="row">
          <button type="button" aria-pressed={yaml} onClick={() => view(!yaml)}>
            {yaml ? 'Ocultar' : 'Ver'} YAML
          </button>
          {JSON.stringify(s) !== JSON.stringify(draft) && (
            <button type="reset" title="Descartar cambios" aria-label="Descartar cambios">
              ↶
            </button>
          )}
          <button className="accent" disabled={busy || JSON.stringify(s) === JSON.stringify(draft)}>
            Guardar
          </button>
        </div>
        {yaml && <pre>{stringify(draft)}</pre>}
      </form>
      <div className="pine">
        <PineLink s={s} />
        <small>Versión guardada v{s.version}</small>
      </div>
    </section>
  )
}
export function Config({ hooks, ...props }: Props & { hooks: boolean }) {
  const { data, update, busy } = props
  const locked = ![0, 60, data.total].includes(data.cursor)
  return (
    <>
      <div className="panel intro">
        <h2>{hooks ? 'Hooks' : 'Estrategias'}</h2>
        {locked ? (
          <div className="row">
            <p>Para editar, reiniciá o terminá la ronda.</p>
            <button disabled={busy} onClick={() => void update({ cursor: 0 })}>
              Reiniciar
            </button>
          </div>
        ) : (
          <p>
            Los cambios recalculan el replay. {data.cursor === data.total ? 'Vas a volver a la vela 60.' : ''}{' '}
            {!hooks && 'Cupo total disponible entre estrategias de $200.000.'}
          </p>
        )}
      </div>
      {hooks ? (
        data.hooks.map((h) => (
          <section key={h.id} className="panel editor">
            <div className="row">
              <strong>{h.name}</strong>
              <Toggle
                label={h.name}
                disabled={busy || locked}
                on={h.enabled}
                click={() =>
                  void update({
                    hooks: data.hooks.map((x) => (x.id === h.id ? { ...x, enabled: !x.enabled } : x)),
                  })
                }
              />
            </div>
            <div className="flow">
              <code>{h.event}</code> → {h.action === 'analyze' ? 'Analizar con reglas' : 'Notificar'} →{' '}
              <b>#{channelName(h.channel)}</b>
            </div>
            <small>
              {data.events.filter((e) => e.channel === h.channel && e.type === h.action).length} eventos de
              esta acción en el canal
            </small>
          </section>
        ))
      ) : (
        <>
          <div className="cards">
            {data.strategies.map((s) => (
              <Editor key={s.id + s.version} {...props} busy={busy || locked} s={s} />
            ))}
          </div>
          <p>
            Una venta simultánea cancela la compra. La última vela es parcial y no genera señales.
          </p>
          <p>
            En TradingView, usá el indicador Pine con velas de un minuto. Sus señales son orientativas.
            No ejecuta órdenes ni reproduce el backtest de Cortex con costos y controles entre estrategias.
          </p>
        </>
      )}
    </>
  )
}
export function Review({ data, open }: { data: Snapshot; open: () => void }) {
  const fees = data.fills.reduce((n, f) => n + f.fee, 0)
  const { net, drawdownPct, cash, qty } = portfolio(data.results)
  return (
    <>
      <section className="panel intro">
        <div className="row">
          <h2>Retrospectiva {data.cursor < data.total ? 'parcial' : ''}</h2>
          <h2 className={tone(net)}>{pnl(net)}</h2>
        </div>
        <p>
          {data.fills.length} ejecuciones · {money(fees)} en comisiones · {qty} GGAL en cartera ·{' '}
          {data.events.filter((e) => e.type === 'blocked').length} bloqueos por riesgo
        </p>
        <p>
          {money(cash)} en efectivo · Caída máxima de la cartera {num(drawdownPct)}%
        </p>
        <small>{data.events.find((e) => e.type === 'start')?.text}</small>
        {data.events
          .filter((e) => e.type === 'spread')
          .map((e) => (
            <p key={e.id}>{e.text}</p>
          ))}
      </section>
      <Metrics data={data} open={open} />
      <section className="panel ledger">
        <h2>Ejecuciones</h2>
        {data.fills.length ? (
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  {['ART', 'Estrategia', 'Lado', 'Cant.', 'Precio', 'Comisión'].map((v) => (
                    <th key={v}>{v}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[...data.fills].reverse().map((f) => (
                  <tr key={f.id}>
                    <td>{hour(f.time)}</td>
                    <td>{data.strategies.find((s) => s.id === f.strategyId)?.name}</td>
                    <td className={f.side === 'buy' ? 'gain' : 'loss'}>
                      {f.side === 'buy' ? 'Compra' : 'Venta'}
                    </td>
                    <td>{f.qty}</td>
                    <td>{money(f.price)}</td>
                    <td>{money(f.fee)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p>Todavía no hay ejecuciones.</p>
        )}
      </section>
    </>
  )
}
