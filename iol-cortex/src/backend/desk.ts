import { Database } from "bun:sqlite"
import { Schema as S } from "effect"
import { isDeepStrictEqual } from "node:util"
import { defaultHooks, defaultStrategies, runReplay } from "../engine"
import type { Snapshot } from "../contracts"

export class RequestError extends Error {
  constructor(message: string, readonly status = 400) { super(message) }
}

const id = S.String.pipe(S.pattern(/^[A-Za-z0-9_-]{1,64}$/))
const label = S.String.pipe(S.trimmed(), S.minLength(1), S.maxLength(100), S.pattern(/^[^\p{Cc}\p{Cf}]+$/u))
const percent = S.Number.pipe(S.between(0.01, 100))
const strategy = S.Struct({
  id, name: label, kind: S.Literal("breakout", "vwap"), enabled: S.Boolean,
  budget: S.Number.pipe(S.between(0.01, Number.MAX_SAFE_INTEGER), S.filter(n => Number(n.toFixed(2)) === n)),
  window: S.Int.pipe(S.between(2, 1000)), stopPct: percent, takePct: percent,
  version: S.Int.pipe(S.positive())
})
const hook = S.Struct({
  id, name: label, event: label, action: S.Literal("notify", "analyze"), channel: label, enabled: S.Boolean
})
const configSchema = S.Struct({
  strategies: S.mutable(S.Array(strategy)).pipe(S.minItems(1), S.maxItems(16)),
  hooks: S.mutable(S.Array(hook)).pipe(S.maxItems(32))
})
export const patchSchema = S.Struct({
  revision: S.optional(S.Int.pipe(S.positive())),
  cursor: S.optional(S.Int.pipe(S.nonNegative())),
  strategies: S.optional(configSchema.fields.strategies),
  hooks: S.optional(configSchema.fields.hooks)
})
type Patch = typeof patchSchema.Type
export const chatSchema = S.Struct({
  provider: S.Literal("local", "claude", "codex"), model: S.optional(S.String.pipe(S.maxLength(100))),
  message: S.String.pipe(S.maxLength(1200), S.pattern(/\S/))
})
const initial = { strategies: defaultStrategies, hooks: defaultHooks }
const cap = defaultStrategies.reduce((sum, s) => sum + s.budget, 0)
const start = 60
function unique(list: { id: string }[]) {
  if (new Set(list.map(x => x.id)).size !== list.length)
    throw new RequestError("Hay identificadores repetidos.")
}

function validate({ strategies, hooks }: typeof initial) {
  unique(strategies)
  unique(hooks)
  if (hooks.some(h => !defaultHooks.some(x => x.id === h.id)) || hooks.length !== defaultHooks.length)
    throw new RequestError("Revisá los identificadores de los hooks.")
  if (hooks.some(h => !/^(signal|fill|blocked|review)(:(breakout|vwap))?$/.test(h.event)))
    throw new RequestError("Evento de hook desconocido.")
  if (strategies.reduce((sum, s) => sum + Math.round(s.budget * 100), 0) > cap * 100)
    throw new RequestError("La suma de cupos supera el capital de $" + cap.toLocaleString("es-AR") + ".")
  if (strategies.length !== defaultStrategies.length ||
      strategies.some(s => !defaultStrategies.some(x => x.id === s.id && x.kind === s.kind)))
    throw new RequestError("Revisá las estrategias y sus identificadores.")
}

function restore(raw: string) {
  try {
    const config = S.decodeUnknownSync(configSchema, { onExcessProperty: "error" })(JSON.parse(raw))
    validate(config)
    return config
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof RequestError ||
        (error instanceof Error && error.name === "ParseError")) return undefined
    throw error
  }
}

export const controlSchema = S.Struct({
  action: S.Literal("play", "pause", "reset", "speed"),
  speed: S.optional(S.Literal(0.5, 1, 2, 4, 8))
})

export function createDesk(db: Database, initialCursor = start) {
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS versions (
      revision INTEGER PRIMARY KEY, config TEXT NOT NULL, created INTEGER DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS state (
      id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER REFERENCES versions, cursor INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS events (
      revision INTEGER REFERENCES versions, id TEXT, payload TEXT NOT NULL, PRIMARY KEY(revision,id)
    );
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY, revision INTEGER REFERENCES versions, cursor INTEGER,
      provider TEXT, model TEXT, question TEXT, answer TEXT, created INTEGER DEFAULT (unixepoch())
    );
  `)
  const insert = db.prepare("INSERT INTO versions(config) VALUES (?)")
  const event = db.prepare("INSERT OR IGNORE INTO events VALUES (?,?,?)")
  const save = db.prepare("INSERT OR REPLACE INTO state VALUES (1,?,?)")
  const load = db.query<{revision:number, cursor:number, config:string}, []>(
    "SELECT revision,cursor,config FROM state JOIN versions USING(revision) WHERE state.id=1"
  )
  function persist(revision: number, snapshot: Snapshot) {
    save.run(revision, snapshot.cursor)
    for (const e of snapshot.events) event.run(revision, e.id, JSON.stringify(e))
    return { revision, snapshot: { ...snapshot, revision } }
  }
  let current = db.transaction(() => {
    const row = load.get()
    if (row) {
      const config = restore(row.config)
      if (config && Number.isSafeInteger(row.cursor) && row.cursor >= 0) {
        const snapshot = runReplay({ ...config, cursor: row.cursor })
        return { revision: row.revision, snapshot: { ...snapshot, revision: row.revision } }
      }
      console.warn("Configuración incompatible. Se conserva la revisión", row.revision, "y se inicia una nueva.")
    }
    return persist(Number(insert.run(JSON.stringify(initial)).lastInsertRowid), runReplay({ ...initial, cursor: initialCursor }))
  })()

  // A reopened database always resumes paused at the last committed bar.
  let timer: ReturnType<typeof setInterval> | undefined
  let speed = 1
  let clockError = false
  function pause() {
    if (timer) clearInterval(timer)
    timer = undefined
  }
  function view() {
    return { ...current.snapshot, playing: !!timer, speed, clockError }
  }
  function control({ action, speed: rate }: typeof controlSchema.Type) {
    if (action === "speed" && !rate) throw new RequestError("Indicá una velocidad.")
    if (action === "pause" || action === "reset") {
      pause()
      if (action === "reset") return update({ cursor: 0 })
      return view()
    }
    const wasPlaying = !!timer
    if (rate && rate !== speed) {
      pause()
      speed = rate
    }
    if (action === "speed" && !wasPlaying) return view()
    if (timer) return view()
    if (current.snapshot.cursor === current.snapshot.total) update({ cursor: 0 })
    clockError = false
    timer = setInterval(() => {
      try {
        advance({ cursor: current.snapshot.cursor + 1 })
        if (current.snapshot.cursor >= current.snapshot.total) pause()
      } catch {
        pause()
        clockError = true
        console.error("Ronda pausada al fallar el avance. Revisá el almacenamiento.")
      }
    }, 1000 / speed)
    return view()
  }
  function update(patch: Patch) {
    if (timer && (patch.strategies || patch.hooks))
      throw new RequestError("Pausá la ronda antes de editar.", 409)
    advance(patch)
    pause()
    clockError = false
    return view()
  }
  function advance(patch: Patch) {
    if (patch.cursor === undefined && !patch.hooks && !patch.strategies) throw new RequestError("Indicá qué querés cambiar.")
    const prev = current.snapshot
    const hooks = patch.hooks ?? prev.hooks
    const strategies = patch.strategies ?? prev.strategies
    validate({ strategies, hooks })
    if (patch.hooks && patch.revision !== current.revision)
      throw new RequestError("Revisión de hooks desactualizada. Recargá la página.", 409)
    const next = strategies.map(s => {
      const old = prev.strategies.find(x => x.id === s.id)
      if (!old) throw new RequestError("Estrategia desconocida.")
      if (s.version !== old.version) throw new RequestError("Versión desactualizada. Recargá la página.", 409)
      return isDeepStrictEqual(old, s) ? old : { ...s, version: old.version + 1 }
    })
    const config = { strategies: next, hooks }
    const changed = !isDeepStrictEqual(next, prev.strategies) || !isDeepStrictEqual(hooks, prev.hooks)
    if (changed && ![0, start, prev.total].includes(prev.cursor))
      throw new RequestError("Reiniciá o terminá la ronda antes de editar.", 409)
    const cursor = patch.cursor ?? (changed && prev.cursor === prev.total ? start : prev.cursor)
    const snapshot = runReplay({ ...config, cursor })
    current = db.transaction(() => persist(
      changed ? Number(insert.run(JSON.stringify(config)).lastInsertRowid) : current.revision, snapshot
    ))()
  }
  return {
    read: () => ({ revision: current.revision, snapshot: view() }),
    control,
    update,
    history() {
      return db.query(`SELECT cursor, provider, question, answer FROM messages
        WHERE revision=? AND cursor<=? ORDER BY id DESC LIMIT 50`)
        .all(current.revision, current.snapshot.cursor).reverse()
    },
    record(context: typeof current, input: typeof chatSchema.Type, text: string) {
      db.prepare("INSERT INTO messages(revision,cursor,provider,model,question,answer) VALUES (?,?,?,?,?,?)")
        .run(context.revision, context.snapshot.cursor, input.provider, input.model ?? null, input.message, text)
    }
  }
}
