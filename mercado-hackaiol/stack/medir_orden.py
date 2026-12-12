"""Mide una ejecución propia con los datos guardados: puntas del momento, cinta e impacto en el precio medio.

Recibe la hora, la cantidad y el precio de la ejecución (de get_order_status o get_activities del MCP) y responde:
contra qué punta se ejecutó, si la operación aparece en la cinta del intradiario con su lado según la regla del
tick, y cómo se movió el precio medio antes y después.

    ~/envs/ciencia/bin/python -B medir_orden.py --simbolo PAMP --hora 2026-12-12T15:30:05-03:00 --cantidad 11 --precio 4442.49
"""

import argparse
import io
import json
import urllib.request
from datetime import datetime, timedelta
from pathlib import Path

import pandas as pd

AQUI = Path(__file__).resolve().parent


def consulta(env, flux):
    pedido = urllib.request.Request(
        f"http://127.0.0.1:8086/api/v2/query?org={env['INFLUX_ORG']}", method="POST",
        data=json.dumps({"query": flux, "dialect": {"annotations": []}}).encode(),
        headers={"Authorization": f"Token {env['INFLUX_TOKEN']}", "Content-Type": "application/json",
                 "Accept": "application/csv"})
    texto = urllib.request.urlopen(pedido, timeout=60).read().decode()
    tabla = pd.read_csv(io.StringIO(texto)) if texto.strip() else pd.DataFrame()
    if "_time" in tabla:
        tabla["_time"] = pd.to_datetime(tabla["_time"], format="ISO8601")
    return tabla


def main():
    opciones = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    opciones.add_argument("--simbolo", required=True)
    opciones.add_argument("--mercado", default="BCBA")
    opciones.add_argument("--hora", required=True, help="hora de la ejecución con zona, ISO 8601")
    opciones.add_argument("--cantidad", type=float, required=True)
    opciones.add_argument("--precio", type=float, required=True)
    args = opciones.parse_args()

    env = dict(l.split("=", 1) for l in (AQUI / ".env").read_text().splitlines() if "=" in l and not l.startswith("#"))
    bucket = env.get("INFLUX_BUCKET", "hackaiol")
    hora = pd.Timestamp(datetime.fromisoformat(args.hora)).tz_convert("UTC")
    desde, hasta = (hora - timedelta(minutes=5)).isoformat(), (hora + timedelta(minutes=5)).isoformat()
    serie = f'r.mercado == "{args.mercado}" and r.simbolo == "{args.simbolo}"'

    cot = consulta(env, f'''from(bucket: "{bucket}") |> range(start: {desde}, stop: {hasta})
  |> filter(fn: (r) => r._measurement == "cotizacion" and {serie} and (r._field == "bid" or r._field == "ask" or r._field == "bid_cantidad" or r._field == "ask_cantidad"))
  |> pivot(rowKey: ["_time"], columnKey: ["_field"], valueColumn: "_value")
  |> keep(columns: ["_time", "bid", "ask", "bid_cantidad", "ask_cantidad"])''')
    cinta = consulta(env, f'''from(bucket: "{bucket}") |> range(start: {desde}, stop: {hasta})
  |> filter(fn: (r) => r._measurement == "operacion" and {serie} and (r._field == "precio" or r._field == "volumen" or r._field == "lado"))
  |> pivot(rowKey: ["_time"], columnKey: ["_field"], valueColumn: "_value")
  |> keep(columns: ["_time", "precio", "volumen", "lado"])''')

    local = lambda t: t.tz_convert("America/Argentina/Buenos_Aires").strftime("%H:%M:%S")
    print(f"Ejecución propia: {args.cantidad:g} {args.simbolo} a {args.precio} a las {local(hora)}")
    if not cot.empty:
        cot = cot.sort_values("_time")
        cot["medio"] = (cot.bid + cot.ask) / 2
        antes = cot[cot._time <= hora].tail(1)
        if len(antes):
            a = antes.iloc[0]
            punta = ("vendedora" if abs(args.precio - a.ask) < 0.005 else "compradora" if abs(args.precio - a.bid) < 0.005
                     else "entre puntas" if a.bid < args.precio < a.ask else "fuera de las puntas")
            print(f"Puntas a las {local(a._time)}: compra {a.bid} ({a.bid_cantidad:g}) · venta {a.ask} ({a.ask_cantidad:g}) "
                  f"→ ejecutada en la punta {punta}; {(args.precio / a.medio - 1) * 1e4:+.1f} pb contra el precio medio")
        for segundos in (-60, -30, 30, 60, 180):
            momento = hora + timedelta(seconds=segundos)
            fila = cot[cot._time <= momento].tail(1) if segundos < 0 else cot[cot._time >= momento].head(1)
            if len(fila) and len(antes):
                print(f"   precio medio a {segundos:+d} s: {fila.iloc[0].medio:.2f} "
                      f"({(fila.iloc[0].medio / antes.iloc[0].medio - 1) * 1e4:+.1f} pb contra el previo a la ejecución)")
    if cinta.empty:
        print("La cinta guardada no tiene operaciones en esos 10 minutos.")
        return
    cinta = cinta.sort_values("_time")
    cerca = cinta[(cinta._time >= hora - timedelta(seconds=90)) & (cinta._time <= hora + timedelta(seconds=90))]
    propias = cerca[(cerca.volumen.round(6) == args.cantidad) & ((cerca.precio - args.precio).abs() < 0.005)]
    print(f"Cinta ±90 s: {len(cerca)} operaciones; coinciden en cantidad y precio: {len(propias)}")
    for _, f in cerca.iterrows():
        marca = "  ← propia" if f._time in set(propias._time) else ""
        lado = {1: "compradora", -1: "vendedora"}.get(int(f.lado) if pd.notna(f.lado) else 0, "sin lado")
        print(f"   {local(f._time)} {f.volumen:>8g} a {f.precio:<10} {lado}{marca}")


if __name__ == "__main__":
    main()
