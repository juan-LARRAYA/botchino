"""Monte Carlo de estrategias intradiarias con los costos medidos en el simulador de HackaIOL.

Genera trayectorias de 240 minutos del precio medio con dos modelos y les aplica las mismas reglas de operación:

* bootstrap estacionario (Politis y Romano) de los retornos por minuto guardados en InfluxDB, que conserva rachas
  y saltos como el de COME;
* caminata gaussiana con el desvío medido, sin memoria.

Cada compra paga la punta vendedora y cada venta la compradora (spread medido), más 0,5 % de comisión por lado.
Todas las estrategias terminan en efectivo, así que el resultado es exacto: efectivo final menos inicial.

    ~/envs/ciencia/bin/python -B montecarlo_estrategias.py --trayectorias 20000
"""

import argparse
import io
import json
import urllib.request
from pathlib import Path

import numpy as np
import pandas as pd

AQUI = Path(__file__).resolve().parent
COMISION = 0.005
MINUTOS = 240


def consulta(env, flux):
    pedido = urllib.request.Request(
        f"http://127.0.0.1:8086/api/v2/query?org={env['INFLUX_ORG']}", method="POST",
        data=json.dumps({"query": flux, "dialect": {"annotations": []}}).encode(),
        headers={"Authorization": f"Token {env['INFLUX_TOKEN']}", "Content-Type": "application/json",
                 "Accept": "application/csv"})
    tabla = pd.read_csv(io.StringIO(urllib.request.urlopen(pedido, timeout=180).read().decode()))
    tabla["_time"] = pd.to_datetime(tabla["_time"], format="ISO8601")
    return tabla


def tramos_por_minuto(cot):
    """Retornos logarítmicos del precio medio entre minutos consecutivos, en tramos sin cortes, y spread mediano."""
    tramos, spreads = {}, {}
    for simbolo, g in cot.groupby("simbolo"):
        g = g.sort_values("_time").set_index("_time")
        g = g[(g.bid > 0) & (g.ask >= g.bid)]
        medio = ((g.bid + g.ask) / 2).resample("1min").last()
        r = np.log(medio).diff()
        bloques = [b.dropna().to_numpy() for _, b in r.groupby(r.isna().cumsum()) if b.notna().sum() >= 5]
        tramos[simbolo] = bloques
        spreads[simbolo] = float(((g.ask - g.bid) / ((g.ask + g.bid) / 2)).median())
    return tramos, spreads


def bootstrap_estacionario(bloques, n, largo, ell, rng):
    """Trayectorias de retornos: bloques de largo geométrico (media ell) tomados de tramos reales sin cortes."""
    serie = np.concatenate(bloques)
    inicio_tramo = np.cumsum([0] + [len(b) for b in bloques[:-1]])
    fin_tramo = inicio_tramo + np.array([len(b) for b in bloques])
    tramo_de = np.repeat(np.arange(len(bloques)), [len(b) for b in bloques])
    salida = np.empty((n, largo))
    pos = rng.integers(0, len(serie), n)
    for t in range(largo):
        salida[:, t] = serie[pos]
        nuevo = rng.random(n) < 1 / ell
        siguiente = pos + 1
        # Al terminar un tramo real se vuelve al inicio del mismo tramo: nunca se empalma a través de un corte.
        fuera = siguiente >= fin_tramo[tramo_de[pos]]
        siguiente[fuera] = inicio_tramo[tramo_de[pos[fuera]]]
        pos = np.where(nuevo, rng.integers(0, len(serie), n), siguiente)
    return salida


def simular(medio, spread, regla):
    """Aplica una regla a trayectorias del precio medio (n × t). Devuelve resultado neto y comisiones en fracción."""
    n, t = medio.shape
    efectivo = np.ones(n)
    acciones = np.zeros(n)
    comisiones = np.zeros(n)
    operaciones = np.zeros(n)
    compra, venta = medio * (1 + spread / 2), medio * (1 - spread / 2)
    equilibrio = np.full(n, np.inf)
    piso = np.full(n, -np.inf)
    entrada = np.full(n, -1)
    salio = np.zeros(n, dtype=bool)
    for i in range(t):
        ultimo = i == t - 1
        tenencia = np.where(acciones > 0, i - entrada, -1)
        quiere = regla(i, tenencia, venta[:, i], equilibrio, piso, salio)
        vender = (acciones > 0) & (quiere == -1) | (acciones > 0) & ultimo
        comprar = (acciones == 0) & (quiere == 1) & (not ultimo)
        monto = acciones * venta[:, i]
        c = np.where(vender, monto * COMISION, 0)
        efectivo += np.where(vender, monto - c, 0)
        comisiones += c
        acciones = np.where(vender, 0, acciones)
        salio |= vender
        cant = efectivo / (compra[:, i] * (1 + COMISION))
        c = np.where(comprar, cant * compra[:, i] * COMISION, 0)
        efectivo -= np.where(comprar, cant * compra[:, i] + c, 0)
        comisiones += c
        acciones = np.where(comprar, cant, acciones)
        entrada = np.where(comprar, i, entrada)
        equilibrio = np.where(comprar, compra[:, i] * (1 + COMISION) / (1 - COMISION), equilibrio)
        piso = np.where(comprar, compra[:, i] * (1 - (1 + COMISION) / (1 - COMISION) + 1), piso)
        operaciones += vender | comprar
    return efectivo - 1, comisiones, operaciones


def reglas():
    """Cada regla devuelve +1 (comprar), −1 (vender) o 0. `tenencia` son los minutos desde la compra (−1 sin acciones)."""
    def ida_y_vuelta(h):
        # Mantiene h minutos, vende y vuelve a comprar al minuto siguiente. Con h = 1 alterna compra y venta.
        return lambda i, tenencia, venta, eq, piso, salio: np.where(tenencia >= h, -1, np.where(tenencia < 0, 1, 0))

    def mantener(i, tenencia, venta, eq, piso, salio):
        return np.where(tenencia < 0, 1 if i == 0 else 0, 0)

    def objetivo_y_piso(i, tenencia, venta, eq, piso, salio):
        salir = (tenencia >= 0) & ((venta >= eq) | (venta <= piso))
        return np.where(salir, -1, np.where((tenencia < 0) & ~salio, 1 if i == 0 else 0, 0))

    def efectivo(i, tenencia, venta, eq, piso, salio):
        return np.zeros_like(venta)

    cada_minuto = ida_y_vuelta(1)

    return {"Efectivo": efectivo, "Una operación por minuto": cada_minuto, "Ida y vuelta cada 15 min": ida_y_vuelta(15),
            "Ida y vuelta cada 60 min": ida_y_vuelta(60), "Mantener 4 h": mantener,
            "Mantener con objetivo y piso de ±1,4 %": objetivo_y_piso}


def main():
    opciones = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    opciones.add_argument("--trayectorias", type=int, default=20000)
    opciones.add_argument("--bloque", type=float, default=10, help="largo medio del bloque en minutos (10)")
    opciones.add_argument("--desde", default="2026-12-12T16:00:00Z")
    opciones.add_argument("--semilla", type=int, default=12)
    args = opciones.parse_args()

    env = dict(l.split("=", 1) for l in (AQUI / ".env").read_text().splitlines() if "=" in l and not l.startswith("#"))
    universo = json.loads((AQUI.parent / "universo.json").read_text())
    acciones = sorted({i["symbol"] for i in universo["instrumentos"] if i["market"] == "BCBA"})
    filtro = " or ".join(f'r.simbolo == "{s}"' for s in acciones)
    cot = consulta(env, f'''from(bucket: "{env.get('INFLUX_BUCKET', 'hackaiol')}") |> range(start: {args.desde})
  |> filter(fn: (r) => r._measurement == "cotizacion" and r.mercado == "BCBA" and ({filtro}))
  |> filter(fn: (r) => r._field == "bid" or r._field == "ask")
  |> pivot(rowKey: ["_time"], columnKey: ["_field"], valueColumn: "_value")
  |> keep(columns: ["_time", "simbolo", "bid", "ask"])''')
    tramos, spreads = tramos_por_minuto(cot)
    rng = np.random.default_rng(args.semilla)

    casos = {"Acción típica (26 de BCBA)": [b for s in tramos for b in tramos[s]], "PAMP": tramos["PAMP"]}
    resultados = []
    for caso, bloques in casos.items():
        r = np.concatenate(bloques)
        sigma, spread = r.std(), (np.median(list(spreads.values())) if caso.startswith("Acción") else spreads["PAMP"])
        print(f"\n== {caso}: {len(r)} retornos de 1 min en {len(bloques)} tramos · desvío {sigma * 1e4:.1f} pb/min · "
              f"curtosis {pd.Series(r).kurt():.1f} · spread {spread * 1e4:.1f} pb")
        modelos = {
            "bootstrap": bootstrap_estacionario(bloques, args.trayectorias, MINUTOS, args.bloque, rng),
            "gaussiano": rng.normal(0, sigma, (args.trayectorias, MINUTOS)),
        }
        for modelo, retornos in modelos.items():
            retornos = retornos - retornos.mean()  # Sin tendencia: se mide solo el costo de la regla.
            medio = np.exp(np.cumsum(np.hstack([np.zeros((args.trayectorias, 1)), retornos]), axis=1))
            for nombre, regla in reglas().items():
                neto, com, ops = simular(medio, spread, regla)
                fila = {"caso": caso, "modelo": modelo, "estrategia": nombre, "operaciones": ops.mean(),
                        "neto_medio_pct": neto.mean() * 100, "p5_pct": np.percentile(neto, 5) * 100,
                        "p50_pct": np.percentile(neto, 50) * 100, "p95_pct": np.percentile(neto, 95) * 100,
                        "prob_ganar_pct": (neto > 0).mean() * 100, "cobrado_iol_pct": com.mean() * 100,
                        "antes_de_comisiones_pct": (neto + com).mean() * 100}
                resultados.append(fila)
    tabla = pd.DataFrame(resultados)
    pd.set_option("display.width", 250)
    print(tabla.round(2).to_string(index=False))
    tabla.round(4).to_csv(AQUI.parent / "datos" / "montecarlo_estrategias.csv", index=False)


if __name__ == "__main__":
    main()
