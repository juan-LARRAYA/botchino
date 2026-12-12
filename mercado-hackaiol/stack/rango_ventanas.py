"""Regla de rango por ventanas: compra en el piso del rango reciente y vende en el techo, con filtro de tendencia.

Para cada instrumento de BCBA (acciones y CEDEAR en pesos y en dólares) calcula, con el precio medio por minuto:

* piso y techo del rango de las últimas W minutos (canal de Donchian) y su ancho contra el costo de operar;
* tendencia: pendiente del precio medio en la ventana, en pb por minuto;
* prueba de la regla con lo que ya pasó en la sesión: una orden límite de compra en el piso se ejecuta cuando la
  punta vendedora baja hasta él (al precio de esa punta, como mostraron las órdenes de la cuenta); una orden límite
  de venta en el techo, o en el equilibrio más un margen si es mayor, se ejecuta cuando la compradora sube hasta
  ella. Comisión de 0,5 % por lado. Al final, lo que quede se vende a la punta compradora.

    ~/envs/ciencia/bin/python -B rango_ventanas.py --ventana 60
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
MARGEN = 0.002  # La venta nunca se fija por debajo del equilibrio más este margen.


def consulta(env, flux):
    pedido = urllib.request.Request(
        f"http://127.0.0.1:8086/api/v2/query?org={env['INFLUX_ORG']}", method="POST",
        data=json.dumps({"query": flux, "dialect": {"annotations": []}}).encode(),
        headers={"Authorization": f"Token {env['INFLUX_TOKEN']}", "Content-Type": "application/json",
                 "Accept": "application/csv"})
    tabla = pd.read_csv(io.StringIO(urllib.request.urlopen(pedido, timeout=180).read().decode()))
    tabla["_time"] = pd.to_datetime(tabla["_time"], format="ISO8601")
    return tabla


def pendiente(serie):
    """Pendiente de una recta ajustada al logaritmo del precio, en pb por minuto."""
    y = np.log(serie.dropna().to_numpy())
    if len(y) < 5:
        return np.nan
    return np.polyfit(np.arange(len(y)), y, 1)[0] * 1e4


def probar(m, ventana, filtro_tendencia):
    """Recorre la sesión minuto a minuto. Devuelve resultado neto en fracción del capital y operaciones."""
    efectivo, acciones, compra_a, operaciones = 1.0, 0.0, None, 0
    for i in range(ventana, len(m)):
        previo = m.iloc[i - ventana:i]
        fila = m.iloc[i]
        if previo.medio.notna().sum() < ventana * 0.6 or pd.isna(fila.bid):
            continue
        piso, techo = previo.medio.min(), previo.medio.max()
        if acciones == 0:
            tendencia_ok = not filtro_tendencia or pendiente(previo.medio) >= 0
            if tendencia_ok and fila.ask <= piso:
                acciones = efectivo / (fila.ask * (1 + COMISION))
                efectivo, compra_a, operaciones = 0.0, fila.ask, operaciones + 1
        else:
            objetivo = max(techo, compra_a * (1 + COMISION) / (1 - COMISION) * (1 + MARGEN))
            if fila.bid >= objetivo:
                efectivo, acciones, operaciones = acciones * fila.bid * (1 - COMISION), 0.0, operaciones + 1
    if acciones:
        ultimo = m.bid.dropna().iloc[-1]
        efectivo, operaciones = acciones * ultimo * (1 - COMISION), operaciones + 1
    return efectivo - 1, operaciones


def main():
    opciones = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    opciones.add_argument("--ventana", type=int, default=60, help="minutos del rango (60)")
    opciones.add_argument("--desde", default="2026-12-12T16:00:00Z")
    args = opciones.parse_args()
    env = dict(l.split("=", 1) for l in (AQUI / ".env").read_text().splitlines() if "=" in l and not l.startswith("#"))
    cot = consulta(env, f'''from(bucket: "{env.get('INFLUX_BUCKET', 'hackaiol')}") |> range(start: {args.desde})
  |> filter(fn: (r) => r._measurement == "cotizacion" and r.mercado == "BCBA")
  |> filter(fn: (r) => r._field == "bid" or r._field == "ask" or r._field == "bid_cantidad" or r._field == "ask_cantidad")
  |> pivot(rowKey: ["_time"], columnKey: ["_field"], valueColumn: "_value")
  |> keep(columns: ["_time", "simbolo", "moneda", "bid", "ask", "bid_cantidad", "ask_cantidad"])''')
    filas = []
    for simbolo, g in cot.groupby("simbolo"):
        g = g.sort_values("_time").set_index("_time")
        g = g[(g.bid > 0) & (g.ask >= g.bid)]
        if len(g) < 60 or simbolo == "GFGC5000DI":
            continue
        m = pd.DataFrame({"bid": g.bid.resample("1min").last(), "ask": g.ask.resample("1min").last()})
        m["medio"] = (m.bid + m.ask) / 2
        reciente = m.medio.iloc[-args.ventana:]
        piso, techo, actual = reciente.min(), reciente.max(), m.medio.dropna().iloc[-1]
        u = g.iloc[-1]
        spread = (u.ask - u.bid) / ((u.ask + u.bid) / 2)
        neto, ops = probar(m, args.ventana, True)
        neto_sin, ops_sin = probar(m, args.ventana, False)
        filas.append({
            "simbolo": simbolo, "moneda": g.moneda.iloc[-1] if "moneda" in g else "", "bid": u.bid, "ask": u.ask,
            "piso": round(piso, 4), "techo": round(techo, 4), "ancho_pct": (techo / piso - 1) * 100,
            "ancho_menos_costo_pct": (techo / piso - 1 - 2 * COMISION) * 100,
            "posicion_en_rango_pct": (actual - piso) / (techo - piso) * 100 if techo > piso else np.nan,
            "tendencia_pb_min": pendiente(reciente), "spread_pb": spread * 1e4,
            "mejor_punta_compra_monto": u.bid * u.bid_cantidad, "mejor_punta_venta_monto": u.ask * u.ask_cantidad,
            "sesion_neto_pct": neto * 100, "sesion_ops": ops, "sin_filtro_neto_pct": neto_sin * 100, "sin_filtro_ops": ops_sin,
        })
    t = pd.DataFrame(filas).sort_values("ancho_menos_costo_pct", ascending=False)
    pd.set_option("display.width", 260)
    print(f"Ventana de {args.ventana} min · última cotización {cot._time.max().tz_convert('America/Argentina/Buenos_Aires'):%H:%M:%S}")
    print(t.round(2).to_string(index=False))
    activos = t[t.sesion_ops > 0]
    print(f"\nSesión con filtro de tendencia: {len(activos)} instrumentos operaron, {int(t.sesion_ops.sum())} operaciones, "
          f"neto medio {activos.sesion_neto_pct.mean():+.2f} %, positivos {int((activos.sesion_neto_pct > 0).sum())}")
    activos = t[t.sin_filtro_ops > 0]
    print(f"Sesión sin filtro: {len(activos)} instrumentos operaron, {int(t.sin_filtro_ops.sum())} operaciones, "
          f"neto medio {activos.sin_filtro_neto_pct.mean():+.2f} %, positivos {int((activos.sin_filtro_neto_pct > 0).sum())}")
    t.round(4).to_csv(AQUI.parent / "datos" / f"rango_ventanas_{args.ventana}.csv", index=False)


if __name__ == "__main__":
    main()
