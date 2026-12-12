import { expect, test } from "bun:test"
import { buildRounds } from "../rounds"
import { loadRoster } from "../debate/roster"
import { timeline } from "./screen"
import { cast, html } from "./record"

const rounds = buildRounds()
const roster = loadRoster()
const notes = [{ team: "Orador", action: "Tesis final", evidence: "Prueba </script>" }]
const data = new Map([[2, { recorded: notes }]])
const frames = timeline(rounds, data, 110, 32, roster)

test("el replay conserva la posición y mide cada tramo desde la valuación previa", () => {
  for (const round of rounds) {
    const bars = frames.filter(f => f.round === round.id && f.kind === "bar")
    expect(bars.length).toBe(round.snapshot.bars.length)
    const net = round.snapshot.results.reduce((v, r) => v + r.net, 0)
    const qty = round.snapshot.results.reduce((v, r) => v + r.qty, 0)
    expect(bars.at(-1)!.text).toContain(Math.abs(net).toFixed(2).replace(".", ","))
    expect(bars.at(-1)!.text).toContain(qty + " GGAL")
    expect(bars.some(f => f.text.includes(round.decision))).toBeFalse()
  }
  expect(frames.find(f => f.kind === "bar" && f.round === 2)!.text).toContain("38 GGAL")
})

test("los mensajes aparecen sólo en su retrospectiva y el HTML escapa el contenido", () => {
  expect(frames.filter(f => f.text.includes("Tesis final")).map(f => [f.kind, f.round])).toEqual([["review", 2]])
  expect(html(frames).match(/<\/script>/g)).toHaveLength(1)
  expect(cast(frames).trim().split("\n")).toHaveLength(frames.length + 1)
})

test("ancho y alto se respetan en consola estándar y angosta", () => {
  for (const [w, h] of [[110, 32], [58, 22], [40, 18]]) {
    const output = timeline(rounds, data, w, h, roster)
    expect(output.every(f => f.text.split("\n").length <= h - 3)).toBeTrue()
    expect(output.every(f => f.text.split("\n").every(row => Bun.stringWidth(row) < w))).toBeTrue()
    expect(output.some(f => f.text.includes("Tesis final"))).toBeTrue()
  }
})
