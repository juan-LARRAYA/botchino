import { useState, useEffect, useRef } from 'react'
import type { Snapshot } from '../contracts'
import { api, hour, type Provider } from './common'

type Message = { actor: string; text: string; cursor: number }
export const channelName = (s: string) => s.replace(/^#/, '')
export function Board({ data, busy }: { data: Snapshot; busy: boolean }) {
  const [providers, setProviders] = useState<Provider[]>([])
  const [provider, select] = useState('')
  const [model, setModel] = useState('')
  const [error, setError] = useState('')
  const [messages, append] = useState<Message[]>([])
  const [draft, write] = useState('')
  const [waiting, wait] = useState(false)
  const [channel, filter] = useState('')
  const stream = useRef<HTMLDivElement>(null)
  const pinned = useRef(true)
  const load = () => {
    setError('')
    api<Provider[]>('providers')
      .then((list) => {
        setProviders(list)
        select(list.find((p) => p.available)?.id ?? '')
      })
      .catch((e) => setError(e.message))
  }
  useEffect(load, [])
  const channels = [
    ...new Set(['board', ...[...data.hooks, ...data.events].map((e) => channelName(e.channel))]),
  ]
  const chat = channel === '@chat'
  useEffect(() => {
    if (!chat || waiting || !providers.length) return
    let active = true
    type Exchange = { cursor: number; provider: string; question: string; answer: string }
    api<Exchange[]>('chat').then((rows) => {
      if (!active) return
      append(rows.flatMap(({ cursor, provider, question, answer }) => [
        { actor: 'Vos', text: question, cursor },
        { actor: providers.find((p) => p.id === provider)?.label ?? provider, text: answer, cursor },
      ]))
    }).catch(() => { if (active) setError('No se pudo recuperar el historial.') })
    return () => { active = false }
  }, [chat, waiting, providers, data.cursor])
  const events = chat ? [] : data.events.filter((e) => !channel || channelName(e.channel) === channel)
  useEffect(() => {
    if (stream.current && pinned.current) stream.current.scrollTop = stream.current.scrollHeight
  }, [channel, events.length, messages.length, waiting])
  const switchTo = (value: string) => {
    pinned.current = true
    filter(value)
  }
  const submit = async () => {
    const message = draft.trim(),
      cursor = data.cursor
    if (!message || !provider || waiting || busy) return
    switchTo('@chat')
    wait(true)
    write('')
    setError('')
    append((prev) => [...prev, { actor: 'Vos', text: message, cursor }])
    try {
      const { text } = await api<{ text: string }>('chat', { provider, model: model || undefined, message })
      append((prev) => [...prev, { actor: providers.find((p) => p.id === provider)!.label, text, cursor }])
    } catch (e) {
      setError((e as Error).message)
      write(message)
    } finally {
      wait(false)
    }
  }
  return (
    <aside className="panel board">
      <div className="heading">
        <h2>
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
            <path d="M3 4h18v13H9l-6 4zM7 9h10M7 13h6" />
          </svg>{' '}
          Board
        </h2>
        <span className="muted">{chat ? messages.length + ' mensajes' : events.length + ' eventos'}</span>
      </div>
      <div className="channels">
        {[['', 'Todos'], ['@chat', 'Chat'], ...channels.map((c) => [c, '#' + c])].map(([v, label]) => (
          <button key={v} aria-pressed={channel === v} onClick={() => switchTo(v)}>
            {label}
          </button>
        ))}
      </div>
      <div
        ref={stream}
        className="stream"
        onScroll={(e) => {
          const el = e.currentTarget
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
        }}
      >
        {events.slice(-150).map((e) => (
          <Entry
            key={e.id}
            actor={e.actor}
            text={e.text}
            meta={'#' + channelName(e.channel) + ' · ' + hour(e.time)}
          />
        ))}
        {chat && messages.map((m, i) => <Entry key={i} {...m} meta={'Vela ' + m.cursor} />)}
        {waiting && chat && <p role="status">Consultando…</p>}
        {!(chat ? messages : events).length && (
          <p>
            {chat
              ? 'Consultá el resultado, las estrategias o los hooks de esta simulación.'
              : 'Todavía no hay eventos en este canal.'}
          </p>
        )}
      </div>
      <form
        className="compose"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        {error && (
          <p role="alert">
            {error}{' '}
            {!providers.length && (
              <button type="button" onClick={load}>
                Reintentar
              </button>
            )}
          </p>
        )}
        <textarea
          aria-label="Consulta al analista"
          placeholder="Preguntá por el replay…"
          value={draft}
          rows={2}
          maxLength={1200}
          disabled={waiting}
          onChange={(e) => write(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              void submit()
            }
          }}
        />
        <div className="row">
          <select
            aria-label="Proveedor"
            disabled={waiting}
            value={provider}
            onChange={(e) => {
              select(e.target.value)
              setModel('')
            }}
          >
            {providers.map((p) => (
              <option value={p.id} key={p.id} disabled={!p.available}>
                {p.label}
                {!p.available ? ' · no disponible' : ''}
              </option>
            ))}
          </select>
          {provider === 'claude' && (
            <select
              aria-label="Modelo"
              value={model}
              disabled={waiting}
              onChange={(e) => setModel(e.target.value)}
            >
              <option value="">Haiku</option>
              <option value="sonnet">Sonnet</option>
            </select>
          )}
          <button
            disabled={!draft.trim() || waiting || !provider || busy}
            className="accent send"
            aria-label="Enviar consulta"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" fill="none">
              <path d="M12 21V4m-7 7 7-7 7 7" />
            </svg>
          </button>
        </div>
      </form>
    </aside>
  )
}
function Entry({ actor, text, meta }: { actor: string; text: string; meta: string }) {
  const hue = Array.from(actor).reduce((sum, c) => sum + c.charCodeAt(0) * 37, 0) % 360
  return (
    <article>
      <span
        className="avatar"
        style={{ color: 'hsl(' + hue + ' 80% 78%)', background: 'hsl(' + hue + ' 26% 21%)' }}
      >
        {actor.slice(0, 2).toUpperCase()}
      </span>
      <div>
        <div className="row">
          <strong>{actor}</strong>
          <small>{meta}</small>
        </div>
        <div className="message">{text}</div>
      </div>
    </article>
  )
}
