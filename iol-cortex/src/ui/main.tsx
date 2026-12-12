import { createRoot } from 'react-dom/client'
import { useState, useEffect, useRef } from 'react'
import type { DeskSnapshot as Snapshot } from '../contracts'
import { api, stamp, type Update } from './common'
import { Board } from './Board'
import { Config, Review, Terminal } from './Sections'

const tabs = ['Terminal', 'Estrategias', 'Hooks', 'Retrospectiva']
function App() {
  const [data, set] = useState<Snapshot>()
  const [busy, pending] = useState(false)
  const [error, fail] = useState('')
  const [tab, navigate] = useState(0)
  const [preview, seek] = useState<number>()
  const [offline, disconnected] = useState(false)
  const lock = useRef(false)
  const generation = useRef(0)
  const token = useRef<string | undefined>(undefined)
  const playing = data?.playing ?? false
  const apply = (next: Snapshot) => {
    token.current = next.token
    set(next)
    disconnected(false)
  }
  const send = async (path: string, body?: unknown) => {
    if (lock.current) return false
    lock.current = true
    generation.current++
    pending(true)
    fail('')
    try {
      apply(await api<Snapshot>(path, body))
      return true
    } catch (e) {
      fail((e as Error).message)
      return false
    } finally {
      lock.current = false
      pending(false)
    }
  }
  const update: Update = (patch) => send('state', patch.hooks
    ? { ...patch, revision: data?.revision }
    : Object.keys(patch).length ? patch : undefined)
  const control = (action: string, speed?: number) => send('control', { action, speed })
  useEffect(() => {
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    const refresh = async () => {
      if (!lock.current) {
        const request = generation.current
        try {
          const next = await api<Snapshot | null>('state?since=' + (token.current ?? ''))
          if (!stopped && generation.current === request) {
            if (next) apply(next)
            else disconnected(false)
          }
        } catch {
          if (!stopped && generation.current === request) disconnected(true)
        }
      }
      if (!stopped) timer = setTimeout(refresh, 350)
    }
    void refresh()
    return () => { stopped = true; clearTimeout(timer) }
  }, [])
  const go = (cursor: number) => {
    seek(undefined)
    void update({ cursor })
  }
  const change = navigate
  const last = data?.bars.at(-1)
  const end = data?.cursor === data?.total
  return (
    <>
      <header>
        <div className="shell">
          <div className="logo">
            <svg width="28" height="28" viewBox="0 0 28 28" fill="currentColor">
              <path d="M0 14 8 1h16l-4 6H11l-4 7 4 7h9l4 6H8z" />
              <path d="M11 14l2.5-4H28l-5 8h-9.5z" />
            </svg>
            Cortex
          </div>
          <nav>
            {tabs.map((label, i) => (
              <button key={i} aria-current={tab === i ? 'page' : undefined} onClick={() => change(i)}>
                {label}
              </button>
            ))}
          </nav>
          <span className="sim">
            <i />
            Simulación
          </span>
        </div>
      </header>
      <main className="shell">
        {offline && <p role="alert">Sin conexión con la mesa. Reconectando…</p>}
        {data?.clockError && <p role="alert">Ronda pausada. Revisá el almacenamiento antes de reanudar.</p>}
        {error && (
          <div className="panel intro row" role="alert">
            {error}
            <button onClick={() => void update({})}>Recargar</button>
          </div>
        )}
        {!data ? (
          !error && <p role="status">Cargando la mesa…</p>
        ) : (
          <>
            <div className="panel transport">
              <button
                className="accent play"
                disabled={busy || offline}
                onClick={() => void control(playing ? 'pause' : 'play')}
              >
                {playing ? 'Ⅱ Pausar' : end ? '↻ Repetir' : '▶ Reproducir'}
              </button>
              <button
                className="quiet"
                title="Reiniciar"
                aria-label="Reiniciar"
                disabled={busy}
                onClick={() => void control('reset')}
              >
                <svg
                  width="17"
                  height="17"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <path d="M3 4v6h6M3 10a9 9 0 1 1 2 8" />
                </svg>
              </button>
              <select disabled={busy} value={data.speed} onChange={(e) => void control('speed', Number(e.target.value))} aria-label="Velocidad">
                {[0.5, 1, 2, 4, 8].map((s) => (
                  <option key={s} value={s}>
                    {s}×
                  </option>
                ))}
              </select>
              <input
                className="timeline"
                type="range"
                min={0}
                max={data.total}
                value={preview ?? data.cursor}
                aria-label="Vela del replay"
                style={{
                  background:
                    'linear-gradient(to right,var(--lime) ' +
                    (100 * (preview ?? data.cursor)) / data.total +
                    '%,#3a3e43 0) center / 100% 4px no-repeat',
                }}
                disabled={busy}
                onChange={(e) => seek(+e.target.value)}
                onPointerUp={(e) => go(+e.currentTarget.value)}
                onPointerCancel={() => seek(undefined)}
                onKeyUp={(e) => {
                  if (preview !== undefined) go(+e.currentTarget.value)
                }}
              />
              <button
                className="quiet"
                disabled={busy || end}
                onClick={() => go(data.total)}
                title="Ir al final"
                aria-label="Ir al final"
              >
                ▶Ⅰ
              </button>
              <span className="counter">
                {preview ?? data.cursor} / {data.total}
              </span>
              <span className="stamp">{last ? stamp(last.time) + ' ART' : 'Inicio del replay'}</span>
            </div>
            <div className="workspace">
              <div className="content">
                {tab === 0 ? (
                  <Terminal data={data} open={() => change(1)} />
                ) : tab === 3 ? (
                  <Review data={data} open={() => change(1)} />
                ) : (
                  <Config key={tab} hooks={tab === 2} data={data} update={update} busy={busy || playing} />
                )}
              </div>
              <Board key={data.revision} data={data} busy={busy} />
            </div>
            <footer>
              <span>{data.source}</span>
              <a href="https://www.tradingview.com/" target="_blank" rel="noreferrer">
                Lightweight Charts™ © 2026 TradingView, Inc.
              </a>
            </footer>
          </>
        )}
      </main>
    </>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
