import { expect, test } from "bun:test"
import { loadTemplates, validateTemplate } from "./templates"

test("las tres mesas validan contra el roster y el catálogo", () => {
  const templates = loadTemplates()
  expect(templates.map(t => t.id)).toEqual(["conservador", "intradiario-costo-consciente", "rotacion-relativa"])
  const [daily, intraday, relative] = templates
  expect(daily.universe.selection).toMatchObject({ mode: "auto", auto: { top_n: 2 } })
  expect(daily.idle_cash).toBe("caucion")
  expect(intraday.universe.selection).toMatchObject({ mode: "auto", auto: { top_n: 3, require_gates: true } })
  expect(intraday.members.map(m => m.name)).toEqual(["Quant", "Performance Analyst", "Risk"])
  expect(relative.universe.selection.mode).toBe("manual")
  expect(relative.universe.pairs).toEqual([["GGAL", "BMA"]])
})

test("informa el agente y el rango del presupuesto inválido", () => {
  const [t] = loadTemplates()
  t.model_calls_per_round.riesgo = 3
  expect(() => validateTemplate(t)).toThrow("model_calls_per_round.riesgo debe ser un entero de 0 a 2")
})

test("rechaza pares fuera del universo y permisos ajenos al rol", () => {
  const t = loadTemplates()[2]
  t.universe.pairs = [["GGAL", "PAMP"]]
  expect(() => validateTemplate(t)).toThrow("universe.pairs")
  t.universe.pairs = [["GGAL", "BMA"]]
  t.members[0].tools.push("debate.proposal")
  expect(() => validateTemplate(t)).toThrow("members[0].tools")
})
