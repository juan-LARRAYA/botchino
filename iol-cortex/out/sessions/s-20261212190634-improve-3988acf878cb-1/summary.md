# Sesión s-20261212190634-improve-3988acf878cb-1

- **Agente**: Improve · Performance Analyst, Risk y Quant (improve-3988acf878cb)
- **Modelo configurado**: none (agente)
- **Ejecutado con**: reglas
- **Disparador**: improve · GGAL · 2/3
- **Inicio**: 2026-12-12T19:06:34.677Z · **duración** 2 ms
- **Historial de chat**: ninguno (sesión nueva)
- **Datos leídos**: config/governance.yaml, config/agents.yaml, src/lab · GGAL 1d
- **Estrategias**: Ruptura, Ruptura@v1
- **Propuestas emitidas**: Ruptura@v7, Ruptura@v8, Ruptura@v9, Ruptura@v10, Ruptura@v11
- **Resultado**: Ruptura@v7 · Falla · 0 cierres, mínimo 3 · Falla · Δ $0.00, debe superar $1000.00 Δ $0

## Contexto recibido

- Memoria: Campeón Ruptura@v1. Pendientes: ninguna. Últimas lecciones: ninguna.
- Sesión anterior: Sesión anterior s-20261212190634-improve-3988acf878cb-0: Ruptura@v2 · Falla · 2 cierres, mínimo 3 · Falla · Δ $0.00, debe superar $1000.00 Δ $0

## Evidencia del evento

```json
{
  "runId": "improve-9b4a0649-3967-4774-abc5-3988acf878cb",
  "input": {
    "strategyId": "Ruptura",
    "symbol": "GGAL",
    "from": "2025-12-12",
    "to": "2026-12-12",
    "timeframe": "1d",
    "iterations": 3
  },
  "iteration": 2,
  "range": {
    "fromTime": 1788551992,
    "toTime": 1792612803,
    "bars": 33
  },
  "steer": "probá stops más amplios y menos operaciones",
  "steerParsed": {
    "stop": "increase",
    "frequency": "decrease"
  },
  "steerSource": "reglas"
}
```
