# Sesión s-20261212190621-improve-6baedf30e971-1

- **Agente**: Improve · Performance Analyst, Risk y Quant (improve-6baedf30e971)
- **Modelo configurado**: none (agente)
- **Ejecutado con**: reglas
- **Disparador**: improve · GGAL · 2/3
- **Inicio**: 2026-12-12T19:06:21.236Z · **duración** 3 ms
- **Historial de chat**: ninguno (sesión nueva)
- **Datos leídos**: config/governance.yaml, config/agents.yaml, src/lab · GGAL 1m
- **Estrategias**: Ruptura, Ruptura@v1
- **Propuestas emitidas**: Ruptura@v7, Ruptura@v8, Ruptura@v9, Ruptura@v10, Ruptura@v11
- **Resultado**: Ruptura@v7 · Falla · 0 cierres, mínimo 3 · Falla · Δ $0.00, debe superar $1000.00 Δ $0

## Contexto recibido

- Memoria: Campeón Ruptura@v1. Pendientes: ninguna. Últimas lecciones: ninguna.
- Sesión anterior: Sesión anterior s-20261212190621-improve-6baedf30e971-0: Ruptura@v4 · Falla · 1 cierre, mínimo 3 · Falla · Δ $655.80, debe superar $1000.00 Δ $655.8

## Evidencia del evento

```json
{
  "runId": "improve-eebcd8ab-b9f2-4480-a470-6baedf30e971",
  "input": {
    "strategyId": "Ruptura",
    "symbol": "GGAL",
    "from": "2026-12-12",
    "to": "2026-12-12",
    "timeframe": "1m",
    "iterations": 3
  },
  "iteration": 2,
  "range": {
    "fromTime": 1797096120,
    "toTime": 1797097080,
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
