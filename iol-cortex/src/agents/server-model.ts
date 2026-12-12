// Future integration point. Only trusted server code supplies the SDK and secret.
type Generate = (options: {
  apiKey: string, input: string, maxOutputTokens: number, tools: never[], signal: AbortSignal
}) => Promise<string>

export function serverModel(apiKey: string, generate: Generate) {
  return async (input: string) => {
    if (!apiKey || !input.trim() || input.length > 10000) throw new Error("Revisá la configuración y el tamaño de la consulta.")
    try {
      const text = await generate({ apiKey, input, maxOutputTokens: 400, tools: [], signal: AbortSignal.timeout(20000) })
      if (!text.trim()) throw new Error()
      return text.trim().slice(0, 4000)
    } catch {
      throw new Error("El proveedor remoto no respondió correctamente.")
    }
  }
}
