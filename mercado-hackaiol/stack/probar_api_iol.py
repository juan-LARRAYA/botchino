"""Comprueba si la API de IOL (REST y WebSocket) entrega el mercado simulado de HackaIOL.

Lee IOL_USUARIO e IOL_CLAVE de stack/.env, pide un token, consulta algunas cotizaciones por REST,
escucha el WebSocket durante unos segundos y compara los precios con la última cotización del MCP
guardada en InfluxDB. Solo usa rutas de lectura: no envía órdenes. Nunca muestra la clave ni el token.

Uso:  ~/envs/ciencia/bin/python -B stack/probar_api_iol.py [--segundos 30]
"""
import argparse
import asyncio
import json
import sys
from datetime import datetime
from pathlib import Path

import httpx
import websockets

API = "https://api.iolinversiones.com"
WS = "wss://stream-marketdata.invertironline.com"
ENTORNO = Path(__file__).resolve().parent / ".env"
# (símbolo, mercado, plazo) que se piden por REST y por WebSocket. El MCP informa plazo T1 para estas acciones.
MUESTRA = [("GGAL", "BCBA", "T1"), ("GGAL", "BCBA", "T0"), ("YPFD", "BCBA", "T1"), ("MELI", "BCBA", "T1"),
           ("AAPL", "NASDAQ", "T1"), ("KO", "NYSE", "T1")]


def leer_entorno():
    valores = {}
    for linea in ENTORNO.read_text(encoding="utf-8").splitlines():
        if "=" in linea and not linea.lstrip().startswith("#"):
            clave, valor = linea.split("=", 1)
            valores[clave.strip()] = valor.strip().strip('"').strip("'")
    return valores


def ultimo_precio_mcp(entorno):
    """Última cotización del MCP por instrumento, leída de InfluxDB."""
    consulta = '''from(bucket: "%s") |> range(start: -30m)
  |> filter(fn: (r) => r._measurement == "cotizacion" and r._field == "precio") |> last()
  |> keep(columns: ["_time", "_value", "mercado", "simbolo"])''' % entorno.get("INFLUX_BUCKET", "mercado")
    try:
        r = httpx.post(f"http://127.0.0.1:8086/api/v2/query?org={entorno['INFLUX_ORG']}", timeout=20,
                       headers={"Authorization": f"Token {entorno['INFLUX_TOKEN']}", "Accept": "application/csv",
                                "Content-Type": "application/json"},
                       json={"query": consulta, "dialect": {"annotations": []}})
        r.raise_for_status()
    except (httpx.HTTPError, KeyError) as e:
        print(f"No se pudo leer InfluxDB ({type(e).__name__}); se omite la comparación con el MCP.")
        return {}
    filas = [l.split(",") for l in r.text.splitlines() if l.strip()]
    if not filas:
        return {}
    cab = filas[0]
    precios = {}
    for f in filas[1:]:
        d = dict(zip(cab, f))
        precios[(d.get("simbolo"), d.get("mercado"))] = (float(d["_value"]), d["_time"])
    return precios


def token(cliente, usuario, clave):
    r = cliente.post(f"{API}/auth/token", json={"grant_type": "password", "username": usuario, "password": clave})
    cuerpo = r.json() if r.headers.get("content-type", "").startswith("application/json") else {}
    if r.status_code != 200 or not (cuerpo.get("data") or {}).get("access_token"):
        error = (cuerpo.get("error") or {}).get("message") or r.text[:200]
        sys.exit(f"La API rechazó el inicio de sesión (HTTP {r.status_code}): {error}")
    print(f"Sesión iniciada en la API. El token vence a las {cuerpo['data'].get('expires_at')}.")
    return cuerpo["data"]["access_token"]


def probar_rest(cliente, mcp):
    print("\n== REST: cotización de cada instrumento")
    print(f"{'instrumento':<20}{'API':>12}{'actualizada':>28}{'MCP':>12}{'diferencia':>12}")
    fechas = set()
    for simbolo, mercado, plazo in MUESTRA:
        r = cliente.get(f"{API}/broker/market-data/{simbolo}/quote", params={"market": mercado, "term": plazo})
        if r.status_code != 200:
            print(f"{simbolo}|{mercado}|{plazo:<6} HTTP {r.status_code}: {r.text[:120]}")
            continue
        d = r.json().get("data") or {}
        precio = (d.get("prices") or {}).get("current")
        hora = d.get("last_updated") or ""
        fechas.add(hora[:10])
        ref = mcp.get((simbolo, mercado))
        dif = f"{(precio / ref[0] - 1) * 100:+.2f} %" if ref and precio else "—"
        print(f"{simbolo + '|' + mercado + '|' + plazo:<20}{precio!s:>12}{hora:>28}{(ref[0] if ref else '—')!s:>12}{dif:>12}")
    return fechas


def probar_screener(cliente):
    print("\n== REST: screener (muchos activos en una solicitud)")
    r = cliente.get(f"{API}/broker/assets/panels", params={"country": "AR", "asset_type": "Acciones"})
    paneles = (r.json().get("data") or []) if r.status_code == 200 else []
    print("Paneles de acciones argentinas:", ", ".join(p.get("id", "?") for p in paneles) or f"HTTP {r.status_code}")
    for panel in [p.get("id") for p in paneles][:2]:
        r = cliente.get(f"{API}/broker/market-data/screener",
                        params={"country": "AR", "asset_type": "Acciones", "panel": panel, "term": "T1"})
        if r.status_code != 200:
            print(f"  {panel}: HTTP {r.status_code}")
            continue
        datos = r.json().get("data") or []
        ejemplo = next((x for x in datos if (x.get("instrument") or {}).get("symbol") == "GGAL"), datos[0] if datos else None)
        print(f"  {panel}: {len(datos)} activos en una solicitud. Ejemplo: "
              f"{json.dumps(ejemplo, ensure_ascii=False)[:220] if ejemplo else '—'}")


async def probar_websocket(access_token, segundos):
    print(f"\n== WebSocket: {segundos} s de escucha")
    titulos = [f"{s}|{m}|{p}" for s, m, p in MUESTRA]
    cuenta, ejemplos = {}, {}
    try:
        async with websockets.connect(WS, open_timeout=15, ping_interval=None) as ws:
            await ws.send(json.dumps({"action": "auth_token", "token": access_token}))
            print("Autenticación:", (await asyncio.wait_for(ws.recv(), 15))[:200])
            await ws.send(json.dumps({"action": "subscribe", "trades": titulos, "quotes": titulos, "order_book": []}))
            fin = asyncio.get_running_loop().time() + segundos
            proximo_ping = asyncio.get_running_loop().time() + 15
            while (ahora := asyncio.get_running_loop().time()) < fin:
                if ahora >= proximo_ping:
                    await ws.send(json.dumps({"action": "ping"}))
                    proximo_ping = ahora + 15
                try:
                    mensaje = json.loads(await asyncio.wait_for(ws.recv(), min(fin, proximo_ping) - ahora + 0.1))
                except asyncio.TimeoutError:
                    continue
                tipo = mensaje.get("type", "?")
                cuenta[tipo] = cuenta.get(tipo, 0) + 1
                if tipo not in ejemplos or tipo in ("Error",):
                    ejemplos[tipo] = mensaje
            await ws.send(json.dumps({"action": "disconnect"}))
    except (OSError, websockets.WebSocketException, asyncio.TimeoutError) as e:
        print(f"No se pudo usar el WebSocket ({type(e).__name__}: {e}).")
    print("Mensajes por tipo (T operaciones, Q puntas):", cuenta or "ninguno")
    for tipo, m in ejemplos.items():
        print(f"  {tipo}: {json.dumps(m, ensure_ascii=False)[:260]}")
    return cuenta


def main():
    opciones = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    opciones.add_argument("--segundos", type=int, default=30, help="tiempo de escucha del WebSocket")
    args = opciones.parse_args()
    entorno = leer_entorno()
    usuario, clave = entorno.get("IOL_USUARIO"), entorno.get("IOL_CLAVE")
    if not usuario or not clave:
        sys.exit(f"Faltan IOL_USUARIO e IOL_CLAVE en {ENTORNO}. Escríbalos allí (el archivo no se sube al repositorio) "
                 "y vuelva a ejecutar.")
    mcp = ultimo_precio_mcp(entorno)
    with httpx.Client(timeout=20, headers={"Accept": "application/json"}) as cliente:
        acceso = token(cliente, usuario, clave)
        cliente.headers["Authorization"] = f"Bearer {acceso}"
        fechas = probar_rest(cliente, mcp)
        probar_screener(cliente)
    cuenta = asyncio.run(probar_websocket(acceso, args.segundos))
    hoy = datetime.now().strftime("%Y-%m-%d")
    print("\n== Conclusión")
    if hoy in fechas and cuenta.get("T"):
        print("La API entrega datos de hoy y el WebSocket envía operaciones: compare la columna diferencia para "
              "confirmar que es el mismo mercado que el MCP.")
    elif hoy in fechas:
        print("La REST tiene datos de hoy, pero el WebSocket no envió operaciones en la ventana de escucha.")
    else:
        print(f"La API no tiene datos de hoy ({', '.join(sorted(fechas)) or 'sin fechas'}): sirve el mercado real, "
              "no el simulado. Para HackaIOL sigue haciendo falta el MCP.")


if __name__ == "__main__":
    main()
