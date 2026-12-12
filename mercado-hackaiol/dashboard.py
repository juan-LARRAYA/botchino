"""Reúne las consultas del MCP y publica el tablero y los CSV para pandas."""

import json
import math
from contextlib import contextmanager
from fcntl import LOCK_EX, flock
from collections import Counter
from pathlib import Path
from tempfile import NamedTemporaryFile
from html import escape

import pandas as pd
from plotly.offline import get_plotlyjs


BASE = Path(__file__).resolve().parent
INTERVALOS = (5, 10, 15, 60, 300)
ZONA = "America/Argentina/Buenos_Aires"
COLUMNAS = ["fecha_hora", "mercado", "simbolo", "precio", "volumen_fuente", "volumen", "tipo_volumen"]


def escribir_atomico(archivo, contenido):
    temporal = None
    try:
        with NamedTemporaryFile(mode="w", encoding="utf-8", dir=archivo.parent, delete=False) as salida:
            temporal = Path(salida.name)
            salida.write(contenido)
        temporal.replace(archivo)
    finally:
        if temporal and temporal.exists():
            temporal.unlink()


def leer_capturas():
    capturas = []
    for archivo in sorted((BASE / "registros").glob("*.jsonl")):
        with archivo.open(encoding="utf-8") as entrada:
            for numero, linea in enumerate(entrada, start=1):
                if not linea.strip():
                    continue
                try:
                    capturas.append(json.loads(linea))
                except json.JSONDecodeError as error:
                    print(f"{archivo.name}:{numero}: se omitió una línea incompleta ({error.msg})")
    return capturas


def extraer_puntos(captura, fecha):
    trade = (captura.get("quote") or {}).get("trade") or {}
    tiempo_quote = int(pd.Timestamp(trade["timestamp"]).timestamp()) if trade.get("timestamp") else None
    ancla_quote = trade.get("total_nominal_volume")
    for sesion in (captura.get("intraday") or {}).get("sessions", []):
        if sesion["date"] != fecha:
            continue
        puntos = sorted(
            ((int(p["time"]), float(p["price"]), int(p["volume"])) for p in sesion["trades"]),
            key=lambda punto: punto[0],
        )
        if not puntos:
            continue
        ancla = ancla_quote if tiempo_quote == puntos[-1][0] else None
        if len(puntos) > 2:
            ultimo, anterior = puntos[-1], puntos[-2]
            # La fila de cierre trae el acumulado de la rueda; su precio no siempre repite el anterior.
            if ultimo[2] == sum(p[2] for p in puntos[:-1]) or (
                ultimo[0] > anterior[0] and ultimo[1] == anterior[1]
                and tiempo_quote is not None and ultimo[0] > tiempo_quote and ultimo[2] == ancla_quote
            ):
                ancla = puntos.pop()[2]
        yield puntos, ancla


def consolidar(capturas, mercado, simbolo, fecha, inicio, fin):
    unicos = Counter()
    codificacion = None
    longitud_modo = 0
    for captura in capturas:
        for puntos, ancla in extraer_puntos(captura, fecha):
            # La unión retiene la mayor multiplicidad observada y evita sumar dos descargas de la rueda.
            unicos |= Counter(puntos)
            vol = [p[2] for p in puntos]
            if ancla is None or len(vol) < 2 or len(vol) <= longitud_modo:
                continue
            if sum(vol) == ancla and (len(set(vol)) > 1 or ancla == 0):
                codificacion = "incremental"
                longitud_modo = len(vol)
            elif len(vol) > 2 and vol[-1] == ancla and all(a <= b for a, b in zip(vol, vol[1:])):
                codificacion = "acumulado"
                longitud_modo = len(vol)

    filas = sorted(unicos.elements(), key=lambda punto: punto[0])
    marco = pd.DataFrame(filas, columns=["epoch", "precio", "volumen_fuente"])
    marco["fecha_hora"] = pd.to_datetime(marco.pop("epoch"), unit="s", utc=True).dt.tz_convert(ZONA)
    marco["mercado"] = mercado
    marco["simbolo"] = simbolo
    marco["tipo_volumen"] = codificacion or "indeterminado"
    if codificacion == "incremental":
        marco["volumen"] = marco["volumen_fuente"]
    elif codificacion == "acumulado":
        # El primer acumulado incluye cualquier operación anterior a la primera observación.
        marco["volumen"] = marco["volumen_fuente"].diff().where(lambda diferencia: diferencia >= 0)
    else:
        marco["volumen"] = math.nan
    return marco.loc[marco["fecha_hora"].between(inicio, fin), COLUMNAS]


def numero(valor):
    return float(valor) if valor is not None and math.isfinite(valor) else None


def cambio(precio, base):
    return (precio / base - 1) * 100 if precio is not None and base else None


def consolidar_barras(ticks, segundos):
    regla = f"{segundos}s"
    precios = ticks["precio"].resample(regla).ohlc().dropna()
    precios["volumen"] = ticks["volumen"].resample(regla).sum(min_count=1)
    return precios


def codificar_barras(velas):
    return {columna: [numero(v) for v in velas[columna]] for columna in velas.columns} | {
        "time": velas.index.tz_localize(None).strftime("%Y-%m-%d %H:%M:%S").tolist(),
    }


def resumir(mercado, simbolo, marco, capturas):
    validas = [r for r in capturas if (r.get("quote") or {}).get("trade")]
    captura = max(validas, key=lambda r: r["capturedAt"], default={})
    cotizacion = captura.get("quote") or {}
    trade = cotizacion.get("trade") or {}
    ultimo = trade.get("lot_price", {}).get("value")
    bids = cotizacion.get("bids") or []
    asks = cotizacion.get("asks") or []
    bid = bids[0]["price"] if bids else None
    ask = asks[0]["price"] if asks else None
    spread = (ask - bid) / ((ask + bid) / 2) * 10_000 if bid and ask and 0 < bid <= ask else None
    ticks = marco.set_index("fecha_hora")
    serie = ticks["precio"]
    if len(serie):
        referencia = serie.iloc[-1]
        momento = serie.index[-1]
        retornos = serie.resample("60s").last().pct_change(fill_method=None).dropna()
        drawdown = ((serie / serie.cummax() - 1).min()) * 100
        cantidades = ticks["volumen"].dropna()
        notional = (serie * ticks["volumen"]).sum(min_count=1)
        vwap = notional / cantidades.sum() if cantidades.sum() > 0 else None
    else:
        referencia, momento, drawdown, vwap = None, None, None, None
        retornos = pd.Series(dtype=float)

    def momentum(minutos):
        if momento is None:
            return None
        limite = momento - pd.Timedelta(minutes=minutos)
        previos = serie.loc[limite - pd.Timedelta(minutes=1):limite]
        return cambio(referencia, previos.iloc[-1]) if len(previos) else None

    resumen = {
        "id": f"{mercado}:{simbolo}",
        "mercado": mercado,
        "simbolo": simbolo,
        "precio": ultimo,
        "moneda": trade.get("lot_price", {}).get("currency"),
        "variacion": trade.get("variation"),
        "retorno5": momentum(5),
        "retorno15": momentum(15),
        "volatilidad": numero(retornos.std() * 100) if len(retornos) >= 3 else None,
        "drawdown": numero(drawdown),
        "spread": spread,
        "vwap": numero(vwap),
        "efectivo": trade.get("cash_volume", {}).get("value"),
        "volumen_rueda": trade.get("total_nominal_volume"),
        "apertura": trade.get("opening_lot_price", {}).get("value"),
        "maximo": trade.get("maximum", {}).get("value"),
        "minimo": trade.get("minimum", {}).get("value"),
        "observaciones": len(serie),
        "primero": serie.index[0].isoformat() if len(serie) else None,
        "ultimo": momento.isoformat() if momento is not None else None,
        "hora_cotizacion": trade.get("timestamp"),
        "hora_captura": captura.get("capturedAt"),
    }
    barras = {segundos: consolidar_barras(ticks, segundos) for segundos in INTERVALOS}
    detalle = resumen | {"velas": {k: codificar_barras(v) for k, v in barras.items()}, "bids": bids, "asks": asks}
    return resumen, detalle, barras[60]


def volumen_por_mercado(metricas):
    return metricas.groupby(["mercado", "moneda"], as_index=False).agg(
        acciones_seguidas=("id", "size"),
        acciones_con_dato=("efectivo", "count"),
        acciones_con_volumen=("volumen_rueda", lambda valores: int(valores.gt(0).sum())),
        unidades_negociadas=("volumen_rueda", lambda valores: valores.sum(min_count=1)),
        monto_negociado=("efectivo", lambda valores: valores.sum(min_count=1)),
    )


def evaluar_alertas(velas, capturado_en, config):
    fin = pd.Timestamp(capturado_en).tz_convert(ZONA).floor("min") - pd.Timedelta(minutes=1)
    inicio = fin - pd.Timedelta(minutes=config["ventana_min"])
    extremos = velas.loc[velas["fecha_hora"].isin([inicio, fin])]
    if extremos.empty:
        return {"ventana_fin": fin.isoformat(), "evaluadas": 0, "datos": []}
    cierres = extremos.pivot(index=["mercado", "simbolo"], columns="fecha_hora", values="close")
    cierres = cierres.reindex(columns=[inicio, fin]).dropna()
    variaciones = ((cierres[fin] / cierres[inicio] - 1) * 100).rename("retorno_pct").reset_index()
    alertas = []
    evaluadas = 0
    for mercado, grupo in variaciones.groupby("mercado"):
        if len(grupo) <= config["min_pares"]:
            continue
        for indice, fila in grupo.iterrows():
            pares = grupo.drop(index=indice)["retorno_pct"]
            mediana = float(pares.median())
            dispersion = float((pares - mediana).abs().median()) * 1.4826
            if dispersion <= 0:
                continue
            evaluadas += 1
            retorno = float(fila["retorno_pct"])
            diferencia = retorno - mediana
            z = diferencia / dispersion
            if abs(z) >= config["z_min"] and abs(diferencia) >= config["diferencia_min_pp"] and retorno * z > 0:
                alertas.append({
                    "mercado": mercado, "simbolo": fila["simbolo"], "direccion": "suba" if z > 0 else "baja",
                    "retorno_pct": retorno, "mediana_pares_pct": mediana, "z_robusto": z, "pares": len(pares),
                })
    alertas.sort(key=lambda fila: abs(fila["z_robusto"]), reverse=True)
    return {"ventana_fin": fin.isoformat(), "evaluadas": evaluadas, "datos": alertas}


def formatear(valor, decimales=0):
    if numero(valor) is None:
        return "—"
    return format(valor, f",.{decimales}f").translate(str.maketrans(",.", ".,"))


def filas_estaticas(filas):
    return "\n".join(
        "<tr>" + "".join(f"<td>{escape(str(celda))}</td>" for celda in fila) + "</tr>"
        for fila in filas
    )


def vista_estatica(html, payload, metricas, totales):
    fecha = pd.Timestamp(payload["capturedAt"]).tz_convert(ZONA).strftime("%H:%M:%S")
    grupos = [
        (d.mercado, d.acciones_con_dato, formatear(d.unidades_negociadas),
         f"{d.moneda} {formatear(d.monto_negociado, 2)}")
        for d in totales.itertuples(index=False)
    ]
    detalle = [
        (f"{d.simbolo} · {d.mercado}", formatear(d.precio, 2), f"{formatear(d.variacion, 2)} %",
         formatear(d.volumen_rueda), f"{d.moneda or ''} {formatear(d.efectivo, 2)}",
         formatear(d.volatilidad, 2), formatear(d.spread, 2))
        for d in metricas.sort_values(["moneda", "efectivo"], ascending=[True, False]).itertuples(index=False)
    ]
    alertas = payload["alertas"]
    filas_alertas = [
        (f'{a["simbolo"]} · {a["mercado"]}', a["direccion"], f'{formatear(a["retorno_pct"], 2)} %',
         f'{formatear(a["mediana_pares_pct"], 2)} %', a["pares"])
        for a in alertas["datos"]
    ]
    estado = (f'{alertas["evaluadas"]} acciones comparables en el último corte.' if alertas["evaluadas"]
              else "Todavía no hay suficientes datos coincidentes para evaluar alertas.")
    return (html.replace("<!-- TOTALES -->", filas_estaticas(grupos))
            .replace("<!-- FILAS -->", filas_estaticas(detalle))
            .replace("<!-- ALERTAS -->", filas_estaticas(filas_alertas))
            .replace("<!-- ESTADO-ALERTAS -->", estado)
            .replace("<!-- CAPTURA -->", f"Última captura {fecha}"))


@contextmanager
def publicar_en_orden():
    with (BASE / ".publicacion.lock").open("a", encoding="utf-8") as bloqueo:
        flock(bloqueo, LOCK_EX)
        yield


def publicar(actualizar_html=True):
    universo = json.loads((BASE / "universo.json").read_text(encoding="utf-8"))
    fecha = universo["fecha"]
    inicio = pd.Timestamp(f'{fecha} {universo["desde"]}', tz=ZONA)
    fin = pd.Timestamp(f'{fecha} {universo["hasta"]}', tz=ZONA)
    capturas = leer_capturas()
    if not capturas:
        raise SystemExit("Todavía no se guardaron consultas del MCP en registros/.")

    resultados, series, tablas, minute = [], [], [], []
    for activo in universo["instrumentos"]:
        mercado, simbolo = activo["market"], activo["symbol"]
        lecturas = [r for r in capturas if r["market"] == mercado and r["symbol"] == simbolo]
        marco = consolidar(lecturas, mercado, simbolo, fecha, inicio, fin)
        resumen, detalle, velas = resumir(mercado, simbolo, marco, lecturas)
        resultados.append(resumen)
        series.append(detalle)
        if not marco.empty:
            tablas.append(marco)
        if not velas.empty:
            minute.append(velas.assign(mercado=mercado, simbolo=simbolo).reset_index())

    ticks = pd.concat(tablas, ignore_index=True) if tablas else pd.DataFrame(columns=COLUMNAS)
    ticks = ticks.sort_values(["fecha_hora", "mercado", "simbolo"], kind="stable")
    velas = pd.concat(minute, ignore_index=True) if minute else pd.DataFrame(
        columns=["fecha_hora", "open", "high", "low", "close", "volumen", "mercado", "simbolo"]
    )
    exportar = BASE / "datos"
    exportar.mkdir(exist_ok=True)
    metricas = pd.DataFrame(resultados)
    totales = volumen_por_mercado(metricas)
    capturado_en = max(r["capturedAt"] for r in capturas)
    alertas = evaluar_alertas(velas, capturado_en, universo["alertas"])
    alertas.update(capturado_en=capturado_en, altas=universo.get("altas_confirmadas", []))
    for nombre, marco in (("movimientos.csv", ticks), ("velas_1m.csv", velas),
                          ("metricas.csv", metricas), ("volumen_mercados.csv", totales)):
        escribir_atomico(exportar / nombre, marco.to_csv(index=False))
    for nombre, marco in (("mercados", totales), ("acciones", metricas), ("velas", velas)):
        filas = marco.to_json(orient="records", date_format="iso", double_precision=12)
        escribir_atomico(exportar / f"{nombre}.json",
                         f'{{"capturado_en":{json.dumps(capturado_en)},"datos":{filas}}}\n')
    escribir_atomico(exportar / "alertas.json", json.dumps(alertas, ensure_ascii=False, allow_nan=False) + "\n")

    payload = {
        "sesion": fecha,
        "desde": inicio.isoformat(),
        "hasta": fin.isoformat(),
        "capturedAt": capturado_en,
        "observaciones": len(ticks),
        "primerDato": ticks.iloc[0]["fecha_hora"].isoformat() if len(ticks) else None,
        "instrumentos": series,
        "volumenMercados": json.loads(totales.to_json(orient="records", double_precision=12)),
        "alertas": alertas,
    }
    serializado = json.dumps(payload, ensure_ascii=False, allow_nan=False).replace("<", "\\u003c")
    if actualizar_html:
        html = (BASE / "interfaz.html").read_text(encoding="utf-8")
        html = vista_estatica(html, payload, metricas, totales).replace("/* DATOS */", serializado)
        if not (BASE / "plotly.min.js").exists():
            escribir_atomico(BASE / "plotly.min.js", get_plotlyjs())
        escribir_atomico(BASE / "tablero.html", html)
    escribir_atomico(BASE / "lectura.js", f"window.recibirCaptura?.({serializado});\n")
    escribir_atomico(BASE / "version.js", f'window.revisarCaptura?.({json.dumps(payload["capturedAt"])});\n')
    print(f"{len(series)} instrumentos, {len(ticks)} observaciones y {len(capturas)} consultas archivadas.")


def main(actualizar_html=True):
    with publicar_en_orden():
        publicar(actualizar_html)


if __name__ == "__main__":
    main()
