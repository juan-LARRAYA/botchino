"""Prueba con los datos guardados en InfluxDB las hipótesis de mercado que no necesitan operar.

Usa las acciones de BCBA del universo (en pesos) y repite cada prueba para un instrumento elegido. Todas las
medidas se hacen sobre el precio medio entre puntas, muestreado al último valor de cada minuto; los retornos
solo se calculan entre minutos consecutivos, para que los cortes del gateway no se cuenten como movimientos.

    ~/envs/ciencia/bin/python -B probar_hipotesis.py --simbolo PAMP --desde 2026-12-12T16:00:00Z
"""

import argparse
import io
import json
import urllib.request
from pathlib import Path

import numpy as np
import pandas as pd
from scipy import stats

AQUI = Path(__file__).resolve().parent
COMISION = 0.005


def consulta(env, flux):
    pedido = urllib.request.Request(
        f"http://127.0.0.1:8086/api/v2/query?org={env['INFLUX_ORG']}", method="POST",
        data=json.dumps({"query": flux, "dialect": {"annotations": []}}).encode(),
        headers={"Authorization": f"Token {env['INFLUX_TOKEN']}", "Content-Type": "application/json",
                 "Accept": "application/csv"})
    texto = urllib.request.urlopen(pedido, timeout=180).read().decode()
    return pd.read_csv(io.StringIO(texto)) if texto.strip() else pd.DataFrame()


def por_minuto(serie):
    """Último valor de cada minuto, con los minutos sin dato como faltantes."""
    return serie.resample("1min").last()


def retorno(medio, minutos):
    """Retorno logarítmico hacia adelante a k minutos; faltante si el minuto final no tiene dato."""
    return np.log(medio.shift(-minutos) / medio)


def correlacion(x, y):
    ok = x.notna() & y.notna()
    if ok.sum() < 10:
        return {"n": int(ok.sum())}
    rho, p = stats.spearmanr(x[ok], y[ok])
    signo = (np.sign(x[ok]) == np.sign(y[ok]))[(x[ok] != 0) & (y[ok] != 0)]
    return {"n": int(ok.sum()), "spearman": round(rho, 3), "p": round(p, 4), "acierto_signo": round(signo.mean(), 3)}


def main():
    opciones = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    opciones.add_argument("--simbolo", default="PAMP")
    opciones.add_argument("--desde", default="2026-12-12T16:00:00Z")
    args = opciones.parse_args()

    env = dict(l.split("=", 1) for l in (AQUI / ".env").read_text().splitlines() if "=" in l and not l.startswith("#"))
    bucket = env.get("INFLUX_BUCKET", "hackaiol")
    universo = json.loads((AQUI.parent / "universo.json").read_text())
    acciones = sorted({i["symbol"] for i in universo["instrumentos"] if i["market"] == "BCBA"})
    filtro = " or ".join(f'r.simbolo == "{s}"' for s in acciones)

    cot = consulta(env, f'''from(bucket: "{bucket}") |> range(start: {args.desde})
  |> filter(fn: (r) => r._measurement == "cotizacion" and r.mercado == "BCBA" and ({filtro}))
  |> filter(fn: (r) => r._field == "bid" or r._field == "ask" or r._field == "desequilibrio_libro")
  |> pivot(rowKey: ["_time"], columnKey: ["_field"], valueColumn: "_value")
  |> keep(columns: ["_time", "simbolo", "bid", "ask", "desequilibrio_libro"])''')
    ops = consulta(env, f'''from(bucket: "{bucket}") |> range(start: {args.desde})
  |> filter(fn: (r) => r._measurement == "operacion" and r.mercado == "BCBA" and ({filtro}))
  |> filter(fn: (r) => r._field == "volumen_compra" or r._field == "volumen_venta")
  |> pivot(rowKey: ["_time"], columnKey: ["_field"], valueColumn: "_value")
  |> keep(columns: ["_time", "simbolo", "volumen_compra", "volumen_venta"])''')
    for tabla in (cot, ops):
        tabla["_time"] = pd.to_datetime(tabla["_time"], format="ISO8601")

    filas = []
    for simbolo, g in cot.groupby("simbolo"):
        g = g.sort_values("_time").set_index("_time")
        puntas = g[(g.bid > 0) & (g.ask >= g.bid)]
        m = pd.DataFrame({"medio": por_minuto((puntas.bid + puntas.ask) / 2), "bid": por_minuto(puntas.bid),
                          "ask": por_minuto(puntas.ask), "libro": por_minuto(g.desequilibrio_libro.dropna())})
        o = ops[ops.simbolo == simbolo].set_index("_time").sort_index()
        compra, venta = o.volumen_compra.resample("1min").sum(), o.volumen_venta.resample("1min").sum()
        c5, v5 = compra.rolling(5).sum(), venta.rolling(5).sum()
        m["flujo5"] = ((c5 - v5) / (c5 + v5)).reindex(m.index)
        m["r1_atras"] = np.log(m.medio / m.medio.shift(1))
        m["r5_atras"] = np.log(m.medio / m.medio.shift(5))
        m["r1"], m["r5"], m["r15"] = retorno(m.medio, 1), retorno(m.medio, 5), retorno(m.medio, 15)
        media, desvio = m.medio.rolling(30, min_periods=20).mean(), m.medio.rolling(30, min_periods=20).std()
        m["z30"] = (m.medio - media) / desvio
        # Compra a la punta vendedora en t: ¿la punta compradora llega al equilibrio (o cae lo mismo) en k minutos?
        objetivo = m.ask * (1 + COMISION) / (1 - COMISION)
        perdida = m.ask * (1 - (objetivo / m.ask - 1))
        for k in (15, 30):
            maximo = m.bid[::-1].rolling(k, min_periods=int(k * 0.8)).max()[::-1].shift(-1)
            minimo = m.bid[::-1].rolling(k, min_periods=int(k * 0.8)).min()[::-1].shift(-1)
            m[f"gana{k}"] = np.where(maximo.notna(), (maximo >= objetivo).astype(float), np.nan)
            m[f"pierde{k}"] = np.where(minimo.notna(), (minimo <= perdida).astype(float), np.nan)
        m["simbolo"] = simbolo
        filas.append(m)
    datos = pd.concat(filas)
    elegido = datos[datos.simbolo == args.simbolo]

    def bloque(nombre, d):
        r1 = d.r1_atras
        print(f"\n== {nombre}: {d.simbolo.nunique()} instrumentos, {d.medio.notna().sum()} minutos con precio")
        print("H1 autocorrelación del precio medio (retorno pasado → siguiente):")
        print("   1 min:", correlacion(r1, d.r1), " · 5 min:", correlacion(d.r5_atras, d.r5))
        print("H2 desequilibrio del libro → retorno siguiente:  1 min:", correlacion(d.libro, d.r1),
              " · 5 min:", correlacion(d.libro, d.r5))
        print("H3 flujo comprador de 5 min (regla del tick) → retorno 5 min siguiente:", correlacion(d.flujo5, d.r5))
        for lado, filtro_z in (("z > 2", d.z30 > 2), ("z < −2", d.z30 < -2)):
            r = d.r15[filtro_z].dropna()
            if len(r):
                print(f"H4 {lado}: n={len(r)}, retorno medio a 15 min {r.mean() * 1e4:+.1f} pb, "
                      f"revierte en {(np.sign(r) == (-1 if lado == 'z > 2' else 1)).mean():.0%} de los casos")
            else:
                print(f"H4 {lado}: sin casos")
        for k in (15, 30):
            g, p = d[f"gana{k}"].dropna(), d[f"pierde{k}"].dropna()
            print(f"H5 comprar a la punta vendedora: en {k} min la compradora llega al equilibrio (+1,4 %) en "
                  f"{g.mean():.1%} de {len(g)} minutos; cae lo mismo en {p.mean():.1%}")
        r = d.r1.dropna()
        print(f"   desvío del precio medio por minuto: {r.std() * 1e4:.1f} pb (n={len(r)})")

    bloque("Acciones BCBA en pesos", datos)
    bloque(args.simbolo, elegido)


if __name__ == "__main__":
    main()
