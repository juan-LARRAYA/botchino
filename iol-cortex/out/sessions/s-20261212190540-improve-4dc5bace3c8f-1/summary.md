# Sesión s-20261212190540-improve-4dc5bace3c8f-1

- **Agente**: Improve · Performance Analyst, Risk y Quant (improve-4dc5bace3c8f)
- **Modelo configurado**: none (agente)
- **Ejecutado con**: reglas
- **Disparador**: improve · GGAL · 2/2
- **Inicio**: 2026-12-12T19:05:40.125Z · **duración** 1 ms
- **Historial de chat**: ninguno (sesión nueva)
- **Datos leídos**: config/governance.yaml, src/lab · GGAL 1d
- **Estrategias**: Ruptura, Ruptura@v1
- **Propuestas emitidas**: Ruptura@v7, Ruptura@v8, Ruptura@v9, Ruptura@v10, Ruptura@v11
- **Resultado**: Ruptura@v9 · Falla · Δ $-2852.85, debe superar $1000.00 · Falla · Δ caída 1.43 pp, máximo +0.5 pp Δ $-2852.85

## Contexto recibido

- Memoria: Campeón Ruptura@v1. Pendientes: ninguna. Últimas lecciones: ninguna.
- Sesión anterior: Sesión anterior s-20261212190540-improve-4dc5bace3c8f-0: Ruptura@v6 · Falla · 2 cierres, mínimo 3 · Falla · Δ $0.00, debe superar $1000.00 Δ $0

## Evidencia del evento

```json
{
  "runId": "improve-43db766a-5ba3-4745-a1f4-4dc5bace3c8f",
  "input": {
    "strategyId": "Ruptura",
    "symbol": "GGAL",
    "from": "2025-12-12",
    "to": "2026-12-11",
    "timeframe": "1d",
    "iterations": 2
  },
  "iteration": 2,
  "range": {
    "fromTime": 1790712002,
    "toTime": 1797022801,
    "bars": 49
  },
  "steer": "",
  "steerParsed": {},
  "steerSource": "reglas"
}
```
