import { buildRounds } from "../rounds"
import type { Round } from "../rounds"
import { loadRoster } from "../debate/roster"
import { timeline } from "./screen"
import type { Discussion } from "./screen"
import { cast, html } from "./record"

const args = process.argv.slice(2)
const rounds = buildRounds()
const data = new Map<number, Discussion>()
const file = Bun.file(import.meta.dir + "/discussion.json")
let transcript: Record<string, Round["notes"]> = {}
if (await file.exists()) {
  try { transcript = await file.json() } catch { console.error("Transcripción inválida, se omite.") }
}
for (const round of rounds) {
  const notes = transcript?.[round.id]
  const d: Discussion = {}
  if (Array.isArray(notes)) d.recorded = notes.filter(n =>
    n && [n.team, n.action, n.evidence].every(x => typeof x === "string"))
  if (args.includes("--agents")) {
    console.error("Consultando retrospectiva R" + round.id + "…")
    const { debate } = await import("../debate")
    d.agents = await debate(round).catch(() => [])
    d.unavailable = !d.agents.length
  }
  data.set(round.id, d)
}
const roster = loadRoster()
const render = (w = 110, h = 32) => timeline(rounds, data, w, h, roster)
const { stdin, stdout } = process
const index = args.indexOf("--record")
if (index >= 0) {
  const path = args[index + 1]?.endsWith(".html") ? args[index + 1] : "/tmp/iol-cortex-replay.html"
  const frames = render()
  const out = path.replace(/\.html$/, ".cast")
  await Bun.write(path, html(frames))
  await Bun.write(out, cast(frames))
  console.log(frames.length + " cuadros · " + path + " · " + out)
} else if (!stdout.isTTY || !stdin.isTTY) {
  const text = render().map(f => Bun.stripANSI(f.text) + "\n").join("\n")
  await new Promise<void>((resolve, reject) => stdout.write(text, e => e ? reject(e) : resolve()))
} else {
  let frames = render(stdout.columns, stdout.rows)
  let i = 0, paused = false, speed = 1, bookmark = 0
  let timer: ReturnType<typeof setTimeout>
  function draw() {
    clearTimeout(timer)
    if (i === frames.length - 1) paused = true
    const f = frames[i]
    const status = (paused ? "Ⅱ " : "▶ ") + speed + "×  "
    const keys = stdout.columns >= 90
      ? "Espacio pausa   ± ritmo   ← → paso   n ronda   c cierre   e equipos   r resumen   q salir"
      : "␣ pausa ± ←→ n c e r q"
    stdout.write("\x1b[H\x1b[2J" + f.text + "\x1b[" + Math.max(1, stdout.rows - 1) + ";1H\x1b[96m "
      + (status + keys).slice(0, stdout.columns - 2) + "\x1b[0m")
    if (!paused) timer = setTimeout(() => { i++; draw() }, f.ms / speed)
  }
  function quit() {
    clearTimeout(timer)
    stdin.setRawMode(false)
    stdin.pause()
    stdout.write("\x1b[0m\x1b[?25h\x1b[?1049l")
    process.exit(0)
  }
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(sig, quit)
  stdout.on("resize", () => {
    const { round, kind } = frames[i]
    const start = frames.findIndex(f => f.round === round && f.kind === kind)
    frames = render(stdout.columns, stdout.rows)
    const group = frames.filter(f => f.round === round && f.kind === kind)
    i = frames.indexOf(group[Math.min(i - start, group.length - 1)])
    bookmark = 0
    draw()
  })
  stdout.write("\x1b[?1049h\x1b[?25l")
  stdin.setRawMode(true)
  stdin.on("data", buf => {
    const key = buf.toString()
    if (["q", "\x03", "\x04"].includes(key)) return quit()
    if (key === " ") {
      if (i === frames.length - 1) i = 0
      paused = !paused
    }
    if (key === "+" || key === "=") speed = Math.min(8, speed * 2)
    if (key === "-") speed = Math.max(.25, speed / 2)
    if (key === "r") i = frames.findIndex(f => f.kind === "summary")
    if (key === "e") {
      if (frames[i].kind === "roster") i = bookmark
      else { bookmark = i; i = 0; paused = true }
    }
    if (key === "n" || key === "c") {
      const n = frames.findIndex((f, k) => k > i && (key === "n"
        ? f.round !== frames[i].round : f.kind === "review" || f.kind === "summary"))
      if (n >= 0) i = n
    }
    if (key === "\x1b[C" || key === "\x1b[D") {
      paused = true
      i = Math.min(frames.length - 1, Math.max(0, i + (key.endsWith("C") ? 1 : -1)))
    }
    draw()
  })
  draw()
}
