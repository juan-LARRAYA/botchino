import { Database } from "bun:sqlite"
import { mkdirSync } from "node:fs"
import { createDesk } from "./backend/desk"

mkdirSync(".data", { recursive: true, mode: 0o700 })
const path = process.env.CORTEX_DB ?? ".data/replay.sqlite"
const db = new Database(path)
const desk = createDesk(db, 0)
const initial = desk.control({ action: "play", speed: 8 })
console.log("GGAL · inicio", initial.cursor, "/", initial.total, "·", path)
try {
  while (desk.read().snapshot.playing) await Bun.sleep(125)
  const state = desk.read().snapshot
  if (state.clockError) throw new Error("No se pudo completar el replay.")
  console.log(JSON.stringify({
    cursor: state.cursor, total: state.total, revision: state.revision,
    fills: state.fills.length, events: state.events.length,
    results: state.results.map(({ id, net, qty }) => ({ id, net, qty }))
  }))
} finally {
  desk.control({ action: "pause" })
  db.close()
}
