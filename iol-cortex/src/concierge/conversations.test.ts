import { expect, test } from "bun:test"
import { group, mask } from "./conversations"

test("agrupa por usuario/número, enmascara y cuenta tareas abiertas", () => {
  const L = (at: string, o: object) => ({ at: `2026-12-12T19:0${at}:00Z`, ...o })
  const lines: any[] = [
    L("1", { type: "message", userId: "wa:+5491155551234", channel: "whatsapp", name: "Juan", text: "hola", reply: "Hola", actions: [{ type: "onboarding", step: 1 }], ms: 12 }),
    L("2", { type: "message", userId: "web-abc", channel: "web", text: "hola", reply: "Hola", actions: [] }),
    L("3", { type: "message", userId: "wa: 5491155551234", channel: "whatsapp", text: "quiero operar YPFD", reply: "Listo", actions: [{ type: "task.created" }], taskId: "t1" }),
    L("3", { type: "task.created", userId: "wa: 5491155551234", taskId: "t1", symbol: "YPFD" }),
  ]
  const g = group(lines)
  const l = g.list()
  expect(l.map(c => c.userId)).toEqual(["wa:+5491155551234", "web-abc"])
  expect(l[0]).toMatchObject({ channel: "whatsapp", nombre: "Juan", cantidad: 2, ultimoIntent: "task.created", tareasAbiertas: 1, numeroEnmascarado: "+54 9 11 ••••-1234" })
  const th = g.thread("wa:+5491155551234")
  expect(th[0]).toMatchObject({ text: "hola", ms: 12, intent: "onboarding" })
  expect(th[1].task).toMatchObject({ id: "t1", status: "running" })
  expect(group([...lines, L("4", { type: "task.done", userId: "wa:+5491155551234", taskId: "t1" })]).list()[0].tareasAbiertas).toBe(0)
  expect(mask(null)).toBeNull()
})
