# Sesión s-20261212190534-improve-d9b92af3f15b-2

- **Agente**: Improve · Performance Analyst, Risk y Quant (improve-d9b92af3f15b)
- **Modelo configurado**: none (agente)
- **Ejecutado con**: reglas
- **Disparador**: improve · GGAL · 3/3
- **Inicio**: 2026-12-12T19:05:34.169Z · **duración** 2 ms
- **Historial de chat**: ninguno (sesión nueva)
- **Datos leídos**: config/governance.yaml, config/agents.yaml, src/lab · GGAL 1m
- **Estrategias**: Ruptura, Ruptura@v1
- **Propuestas emitidas**: Ruptura@v12, Ruptura@v13, Ruptura@v14, Ruptura@v15, Ruptura@v16
- **Resultado**: Ruptura@v15 · Falla · 1 cierre, mínimo 3 · Falla · Δ $0.00, debe superar $1000.00 Δ $0

## Contexto recibido

- Memoria: Campeón Ruptura@v1. Pendientes: ninguna. Últimas lecciones: ninguna.
- Sesión anterior: Sesión anterior s-20261212190534-improve-d9b92af3f15b-1: Ruptura@v7 · Falla · 0 cierres, mínimo 3 · Falla · Δ $0.00, debe superar $1000.00 Δ $0

## Evidencia del evento

```json
{
  "runId": "improve-918bc86b-e5f9-486b-b453-d9b92af3f15b",
  "input": {
    "strategyId": "Ruptura",
    "symbol": "GGAL",
    "from": "2026-12-12",
    "to": "2026-12-12",
    "timeframe": "1m",
    "iterations": 3
  },
  "iteration": 3,
  "range": {
    "fromTime": 1797097140,
    "toTime": 1797098100,
    "bars": 17
  },
  "steer": "probá stops más amplios y menos operaciones",
  "steerParsed": {
    "stop": "increase",
    "frequency": "decrease"
  },
  "steerSource": "reglas"
}
```
