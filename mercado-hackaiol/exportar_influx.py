"""Exporta cotizaciones originales y velas consolidadas a line protocol."""

import argparse
import json
from math import isfinite
from numbers import Integral

import pandas as pd

from dashboard import BASE, INTERVALOS, consolidar_barras, escribir_atomico, leer_capturas


def escapar(valor):
    return str(valor).replace("\\", "\\\\").replace(" ", "\\ ").replace(",", "\\,").replace("=", "\\=")


def punto(tabla, etiquetas, medidas, fecha):
    prefijo = ",".join([tabla, *(f"{clave}={escapar(valor)}" for clave, valor in etiquetas.items() if valor)])
    campos = []
    for clave, valor in medidas.items():
        if valor is None or not isfinite(valor):
            continue
        campos.append(f"{clave}={int(valor)}i" if isinstance(valor, Integral) else f"{clave}={float(valor)!r}")
    if not campos:
        return None
    return f"{prefijo} {','.join(campos)} {pd.Timestamp(fecha).value}"


def cotizaciones(capturas, sesion):
    unicas = {}
    for captura in capturas:
        quote = (captura.get("quote") or {}).get("trade")
        if quote and captura.get("capturedAt"):
            hora = pd.Timestamp(captura["capturedAt"]).isoformat()
            unicas[captura["market"], captura["symbol"], hora] = quote
    for (mercado, simbolo, capturado_en), quote in sorted(unicas.items()):
        precio = quote.get("lot_price") or {}
        yield punto("hackaiol_cotizaciones", {
            "sesion": sesion, "mercado": mercado, "simbolo": simbolo, "moneda": precio.get("currency"),
        }, {
            "precio": precio.get("value"),
            "variacion_pct": quote.get("variation"),
            "unidades_rueda": quote.get("total_nominal_volume"),
            "monto_rueda": (quote.get("cash_volume") or {}).get("value"),
            "hora_fuente_ns": pd.Timestamp(quote["timestamp"]).value if quote.get("timestamp") else None,
        }, capturado_en)


def velas(movimientos, moneda, intervalos, sesion, revision):
    for (mercado, simbolo), marco in movimientos.groupby(["mercado", "simbolo"], sort=True):
        ticks = marco.sort_values("fecha_hora", kind="stable").set_index("fecha_hora")
        for intervalo in intervalos:
            barras = consolidar_barras(ticks, intervalo)
            campos = {"open": "apertura", "high": "maximo", "low": "minimo", "close": "cierre"}
            for hora, fila in barras.iterrows():
                medidas = {campo: float(fila[origen]) for origen, campo in campos.items()}
                medidas["volumen"] = fila["volumen"]
                yield punto("hackaiol_velas", {
                    "sesion": sesion, "mercado": mercado, "simbolo": simbolo, "moneda": moneda.get((mercado, simbolo)),
                    "intervalo_s": intervalo, "revision": revision,
                }, medidas, hora)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--intervalos", type=int, choices=INTERVALOS, nargs="+", default=[5, 10, 60])
    args = parser.parse_args()
    directorio = BASE / "datos"
    metricas = json.loads((directorio / "acciones.json").read_text(encoding="utf-8"))
    sesion = json.loads((BASE / "universo.json").read_text(encoding="utf-8"))["fecha"]
    moneda = {(m["mercado"], m["simbolo"]): m["moneda"] for m in metricas["datos"]}
    movimientos = pd.read_csv(directorio / "movimientos.csv")
    movimientos["fecha_hora"] = pd.to_datetime(movimientos["fecha_hora"], utc=True)
    capturas = leer_capturas()
    revision = metricas["capturado_en"]
    lineas = [*cotizaciones(capturas, sesion), *velas(movimientos, moneda, sorted(set(args.intervalos)), sesion, revision)]
    archivo = directorio / "influx.lp"
    escribir_atomico(archivo, "".join(f"{linea}\n" for linea in lineas if linea))
    print(f"{sum(linea is not None for linea in lineas)} puntos escritos en {archivo.name}.")


if __name__ == "__main__":
    main()
