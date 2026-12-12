import { currencies, replay, preview } from "./engine"
import { rules } from "./config"

async function visor() {
  const rankings: Record<string, unknown> = {}
  const errors: Record<string, string> = {}
  for (const c of currencies) {
    try {
      const response = await fetch(
        "http://127.0.0.1:4600/api/ranking?minutos=30&moneda=" + c + "&top=15&spreadMax=1",
        { signal: AbortSignal.timeout(2000), redirect: "error", credentials: "omit" },
      )
      if (!response.ok) throw Error("HTTP " + response.status)
      const body = (await response.json()) as any
      if (body.moneda !== c || body.minutos !== 30 || !Array.isArray(body.ranking))
        throw Error("Respuesta inválida")
      rankings[c] = body
    } catch (error) {
      errors[c] = "Visor no disponible en 4600 · " + String(error)
      process.exitCode = 1
    }
  }
  console.log(JSON.stringify({ rankings, errors }, null, 2))
}

if (import.meta.main) {
  const file = Bun.argv[2]
  if (file === "--visor") await visor()
  else if (!file || file === "--help") {
    console.log("bun src/botchino/cli.ts <capturas.json> [--json] | --visor")
  } else {
    try {
      const input = await Bun.file(file).json()
      if (!input.frames) {
        const rankings = preview(input)
        if (!rankings.length) throw Error("Faltan capturas o ranking de 30 min")
        console.log(
          JSON.stringify({ notice: "Sólo ranking. Faltan cuenta y puntas BCBA T1", rankings }, null, 2),
        )
        process.exit(0)
      }
      const report = replay(input.frames, rules)
      const label = input.synthetic === true ? "SINTÉTICO" : "IMPORTADO"
      if (Bun.argv.includes("--json")) console.log(JSON.stringify({ label, ...report }, null, 2))
      else {
        console.log(label + " · Simulación local · " + report.journal.length + " capturas")
        const events = report.journal.at(-1)?.events
        if (events?.length) console.log(events.join(" · "))
        for (const entry of report.journal.at(-1)?.entries ?? []) {
          console.log(
            entry.currency +
              " · V " +
              entry.V +
              " / camino " +
              entry.path.toFixed(2) +
              " / objetivo " +
              entry.target +
              " · " +
              entry.notes.join(" · "),
          )
        }
        if (report.stopped) console.error("FRENO · " + report.stopped)
      }
      if (report.stopped) process.exitCode = 1
    } catch (error) {
      console.error("FRENO · No se pudo importar el JSON", String(error))
      process.exitCode = 1
    }
  }
}
