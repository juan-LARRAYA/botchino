"""Genera los tableros de Grafana del monitor HackaIOL. Uso: python generar_tableros.py grafana/dashboards"""
import json
import sys
from pathlib import Path

DESTINO = Path(sys.argv[1])
DS = {"type": "influxdb", "uid": "hackaiol-influx"}
B = 'from(bucket: "mercado")'
SEL = 'import "strings"\nsel = strings.split(v: "${instrumento}", t: ":")\n'
SELD = 'import "strings"\nimport "date"\nsel = strings.split(v: "${instrumento}", t: ":")\n'
MERCADOS = "contains(value: r.mercado, set: ${mercado:json})"
AHORA = "float(v: int(v: now()) - int(v: r._time)) / 1000000000.0"

_id = 0


def panel(tipo, titulo, x, y, w, h, consultas, descripcion="", **extra):
    global _id
    _id += 1
    if isinstance(consultas, str):
        consultas = [consultas]
    return {
        "id": _id, "type": tipo, "title": titulo, "description": descripcion, "datasource": DS,
        "gridPos": {"x": x, "y": y, "w": w, "h": h},
        "targets": [{"refId": chr(65 + i), "datasource": DS, "query": q.strip()} for i, q in enumerate(consultas)],
        **extra,
    }


def umbrales(*pasos):
    return {"mode": "absolute", "steps": [{"color": c, "value": v} for c, v in pasos]}


def stat(titulo, x, y, w, consulta, unidad="none", pasos=(("green", None),), decimales=None, descripcion=""):
    defaults = {"unit": unidad, "thresholds": umbrales(*pasos), "color": {"mode": "thresholds"}}
    if decimales is not None:
        defaults["decimals"] = decimales
    return panel("stat", titulo, x, y, w, 4, consulta, descripcion,
                 fieldConfig={"defaults": defaults, "overrides": []},
                 options={"reduceOptions": {"calcs": ["lastNotNull"], "fields": "", "values": False},
                          "colorMode": "value", "graphMode": "none", "textMode": "value", "justifyMode": "center"})


def sustituir(campo, **propiedades):
    return {"matcher": {"id": "byName", "options": campo},
            "properties": [{"id": k, "value": v} for k, v in propiedades.items()]}


def variable_flux(nombre, etiqueta, consulta, actual, multiple=False):
    return {
        "name": nombre, "label": etiqueta, "type": "query", "datasource": DS, "query": consulta.strip(),
        "definition": consulta.strip(), "refresh": 2, "sort": 1, "multi": multiple, "includeAll": multiple,
        "current": actual, "options": [], "hide": 0,
    }


VARIABLES = [
    variable_flux("instrumento", "Instrumento", f"""
{B}
  |> range(start: -12h)
  |> filter(fn: (r) => r._measurement == "cotizacion" and r._field == "precio")
  |> last()
  |> map(fn: (r) => ({{_value: r.mercado + ":" + r.simbolo}}))
  |> group()
  |> sort()
""", {"text": "BCBA:GGAL", "value": "BCBA:GGAL"}),
    variable_flux("mercado", "Mercado", f"""
import "influxdata/influxdb/schema"
schema.tagValues(bucket: "mercado", tag: "mercado", predicate: (r) => r._measurement == "cotizacion", start: -12h)
""", {"text": ["All"], "value": ["$__all"]}, multiple=True),
    {"name": "intervalo", "label": "Vela", "type": "custom", "query": "5s,10s,15s,1m,5m",
     "current": {"text": "1m", "value": "1m"}, "hide": 0, "multi": False, "includeAll": False,
     "options": [{"text": v, "value": v, "selected": v == "1m"} for v in ["5s", "10s", "15s", "1m", "5m"]]},
]


def tablero(uid, titulo, paneles, variables, desde="now-1h", enlaces=(), refresco="10s"):
    return {
        "uid": uid, "title": titulo, "tags": ["hackaiol", "mercado"], "timezone": "America/Argentina/Buenos_Aires",
        "editable": True, "graphTooltip": 1, "refresh": refresco, "schemaVersion": 39, "version": 1,
        "time": {"from": desde, "to": "now"}, "timepicker": {"refresh_intervals": ["5s", "10s", "30s", "1m", "5m"]},
        "templating": {"list": variables}, "annotations": {"list": []}, "links": list(enlaces), "panels": paneles,
    }


# ─── Tablero 1: mercado en vivo ────────────────────────────────────────────────

ENLACE_RANKING = [{"title": "Ver ${__data.fields.simbolo}",
                   "url": "/d/hackaiol-mercado?${__url_time_range}&var-instrumento=${__data.fields.mercado}:${__data.fields.simbolo}&var-intervalo=${intervalo}"}]

vivo = [
    stat("Frescas ≤ 60 s", 0, 0, 4, f"""
{B}
  |> range(start: -60s)
  |> filter(fn: (r) => r._measurement == "cotizacion" and r._field == "precio")
  |> last()
  |> group()
  |> count()
""", pasos=(("red", None), ("yellow", 50), ("green", 66)),
         descripcion="Instrumentos con una cotización recibida en el último minuto. El universo tiene 66."),
    stat("Ronda", 4, 0, 4, f"""
{B}
  |> range(start: -10m)
  |> filter(fn: (r) => r._measurement == "gateway" and r._field == "duracion_s")
  |> last()
""", unidad="s", decimales=1, pasos=(("green", None), ("yellow", 10), ("red", 15)),
         descripcion="Tiempo que tardó la última ronda. Debe quedar por debajo de su objetivo: 5 s con la API de IOL, 10 s solo con el MCP."),
    stat("Latencia p95", 8, 0, 4, f"""
{B}
  |> range(start: -10m)
  |> filter(fn: (r) => r._measurement == "gateway" and r._field == "latencia_p95_s")
  |> last()
""", unidad="s", decimales=2, pasos=(("green", None), ("yellow", 2), ("red", 5))),
    stat("Operaciones", 12, 0, 4, f"""
{B}
  |> range(start: -12h)
  |> filter(fn: (r) => r._measurement == "operacion" and r._field == "precio")
  |> group()
  |> count()
""", descripcion="Operaciones intradiarias guardadas en InfluxDB para la sesión."),
    stat("Señales", 16, 0, 4, f"""
{B}
  |> range(start: -30m)
  |> filter(fn: (r) => r._measurement == "alertas_corte" and r._field == "senales")
  |> last()
""", pasos=(("green", None), ("orange", 1)),
         descripcion="Acciones cuyo retorno a 5 min se aparta de la mediana de su mercado (z robusto ≥ 3,5)."),
    stat("Fallas MCP", 20, 0, 4, f"""
{B}
  |> range(start: -10m)
  |> filter(fn: (r) => r._measurement == "gateway" and r._field == "fallas")
  |> last()
""", pasos=(("green", None), ("red", 1))),

    panel("candlestick", "${instrumento} · velas de ${intervalo}", 0, 4, 16, 12, SEL + f"""
base = {B}
  |> range(start: v.timeRangeStart, stop: v.timeRangeStop)
  |> filter(fn: (r) => r._measurement == "operacion" and r.mercado == sel[0] and r.simbolo == sel[1])
precio = base |> filter(fn: (r) => r._field == "precio")
apertura = precio |> aggregateWindow(every: ${{intervalo}}, fn: first, createEmpty: false, timeSrc: "_start") |> set(key: "_field", value: "open")
maximo = precio |> aggregateWindow(every: ${{intervalo}}, fn: max, createEmpty: false, timeSrc: "_start") |> set(key: "_field", value: "high")
minimo = precio |> aggregateWindow(every: ${{intervalo}}, fn: min, createEmpty: false, timeSrc: "_start") |> set(key: "_field", value: "low")
cierre = precio |> aggregateWindow(every: ${{intervalo}}, fn: last, createEmpty: false, timeSrc: "_start") |> set(key: "_field", value: "close")
volumen = base |> filter(fn: (r) => r._field == "volumen") |> aggregateWindow(every: ${{intervalo}}, fn: sum, createEmpty: false, timeSrc: "_start") |> set(key: "_field", value: "volume")
union(tables: [apertura, maximo, minimo, cierre, volumen])
  |> group()
  |> pivot(rowKey: ["_time"], columnKey: ["_field"], valueColumn: "_value")
  |> keep(columns: ["_time", "open", "high", "low", "close", "volume"])
  |> sort(columns: ["_time"])
""", "Velas OHLC armadas en InfluxDB con las operaciones del intradiario. El volumen aparece cuando la codificación es identificable.",
          fieldConfig={"defaults": {"color": {"mode": "palette-classic"}, "custom": {"axisPlacement": "auto"}}, "overrides": []},
          options={"mode": "candles+volume", "candleStyle": "candles", "colorStrategy": "open-close",
                   "colors": {"up": "green", "down": "red"}, "includeAllFields": False,
                   "legend": {"displayMode": "list", "placement": "bottom", "showLegend": True}}),
    panel("table", "Libro de órdenes · ${instrumento}", 16, 4, 8, 7, SEL + f"""
{B}
  |> range(start: -40s)
  |> filter(fn: (r) => r._measurement == "libro" and r.mercado == sel[0] and r.simbolo == sel[1])
  |> last()
  |> map(fn: (r) => ({{posicion: r.posicion, columna: r.lado + "_" + r._field, _value: r._value}}))
  |> group()
  |> pivot(rowKey: ["posicion"], columnKey: ["columna"], valueColumn: "_value")
  |> sort(columns: ["posicion"])
  |> keep(columns: ["posicion", "compra_cantidad", "compra_precio", "venta_precio", "venta_cantidad"])
""", "Cinco mejores puntas de la última ronda.",
          fieldConfig={"defaults": {"custom": {"align": "right"}}, "overrides": [
              sustituir("posicion", displayName="Pos."), sustituir("compra_cantidad", displayName="Cant. compra"),
              sustituir("compra_precio", displayName="Compra", color={"mode": "fixed", "fixedColor": "green"},
                        **{"custom.cellOptions": {"type": "color-text"}}),
              sustituir("venta_precio", displayName="Venta", color={"mode": "fixed", "fixedColor": "red"},
                        **{"custom.cellOptions": {"type": "color-text"}}),
              sustituir("venta_cantidad", displayName="Cant. venta")]},
          options={"showHeader": True, "cellHeight": "sm"}),
    panel("stat", "Cotización · ${instrumento}", 16, 11, 8, 5, SEL + f"""
{B}
  |> range(start: -10m)
  |> filter(fn: (r) => r._measurement == "cotizacion" and r.mercado == sel[0] and r.simbolo == sel[1])
  |> filter(fn: (r) => r._field == "precio" or r._field == "variacion" or r._field == "spread_pb" or r._field == "retraso_fuente_s")
  |> last()
  |> map(fn: (r) => ({{_time: r._time, _field: r._field, _value: r._value}}))
  |> group(columns: ["_field"])
""", fieldConfig={"defaults": {"decimals": 2, "thresholds": umbrales(("text", None)), "color": {"mode": "thresholds"}},
                  "overrides": [
                      sustituir("precio", displayName="Último"),
                      sustituir("variacion", displayName="Rueda", unit="percent",
                                thresholds=umbrales(("red", None), ("text", 0), ("green", 0.0001))),
                      sustituir("spread_pb", displayName="Spread (pb)", decimals=1),
                      sustituir("retraso_fuente_s", displayName="Antigüedad en origen", unit="s", decimals=0)]},
          options={"reduceOptions": {"calcs": ["lastNotNull"], "fields": "", "values": False},
                   "colorMode": "value", "graphMode": "none", "textMode": "value_and_name", "orientation": "horizontal"}),

    panel("timeseries", "Último, compra y venta · ${instrumento}", 0, 16, 12, 8, SEL + f"""
{B}
  |> range(start: v.timeRangeStart, stop: v.timeRangeStop)
  |> filter(fn: (r) => r._measurement == "cotizacion" and r.mercado == sel[0] and r.simbolo == sel[1])
  |> filter(fn: (r) => r._field == "precio" or r._field == "bid" or r._field == "ask")
  |> map(fn: (r) => ({{_time: r._time, _field: r._field, _value: r._value}}))
  |> group(columns: ["_field"])
""", "Una muestra por ronda del gateway.",
          fieldConfig={"defaults": {"custom": {"lineWidth": 1, "showPoints": "never", "spanNulls": True}}, "overrides": [
              sustituir("precio", displayName="Último", color={"mode": "fixed", "fixedColor": "#aab7ff"}),
              sustituir("bid", displayName="Compra", color={"mode": "fixed", "fixedColor": "green"}),
              sustituir("ask", displayName="Venta", color={"mode": "fixed", "fixedColor": "red"})]},
          options={"legend": {"displayMode": "list", "placement": "bottom", "showLegend": True},
                   "tooltip": {"mode": "multi", "sort": "none"}}),
    panel("timeseries", "Variación de rueda por instrumento (%)", 12, 16, 12, 8, f"""
{B}
  |> range(start: v.timeRangeStart, stop: v.timeRangeStop)
  |> filter(fn: (r) => r._measurement == "cotizacion" and r._field == "variacion" and {MERCADOS})
  |> aggregateWindow(every: v.windowPeriod, fn: last, createEmpty: false)
  |> map(fn: (r) => ({{_time: r._time, _value: r._value, simbolo: r.simbolo}}))
  |> group(columns: ["simbolo"])
""", "Filtrado por la variable Mercado.",
          fieldConfig={"defaults": {"unit": "percent", "displayName": "${__field.labels.simbolo}",
                                    "custom": {"lineWidth": 1, "showPoints": "never", "spanNulls": True}}, "overrides": []},
          options={"legend": {"displayMode": "table", "placement": "right", "showLegend": True, "calcs": ["lastNotNull"],
                              "sortBy": "Last *", "sortDesc": True},
                   "tooltip": {"mode": "multi", "sort": "desc"}}),

    panel("table", "Ranking del mercado", 0, 24, 16, 13, f"""
datos = {B}
  |> range(start: -15m)
  |> filter(fn: (r) => r._measurement == "cotizacion" and {MERCADOS})
  |> filter(fn: (r) => r._field == "precio" or r._field == "variacion" or r._field == "unidades" or r._field == "monto" or r._field == "spread_pb")
  |> last()
edad = datos
  |> filter(fn: (r) => r._field == "precio")
  |> map(fn: (r) => ({{r with _field: "antiguedad_s", _value: {AHORA}}}))
union(tables: [datos, edad])
  |> map(fn: (r) => ({{mercado: r.mercado, simbolo: r.simbolo, moneda: r.moneda, _field: r._field, _value: float(v: r._value)}}))
  |> group()
  |> pivot(rowKey: ["mercado", "simbolo", "moneda"], columnKey: ["_field"], valueColumn: "_value")
  |> keep(columns: ["simbolo", "mercado", "moneda", "precio", "variacion", "unidades", "monto", "spread_pb", "antiguedad_s"])
  |> sort(columns: ["variacion"], desc: true)
""", "Última cotización de cada instrumento. Un clic en el símbolo lo abre arriba. El monto se compara dentro de la misma moneda.",
          fieldConfig={"defaults": {"custom": {"align": "right", "filterable": True}}, "overrides": [
              sustituir("simbolo", displayName="Símbolo", links=ENLACE_RANKING, **{"custom.align": "left"}),
              sustituir("mercado", displayName="Mercado", **{"custom.align": "left"}),
              sustituir("moneda", displayName="Moneda"),
              sustituir("precio", displayName="Último", decimals=2),
              sustituir("variacion", displayName="Rueda", unit="percent", decimals=2,
                        thresholds=umbrales(("red", None), ("text", 0), ("green", 0.0001)),
                        color={"mode": "thresholds"}, **{"custom.cellOptions": {"type": "color-text"}}),
              sustituir("unidades", displayName="Unidades", decimals=0),
              sustituir("monto", displayName="Monto negociado", decimals=0),
              sustituir("spread_pb", displayName="Spread (pb)", decimals=1),
              sustituir("antiguedad_s", displayName="Antigüedad", unit="s", decimals=0,
                        thresholds=umbrales(("green", None), ("yellow", 45), ("red", 90)),
                        color={"mode": "thresholds"}, **{"custom.cellOptions": {"type": "color-text"}})]},
          options={"showHeader": True, "cellHeight": "sm", "sortBy": [{"displayName": "Rueda", "desc": True}]}),
    panel("table", "Volumen por mercado y moneda", 16, 24, 8, 6, f"""
base = {B}
  |> range(start: -15m)
  |> filter(fn: (r) => r._measurement == "cotizacion" and (r._field == "monto" or r._field == "unidades"))
  |> last()
sumas = base
  |> group(columns: ["mercado", "moneda", "_field"])
  |> sum()
acciones = base
  |> filter(fn: (r) => r._field == "monto")
  |> group(columns: ["mercado", "moneda"])
  |> count()
  |> map(fn: (r) => ({{r with _field: "acciones", _value: float(v: r._value)}}))
union(tables: [sumas, acciones])
  |> map(fn: (r) => ({{mercado: r.mercado, moneda: r.moneda, _field: r._field, _value: float(v: r._value)}}))
  |> group()
  |> pivot(rowKey: ["mercado", "moneda"], columnKey: ["_field"], valueColumn: "_value")
  |> keep(columns: ["mercado", "moneda", "acciones", "unidades", "monto"])
  |> sort(columns: ["mercado"])
""", "Suma de una cotización acumulada por acción. Cubre el universo seguido.",
          fieldConfig={"defaults": {"custom": {"align": "right"}, "decimals": 0}, "overrides": [
              sustituir("mercado", displayName="Mercado", **{"custom.align": "left"}),
              sustituir("moneda", displayName="Moneda"), sustituir("acciones", displayName="Acciones"),
              sustituir("unidades", displayName="Unidades"), sustituir("monto", displayName="Monto negociado")]},
          options={"showHeader": True, "cellHeight": "sm"}),
    panel("table", "Movimientos atípicos frente al mercado", 16, 30, 8, 7, f"""
{B}
  |> range(start: -30m)
  |> filter(fn: (r) => r._measurement == "alerta")
  |> pivot(rowKey: ["_time"], columnKey: ["_field"], valueColumn: "_value")
  |> group()
  |> keep(columns: ["_time", "simbolo", "mercado", "direccion", "retorno_pct", "mediana_pares_pct", "z_robusto"])
  |> sort(columns: ["_time"], desc: true)
""", "Retorno a 5 min de cada acción frente a la mediana de su mercado. Calculado por dashboard.py en cada publicación.",
          fieldConfig={"defaults": {"custom": {"align": "right"}, "decimals": 2}, "overrides": [
              sustituir("_time", displayName="Corte"), sustituir("simbolo", displayName="Símbolo"),
              sustituir("direccion", displayName="Señal"), sustituir("retorno_pct", displayName="Retorno 5 min", unit="percent"),
              sustituir("mediana_pares_pct", displayName="Mediana pares", unit="percent"),
              sustituir("z_robusto", displayName="z robusto")]},
          options={"showHeader": True, "cellHeight": "sm"}),

    panel("timeseries", "Gateway · duración de ronda y latencia", 0, 37, 12, 8, f"""
{B}
  |> range(start: v.timeRangeStart, stop: v.timeRangeStop)
  |> filter(fn: (r) => r._measurement == "gateway")
  |> filter(fn: (r) => r._field == "duracion_s" or r._field == "objetivo_s" or r._field == "latencia_p95_s" or r._field == "latencia_p50_s" or r._field == "api_latencia_p95_s")
""", "Si la duración supera el objetivo, la ronda siguiente empieza al terminar la anterior.",
          fieldConfig={"defaults": {"unit": "s", "custom": {"lineWidth": 1, "showPoints": "never"}}, "overrides": [
              sustituir("duracion_s", displayName="Duración de ronda"),
              sustituir("objetivo_s", displayName="Objetivo", color={"mode": "fixed", "fixedColor": "orange"},
                        **{"custom.lineStyle": {"fill": "dash", "dash": [6, 6]}}),
              sustituir("latencia_p95_s", displayName="Latencia p95 MCP"), sustituir("latencia_p50_s", displayName="Latencia p50 MCP"),
              sustituir("api_latencia_p95_s", displayName="Latencia p95 API")]},
          options={"legend": {"displayMode": "list", "placement": "bottom", "showLegend": True}, "tooltip": {"mode": "multi"}}),
    panel("timeseries", "Gateway · solicitudes y cobertura por ronda", 12, 37, 12, 8, f"""
{B}
  |> range(start: v.timeRangeStart, stop: v.timeRangeStop)
  |> filter(fn: (r) => r._measurement == "gateway")
  |> filter(fn: (r) => r._field == "solicitudes" or r._field == "cotizadas" or r._field == "intradiarios" or r._field == "intradiarios_sin_cambio" or r._field == "fallas" or r._field == "operaciones_nuevas" or r._field == "api_solicitudes" or r._field == "api_cotizadas" or r._field == "api_individuales" or r._field == "api_fallas")
""", "Solicitudes por ronda a cada fuente. Con la API, el screener trae el universo en pocas solicitudes y el MCP completa libro, monto e intradiarios. Los intradiarios sin cambios se omiten porque las unidades acumuladas no cambiaron.",
          fieldConfig={"defaults": {"custom": {"lineWidth": 1, "showPoints": "never"}}, "overrides": [
              sustituir("solicitudes", displayName="Solicitudes al MCP"),
              sustituir("cotizadas", displayName="Cotizaciones del MCP"),
              sustituir("api_solicitudes", displayName="Solicitudes a la API"),
              sustituir("api_cotizadas", displayName="Cotizaciones de la API"),
              sustituir("api_individuales", displayName="Cotizaciones individuales de la API"),
              sustituir("api_fallas", displayName="Fallas de la API", color={"mode": "fixed", "fixedColor": "dark-red"}),
              sustituir("intradiarios", displayName="Intradiarios pedidos"),
              sustituir("intradiarios_sin_cambio", displayName="Intradiarios omitidos sin cambios"),
              sustituir("fallas", displayName="Fallas", color={"mode": "fixed", "fixedColor": "red"}),
              sustituir("operaciones_nuevas", displayName="Operaciones nuevas")]},
          options={"legend": {"displayMode": "list", "placement": "bottom", "showLegend": True}, "tooltip": {"mode": "multi"}}),
]

# ─── Tablero 2: verificación del mercado ───────────────────────────────────────

_id = 100
verificacion = [
    stat("Instrumentos con cotización", 0, 0, 6, f"""
{B}
  |> range(start: -12h)
  |> filter(fn: (r) => r._measurement == "cotizacion" and r._field == "precio")
  |> last()
  |> group()
  |> count()
""", pasos=(("red", None), ("green", 66))),
    stat("Instrumentos con operaciones", 6, 0, 6, f"""
{B}
  |> range(start: -12h)
  |> filter(fn: (r) => r._measurement == "operacion" and r._field == "precio")
  |> last()
  |> group()
  |> count()
""", pasos=(("red", None), ("green", 66))),
    stat("Volumen con codificación identificada", 12, 0, 6, f"""
{B}
  |> range(start: -12h)
  |> filter(fn: (r) => r._measurement == "operacion" and r._field == "tipo_volumen")
  |> last()
  |> filter(fn: (r) => r._value != "indeterminado")
  |> group()
  |> count()
""", pasos=(("orange", None), ("green", 66)),
         descripcion="Instrumentos cuyo volumen intradiario se pudo clasificar como incremental o acumulado."),
    stat("Cotizaciones con más de 90 s", 18, 0, 6, f"""
{B}
  |> range(start: -12h)
  |> filter(fn: (r) => r._measurement == "cotizacion" and r._field == "precio")
  |> last()
  |> filter(fn: (r) => {AHORA} > 90.0)
  |> group()
  |> count()
""", pasos=(("green", None), ("red", 1))),
    panel("table", "Verificación por instrumento", 0, 4, 24, 20, [f"""
datos = {B}
  |> range(start: -12h)
  |> filter(fn: (r) => r._measurement == "cotizacion" and (r._field == "precio" or r._field == "unidades" or r._field == "retraso_fuente_s"))
  |> last()
edad = datos
  |> filter(fn: (r) => r._field == "precio")
  |> map(fn: (r) => ({{r with _field: "antiguedad_cotizacion_s", _value: {AHORA}}}))
union(tables: [datos, edad])
  |> map(fn: (r) => ({{instrumento: r.mercado + ":" + r.simbolo, moneda: r.moneda, _field: r._field, _value: float(v: r._value)}}))
  |> group()
  |> pivot(rowKey: ["instrumento", "moneda"], columnKey: ["_field"], valueColumn: "_value")
""", f"""
base = {B}
  |> range(start: -12h)
  |> filter(fn: (r) => r._measurement == "operacion")
cuenta = base
  |> filter(fn: (r) => r._field == "precio")
  |> count()
  |> map(fn: (r) => ({{r with _field: "operaciones", _value: float(v: r._value)}}))
suma = base
  |> filter(fn: (r) => r._field == "volumen")
  |> sum()
  |> map(fn: (r) => ({{r with _field: "suma_volumen", _value: float(v: r._value)}}))
ultima = base
  |> filter(fn: (r) => r._field == "precio")
  |> last()
  |> map(fn: (r) => ({{r with _field: "antiguedad_operacion_s", _value: {AHORA}}}))
union(tables: [cuenta, suma, ultima])
  |> map(fn: (r) => ({{instrumento: r.mercado + ":" + r.simbolo, _field: r._field, _value: r._value}}))
  |> group()
  |> pivot(rowKey: ["instrumento"], columnKey: ["_field"], valueColumn: "_value")
""", f"""
{B}
  |> range(start: -12h)
  |> filter(fn: (r) => r._measurement == "operacion" and r._field == "tipo_volumen")
  |> last()
  |> map(fn: (r) => ({{instrumento: r.mercado + ":" + r.simbolo, tipo_volumen: r._value}}))
  |> group()
"""], "Cruza la última cotización con las operaciones guardadas. La diferencia compara las unidades acumuladas de la cotización con la suma del volumen intradiario.",
          transformations=[
              {"id": "joinByField", "options": {"byField": "instrumento", "mode": "outer"}},
              {"id": "calculateField", "options": {"mode": "binary", "alias": "diferencia_unidades",
                                                   "binary": {"left": "unidades", "operator": "-", "right": "suma_volumen"},
                                                   "replaceFields": False}},
              {"id": "organize", "options": {"indexByName": {
                  "instrumento": 0, "moneda": 1, "precio": 2, "antiguedad_cotizacion_s": 3, "retraso_fuente_s": 4,
                  "operaciones": 5, "antiguedad_operacion_s": 6, "tipo_volumen": 7, "unidades": 8, "suma_volumen": 9,
                  "diferencia_unidades": 10}}},
          ],
          fieldConfig={"defaults": {"custom": {"align": "right", "filterable": True}, "decimals": 0}, "overrides": [
              sustituir("instrumento", displayName="Instrumento", **{"custom.align": "left"}),
              sustituir("moneda", displayName="Moneda"), sustituir("precio", displayName="Último", decimals=2),
              sustituir("antiguedad_cotizacion_s", displayName="Antigüedad cotización", unit="s",
                        thresholds=umbrales(("green", None), ("yellow", 45), ("red", 90)), color={"mode": "thresholds"},
                        **{"custom.cellOptions": {"type": "color-text"}}),
              sustituir("retraso_fuente_s", displayName="Antigüedad en origen", unit="s"),
              sustituir("operaciones", displayName="Operaciones"),
              sustituir("antiguedad_operacion_s", displayName="Última operación", unit="s",
                        thresholds=umbrales(("green", None), ("yellow", 120), ("red", 300)), color={"mode": "thresholds"},
                        **{"custom.cellOptions": {"type": "color-text"}}),
              sustituir("tipo_volumen", displayName="Volumen del feed"),
              sustituir("unidades", displayName="Unidades (cotización)"),
              sustituir("suma_volumen", displayName="Unidades (intradiario)"),
              sustituir("diferencia_unidades", displayName="Diferencia",
                        thresholds=umbrales(("orange", None), ("green", 0), ("orange", 1)), color={"mode": "thresholds"},
                        **{"custom.cellOptions": {"type": "color-text"}})]},
          options={"showHeader": True, "cellHeight": "sm", "sortBy": [{"displayName": "Instrumento", "desc": False}]}),
    panel("timeseries", "Escrituras por medida (puntos por minuto)", 0, 24, 24, 8, f"""
{B}
  |> range(start: v.timeRangeStart, stop: v.timeRangeStop)
  |> filter(fn: (r) => r._field == "precio" or r._field == "duracion_s")
  |> group(columns: ["_measurement"])
  |> aggregateWindow(every: 1m, fn: count, createEmpty: true)
""", "Cantidad de puntos que llegaron a InfluxDB por minuto: cotizaciones, libro, operaciones y rondas del gateway.",
          fieldConfig={"defaults": {"displayName": "${__field.labels._measurement}", "custom": {"drawStyle": "bars", "fillOpacity": 60}},
                       "overrides": []},
          options={"legend": {"displayMode": "list", "placement": "bottom", "showLegend": True}, "tooltip": {"mode": "multi"}}),
]


# ─── Tablero 3: portafolio ─────────────────────────────────────────────────────

# Comisión por operación, igual en compra y venta. Medida el 12/12 en las compras de la cuenta y con
# POST /broker/orders/estimate: 0,5 % fijo sin importar monto, plazo, moneda ni tipo de activo, sin
# derechos de mercado ni IVA. El precio promedio y la ganancia que informa IOL no la incluyen.
COMISION = 0.005
ACTUALIZAR = "http://127.0.0.1:1880/hackaiol/portafolio/actualizar"
FOTO = f"""
foto = {B}
  |> range(start: -7d)
  |> filter(fn: (r) => r._measurement == "portafolio" and r._field == "total_ars")
  |> last()
  |> findRecord(fn: (key) => true, idx: 0)
"""
# Cada posición en la moneda con que se compró; Compra y Venta son las puntas actuales en esa misma moneda.
POSICIONES = FOTO + f"""
tenencia = {B}
  |> range(start: -7d)
  |> filter(fn: (r) => r._measurement == "posicion" and r._time == foto._time)
  |> filter(fn: (r) => r._field == "cantidad" or r._field == "precio_promedio" or r._field == "valuacion" or r._field == "ganancia_pct" or r._field == "peso_pct")
  |> map(fn: (r) => ({{mercado: r.mercado, simbolo: r.simbolo, moneda: r.moneda, tipo: r.tipo, _field: r._field, _value: float(v: r._value)}}))
  |> group()
  |> pivot(rowKey: ["mercado", "simbolo", "moneda", "tipo"], columnKey: ["_field"], valueColumn: "_value")
vivo = {B}
  |> range(start: -5m)
  |> filter(fn: (r) => r._measurement == "cotizacion" and (r._field == "bid" or r._field == "ask" or r._field == "hora_cotizacion_ms"))
  |> last()
  |> map(fn: (r) => ({{mercado: r.mercado, simbolo: r.simbolo, _field: r._field, _value: float(v: r._value)}}))
  |> group()
  |> pivot(rowKey: ["mercado", "simbolo"], columnKey: ["_field"], valueColumn: "_value")
join(tables: {{t: tenencia, v: vivo}}, on: ["mercado", "simbolo"])
  |> map(fn: (r) => ({{r with pagado: r.cantidad * r.precio_promedio * (1.0 + {COMISION}),
      neto_venta: r.cantidad * r.bid * (1.0 - {COMISION}),
      equilibrio: r.precio_promedio * (1.0 + {COMISION}) / (1.0 - {COMISION}),
      spread_pb: (r.ask - r.bid) / ((r.ask + r.bid) / 2.0) * 10000.0,
      ultima_operacion_s: (float(v: int(v: now())) / 1000000.0 - r.hora_cotizacion_ms) / 1000.0}}))
  |> map(fn: (r) => ({{r with ganancia_neta: r.neto_venta - r.pagado, ganancia_neta_pct: (r.neto_venta / r.pagado - 1.0) * 100.0,
      falta_pct: (r.equilibrio / r.bid - 1.0) * 100.0}}))
"""


def ultimo_portafolio(campo):
    return f"""
{B}
  |> range(start: -7d)
  |> filter(fn: (r) => r._measurement == "portafolio" and r._field == "{campo}" and not exists r.moneda)
  |> last()
"""


def suma_viva(moneda, columna):
    return POSICIONES + f"""
  |> filter(fn: (r) => r.moneda == "{moneda}")
  |> group()
  |> sum(column: "{columna}")
  |> map(fn: (r) => ({{_value: r.{columna}}}))
"""


COMISION_TEXTO = f"{COMISION * 100:g}".replace(".", ",") + " %"
OPERACIONES = f"""
{B}
  |> range(start: -7d)
  |> filter(fn: (r) => r._measurement == "portafolio" and (r._field == "compras" or r._field == "ventas" or r._field == "canceladas") and not exists r.moneda)
  |> last()
  |> map(fn: (r) => ({{_time: r._time, _field: r._field, _value: r._value}}))
  |> group(columns: ["_field"])
"""
# Cada operación ejecutada de la cuenta (últimos 30 días, como get_activities) con su comisión.
OPERACIONES_CUENTA = f"""
{B}
  |> range(start: -30d)
  |> filter(fn: (r) => r._measurement == "operacion_cuenta")
  |> pivot(rowKey: ["_time"], columnKey: ["_field"], valueColumn: "_value")
  |> group()
  |> keep(columns: ["_time", "simbolo", "tipo", "lado", "moneda", "cantidad", "precio", "monto", "comision"])
  |> sort(columns: ["_time"], desc: true)
"""
# Suma acumulada por moneda, con un punto final en este momento para que la línea llegue hasta hoy.
COMISIONES_ACUMULADAS = f"""
acumulado = {B}
  |> range(start: -30d)
  |> filter(fn: (r) => r._measurement == "operacion_cuenta" and r._field == "comision")
  |> map(fn: (r) => ({{_time: r._time, _field: r.moneda, _value: r._value}}))
  |> group(columns: ["_field"])
  |> sort(columns: ["_time"])
  |> cumulativeSum()
union(tables: [acumulado, acumulado |> last() |> map(fn: (r) => ({{r with _time: now()}}))])
  |> sort(columns: ["_time"])
"""


def operaciones_stat():
    p = stat("Operaciones", 0, 12, 6, OPERACIONES, decimales=0, pasos=(("text", None),),
             descripcion="Operaciones de los últimos 30 días según los movimientos de la cuenta. Las canceladas no pagan comisión.")
    p["options"]["textMode"] = "value_and_name"
    p["fieldConfig"]["overrides"] = [sustituir(c, displayName=n) for c, n in
                                     (("compras", "Compras"), ("ventas", "Ventas"), ("canceladas", "Canceladas"))]
    return p


GUIA_PORTAFOLIO = (f"### [⟳ Actualizar]({ACTUALIZAR})\n"
                   "**Disponible:** efectivo para operar. **Comprometido:** efectivo ya usado en compras que liquidan en T1. "
                   f"**Neto:** descuenta la comisión de {COMISION_TEXTO} al comprar y otra igual al vender, al precio de "
                   "compra actual. **Equilibrio:** precio de venta que cubre las dos comisiones. La ganancia de IOL no las "
                   "descuenta. Cada posición se muestra en la moneda con que se compró.")

_id = 200
portafolio = [
    panel("text", "Cuenta", 0, 0, 6, 12, [], "Se actualiza sola cada 5 min y con el botón.",
          options={"mode": "markdown", "content": GUIA_PORTAFOLIO}),
    stat("Total en pesos", 6, 0, 5, ultimo_portafolio("total_ars"), unidad="locale", decimales=0,
         descripcion="Efectivo de las dos cuentas más la cartera, todo pasado a pesos al dólar MEP de IOL."),
    stat("Total en dólares MEP", 11, 0, 5, ultimo_portafolio("total_usd"), unidad="locale", decimales=2,
         descripcion="El mismo total expresado en dólares MEP."),
    stat("Dólar MEP", 16, 0, 4, ultimo_portafolio("tipo_cambio"), unidad="locale", decimales=2),
    stat("Antigüedad de la foto", 20, 0, 4, 'import "array"\n' + FOTO + """
array.from(rows: [{_time: now(), _value: float(v: int(v: now()) - int(v: foto._time)) / 1000000000.0}])
""", unidad="s", decimales=0, pasos=(("green", None), ("yellow", 360), ("red", 900))),

    stat("Pesos disponibles", 6, 4, 4, ultimo_portafolio("pesos_disponible"), unidad="locale", decimales=0),
    stat("Pesos comprometidos", 10, 4, 4, ultimo_portafolio("pesos_comprometido"), unidad="locale", decimales=0,
         pasos=(("text", None),), descripcion="Efectivo en pesos ya usado en compras que todavía no liquidaron (T1)."),
    stat("Neto al vender en pesos", 14, 4, 5, suma_viva("ARS", "neto_venta"), unidad="locale", decimales=0,
         descripcion="Lo que se cobraría al vender ya las posiciones compradas en pesos, después de la comisión de venta."),
    stat("Ganancia neta en pesos", 19, 4, 5, suma_viva("ARS", "ganancia_neta"), unidad="locale", decimales=0,
         pasos=(("red", None), ("green", 0)), descripcion="Neto al vender menos lo pagado con la comisión de compra."),

    stat("Dólares disponibles", 6, 8, 4, ultimo_portafolio("dolares_disponible"), unidad="locale", decimales=2),
    stat("Dólares comprometidos", 10, 8, 4, ultimo_portafolio("dolares_comprometido"), unidad="locale", decimales=2,
         pasos=(("text", None),), descripcion="Efectivo en dólares ya usado en compras que todavía no liquidaron (T1)."),
    stat("Neto al vender en dólares", 14, 8, 5, suma_viva("USD", "neto_venta"), unidad="locale", decimales=2,
         descripcion="Lo que se cobraría al vender ya las posiciones compradas en dólares, después de la comisión de venta."),
    stat("Ganancia neta en dólares", 19, 8, 5, suma_viva("USD", "ganancia_neta"), unidad="locale", decimales=2,
         pasos=(("red", None), ("green", 0)), descripcion="Neto al vender menos lo pagado con la comisión de compra."),

    operaciones_stat(),
    stat("Comisiones pagadas en pesos", 6, 12, 6, ultimo_portafolio("comisiones_pesos"), unidad="locale", decimales=2,
         pasos=(("orange", None),), descripcion=f"Suma de la comisión de {COMISION_TEXTO} de cada operación en pesos."),
    stat("Comisiones pagadas en dólares", 12, 12, 6, ultimo_portafolio("comisiones_dolares"), unidad="locale", decimales=2,
         pasos=(("orange", None),), descripcion=f"Suma de la comisión de {COMISION_TEXTO} de cada operación en dólares."),
    stat("Comisiones totales en pesos", 18, 12, 6, ultimo_portafolio("comisiones_ars"), unidad="locale", decimales=0,
         pasos=(("orange", None),), descripcion="Las comisiones de las dos monedas, con los dólares pasados a pesos al dólar MEP."),

    panel("table", "Posiciones", 0, 16, 24, 9, POSICIONES + """
  |> keep(columns: ["simbolo", "tipo", "moneda", "cantidad", "precio_promedio", "pagado", "bid", "equilibrio", "falta_pct", "neto_venta", "ganancia_neta", "ganancia_neta_pct", "ganancia_pct", "peso_pct", "spread_pb", "ultima_operacion_s"])
  |> sort(columns: ["moneda", "peso_pct"], desc: true)
""", "Promedio y peso de IOL; compra de la última cotización. Pagado, neto, ganancia neta y equilibrio incluyen la comisión de compra y la de venta. Si la última operación es vieja, el precio de IOL no refleja el mercado: la columna Compra muestra a cuánto se vende ahora.",
          transformations=[{"id": "organize", "options": {"indexByName": {
              "simbolo": 0, "tipo": 1, "moneda": 2, "cantidad": 3, "precio_promedio": 4, "pagado": 5, "bid": 6, "equilibrio": 7,
              "falta_pct": 8, "neto_venta": 9, "ganancia_neta": 10, "ganancia_neta_pct": 11, "ganancia_pct": 12, "peso_pct": 13,
              "spread_pb": 14, "ultima_operacion_s": 15}}}],
          fieldConfig={"defaults": {"custom": {"align": "right"}, "decimals": 2}, "overrides": [
              sustituir("simbolo", displayName="Símbolo", **{"custom.align": "left"},
                        links=[{"title": "Analizar ${__data.fields.simbolo}",
                                "url": "/d/hackaiol-decision?var-instrumento=BCBA:${__data.fields.simbolo}"}]),
              sustituir("tipo", displayName="Tipo", **{"custom.align": "left"}),
              sustituir("moneda", displayName="Moneda"),
              sustituir("cantidad", displayName="Cantidad", decimals=0),
              sustituir("precio_promedio", displayName="Promedio de compra"),
              sustituir("pagado", displayName="Pagado con comisión"),
              sustituir("bid", displayName="Compra (vivo)"),
              sustituir("equilibrio", displayName="Equilibrio"),
              sustituir("falta_pct", displayName="Suba para equilibrio", unit="percent",
                        thresholds=umbrales(("green", None), ("text", 0)), color={"mode": "thresholds"},
                        **{"custom.cellOptions": {"type": "color-text"}}),
              sustituir("neto_venta", displayName="Neto al vender"),
              sustituir("ganancia_neta", displayName="Ganancia neta",
                        thresholds=umbrales(("red", None), ("green", 0)), color={"mode": "thresholds"},
                        **{"custom.cellOptions": {"type": "color-text"}}),
              sustituir("ganancia_neta_pct", displayName="Ganancia neta %", unit="percent",
                        thresholds=umbrales(("red", None), ("green", 0)), color={"mode": "thresholds"},
                        **{"custom.cellOptions": {"type": "color-text"}}),
              sustituir("ganancia_pct", displayName="Ganancia IOL % (sin comisiones)", unit="percent"),
              sustituir("peso_pct", displayName="Peso", unit="percent", decimals=1),
              sustituir("spread_pb", displayName="Spread (pb)", decimals=0),
              sustituir("ultima_operacion_s", displayName="Última operación", unit="s", decimals=0,
                        thresholds=umbrales(("green", None), ("yellow", 120), ("red", 600)), color={"mode": "thresholds"},
                        **{"custom.cellOptions": {"type": "color-text"}})]},
          options={"showHeader": True, "cellHeight": "sm"}),
    panel("table", "Operaciones de la cuenta", 0, 25, 14, 8, OPERACIONES_CUENTA,
          "Operaciones ejecutadas de los últimos 30 días. El monto incluye la comisión: en una compra es lo pagado y en una venta, lo cobrado.",
          transformations=[{"id": "organize", "options": {"indexByName": {
              "_time": 0, "simbolo": 1, "tipo": 2, "lado": 3, "moneda": 4, "cantidad": 5, "precio": 6, "monto": 7, "comision": 8}}}],
          fieldConfig={"defaults": {"custom": {"align": "right"}, "decimals": 2}, "overrides": [
              sustituir("_time", displayName="Hora", unit="dateTimeAsLocal", **{"custom.align": "left"}),
              sustituir("simbolo", displayName="Símbolo", **{"custom.align": "left"}),
              sustituir("tipo", displayName="Tipo", **{"custom.align": "left"}),
              sustituir("lado", displayName="Lado", **{"custom.align": "left"}),
              sustituir("moneda", displayName="Moneda"),
              sustituir("cantidad", displayName="Cantidad", decimals=0),
              sustituir("precio", displayName="Precio"),
              sustituir("monto", displayName="Monto con comisión"),
              sustituir("comision", displayName="Comisión", color={"mode": "fixed", "fixedColor": "orange"},
                        **{"custom.cellOptions": {"type": "color-text"}})]},
          options={"showHeader": True, "cellHeight": "sm"}),
    panel("timeseries", "Comisiones acumuladas", 14, 25, 10, 8, COMISIONES_ACUMULADAS,
          "Lo gastado en comisiones desde la primera operación de los últimos 30 días, en cada moneda.",
          fieldConfig={"defaults": {"unit": "locale", "decimals": 2, "custom": {"lineWidth": 2, "showPoints": "auto",
                                                                               "lineInterpolation": "stepAfter", "spanNulls": True}},
                       "overrides": [sustituir("ARS", displayName="Comisiones en pesos", decimals=0),
                                     sustituir("USD", displayName="Comisiones en dólares", **{"custom.axisPlacement": "right"})]},
          options={"legend": {"displayMode": "list", "placement": "bottom", "showLegend": True}, "tooltip": {"mode": "multi"}}),
    panel("timeseries", "Total de la cuenta", 0, 33, 12, 8, f"""
{B}
  |> range(start: v.timeRangeStart, stop: v.timeRangeStop)
  |> filter(fn: (r) => r._measurement == "portafolio" and (r._field == "total_ars" or r._field == "total_usd"))
  |> map(fn: (r) => ({{_time: r._time, _field: r._field, _value: r._value}}))
  |> group(columns: ["_field"])
""", "Una foto cada 5 min y otra por cada clic en Actualizar.",
          fieldConfig={"defaults": {"unit": "locale", "decimals": 0, "custom": {"lineWidth": 2, "showPoints": "always", "spanNulls": True}},
                       "overrides": [sustituir("total_ars", displayName="Total en pesos"),
                                     sustituir("total_usd", displayName="Total en dólares MEP", decimals=2,
                                               **{"custom.axisPlacement": "right"})]},
          options={"legend": {"displayMode": "list", "placement": "bottom", "showLegend": True}, "tooltip": {"mode": "multi"}}),
    panel("timeseries", "Ganancia por moneda según IOL (sin comisiones)", 12, 33, 12, 8, f"""
{B}
  |> range(start: v.timeRangeStart, stop: v.timeRangeStop)
  |> filter(fn: (r) => r._measurement == "portafolio" and (r._field == "ganancia_pesos" or r._field == "ganancia_dolares"))
  |> map(fn: (r) => ({{_time: r._time, _field: r._field, _value: r._value}}))
  |> group(columns: ["_field"])
""", "Ganancia de las posiciones compradas en cada moneda, con los precios que informa IOL en cada foto. IOL no descuenta las comisiones: la ganancia neta está en la fila de cada moneda.",
          fieldConfig={"defaults": {"unit": "locale", "decimals": 0, "custom": {"lineWidth": 2, "showPoints": "always", "spanNulls": True}},
                       "overrides": [sustituir("ganancia_pesos", displayName="Ganancia en pesos"),
                                     sustituir("ganancia_dolares", displayName="Ganancia en dólares", decimals=2,
                                               **{"custom.axisPlacement": "right"})]},
          options={"legend": {"displayMode": "list", "placement": "bottom", "showLegend": True}, "tooltip": {"mode": "multi"}}),
]

# ─── Tablero 4: decisión ───────────────────────────────────────────────────────

FIN = 'import "date"\nimport "array"\nfin = v.timeRangeStop\n'
MEDIO = FIN + f"""
cot = (desde, hasta) => {B}
  |> range(start: date.sub(d: desde, from: fin), stop: date.sub(d: hasta, from: fin))
  |> filter(fn: (r) => r._measurement == "cotizacion" and (r._field == "bid" or r._field == "ask") and {MERCADOS})
  |> pivot(rowKey: ["_time"], columnKey: ["_field"], valueColumn: "_value")
  |> filter(fn: (r) => exists r.bid and exists r.ask and r.bid > 0.0 and r.ask >= r.bid)
  |> map(fn: (r) => ({{r with _value: (r.bid + r.ask) / 2.0}}))
fila = (tablas, campo) => tablas |> map(fn: (r) => ({{mercado: r.mercado, simbolo: r.simbolo, _field: campo, _value: r._value}})) |> group()
actual = cot(desde: 3m, hasta: 0s) |> last()
ventana = cot(desde: 30m, hasta: 0s)
vacio = array.from(rows: [
  {{mercado: "_", simbolo: "_", _field: "m5", _value: 1.0}}, {{mercado: "_", simbolo: "_", _field: "m15", _value: 1.0}},
  {{mercado: "_", simbolo: "_", _field: "m60", _value: 1.0}}, {{mercado: "_", simbolo: "_", _field: "media30", _value: 1.0}},
  {{mercado: "_", simbolo: "_", _field: "desvio30", _value: 1.0}}])
union(tables: [vacio,
    fila(tablas: actual, campo: "medio"),
    actual |> map(fn: (r) => ({{mercado: r.mercado, simbolo: r.simbolo, _field: "spread_pb", _value: (r.ask - r.bid) / r._value * 10000.0}})) |> group(),
    actual |> map(fn: (r) => ({{mercado: r.mercado, simbolo: r.simbolo, _field: "antiguedad_s", _value: float(v: int(v: now()) - int(v: r._time)) / 1000000000.0}})) |> group(),
    fila(tablas: cot(desde: 6m, hasta: 4m) |> last(), campo: "m5"),
    fila(tablas: cot(desde: 16m, hasta: 14m) |> last(), campo: "m15"),
    fila(tablas: cot(desde: 62m, hasta: 58m) |> last(), campo: "m60"),
    fila(tablas: ventana |> mean(), campo: "media30"),
    fila(tablas: ventana |> stddev(), campo: "desvio30")])
  |> pivot(rowKey: ["mercado", "simbolo"], columnKey: ["_field"], valueColumn: "_value")
  |> filter(fn: (r) => r.simbolo != "_" and exists r.medio)
  |> map(fn: (r) => ({{r with r5: (r.medio / r.m5 - 1.0) * 100.0, r15: (r.medio / r.m15 - 1.0) * 100.0,
      r60: (r.medio / r.m60 - 1.0) * 100.0, z30: (r.medio - r.media30) / r.desvio30}}))
  |> map(fn: (r) => ({{r with costo_pb: r.spread_pb + 2.0 * {COMISION} * 10000.0}}))
  |> map(fn: (r) => ({{r with costos15: r.r15 * 100.0 / r.costo_pb}}))
  |> keep(columns: ["simbolo", "mercado", "medio", "spread_pb", "costo_pb", "r5", "r15", "r60", "costos15", "z30", "antiguedad_s"])
  |> sort(columns: ["r15"], desc: true)
"""
PRESION = FIN + f"""
ops = (desde) => {B}
  |> range(start: date.sub(d: desde, from: fin), stop: fin)
  |> filter(fn: (r) => r._measurement == "operacion" and {MERCADOS})
suma = (desde, campo, nombre) => ops(desde: desde)
  |> filter(fn: (r) => r._field == campo)
  |> sum()
  |> map(fn: (r) => ({{mercado: r.mercado, simbolo: r.simbolo, _field: nombre, _value: float(v: r._value)}}))
  |> group()
cuenta = (lado, nombre) => ops(desde: 15m)
  |> filter(fn: (r) => r._field == "lado")
  |> filter(fn: (r) => r._value == lado)
  |> count()
  |> map(fn: (r) => ({{mercado: r.mercado, simbolo: r.simbolo, _field: nombre, _value: float(v: r._value)}}))
  |> group()
vacio = array.from(rows: [
  {{mercado: "_", simbolo: "_", _field: "compra", _value: 0.0}}, {{mercado: "_", simbolo: "_", _field: "venta", _value: 0.0}},
  {{mercado: "_", simbolo: "_", _field: "ops_compra", _value: 0.0}}, {{mercado: "_", simbolo: "_", _field: "ops_venta", _value: 0.0}},
  {{mercado: "_", simbolo: "_", _field: "compra_sesion", _value: 0.0}}, {{mercado: "_", simbolo: "_", _field: "venta_sesion", _value: 0.0}},
  {{mercado: "_", simbolo: "_", _field: "minutos", _value: 0.0}}, {{mercado: "_", simbolo: "_", _field: "libro", _value: 0.0}}])
inicio = ops(desde: 12h)
  |> filter(fn: (r) => r._field == "precio")
  |> first()
  |> map(fn: (r) => ({{mercado: r.mercado, simbolo: r.simbolo, _field: "minutos", _value: float(v: int(v: fin) - int(v: r._time)) / 60000000000.0}}))
  |> group()
libro = {B}
  |> range(start: date.sub(d: 3m, from: fin), stop: fin)
  |> filter(fn: (r) => r._measurement == "cotizacion" and (r._field == "profundidad_bid" or r._field == "profundidad_ask") and {MERCADOS})
  |> last()
  |> pivot(rowKey: ["_time"], columnKey: ["_field"], valueColumn: "_value")
  |> map(fn: (r) => ({{mercado: r.mercado, simbolo: r.simbolo, _field: "libro",
      _value: (r.profundidad_bid - r.profundidad_ask) / (r.profundidad_bid + r.profundidad_ask) * 100.0}}))
  |> group()
union(tables: [vacio, suma(desde: 15m, campo: "volumen_compra", nombre: "compra"), suma(desde: 15m, campo: "volumen_venta", nombre: "venta"),
    cuenta(lado: 1.0, nombre: "ops_compra"), cuenta(lado: -1.0, nombre: "ops_venta"),
    suma(desde: 12h, campo: "volumen_compra", nombre: "compra_sesion"), suma(desde: 12h, campo: "volumen_venta", nombre: "venta_sesion"),
    inicio, libro])
  |> pivot(rowKey: ["mercado", "simbolo"], columnKey: ["_field"], valueColumn: "_value")
  |> filter(fn: (r) => r.simbolo != "_" and exists r.compra_sesion)
  |> map(fn: (r) => ({{r with volumen_15m: r.compra + r.venta,
      desequilibrio_15m: (r.compra - r.venta) / (r.compra + r.venta) * 100.0,
      desequilibrio_sesion: (r.compra_sesion - r.venta_sesion) / (r.compra_sesion + r.venta_sesion) * 100.0,
      volumen_relativo: (r.compra + r.venta) / ((r.compra_sesion + r.venta_sesion) * 15.0 / r.minutos)}}))
  |> keep(columns: ["simbolo", "mercado", "ops_compra", "ops_venta", "compra", "venta", "desequilibrio_15m", "desequilibrio_sesion", "volumen_relativo", "libro"])
  |> sort(columns: ["volumen_relativo"], desc: true)
"""

ENLACE_DECISION = [{"title": "Analizar ${__data.fields.simbolo}",
                    "url": "/d/hackaiol-decision?${__url_time_range}&var-instrumento=${__data.fields.mercado}:${__data.fields.simbolo}&var-intervalo=${intervalo}&var-mercado=${mercado}"}]
GUIA = """**Cómo leer este tablero.** Todo se mide sobre el **precio medio** entre compra y venta: el último precio rebota entre las dos puntas y exagera los movimientos.

* **Spread (pb):** diferencia entre compra y venta (100 pb = 1 %). En este simulador ronda 40 pb.
* **Costo ida y vuelta (pb):** spread más la comisión de compra y la de venta ({com} cada una). Es lo que un precio tiene que subir para que comprar y vender deje ganancia: unos 140 pb.
* **Retorno 5/15/60 min:** cambio del precio medio. **En costos** divide el retorno a 15 min por el costo de ida y vuelta: un valor mayor a 1 indica un movimiento que habría dejado ganancia neta.
* **z 30 min:** distancia del precio medio a su media de 30 min en desvíos. Un |z| alto marca un precio estirado.
* **Operaciones y volumen comprador / vendedor:** la regla del tick asigna cada operación a quien la inició (suba = comprador, baja = vendedor). El MCP no informa cuántas personas hay detrás.
* **Desequilibrio:** (compra − venta) / total. +100 % es todo comprador; −100 %, todo vendedor.
* **Volumen relativo:** volumen de los últimos 15 min frente al ritmo promedio de la rueda. Más de 1,5 indica actividad inusual.
* **Libro:** cantidades de los cinco niveles de compra frente a los de venta.

El tablero mide; no da órdenes. Mover el selector de tiempo recalcula todo al cierre elegido.""".replace("{com}", COMISION_TEXTO)

_id = 300
decision = [
    panel("text", "Guía", 0, 0, 8, 13, [], options={"mode": "markdown", "content": GUIA}),
    panel("table", "Precio medio y movimiento", 8, 0, 16, 13, MEDIO,
          "Retornos del precio medio al cierre del rango elegido. Un clic en el símbolo lo analiza abajo.",
          fieldConfig={"defaults": {"custom": {"align": "right", "filterable": True}, "decimals": 2}, "overrides": [
              sustituir("simbolo", displayName="Símbolo", links=ENLACE_DECISION, **{"custom.align": "left"}),
              sustituir("mercado", displayName="Mercado", **{"custom.align": "left"}),
              sustituir("medio", displayName="Precio medio"),
              sustituir("spread_pb", displayName="Spread (pb)", decimals=1),
              sustituir("costo_pb", displayName="Costo ida y vuelta (pb)", decimals=0),
              *[sustituir(c, displayName=n, unit="percent", thresholds=umbrales(("red", None), ("text", -0.05), ("green", 0.05)),
                          color={"mode": "thresholds"}, **{"custom.cellOptions": {"type": "color-text"}})
                for c, n in (("r5", "5 min"), ("r15", "15 min"), ("r60", "60 min"))],
              sustituir("costos15", displayName="15 min en costos", decimals=1,
                        thresholds=umbrales(("red", None), ("text", -1), ("green", 1)), color={"mode": "thresholds"},
                        **{"custom.cellOptions": {"type": "color-background", "mode": "basic"}}),
              sustituir("z30", displayName="z 30 min", decimals=1,
                        thresholds=umbrales(("orange", None), ("text", -2), ("orange", 2)), color={"mode": "thresholds"},
                        **{"custom.cellOptions": {"type": "color-text"}}),
              sustituir("antiguedad_s", displayName="Antigüedad", unit="s", decimals=0)]},
          options={"showHeader": True, "cellHeight": "sm"}),
    panel("table", "Presión compradora y vendedora · últimos 15 min", 0, 13, 24, 11, PRESION,
          "Ordenada por volumen relativo: arriba, las acciones con más actividad que su promedio de la rueda.",
          fieldConfig={"defaults": {"custom": {"align": "right", "filterable": True}, "decimals": 0}, "overrides": [
              sustituir("simbolo", displayName="Símbolo", links=ENLACE_DECISION, **{"custom.align": "left"}),
              sustituir("mercado", displayName="Mercado", **{"custom.align": "left"}),
              sustituir("ops_compra", displayName="Operaciones compradoras"),
              sustituir("ops_venta", displayName="Operaciones vendedoras"),
              sustituir("compra", displayName="Volumen comprador"), sustituir("venta", displayName="Volumen vendedor"),
              *[sustituir(c, displayName=n, unit="percent", decimals=0,
                          thresholds=umbrales(("red", None), ("text", -20), ("green", 20)), color={"mode": "thresholds"},
                          **{"custom.cellOptions": {"type": "color-text"}})
                for c, n in (("desequilibrio_15m", "Desequilibrio 15 min"), ("desequilibrio_sesion", "Desequilibrio rueda"),
                             ("libro", "Desequilibrio libro"))],
              sustituir("volumen_relativo", displayName="Volumen relativo", decimals=2,
                        thresholds=umbrales(("text", None), ("orange", 1.5)), color={"mode": "thresholds"},
                        **{"custom.cellOptions": {"type": "color-background", "mode": "basic"}})]},
          options={"showHeader": True, "cellHeight": "sm"}),

    panel("timeseries", "${instrumento} · precio medio, VWAP y promedio de compra", 0, 24, 12, 9, SELD + f"""
medio = {B}
  |> range(start: v.timeRangeStart, stop: v.timeRangeStop)
  |> filter(fn: (r) => r._measurement == "cotizacion" and r.mercado == sel[0] and r.simbolo == sel[1] and (r._field == "bid" or r._field == "ask"))
  |> pivot(rowKey: ["_time"], columnKey: ["_field"], valueColumn: "_value")
  |> map(fn: (r) => ({{_time: r._time, _field: "medio", _value: (r.bid + r.ask) / 2.0}}))
vwap = {B}
  |> range(start: date.truncate(t: v.timeRangeStop, unit: 1d), stop: v.timeRangeStop)
  |> filter(fn: (r) => r._measurement == "operacion" and r.mercado == sel[0] and r.simbolo == sel[1] and (r._field == "precio" or r._field == "volumen"))
  |> pivot(rowKey: ["_time"], columnKey: ["_field"], valueColumn: "_value")
  |> filter(fn: (r) => exists r.volumen and exists r.precio)
  |> map(fn: (r) => ({{_time: r._time, pv: r.precio * r.volumen, v: r.volumen}}))
  |> cumulativeSum(columns: ["pv", "v"])
  |> map(fn: (r) => ({{_time: r._time, _field: "vwap", _value: r.pv / r.v}}))
  |> aggregateWindow(every: v.windowPeriod, fn: last, createEmpty: false)
  |> map(fn: (r) => ({{_time: r._time, _field: "vwap", _value: r._value}}))
promedio = {B}
  |> range(start: v.timeRangeStart, stop: v.timeRangeStop)
  |> filter(fn: (r) => r._measurement == "posicion" and r.mercado == sel[0] and r.simbolo == sel[1] and r._field == "precio_promedio")
  |> map(fn: (r) => ({{_time: r._time, _field: "promedio", _value: r._value}}))
union(tables: [medio, vwap, promedio]) |> group(columns: ["_field"]) |> sort(columns: ["_time"])
""", "VWAP: precio promedio ponderado por volumen desde el inicio de la rueda. El promedio de compra aparece solo si hay posición (en pesos).",
          fieldConfig={"defaults": {"custom": {"lineWidth": 1, "showPoints": "never", "spanNulls": True}}, "overrides": [
              sustituir("medio", displayName="Precio medio", color={"mode": "fixed", "fixedColor": "#8ab8ff"}),
              sustituir("vwap", displayName="VWAP", color={"mode": "fixed", "fixedColor": "orange"}, **{"custom.lineWidth": 2}),
              sustituir("promedio", displayName="Promedio de compra", color={"mode": "fixed", "fixedColor": "purple"},
                        **{"custom.lineStyle": {"fill": "dash", "dash": [8, 4]}})]},
          options={"legend": {"displayMode": "list", "placement": "bottom", "showLegend": True}, "tooltip": {"mode": "multi"}}),
    panel("timeseries", "${instrumento} · volumen comprador y vendedor por ${intervalo}", 12, 24, 12, 9, SELD + f"""
base = {B}
  |> range(start: date.truncate(t: v.timeRangeStop, unit: 1d), stop: v.timeRangeStop)
  |> filter(fn: (r) => r._measurement == "operacion" and r.mercado == sel[0] and r.simbolo == sel[1])
compra = base |> filter(fn: (r) => r._field == "volumen_compra") |> aggregateWindow(every: ${{intervalo}}, fn: sum, createEmpty: false, timeSrc: "_start")
venta = base |> filter(fn: (r) => r._field == "volumen_venta") |> aggregateWindow(every: ${{intervalo}}, fn: sum, createEmpty: false, timeSrc: "_start")
  |> map(fn: (r) => ({{r with _value: -r._value}}))
neto = base
  |> filter(fn: (r) => r._field == "volumen_compra" or r._field == "volumen_venta")
  |> map(fn: (r) => ({{_time: r._time, _value: if r._field == "volumen_compra" then r._value else -r._value}}))
  |> sort(columns: ["_time"])
  |> cumulativeSum()
  |> aggregateWindow(every: ${{intervalo}}, fn: last, createEmpty: false, timeSrc: "_start")
  |> set(key: "_field", value: "neto")
union(tables: [compra, venta, neto])
  |> range(start: v.timeRangeStart, stop: v.timeRangeStop)
  |> map(fn: (r) => ({{_time: r._time, _field: r._field, _value: r._value}}))
  |> group(columns: ["_field"])
""", "Barras: volumen iniciado por compradores (arriba) y por vendedores (abajo). Línea: flujo neto acumulado de la rueda.",
          fieldConfig={"defaults": {"custom": {"drawStyle": "bars", "fillOpacity": 70, "lineWidth": 1}}, "overrides": [
              sustituir("volumen_compra", displayName="Comprador", color={"mode": "fixed", "fixedColor": "green"}),
              sustituir("volumen_venta", displayName="Vendedor", color={"mode": "fixed", "fixedColor": "red"}),
              sustituir("neto", displayName="Flujo neto acumulado", color={"mode": "fixed", "fixedColor": "#8ab8ff"},
                        **{"custom.drawStyle": "line", "custom.fillOpacity": 0, "custom.lineWidth": 2, "custom.axisPlacement": "right"})]},
          options={"legend": {"displayMode": "list", "placement": "bottom", "showLegend": True}, "tooltip": {"mode": "multi"}}),
    panel("timeseries", "${instrumento} · desequilibrio del libro (%)", 0, 33, 12, 7, SEL + f"""
{B}
  |> range(start: v.timeRangeStart, stop: v.timeRangeStop)
  |> filter(fn: (r) => r._measurement == "cotizacion" and r.mercado == sel[0] and r.simbolo == sel[1] and (r._field == "profundidad_bid" or r._field == "profundidad_ask"))
  |> pivot(rowKey: ["_time"], columnKey: ["_field"], valueColumn: "_value")
  |> map(fn: (r) => ({{_time: r._time, _value: (r.profundidad_bid - r.profundidad_ask) / (r.profundidad_bid + r.profundidad_ask) * 100.0}}))
""", "Positivo: hay más cantidad esperando para comprar que para vender en los cinco niveles.",
          fieldConfig={"defaults": {"unit": "percent", "displayName": "Libro", "custom": {"lineWidth": 1, "fillOpacity": 20,
                                    "gradientMode": "scheme", "showPoints": "never"},
                                    "color": {"mode": "continuous-RdYlGr"}, "min": -60, "max": 60}, "overrides": []},
          options={"legend": {"showLegend": False}, "tooltip": {"mode": "single"}}),
    panel("timeseries", "${instrumento} · operaciones por ${intervalo}", 12, 33, 12, 7, SEL + f"""
{B}
  |> range(start: v.timeRangeStart, stop: v.timeRangeStop)
  |> filter(fn: (r) => r._measurement == "operacion" and r.mercado == sel[0] and r.simbolo == sel[1] and r._field == "lado")
  |> map(fn: (r) => ({{_time: r._time, _field: if r._value > 0.0 then "compradoras" else if r._value < 0.0 then "vendedoras" else "sin dato", _value: 1}}))
  |> group(columns: ["_field"])
  |> aggregateWindow(every: ${{intervalo}}, fn: sum, createEmpty: false, timeSrc: "_start")
""", "Cantidad de operaciones según quién las inició.",
          fieldConfig={"defaults": {"custom": {"drawStyle": "bars", "fillOpacity": 70, "stacking": {"mode": "normal"}}}, "overrides": [
              sustituir("compradoras", color={"mode": "fixed", "fixedColor": "green"}),
              sustituir("vendedoras", color={"mode": "fixed", "fixedColor": "red"}),
              sustituir("sin dato", color={"mode": "fixed", "fixedColor": "gray"})]},
          options={"legend": {"displayMode": "list", "placement": "bottom", "showLegend": True}, "tooltip": {"mode": "multi"}}),
]

# ─── Tablero 5: operador simulado ──────────────────────────────────────────────

GUIA_SIMULACION = f"""**Operador simulado.** `operador_simulado.py` opera en papel con las cotizaciones en vivo: no manda órdenes a IOL.
Cada cartera prueba dos estrategias con el mismo capital:

* **Cada minuto:** compra con todo el efectivo y al minuto siguiente vende todo, sin parar.
* **Mantener:** compra una vez y no vuelve a operar.

Compra a la punta vendedora, vende a la compradora y paga la comisión medida en la cuenta: {COMISION_TEXTO} por operación.

* **Como IOL:** ganancia de las ventas más la abierta al último precio, sin restar comisiones. Es lo que muestra IOL.
* **Neta:** lo que queda si se vende ya, después de todas las comisiones y del spread.
* **Comisiones:** lo que cobró IOL. La brecha entre las dos rentabilidades es el costo de operar."""

RESUMEN_SIMULACION = f"""
{B}
  |> range(start: -7d)
  |> filter(fn: (r) => r._measurement == "simulacion")
  |> last()
  |> map(fn: (r) => ({{estrategia: r.estrategia, simbolo: r.simbolo, moneda: r.moneda, _field: r._field, _value: float(v: r._value)}}))
  |> group()
  |> pivot(rowKey: ["estrategia", "simbolo", "moneda"], columnKey: ["_field"], valueColumn: "_value")
  |> map(fn: (r) => ({{r with brecha_pct: r.rentabilidad_iol_pct - r.rentabilidad_neta_pct}}))
  |> keep(columns: ["simbolo", "estrategia", "moneda", "capital", "operaciones", "comisiones", "spread_pagado", "resultado_iol", "resultado_neto", "rentabilidad_iol_pct", "rentabilidad_neta_pct", "brecha_pct"])
  |> sort(columns: ["simbolo", "estrategia"])
"""


def serie_simulacion(campos):
    condicion = " or ".join(f'r._field == "{c}"' for c, _ in campos)
    nombres = " else ".join(f'if r._field == "{c}" then "{n}"' for c, n in campos) + ' else ""'
    return f"""
{B}
  |> range(start: v.timeRangeStart, stop: v.timeRangeStop)
  |> filter(fn: (r) => r._measurement == "simulacion" and ({condicion}))
  |> map(fn: (r) => ({{_time: r._time, _field: r.simbolo + " · " + r.estrategia + ({nombres}), _value: r._value}}))
  |> group(columns: ["_field"])
"""


_id = 400
simulacion = [
    panel("text", "Guía", 0, 0, 8, 10, [], options={"mode": "markdown", "content": GUIA_SIMULACION}),
    panel("table", "Resultado por estrategia", 8, 0, 16, 10, RESUMEN_SIMULACION,
          "Último estado de cada cartera simulada, en su moneda.",
          transformations=[{"id": "organize", "options": {"indexByName": {
              "simbolo": 0, "estrategia": 1, "moneda": 2, "capital": 3, "operaciones": 4, "comisiones": 5, "spread_pagado": 6,
              "resultado_iol": 7, "resultado_neto": 8, "rentabilidad_iol_pct": 9, "rentabilidad_neta_pct": 10, "brecha_pct": 11}}}],
          fieldConfig={"defaults": {"custom": {"align": "right"}, "decimals": 2}, "overrides": [
              sustituir("simbolo", displayName="Símbolo", **{"custom.align": "left"}),
              sustituir("estrategia", displayName="Estrategia", **{"custom.align": "left"}),
              sustituir("moneda", displayName="Moneda"),
              sustituir("capital", displayName="Capital", decimals=0),
              sustituir("operaciones", displayName="Operaciones", decimals=0),
              sustituir("comisiones", displayName="Cobrado por IOL", color={"mode": "fixed", "fixedColor": "orange"},
                        **{"custom.cellOptions": {"type": "color-text"}}),
              sustituir("spread_pagado", displayName="Spread pagado"),
              sustituir("resultado_iol", displayName="Resultado como IOL"),
              sustituir("resultado_neto", displayName="Resultado neto",
                        thresholds=umbrales(("red", None), ("green", 0)), color={"mode": "thresholds"},
                        **{"custom.cellOptions": {"type": "color-text"}}),
              sustituir("rentabilidad_iol_pct", displayName="Rentabilidad como IOL", unit="percent"),
              sustituir("rentabilidad_neta_pct", displayName="Rentabilidad neta", unit="percent",
                        thresholds=umbrales(("red", None), ("green", 0)), color={"mode": "thresholds"},
                        **{"custom.cellOptions": {"type": "color-text"}}),
              sustituir("brecha_pct", displayName="Costo de operar", unit="percent")]},
          options={"showHeader": True, "cellHeight": "sm"}),
    panel("timeseries", "Rentabilidad como la muestra IOL y la real (%)", 0, 10, 24, 9,
          serie_simulacion((("rentabilidad_iol_pct", " · como IOL"), ("rentabilidad_neta_pct", " · neta"))),
          "Línea punteada: como la muestra IOL, sin comisiones. Línea llena: lo que realmente queda.",
          fieldConfig={"defaults": {"unit": "percent", "decimals": 2, "custom": {"lineWidth": 2, "spanNulls": True}},
                       "overrides": [{"matcher": {"id": "byRegexp", "options": ".*como IOL$"},
                                      "properties": [{"id": "custom.lineStyle", "value": {"fill": "dash", "dash": [8, 6]}}]}]},
          options={"legend": {"displayMode": "table", "placement": "right", "showLegend": True, "calcs": ["lastNotNull"]},
                   "tooltip": {"mode": "multi"}}),
    panel("timeseries", "Cobrado por IOL (% del capital)", 0, 19, 12, 8,
          serie_simulacion((("comisiones_pct", ""),)),
          "Comisiones acumuladas de cada cartera como porcentaje de su capital inicial.",
          fieldConfig={"defaults": {"unit": "percent", "decimals": 2, "custom": {"lineWidth": 2, "lineInterpolation": "stepAfter",
                                                                                "spanNulls": True}}},
          options={"legend": {"displayMode": "list", "placement": "bottom", "showLegend": True}, "tooltip": {"mode": "multi"}}),
    panel("table", "Operaciones simuladas", 12, 19, 12, 8, f"""
{B}
  |> range(start: -12h)
  |> filter(fn: (r) => r._measurement == "simulacion_operacion")
  |> pivot(rowKey: ["_time"], columnKey: ["_field"], valueColumn: "_value")
  |> group()
  |> keep(columns: ["_time", "simbolo", "estrategia", "lado", "cantidad", "precio", "medio", "comision", "excede_mejor_punta"])
  |> sort(columns: ["_time"], desc: true)
""", "Precio de ejecución contra el precio medio del momento. «Excede la mejor punta» marca órdenes más grandes que la cantidad publicada en esa punta.",
          transformations=[{"id": "organize", "options": {"indexByName": {
              "_time": 0, "simbolo": 1, "estrategia": 2, "lado": 3, "cantidad": 4, "precio": 5, "medio": 6, "comision": 7,
              "excede_mejor_punta": 8}}}],
          fieldConfig={"defaults": {"custom": {"align": "right"}, "decimals": 2}, "overrides": [
              sustituir("_time", displayName="Hora", unit="dateTimeAsLocal", **{"custom.align": "left"}),
              sustituir("simbolo", displayName="Símbolo", **{"custom.align": "left"}),
              sustituir("estrategia", displayName="Estrategia", **{"custom.align": "left"}),
              sustituir("lado", displayName="Lado", **{"custom.align": "left"}),
              sustituir("cantidad", displayName="Cantidad", decimals=0),
              sustituir("precio", displayName="Precio"), sustituir("medio", displayName="Precio medio"),
              sustituir("comision", displayName="Comisión", color={"mode": "fixed", "fixedColor": "orange"},
                        **{"custom.cellOptions": {"type": "color-text"}}),
              sustituir("excede_mejor_punta", displayName="Excede la mejor punta")]},
          options={"showHeader": True, "cellHeight": "sm"}),
]

enlaces = [{"title": "Mercado en vivo", "type": "link", "url": "/d/hackaiol-mercado", "icon": "dashboard"},
           {"title": "Decisión", "type": "link", "url": "/d/hackaiol-decision", "icon": "dashboard"},
           {"title": "Portafolio", "type": "link", "url": "/d/hackaiol-portafolio", "icon": "dashboard"},
           {"title": "Verificación", "type": "link", "url": "/d/hackaiol-verificacion", "icon": "dashboard"},
           {"title": "Simulación", "type": "link", "url": "/d/hackaiol-simulacion", "icon": "dashboard"}]


def menos(titulo):
    return [e for e in enlaces if e["title"] != titulo]


boton = {"title": "⟳ Actualizar portafolio", "type": "link", "url": ACTUALIZAR, "icon": "sync", "targetBlank": False}
DESTINO.mkdir(parents=True, exist_ok=True)
for nombre, contenido in (
    ("mercado-en-vivo.json", tablero("hackaiol-mercado", "HackaIOL · Mercado en vivo", vivo, VARIABLES, enlaces=menos("Mercado en vivo"))),
    ("decision.json", tablero("hackaiol-decision", "HackaIOL · Decisión", decision, VARIABLES, enlaces=menos("Decisión"), refresco="30s")),
    ("portafolio.json", tablero("hackaiol-portafolio", "HackaIOL · Portafolio", portafolio, [], desde="now-90m",
                                enlaces=[boton, *menos("Portafolio")])),
    ("verificacion.json", tablero("hackaiol-verificacion", "HackaIOL · Verificación del mercado", verificacion, [],
                                  desde="now-3h", enlaces=menos("Verificación"))),
    ("simulacion.json", tablero("hackaiol-simulacion", "HackaIOL · Simulación: IOL frente a lo real", simulacion, [],
                                desde="now-30m", enlaces=menos("Simulación"))),
):
    (DESTINO / nombre).write_text(json.dumps(contenido, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(nombre, len(contenido["panels"]), "paneles")
