import { expect, test } from "bun:test"
import { parseRoster } from "./roster"

const yaml = `
teams:
  - {id: mesa, name: Mesa, enabled: true}
members:
  - {id: a, name: Ana, team: mesa, role: analista, enabled: true, tools: [replay.metrics], hooks: [fill]}
`

test("el equipo puede desactivar a todos y cada miembro puede quedar fuera", () => {
  expect(parseRoster(yaml)[0]).toEqual({ id: "a", name: "Ana", team: "Mesa", role: "analista",
    enabled: true, tools: ["replay.metrics"], hooks: ["fill"] })
  expect(parseRoster(yaml.replace("enabled: true", "enabled: false"))[0].enabled).toBeFalse()
  expect(parseRoster(yaml.replace("true, tools", "false, tools"))[0].enabled).toBeFalse()
})

test("rechaza duplicados, referencias rotas y permisos desconocidos aun si el miembro está apagado", () => {
  for (const invalid of [
    yaml + yaml.split("members:\n")[1],
    yaml.replace("members:", "  - {id: mesa, name: B, enabled: false}\nmembers:"),
    yaml.replace("team: mesa", "team: otra"),
    yaml.replace("analista", "admin"),
    yaml.replace("replay.metrics", "debate.proposal"),
    yaml.replace("replay.metrics", "replay.metrics, replay.metrics"),
    yaml.replace("fill", "fill, fill"),
    yaml.replace("fill", "order"),
    yaml.replace("analista", "investigacion"),
    yaml.replace("true, tools", "false, tools").replace("replay.metrics", "broker"),
    yaml.replace("true", '"true"'),
    yaml.replace("Ana", '"Ana\\u001b"'),
  ]) expect(() => parseRoster(invalid)).toThrow("teams.yaml")
})

test("los errores nunca interpolan valores ni fragmentos del documento", () => {
  for (const invalid of [yaml + "teams: [secreto]", yaml + "secreto: [", yaml.replace("analista", "secreto")]) {
    expect(() => parseRoster(invalid)).toThrow(/^teams\.yaml (?!.*secreto).*$/)
  }
})
