"""Corre cada consulta Flux de los tableros contra InfluxDB. Uso: python probar_consultas.py grafana/dashboards [MERCADO:SIMBOLO]"""
import csv
import io
import json
import sys
import urllib.request
from pathlib import Path

base = Path(sys.argv[1])
entorno = dict(l.split("=", 1) for l in (base.parent.parent / ".env").read_text().splitlines() if "=" in l and not l.startswith("#"))
token, org = entorno["INFLUX_TOKEN"], entorno["INFLUX_ORG"]
reemplazos = {
    "${instrumento}": sys.argv[2] if len(sys.argv) > 2 else "BCBA:GGAL",
    "${mercado:json}": '["BCBA","NASDAQ","NYSE","AMEX"]',
    "${intervalo}": "1m",
    "v.timeRangeStart": "-3h",
    "v.timeRangeStop": "now()",
    "v.windowPeriod": "1m",
}


def correr(consulta):
    for k, v in reemplazos.items():
        consulta = consulta.replace(k, v)
    pedido = urllib.request.Request(
        f"http://127.0.0.1:8086/api/v2/query?org={org}", method="POST",
        data=json.dumps({"query": consulta, "dialect": {"annotations": []}}).encode(),
        headers={"Authorization": f"Token {token}", "Content-Type": "application/json", "Accept": "application/csv"})
    try:
        texto = urllib.request.urlopen(pedido, timeout=30).read().decode()
    except urllib.error.HTTPError as e:
        return None, e.read().decode()[:300]
    filas = [f for f in csv.reader(io.StringIO(texto)) if f and any(f)]
    return filas, None


for archivo in sorted(base.glob("*.json")):
    tablero = json.loads(archivo.read_text())
    print(f"== {archivo.name}")
    for variable in tablero["templating"]["list"]:
        if variable.get("type") == "query":
            filas, error = correr(variable["query"])
            print(f"  var {variable['name']}: {'ERROR ' + error if error else str(len(filas) - 1) + ' valores'}")
    for panel in tablero["panels"]:
        for t in panel["targets"]:
            filas, error = correr(t["query"])
            if error:
                print(f"  ✗ {panel['title']} [{t['refId']}]: {error}")
            else:
                encabezado = [c for c in filas[0] if c not in ("", "result", "table")] if filas else []
                muestra = filas[1][3:] if len(filas) > 1 else []
                print(f"  ✓ {panel['title']} [{t['refId']}]: {len(filas) - 1} filas · {encabezado[:9]} · {muestra[:8]}")
