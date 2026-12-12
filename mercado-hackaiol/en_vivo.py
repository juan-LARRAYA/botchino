"""Releva cotizaciones y recupera intradiarios del simulador mediante el MCP de IOL."""

import argparse
import asyncio
from datetime import datetime, timezone
from hashlib import sha256
import json
from zoneinfo import ZoneInfo

from dashboard import BASE, escribir_atomico, main as publicar


def contenido(resultado):
    for dato in (getattr(resultado, "structured_content", None), getattr(resultado, "data", None)):
        if isinstance(dato, dict):
            return dato
    for item in getattr(resultado, "content", []):
        if getattr(item, "type", None) == "text":
            dato = json.loads(item.text)
            if isinstance(dato, dict):
                return dato
    raise ValueError("El MCP devolvió una respuesta sin datos estructurados.")


async def consultar(cliente, limite, nombre, argumentos, fin):
    async with limite:
        if datetime.now(fin.tzinfo) >= fin:
            return {"error": "sesion_cerrada"}
        try:
            return contenido(await cliente.call_tool(nombre, argumentos))
        except Exception as error:
            return {"error": type(error).__name__}


async def capturar(cliente, limite, activo, fecha, historico, fin):
    cotizacion = consultar(cliente, limite, "get_asset_quote", activo | {"term": "t1"}, fin)
    if historico:
        quote, intraday = await asyncio.gather(
            cotizacion,
            consultar(cliente, limite, "get_intraday_prices", activo | {"from_date": fecha, "to_date": fecha}, fin),
        )
    else:
        quote, intraday = await cotizacion, {}
    return activo | {"quote": quote, "intraday": intraday}


def coincide_con_sesion(fila, fecha, zona):
    trade = fila["quote"].get("trade") or {}
    hora = trade.get("timestamp")
    return bool(
        hora and datetime.fromisoformat(hora).astimezone(zona).date().isoformat() == fecha
        and any(s["date"] == fecha and s["trades"] for s in fila["intraday"].get("sessions", []))
    )


async def ejecutar(args, bruto, activos):
    zona = ZoneInfo(bruto["zona"])
    fecha = bruto["fecha"]
    fin = datetime.fromisoformat(f'{fecha}T{bruto["hasta"]}').replace(tzinfo=zona)
    if datetime.now(zona) >= fin:
        raise SystemExit("Ya terminó la ventana de captura.")
    try:
        from fastmcp import Client
    except ImportError:
        raise SystemExit("El lector en vivo requiere FastMCP. Consulte USO.md.") from None

    anterior = None
    registros = BASE / "registros"
    registros.mkdir(exist_ok=True)
    print("Autorice el cliente en el MCP del simulador. El lector usa consultas de mercado.", flush=True)
    async with Client(args.servidor, auth="oauth", timeout=15) as cliente:
        limite = asyncio.Semaphore(args.concurrencia)
        referencia = next((a for a in activos if a["market"] == "BCBA" and a["symbol"] == "GGAL"), activos[0])
        control = await capturar(cliente, limite, referencia, fecha, True, fin)
        if not coincide_con_sesion(control, fecha, zona):
            raise SystemExit("El servidor no devolvió operaciones de la sesión de HackaIOL solicitada.")
        ultimo_historico = -float("inf")
        errores = 0
        while datetime.now(zona) < fin:
            inicio = asyncio.get_running_loop().time()
            historico = inicio - ultimo_historico >= args.historico_cada
            try:
                filas = await asyncio.gather(*(capturar(cliente, limite, activo, fecha, historico, fin) for activo in activos))
                if historico:
                    ultimo_historico = inicio
                cotizadas = sum(bool(fila["quote"].get("trade")) for fila in filas)
                errores = 0 if cotizadas == len(filas) else errores + 1
                if cotizadas == 0 and not any(fila["intraday"].get("sessions") for fila in filas):
                    raise ValueError("El MCP no devolvió cotizaciones ni operaciones válidas.")
                clave = sha256(json.dumps(filas, sort_keys=True).encode()).digest()
                if clave != anterior:
                    ahora = datetime.now(timezone.utc)
                    sello = ahora.isoformat(timespec="milliseconds").replace("+00:00", "Z")
                    nombre = "vivo-" + ahora.strftime("%Y%m%dT%H%M%S-%fZ") + ".jsonl"
                    lineas = "".join(json.dumps(fila | {"capturedAt": sello}) + "\n" for fila in filas)
                    escribir_atomico(registros / nombre, lineas)
                    await asyncio.to_thread(publicar, False)
                    anterior = clave
                tiempo = asyncio.get_running_loop().time() - inicio
                print(f"{cotizadas}/{len(filas)} cotizaciones · ronda {tiempo:.1f} s · {'con' if historico else 'sin'} intradiario", flush=True)
            except (ValueError, OSError, TimeoutError) as error:
                errores += 1
                print(f"Consulta en pausa temporal ({type(error).__name__}).", flush=True)
            except Exception as error:
                errores += 1
                print(f"El MCP no completó la consulta ({type(error).__name__}).", flush=True)
            pausa = min(60, args.segundos * 2 ** min(errores, 4))
            transcurrido = asyncio.get_running_loop().time() - inicio
            await asyncio.sleep(min(max(0.1, pausa - transcurrido), max(0, (fin - datetime.now(zona)).total_seconds())))


def main():
    opciones = argparse.ArgumentParser(description=__doc__)
    opciones.add_argument("--servidor", required=True, help="URL HTTPS del MCP del simulador")
    opciones.add_argument("--segundos", type=int, default=5, choices=(5, 10, 15, 30))
    opciones.add_argument("simbolos", nargs="*", metavar="MERCADO:SÍMBOLO")
    opciones.add_argument("--todos", action="store_true", help="recorre todo el universo confirmado")
    opciones.add_argument("--concurrencia", type=int, default=6, choices=range(1, 7))
    opciones.add_argument("--historico-cada", type=int, default=60, metavar="SEGUNDOS")
    args = opciones.parse_args()
    if not args.servidor.startswith("https://"):
        opciones.error("El servidor debe usar HTTPS.")
    bruto = json.loads((BASE / "universo.json").read_text(encoding="utf-8"))
    catalogo = {f'{a["market"]}:{a["symbol"]}': a for a in bruto["instrumentos"]}
    if args.historico_cada < 5:
        opciones.error("El intervalo intradiario mínimo es de 5 segundos.")
    if args.todos and args.simbolos:
        opciones.error("Elija --todos o una lista de símbolos.")
    elegidos = list(catalogo) if args.todos else list(dict.fromkeys(s.upper() for s in args.simbolos))
    if not elegidos or any(s not in catalogo for s in elegidos):
        opciones.error("Elija --todos o símbolos de universo.json, por ejemplo BCBA:GGAL.")
    try:
        asyncio.run(ejecutar(args, bruto, [catalogo[s] for s in elegidos]))
    except KeyboardInterrupt:
        print("\nCaptura en vivo detenida.")


if __name__ == "__main__":
    main()
