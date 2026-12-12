"""Gateway del mercado HackaIOL: consulta el MCP de IOL y publica una emisión MQTT por instrumento.

Cumple el papel de los gateways ESP32 de la granja. Pide solo lo que cambia: el foco en cada ronda,
el resto del universo de forma escalonada y el intradiario cuando hubo operaciones nuevas. Publica en
Mosquitto:

    hackaiol/cotizacion/<MERCADO>/<SIMBOLO>    última cotización y cinco puntas (retenida)
    hackaiol/operaciones/<MERCADO>/<SIMBOLO>   operaciones nuevas del intradiario
    hackaiol/gateway/estado                    duración, cobertura y fallas de cada ronda (retenida)
    hackaiol/alertas                           movimientos atípicos de dashboard.py (retenida)
    hackaiol/portafolio                        tenencias, ganancia y efectivo de la cuenta (retenida)

Escucha hackaiol/pedido/portafolio para actualizar el portafolio a pedido (botón de Node-RED). Las
tenencias se suman al foco para cotizarlas en cada ronda.

Con --api, las cotizaciones salen de la API REST de IOL (api_iol.py): el screener trae en pocas solicitudes
todos los instrumentos de sus paneles, y la cotización individual cubre los que ningún panel trae. El MCP
queda para lo que la API no entrega: la cinta de operaciones, el libro de cinco niveles y el portafolio.

Node-RED recibe esas emisiones y las escribe en InfluxDB. El gateway también conserva la última
respuesta de cada instrumento en registros/ y regenera el tablero local con dashboard.py.

El cliente usa solo herramientas de lectura del MCP. Cualquier otra herramienta queda bloqueada
en este archivo, aunque la autorización OAuth la permita.
"""

import argparse
import asyncio
import json
import math
import os
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

from api_iol import ApiIol, credenciales
from dashboard import BASE, escribir_atomico, main as publicar_tablero


SERVIDOR = "https://mcp.invertironline.com"
LECTURA = frozenset({"get_asset_quote", "get_intraday_prices", "get_asset_info", "get_portfolio", "get_activities"})
TOKENS = Path.home() / ".config" / "hackaiol" / "oauth"
PREFIJO = "hackaiol"


# ─── Cliente MCP de solo lectura ───────────────────────────────────────────────

def contenido(resultado):
    for dato in (getattr(resultado, "structured_content", None), getattr(resultado, "data", None)):
        if isinstance(dato, dict):
            return dato
    for item in getattr(resultado, "content", None) or []:
        if getattr(item, "type", None) == "text":
            dato = json.loads(item.text)
            if isinstance(dato, dict):
                return dato
    raise ValueError("El MCP devolvió una respuesta sin datos estructurados.")


class Lector:
    """Envuelve el cliente MCP, limita la concurrencia y mide cada solicitud."""

    def __init__(self, cliente, concurrencia):
        self.cliente = cliente
        self.limite = asyncio.Semaphore(concurrencia)
        self.duraciones = []
        self.fallas = {}

    async def llamar(self, nombre, argumentos):
        if nombre not in LECTURA:
            raise PermissionError(f"La herramienta {nombre} no es de lectura y está bloqueada.")
        async with self.limite:
            inicio = time.monotonic()
            try:
                return contenido(await self.cliente.call_tool(nombre, argumentos))
            except Exception as error:
                tipo = type(error).__name__
                self.fallas[tipo] = self.fallas.get(tipo, 0) + 1
                return {"error": tipo, "detalle": str(error)[:200]}
            finally:
                self.duraciones.append(time.monotonic() - inicio)

    def medir(self):
        """Devuelve y reinicia las métricas de la ronda."""
        duraciones, fallas = sorted(self.duraciones), self.fallas
        self.duraciones, self.fallas = [], {}

        def percentil(p):
            if not duraciones:
                return None
            return round(duraciones[min(len(duraciones) - 1, math.ceil(p * len(duraciones)) - 1)], 3)

        return {"solicitudes": len(duraciones), "latencia_p50_s": percentil(0.5),
                "latencia_p95_s": percentil(0.95), "fallas": fallas}


def autenticacion(servidor, puerto):
    from fastmcp.client.auth import OAuth
    from key_value.aio.stores.filetree import (
        FileTreeStore, FileTreeV1CollectionSanitizationStrategy, FileTreeV1KeySanitizationStrategy,
    )

    TOKENS.mkdir(parents=True, exist_ok=True)
    os.chmod(TOKENS.parent, 0o700)
    os.chmod(TOKENS, 0o700)
    # Las claves incluyen la URL del servidor; el saneamiento evita barras en los nombres de archivo.
    almacen = FileTreeStore(
        data_directory=TOKENS,
        key_sanitization_strategy=FileTreeV1KeySanitizationStrategy(TOKENS),
        collection_sanitization_strategy=FileTreeV1CollectionSanitizationStrategy(TOKENS),
    )
    return OAuth(
        mcp_url=servidor,
        client_name="Monitor HackaIOL (solo lectura)",
        token_storage=almacen,
        callback_port=puerto,
        callback_timeout=3600,
    )


# ─── Normalización de las respuestas ───────────────────────────────────────────

def epoch(hora):
    return datetime.fromisoformat(hora).timestamp() if hora else None


def cotizacion_normalizada(activo, quote, capturado):
    trade = quote.get("trade") or {}
    precio = trade.get("lot_price") or {}
    bids, asks = quote.get("bids") or [], quote.get("asks") or []
    bid = bids[0]["price"] if bids else None
    ask = asks[0]["price"] if asks else None
    spread = (ask - bid) / ((ask + bid) / 2) * 10_000 if bid and ask and 0 < bid <= ask else None
    hora = trade.get("timestamp")
    return {
        "mercado": activo["market"],
        "simbolo": activo["symbol"],
        "moneda": precio.get("currency"),
        "precio": precio.get("value"),
        "variacion": trade.get("variation"),
        "apertura": (trade.get("opening_lot_price") or {}).get("value"),
        "maximo": (trade.get("maximum") or {}).get("value"),
        "minimo": (trade.get("minimum") or {}).get("value"),
        "cierre_anterior": (trade.get("previous_close_lot_price") or {}).get("value"),
        "unidades": trade.get("total_nominal_volume"),
        "monto": (trade.get("cash_volume") or {}).get("value"),
        "bid": bid,
        "ask": ask,
        "bid_cantidad": bids[0]["size"] if bids else None,
        "ask_cantidad": asks[0]["size"] if asks else None,
        "profundidad_bid": sum(p["size"] for p in bids) if bids else None,
        "profundidad_ask": sum(p["size"] for p in asks) if asks else None,
        "spread_pb": spread,
        "hora_cotizacion": hora,
        "capturado_en": capturado.isoformat(timespec="milliseconds"),
        "retraso_fuente_s": round(capturado.timestamp() - epoch(hora), 3) if hora else None,
        "libro": {"bids": bids, "asks": asks},
    }


def operaciones_sesion(intraday, fecha, trade, tipo_previo):
    """Ordena las operaciones de la sesión, deduce la codificación del volumen y asigna milisegundos únicos.

    El feed entrega el volumen como incremental o como acumulado según el instrumento. Como en
    dashboard.py, la codificación se deduce al comparar con las unidades acumuladas de la cotización:
    acumulado si la serie no decrece y contiene ese valor; incremental si alguna suma parcial lo
    alcanza. Sin coincidencia se conserva la última codificación determinada para el instrumento.
    """
    puntos = sorted(
        ((int(p["time"]), float(p["price"]), int(p["volume"]))
         for sesion in intraday.get("sessions") or [] if sesion.get("date") == fecha
         for p in sesion.get("trades") or []),
        key=lambda punto: punto[0],
    )
    total = trade.get("total_nominal_volume")
    hora_quote = epoch(trade.get("timestamp"))
    if len(puntos) > 2:
        ultimo, anterior = puntos[-1], puntos[-2]
        # Las descargas pueden cerrar con una fila extra que trae el acumulado de la rueda. Una operación
        # real nunca iguala la suma exacta de todas las anteriores; el precio de esa fila no siempre repite.
        if ultimo[2] == sum(p[2] for p in puntos[:-1]) or (
            ultimo[0] > anterior[0] and ultimo[1] == anterior[1]
            and hora_quote is not None and ultimo[0] > hora_quote and ultimo[2] == total
        ):
            puntos.pop()
    volumenes = [p[2] for p in puntos]
    tipo = tipo_previo
    if total is not None and len(volumenes) >= 3:
        # La cotización puede ser anterior a la cinta: se busca su acumulado en cualquier punto de la serie.
        monotona = all(a <= b for a, b in zip(volumenes, volumenes[1:]))
        sumas, acumulado = [], 0
        for volumen in volumenes:
            acumulado += volumen
            sumas.append(acumulado)
        if monotona and total in volumenes[2:]:
            tipo = "acumulado"
        elif total in sumas[2:] and len(set(volumenes)) > 1:
            tipo = "incremental"

    filas, repetidos, previo, lado = [], 0, None, 0
    for indice, (segundo, precio, volumen) in enumerate(puntos):
        repetidos = repetidos + 1 if segundo == previo else 0
        previo = segundo
        # Regla del tick: una suba frente a la operación anterior la inició un comprador; una baja, un
        # vendedor; sin cambio de precio se conserva el último lado conocido.
        if indice and precio > puntos[indice - 1][1]:
            lado = 1
        elif indice and precio < puntos[indice - 1][1]:
            lado = -1
        if tipo == "incremental":
            incremental = volumen
        elif tipo == "acumulado":
            diferencia = volumen - (puntos[indice - 1][2] if indice else 0)
            incremental = diferencia if diferencia >= 0 else None
        else:
            incremental = None
        filas.append({"t_ms": segundo * 1000 + min(repetidos, 999), "precio": precio,
                      "volumen_fuente": volumen, "volumen": incremental, "lado": lado})
    return filas, tipo


def saldo(cuenta):
    """Suma los plazos T0 a T3 de una cuenta de efectivo de get_portfolio."""
    if not cuenta:
        return None
    suma = lambda clave: round(sum((cuenta.get(clave) or {}).values()), 2)
    return {"total": suma("totals"), "disponible": suma("available"), "comprometido": suma("committed")}


def portafolio_normalizado(en_pesos, en_dolares, capturado):
    """Une las dos vistas de get_portfolio (ARS y USD MEP) y separa cada moneda.

    Cada posición se informa en la moneda en que se compró: IOL guarda el precio promedio por moneda, así que
    la vista en esa moneda es exacta y la otra es una conversión estimada. La valuación en pesos se agrega
    para sumar la cartera y calcular el peso de cada posición.
    """
    dolares = {(x.get("asset") or {}).get("symbol"): x for x in (en_dolares or {}).get("positions") or []}
    posiciones = []
    for x in en_pesos.get("positions") or []:
        activo = x.get("asset") or {}
        moneda = "USD" if activo.get("currency") == "USD" else "ARS"
        vista = dolares.get(activo.get("symbol"), x) if moneda == "USD" else x
        posiciones.append({
            "mercado": activo.get("market"), "simbolo": activo.get("symbol"), "descripcion": activo.get("description"),
            "tipo": activo.get("type"), "moneda": moneda, "cantidad": x.get("quantity"),
            "precio": vista.get("lot_price"), "precio_promedio": vista.get("average_entry_lot_price"),
            "valuacion": vista.get("valuation"), "ganancia": vista.get("gain_amount"), "ganancia_pct": vista.get("gain_pct"),
            "valuacion_ars": x.get("valuation"), "peso_pct": x.get("weight_pct"),
            "variacion_diaria_pct": x.get("daily_change_pct"), "estado_valuacion": vista.get("valuation_status"),
            "cotizado_en": x.get("quoted_at"),
        })
    saldos = en_pesos.get("balances") or {}

    def por_moneda(moneda, clave):
        return round(sum(p[clave] or 0 for p in posiciones if p["moneda"] == moneda), 2)

    return {
        "capturado_en": capturado.isoformat(timespec="milliseconds"), "tipo_cambio": en_pesos.get("exchange_rate"),
        "pesos": saldo(saldos.get("arg_ars")), "dolares": saldo(saldos.get("arg_usd")),
        "dolares_eeuu": saldo(saldos.get("eeuu_usd")),
        "cartera_pesos": por_moneda("ARS", "valuacion"), "cartera_dolares": por_moneda("USD", "valuacion"),
        "ganancia_pesos": por_moneda("ARS", "ganancia"), "ganancia_dolares": por_moneda("USD", "ganancia"),
        "total_ars": en_pesos.get("total_valuation"), "total_usd": (en_dolares or {}).get("total_valuation"),
        "cartera_ars": en_pesos.get("portfolio_valuation"), "ganancia_ars": en_pesos.get("portfolio_gain_amount"),
        "ganancia_pct": en_pesos.get("portfolio_gain_pct"), "operaciones_pendientes": en_pesos.get("pending_operations"),
        "posiciones": posiciones,
    }


def actividad_normalizada(actividad, tipo_cambio, zona):
    """Operaciones ejecutadas de la cuenta con la comisión de cada una, a partir de get_activities.

    El monto de cada movimiento ya incluye la comisión: una compra paga cantidad × precio más la comisión y una
    venta cobra cantidad × precio menos la comisión. Los movimientos no traen el símbolo: se toma de la orden con
    el mismo número. Las fechas de IOL vienen sin zona y están en hora de Buenos Aires.
    """
    ordenes = {o.get("transaction_id"): o for o in actividad.get("operations") or []}
    ejecutadas = []
    for m in actividad.get("movements") or []:
        orden = ordenes.get(m.get("movement_account_id"))
        if not orden or not m.get("asset_quantity"):
            continue
        cantidad, precio, monto = m["asset_quantity"], m.get("asset_price") or 0, abs(m.get("amount") or 0)
        fecha = datetime.fromisoformat(m["trade_date"])
        ejecutadas.append({
            "id": m["movement_account_id"], "fecha": (fecha if fecha.tzinfo else fecha.replace(tzinfo=zona)).isoformat(),
            "liquida": (m.get("settlement_date") or "")[:10], "mercado": orden.get("market"), "simbolo": orden.get("symbol"),
            "tipo": orden.get("asset_type"), "lado": {"Compra": "compra", "Venta": "venta"}.get(orden.get("type"), orden.get("type")),
            "moneda": "USD" if m.get("currency_short") == "US$" else "ARS", "cantidad": cantidad, "precio": precio,
            "monto": round(monto, 2), "comision": round(abs(monto - cantidad * precio), 2),
        })
    estados = [o.get("status") for o in ordenes.values()]

    def suma(moneda, calculo):
        return round(sum(calculo(o) for o in ejecutadas if o["moneda"] == moneda), 2)

    comisiones_pesos, comisiones_dolares = suma("ARS", lambda o: o["comision"]), suma("USD", lambda o: o["comision"])
    return {
        "operaciones": len(ejecutadas), "compras": sum(o["lado"] == "compra" for o in ejecutadas),
        "ventas": sum(o["lado"] == "venta" for o in ejecutadas), "canceladas": estados.count("Cancelada"),
        "pendientes": sum(e not in ("Terminada", "Cancelada") for e in estados),
        "comisiones_pesos": comisiones_pesos, "comisiones_dolares": comisiones_dolares,
        "comisiones_ars": round(comisiones_pesos + comisiones_dolares * (tipo_cambio or 0), 2),
        "operado_pesos": suma("ARS", lambda o: o["cantidad"] * o["precio"]),
        "operado_dolares": suma("USD", lambda o: o["cantidad"] * o["precio"]),
        "ejecutadas": ejecutadas,
    }


# ─── Emisión MQTT ──────────────────────────────────────────────────────────────

class Emisor:
    def __init__(self, servidor, identificador="hackaiol-gateway", testamento=True):
        import paho.mqtt.client as mqtt

        host, _, puerto = servidor.partition(":")
        self.cliente = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=identificador)
        if testamento:
            # Si el gateway se corta sin cerrar, el broker publica que quedó desconectado.
            self.cliente.will_set(f"{PREFIJO}/gateway/estado", json.dumps({"conectado": False}), qos=1, retain=True)
        self.cliente.reconnect_delay_set(1, 30)
        self.pedidos = {}
        self.cliente.on_connect = lambda cliente, *_: cliente.subscribe(f"{PREFIJO}/pedido/#", qos=1)
        self.cliente.on_message = self._recibir
        self.cliente.connect(host, int(puerto or 1883), keepalive=30)
        self.cliente.loop_start()

    def al_pedir(self, nombre, accion):
        """Registra una acción para hackaiol/pedido/<nombre>; corre en el hilo de MQTT."""
        self.pedidos[nombre] = accion

    def _recibir(self, cliente, datos, mensaje):
        accion = self.pedidos.get(mensaje.topic.rsplit("/", 1)[-1])
        if accion:
            accion()

    def publicar(self, tema, datos, retener=False, qos=0):
        self.cliente.publish(f"{PREFIJO}/{tema}", json.dumps(datos, ensure_ascii=False, allow_nan=False), qos=qos, retain=retener)

    def cerrar(self):
        self.publicar("gateway/estado", {"conectado": False, "hora": datetime.now(timezone.utc).isoformat()}, True, 1)
        time.sleep(0.3)
        self.cliente.loop_stop()
        self.cliente.disconnect()


# ─── Histórico del mercado ─────────────────────────────────────────────────────

HISTORICO = BASE / "historico"
COLUMNAS_INSTRUMENTO = ["mercado", "simbolo", "moneda", "precio", "variacion", "retorno5", "retorno15", "volatilidad",
                        "drawdown", "spread", "vwap", "efectivo", "volumen_rueda", "maximo", "minimo", "observaciones"]


def agregar_csv(archivo, marco):
    nuevo = not archivo.exists()
    marco.to_csv(archivo, mode="a", header=nuevo, index=False)


def guardar_historico(ultimo_corte=None):
    """Agrega a historico/ una foto del mercado tomada de la última publicación de dashboard.py.

    - historico/mercado_<fecha>.csv: amplitud, variación y actividad por mercado y moneda en cada corte.
    - historico/instrumentos_<fecha>.csv: métricas de cada instrumento en cada corte.
    Devuelve el corte guardado; si coincide con el anterior, no agrega filas.
    """
    import pandas as pd

    alertas = json.loads((BASE / "datos" / "alertas.json").read_text(encoding="utf-8"))
    corte = alertas["capturado_en"]
    if corte == ultimo_corte:
        return corte
    metricas = pd.read_csv(BASE / "datos" / "metricas.csv")
    momento = pd.Timestamp(corte).tz_convert("America/Argentina/Buenos_Aires")
    HISTORICO.mkdir(exist_ok=True)
    instrumentos = metricas[COLUMNAS_INSTRUMENTO].copy()
    instrumentos.insert(0, "corte", momento.isoformat())
    agregar_csv(HISTORICO / f"instrumentos_{momento.date()}.csv", instrumentos)

    senales = pd.DataFrame(alertas.get("datos") or [], columns=["mercado", "simbolo", "direccion"])
    filas = []
    for (mercado, moneda), grupo in metricas.groupby(["mercado", "moneda"]):
        variacion = grupo["variacion"].dropna()
        mayor = grupo.loc[variacion.idxmax()] if len(variacion) else None
        menor = grupo.loc[variacion.idxmin()] if len(variacion) else None
        propias = senales[senales["mercado"] == mercado]
        filas.append({
            "corte": momento.isoformat(), "mercado": mercado, "moneda": moneda, "acciones": len(grupo),
            "suben": int((variacion > 0).sum()), "bajan": int((variacion < 0).sum()),
            "variacion_mediana": variacion.median(), "variacion_maxima": variacion.max(),
            "simbolo_maximo": mayor["simbolo"] if mayor is not None else None,
            "variacion_minima": variacion.min(), "simbolo_minimo": menor["simbolo"] if menor is not None else None,
            "retorno15_mediano": grupo["retorno15"].median(), "volatilidad_mediana": grupo["volatilidad"].median(),
            "spread_mediano_pb": grupo["spread"].median(), "unidades": grupo["volumen_rueda"].sum(),
            "monto": grupo["efectivo"].sum(), "senales": len(propias),
            "simbolos_con_senal": " ".join(f'{a.simbolo}:{a.direccion}' for a in propias.itertuples()) or None,
        })
    agregar_csv(HISTORICO / f"mercado_{momento.date()}.csv", pd.DataFrame(filas))
    return corte


# ─── Publicación del tablero local ─────────────────────────────────────────────

class Tablero:
    """Regenera el tablero en un hilo aparte para no demorar la ronda de consultas."""

    def __init__(self, emisor, cada, foto_cada=300):
        self.emisor, self.cada, self.foto_cada = emisor, cada, foto_cada
        self.ultimo = -math.inf
        self.ultima_foto = -math.inf
        self.corte_foto = None
        self.hilo = None
        self.alertas_previas = None

    def foco_alertas(self):
        """Instrumentos con una señal atípica en el último corte publicado."""
        datos = (self.alertas_previas or {}).get("datos") or []
        return {f'{a["mercado"]}:{a["simbolo"]}' for a in datos}

    def tal_vez(self):
        ocupado = self.hilo is not None and self.hilo.is_alive()
        if ocupado or time.monotonic() - self.ultimo < self.cada:
            return
        self.ultimo = time.monotonic()
        self.hilo = threading.Thread(target=self._publicar, daemon=True)
        self.hilo.start()

    def cerrar(self):
        """Espera la publicación en curso y guarda la foto final de la rueda."""
        if self.hilo is not None:
            self.hilo.join(timeout=60)
        self.ultimo = self.ultima_foto = -math.inf
        self._publicar()

    def _publicar(self):
        try:
            publicar_tablero(False)
            alertas = json.loads((BASE / "datos" / "alertas.json").read_text(encoding="utf-8"))
            if alertas != self.alertas_previas:
                self.emisor.publicar("alertas", alertas, retener=True, qos=1)
                self.alertas_previas = alertas
            if time.monotonic() - self.ultima_foto >= self.foto_cada:
                self.corte_foto = guardar_historico(self.corte_foto)
                self.ultima_foto = time.monotonic()
        except Exception as error:
            print(f"No se pudo regenerar el tablero ({type(error).__name__}: {error}).", flush=True)


# ─── Reproducción de capturas guardadas ────────────────────────────────────────

def reproducir(args, universo):
    """Publica las respuestas archivadas en registros/ como si llegaran del MCP.

    Sirve para cargar en InfluxDB las capturas previas y para probar Node-RED sin consultar a IOL.
    InfluxDB reemplaza un punto con la misma serie y el mismo instante, así que repetirla no duplica datos.
    """
    from dashboard import leer_capturas

    fecha = universo["fecha"]
    emisor = Emisor(args.mqtt, "hackaiol-reproduccion", testamento=False)
    capturas = sorted(leer_capturas(), key=lambda r: r.get("capturedAt", ""))
    cotizaciones, intradiarios, tipos = 0, {}, {}
    for captura in capturas:
        activo = {"market": captura["market"], "symbol": captura["symbol"]}
        quote = captura.get("quote") or {}
        if quote.get("trade") and captura.get("capturedAt"):
            momento = datetime.fromisoformat(captura["capturedAt"].replace("Z", "+00:00"))
            emisor.publicar(f'cotizacion/{activo["market"]}/{activo["symbol"]}', cotizacion_normalizada(activo, quote, momento))
            cotizaciones += 1
            time.sleep(0.002)
        intraday = captura.get("intraday") or {}
        if intraday.get("sessions"):
            clave = f'{activo["market"]}:{activo["symbol"]}'
            lista, tipos[clave] = operaciones_sesion(intraday, fecha, quote.get("trade") or {}, tipos.get(clave, "indeterminado"))
            if len(lista) >= len(intradiarios.get(clave, ([], None))[0]):
                moneda = ((quote.get("trade") or {}).get("lot_price") or {}).get("currency")
                intradiarios[clave] = (lista, dict(activo, moneda=moneda))
    operaciones = 0
    for clave, (lista, activo) in intradiarios.items():
        emisor.publicar(f'operaciones/{activo["market"]}/{activo["symbol"]}', {
            "mercado": activo["market"], "simbolo": activo["symbol"], "moneda": activo["moneda"],
            "tipo_volumen": tipos[clave], "operaciones": lista,
        }, qos=1)
        operaciones += len(lista)
        time.sleep(0.05)
    alertas = BASE / "datos" / "alertas.json"
    if alertas.exists():
        emisor.publicar("alertas", json.loads(alertas.read_text(encoding="utf-8")), retener=True, qos=1)
    time.sleep(1)
    emisor.cliente.loop_stop()
    emisor.cliente.disconnect()
    print(f"Reproducidas {cotizaciones} cotizaciones y {operaciones} operaciones de {len(intradiarios)} instrumentos.")


# ─── Rondas de consulta ────────────────────────────────────────────────────────

def clave_de(activo):
    return f'{activo["market"]}:{activo["symbol"]}'


def vencidas(claves, ultima_vez, ahora, edad, cupo):
    """Devuelve, de la más atrasada a la más reciente, las claves cuya última consulta supera la edad."""
    ordenadas = sorted(claves, key=lambda c: ultima_vez.get(c, -math.inf))
    return [c for c in ordenadas if ahora - ultima_vez.get(c, -math.inf) >= edad][:cupo]


def unidades_cinta(operaciones, tipo):
    """Unidades que cubre la cinta descargada, o None si la codificación del volumen no es conocida."""
    if not operaciones:
        return 0
    if tipo == "incremental":
        return sum(o["volumen_fuente"] for o in operaciones)
    if tipo == "acumulado":
        return operaciones[-1]["volumen_fuente"]
    return None


async def ejecutar(args, universo, activos):
    """Consulta el MCP por tramos para no pedir más de lo que cambia.

    Cada ronda dura `--segundos-foco`. En cada una se piden:
    - las cotizaciones del foco (lista fija más los símbolos con alerta activa);
    - una porción del resto, de modo que cada instrumento se cotice cada `--segundos`;
    - una porción de los intradiarios, de modo que cada cinta tenga como máximo `--historico-cada`
      segundos. Si la última cotización muestra las mismas unidades que la cinta guardada, no hubo
      operaciones nuevas y el intradiario no se pide.
    """
    from fastmcp import Client

    zona = ZoneInfo(universo["zona"])
    fecha = universo["fecha"]
    fin = datetime.fromisoformat(f'{fecha}T{args.hasta or universo["hasta"]}').replace(tzinfo=zona)
    if datetime.now(zona) >= fin:
        raise SystemExit("Ya terminó la ventana de captura.")

    emisor = Emisor(args.mqtt)
    tablero = Tablero(emisor, args.publicar_cada)
    registros = BASE / "registros"
    registros.mkdir(exist_ok=True)
    archivo_vivo = registros / f"vivo-{fecha}.jsonl"
    por_clave = {clave_de(a): a for a in activos}
    api = ApiIol(*credenciales(), concurrencia=4) if args.api else None
    tick = args.segundos_api if api else args.segundos_foco
    cubiertas, descubiertas = set(), set()  # claves que entrega el screener y claves ya buscadas en la API
    monedas = {}                            # clave → moneda informada por el MCP, para unificar etiquetas
    ultima_api = {}                         # clave → última cotización de la API (screener o individual)
    individuales = set()                    # claves sin panel que la API cotiza de a una
    individual_en = {}                      # clave → momento de la última cotización individual
    ultima_en_cinta = {}                    # clave → segundo de la última operación de la cinta descargada
    mcp_colgadas = set()                    # solicitudes al MCP que siguen sin respuesta (p. ej., autorización pendiente)
    ultimo = {}            # clave → respuestas originales más recientes, para dashboard.py
    publicado_ms = {}      # clave → milisegundo de la última operación emitida
    tipos = {}             # clave → codificación del volumen deducida
    cotizado_en = {}       # clave → momento monotónico de la última cotización válida
    intradiario_en = {}    # clave → momento monotónico del último intradiario válido o descartado
    unidades_quote = {}    # clave → (unidades acumuladas, momento) de la última cotización
    unidades_en_cinta = {} # clave → (unidades cubiertas, momento) por la última cinta descargada
    tenencias = set()      # claves de las posiciones del portafolio, siempre en foco
    portafolio_en = -math.inf
    pedido_portafolio = asyncio.Event()
    bucle = asyncio.get_running_loop()
    emisor.al_pedir("portafolio", lambda: bucle.call_soon_threadsafe(pedido_portafolio.set))

    print("Si no hay una autorización guardada, se abrirá el navegador para autorizar la lectura en IOL.", flush=True)
    try:
        async with Client(args.servidor, auth=autenticacion(args.servidor, args.puerto_oauth), timeout=20) as cliente:
            lector = Lector(cliente, args.concurrencia)
            referencia = por_clave.get("BCBA:GGAL", activos[0])
            control = await lector.llamar("get_intraday_prices", referencia | {"from_date": fecha, "to_date": fecha})
            if not any(s.get("date") == fecha and s.get("trades") for s in control.get("sessions") or []):
                raise SystemExit(f"El servidor no devolvió operaciones de la sesión {fecha}: {control}")
            lector.medir()
            if api:
                print(f"Conexión verificada. {len(activos)} instrumentos: API cada {tick:g} s; por el MCP, foco cada "
                      f"{args.segundos_foco:g} s, libro y monto del resto cada {args.segundos_libro:g} s, intradiario "
                      f"cada {args.historico_cada} s como máximo.", flush=True)
            else:
                print(f"Conexión verificada. {len(activos)} instrumentos: foco cada {tick:g} s, resto cada "
                      f"{args.segundos:g} s, intradiario cada {args.historico_cada} s como máximo.", flush=True)

            ronda, errores = 0, 0
            while datetime.now(zona) < fin:
                ronda += 1
                inicio = time.monotonic()
                # Mientras una solicitud al MCP siga colgada (por ejemplo, esperando que se autorice de nuevo en el
                # navegador), no se le piden más cosas: la API sigue cotizando y la solicitud colgada termina sola.
                habia_colgadas = bool(mcp_colgadas)
                mcp_colgadas = {t for t in mcp_colgadas if not t.done()}
                mcp_disponible = not mcp_colgadas
                if habia_colgadas and mcp_disponible:
                    print("El MCP volvió a responder.", flush=True)
                if mcp_disponible and (pedido_portafolio.is_set() or inicio - portafolio_en >= args.portafolio_cada):
                    pedido_portafolio.clear()
                    # Dos vistas: en pesos (exacta para lo comprado en pesos) y en dólar MEP (exacta para lo comprado en
                    # dólares). La actividad de los últimos 30 días da las operaciones y las comisiones pagadas.
                    vistas = [asyncio.create_task(lector.llamar("get_portfolio", {"currency": moneda}))
                              for moneda in ("ARS", "USD_MEP")]
                    vistas.append(asyncio.create_task(lector.llamar("get_activities", {})))
                    await asyncio.wait(vistas, timeout=args.espera_mcp)
                    if all(t.done() for t in vistas):
                        cartera, en_dolares, actividad = (t.result() for t in vistas)
                    else:
                        mcp_colgadas |= {t for t in vistas if not t.done()}
                        mcp_disponible = False
                        cartera, en_dolares, actividad = {"error": "sin respuesta"}, {}, {}
                    if "error" not in cartera:
                        portafolio_en = inicio
                        datos = portafolio_normalizado(cartera, None if "error" in en_dolares else en_dolares,
                                                       datetime.now(timezone.utc))
                        datos["actividad"] = (None if "error" in actividad
                                              else actividad_normalizada(actividad, datos["tipo_cambio"], zona))
                        emisor.publicar("portafolio", datos, retener=True, qos=1)
                        tenencias = set()
                        for posicion in datos["posiciones"]:
                            if posicion["mercado"] in ("BCBA", "NYSE", "NASDAQ", "AMEX") and posicion["simbolo"]:
                                clave = f'{posicion["mercado"]}:{posicion["simbolo"]}'
                                por_clave.setdefault(clave, {"market": posicion["mercado"], "symbol": posicion["simbolo"]})
                                tenencias.add(clave)
                        pesos, dolares = datos["pesos"] or {}, datos["dolares"] or {}
                        print(f'Portafolio: {len(tenencias)} posiciones · pesos disponibles {pesos.get("disponible")} '
                              f'(comprometidos {pesos.get("comprometido")}), cartera {datos["cartera_pesos"]} · dólares '
                              f'disponibles {dolares.get("disponible")} (comprometidos {dolares.get("comprometido")}), '
                              f'cartera {datos["cartera_dolares"]} · total {datos["total_ars"]} ARS = {datos["total_usd"]} USD MEP.',
                              flush=True)
                        if datos["actividad"]:
                            a = datos["actividad"]
                            print(f'Actividad: {a["operaciones"]} operaciones ({a["compras"]} compras, {a["ventas"]} ventas), '
                                  f'{a["canceladas"]} canceladas y {a["pendientes"]} pendientes · comisiones '
                                  f'{a["comisiones_pesos"]} ARS y {a["comisiones_dolares"]} USD ({a["comisiones_ars"]} ARS en total).',
                                  flush=True)
                if api and set(por_clave) != descubiertas:
                    descubiertas = set(por_clave)
                    cubiertas = await api.descubrir(descubiertas)
                    individuales = set(api.individuales)
                    for linea in api.registro:
                        print(f"  API · {linea}", flush=True)
                    paneles = ", ".join(f"{p[0]}/{p[1]}/{p[2]}" for p in api.paneles) or "ninguno"
                    print(f"API: {len(cubiertas)} de {len(por_clave)} instrumentos en {len(api.paneles)} paneles ({paneles}), "
                          f"{len(individuales)} con cotización individual cada {args.segundos_api_individual:g} s y "
                          f"{len(por_clave) - len(cubiertas) - len(individuales)} solo por el MCP.", flush=True)
                foco = (set(args.foco) | tablero.foco_alertas() | tenencias) & por_clave.keys()
                resto = [c for c in por_clave if c not in foco]
                primera = ronda == 1

                def tramo(claves, edad, completo=primera):
                    cupo = len(claves) if completo else math.ceil(len(claves) * tick / edad)
                    return vencidas(claves, cotizado_en, inicio, edad - tick / 2, cupo)

                # Sin la API, el foco vence en cada ronda y el resto cada --segundos. Con la API, el MCP solo
                # completa el libro y el monto: foco cada --segundos-foco y el resto cubierto cada --segundos-libro.
                a_cotizar = [] if not mcp_disponible else (tramo(sorted(foco), args.segundos_foco)
                             + tramo([c for c in resto if c not in cubiertas and c not in individuales], args.segundos)
                             + tramo([c for c in resto if c in individuales], args.segundos_libro_individual, completo=False)
                             + tramo([c for c in resto if c in cubiertas], args.segundos_libro, completo=False))
                cupo_individual = len(individuales) if primera else math.ceil(
                    len(individuales) * tick / args.segundos_api_individual)
                a_individual = vencidas(individuales, individual_en, inicio,
                                        args.segundos_api_individual - tick / 2, cupo_individual)

                cupo_cintas = len(por_clave) if primera else math.ceil(len(por_clave) * tick / args.historico_cada)
                a_descargar, sin_cambio = [], 0
                for c in vencidas(por_clave, intradiario_en, inicio, args.historico_cada - tick / 2,
                                  len(por_clave) if mcp_disponible else 0):
                    quote, cinta = unidades_quote.get(c), unidades_en_cinta.get(c)
                    hora_api = epoch((ultima_api.get(c) or {}).get("hora_cotizacion"))
                    if hora_api is not None and c in ultima_en_cinta and int(hora_api) <= ultima_en_cinta[c]:
                        intradiario_en[c] = inicio  # la última operación informada por la API ya está en la cinta
                        sin_cambio += 1
                    elif quote and cinta and cinta[0] is not None and quote[1] >= cinta[1] and quote[0] == cinta[0]:
                        intradiario_en[c] = inicio  # la cotización posterior a la cinta no muestra operaciones nuevas
                        sin_cambio += 1
                    elif len(a_descargar) < cupo_cintas:
                        a_descargar.append(c)

                async def cotizar(c):
                    return c, await lector.llamar("get_asset_quote", por_clave[c] | {"term": "t1"})

                async def descargar(c):
                    return c, await lector.llamar("get_intraday_prices", por_clave[c] | {"from_date": fecha, "to_date": fecha})

                async def pantalla():
                    return await api.cotizaciones(cubiertas, monedas) if api and cubiertas else {}

                async def de_a_una():
                    return await api.cotizaciones_individuales(a_individual, monedas) if api and a_individual else {}

                tareas_cotizar = [asyncio.create_task(cotizar(c)) for c in a_cotizar]
                tareas_cintas = [asyncio.create_task(descargar(c)) for c in a_descargar]
                tarea_pantalla, tarea_individual = asyncio.create_task(pantalla()), asyncio.create_task(de_a_una())
                if tareas_cotizar or tareas_cintas:
                    await asyncio.wait(tareas_cotizar + tareas_cintas, timeout=args.espera_mcp)
                desde_api, desde_individual = await tarea_pantalla, await tarea_individual
                cotizaciones = [t.result() for t in tareas_cotizar if t.done()]
                cintas = [t.result() for t in tareas_cintas if t.done()]
                colgadas = {t for t in tareas_cotizar + tareas_cintas if not t.done()}
                if colgadas and not mcp_colgadas:
                    print(f"El MCP no respondió {len(colgadas)} solicitudes en {args.espera_mcp:g} s. Si venció su "
                          "autorización, IOL abrió una página en el navegador para aprobarla de nuevo. Mientras tanto la "
                          "API sigue cotizando y el MCP queda en espera.", flush=True)
                mcp_colgadas |= colgadas
                for c in desde_individual:
                    individual_en[c] = inicio
                desde_api = desde_api | desde_individual
                capturado = datetime.now(timezone.utc)
                sello = capturado.isoformat(timespec="milliseconds").replace("+00:00", "Z")
                cotizadas, operaciones_nuevas = 0, 0
                for c, quote in cotizaciones:
                    trade = quote.get("trade")
                    if not trade:
                        continue
                    activo = por_clave[c]
                    cotizadas += 1
                    cotizado_en[c] = inicio
                    unidades_quote[c] = (trade.get("total_nominal_volume"), inicio)
                    monedas[c] = (trade.get("lot_price") or {}).get("currency")
                    emisor.publicar(f'cotizacion/{activo["market"]}/{activo["symbol"]}',
                                    cotizacion_normalizada(activo, quote, capturado), retener=True)
                    ultimo.setdefault(c, dict(activo, intraday={})).update(quote=quote, capturedAt=sello)
                # La API llega con menos retraso que el MCP: sus unidades deciden si hace falta bajar la cinta.
                for c, datos in desde_api.items():
                    ultima_api[c] = datos
                    if datos.get("unidades") is not None:
                        unidades_quote[c] = (datos["unidades"], inicio)
                    emisor.publicar(f'cotizacion/{datos["mercado"]}/{datos["simbolo"]}', datos, retener=True)
                if api and api.rechazada:
                    print("La API rechazó las credenciales: el gateway sigue solo con el MCP.", flush=True)
                    await api.cerrar()
                    api, cubiertas = None, set()
                for c, intraday in cintas:
                    if "error" in intraday or intraday.get("sessions") is None:
                        continue
                    activo = por_clave[c]
                    intradiario_en[c] = inicio
                    trade = ((ultimo.get(c) or {}).get("quote") or {}).get("trade") or {}
                    if c in ultima_api and ultima_api[c].get("unidades") is not None:
                        # Las unidades de la API son de esta misma ronda; la cotización del MCP puede tener minutos.
                        trade = trade | {"total_nominal_volume": ultima_api[c]["unidades"], "timestamp": None}
                    # Codificación medida en la sesión: BCBA incremental (26 de 26) y EE.UU. acumulado (40 de 40).
                    # Es solo el punto de partida; la comparación con las unidades la confirma o la corrige.
                    previo = tipos.get(c) or ("incremental" if activo["market"] == "BCBA" else "acumulado")
                    lista, tipos[c] = operaciones_sesion(intraday, fecha, trade, previo)
                    if c in tipos and c in publicado_ms and tipos[c] != previo:
                        publicado_ms[c] = -1  # reenvía la cinta con el volumen corregido
                    unidades_en_cinta[c] = (unidades_cinta(lista, tipos[c]), inicio)
                    if lista:
                        ultima_en_cinta[c] = lista[-1]["t_ms"] // 1000
                    nuevas = [o for o in lista if o["t_ms"] > publicado_ms.get(c, -1)]
                    if nuevas:
                        emisor.publicar(f'operaciones/{activo["market"]}/{activo["symbol"]}', {
                            "mercado": activo["market"], "simbolo": activo["symbol"],
                            "moneda": (trade.get("lot_price") or {}).get("currency") or monedas.get(c)
                                      or (ultima_api.get(c) or {}).get("moneda"),
                            "tipo_volumen": tipos[c], "operaciones": nuevas,
                        }, qos=1)
                        publicado_ms[c] = nuevas[-1]["t_ms"]
                        operaciones_nuevas += len(nuevas)
                    ultimo.setdefault(c, dict(activo, quote={}, capturedAt=sello))["intraday"] = intraday

                if ultimo:
                    escribir_atomico(archivo_vivo, "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in ultimo.values()))
                tablero.tal_vez()

                duracion = time.monotonic() - inicio
                errores = 0 if cotizadas == len(a_cotizar) else errores + 1
                estado = {
                    "conectado": True, "ronda": ronda, "hora": sello, "objetivo_s": tick,
                    "duracion_s": round(duracion, 3), "pedidas": len(a_cotizar), "cotizadas": cotizadas,
                    "total": len(por_clave), "foco": len(foco), "tenencias": len(tenencias), "intradiarios": len(a_descargar),
                    "intradiarios_sin_cambio": sin_cambio, "operaciones_nuevas": operaciones_nuevas,
                    "errores_consecutivos": errores, "api_cotizadas": len(desde_api), "cubiertos": len(cubiertas),
                    "api_individuales": len(desde_individual), "mcp_en_espera": len(mcp_colgadas),
                } | lector.medir() | (api.medir() if api else {})
                emisor.publicar("gateway/estado", estado, retener=True, qos=1)
                fallas = " · fallas " + json.dumps(estado["fallas"]) if estado["fallas"] else ""
                via_api = (f'API {len(desde_api) - len(desde_individual)}/{len(cubiertas)} del screener y '
                           f'{len(desde_individual)} individuales en {estado.get("api_solicitudes", 0)} solicitudes · '
                           if "api_solicitudes" in estado else "")
                print(f'{datetime.now(zona):%H:%M:%S} ronda {ronda}: {via_api}MCP {cotizadas}/{len(a_cotizar)} cotizaciones '
                      f'({len(foco)} en foco), {len(a_descargar)} intradiarios ({sin_cambio} sin cambios), '
                      f'{operaciones_nuevas} operaciones nuevas, {estado["solicitudes"]} solicitudes, '
                      f'{duracion:.1f} s (p95 {estado["latencia_p95_s"]} s){fallas}', flush=True)

                # Sin la API, una ronda sin ninguna cotización alarga la pausa; con la API, la ronda sigue a su ritmo.
                pausa = min(60, tick * 2 ** min(errores, 3)) if not api and a_cotizar and cotizadas == 0 else tick
                restante = max(0.0, pausa - (time.monotonic() - inicio))
                await asyncio.sleep(min(restante, max(0.0, (fin - datetime.now(zona)).total_seconds())))
    finally:
        if api:
            await api.cerrar()
        tablero.cerrar()
        emisor.cerrar()
    print("Terminó la ventana de captura.", flush=True)


def main():
    opciones = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    opciones.add_argument("--servidor", default=SERVIDOR, help="URL HTTPS del MCP de IOL")
    opciones.add_argument("--mqtt", default="127.0.0.1:1883", help="broker MQTT en formato host:puerto")
    opciones.add_argument("--segundos", type=float, default=30,
                          help="antigüedad máxima de la cotización de cada instrumento fuera del foco")
    opciones.add_argument("--segundos-foco", type=float, default=10,
                          help="duración de cada ronda y antigüedad máxima de la cotización del foco")
    opciones.add_argument("--foco", default="", metavar="MERCADO:SÍMBOLO,...",
                          help="instrumentos que se cotizan en cada ronda; se suman los que tienen alerta activa")
    opciones.add_argument("--api", action="store_true",
                          help="cotiza el universo con el screener de la API de IOL (credenciales en stack/.env)")
    opciones.add_argument("--segundos-api", type=float, default=5,
                          help="con --api, duración de cada ronda y antigüedad máxima de las cotizaciones de la API")
    opciones.add_argument("--segundos-libro", type=float, default=120,
                          help="con --api, antigüedad máxima del libro y del monto del MCP fuera del foco")
    opciones.add_argument("--segundos-api-individual", type=float, default=15,
                          help="con --api, antigüedad máxima de la cotización individual de los instrumentos sin panel")
    opciones.add_argument("--segundos-libro-individual", type=float, default=60,
                          help="con --api, antigüedad máxima del libro del MCP para los instrumentos sin panel")
    opciones.add_argument("--historico-cada", type=int, default=60, metavar="SEGUNDOS",
                          help="antigüedad máxima del intradiario de cada instrumento")
    opciones.add_argument("--concurrencia", type=int, default=6, choices=range(1, 13))
    opciones.add_argument("--espera-mcp", type=float, default=30,
                          help="segundos que la ronda espera al MCP antes de seguir solo con la API")
    opciones.add_argument("--portafolio-cada", type=int, default=300, metavar="SEGUNDOS",
                          help="actualización automática del portafolio; además se actualiza a pedido por MQTT")
    opciones.add_argument("--publicar-cada", type=int, default=15, metavar="SEGUNDOS",
                          help="frecuencia de regeneración del tablero local")
    opciones.add_argument("--hasta", metavar="HH:MM:SS", help="cierre de la captura; por defecto, el de universo.json")
    opciones.add_argument("--puerto-oauth", type=int, default=8765, help="puerto local para el retorno de OAuth")
    opciones.add_argument("--todos", action="store_true", help="recorre todo el universo confirmado")
    opciones.add_argument("--reproducir", action="store_true",
                          help="publica las capturas guardadas en registros/ y termina, sin consultar el MCP")
    opciones.add_argument("simbolos", nargs="*", metavar="MERCADO:SÍMBOLO")
    args = opciones.parse_args()
    if not args.servidor.startswith("https://"):
        opciones.error("El servidor debe usar HTTPS.")
    if args.segundos_foco < 2 or args.segundos < args.segundos_foco or args.historico_cada < args.segundos_foco:
        opciones.error("Use rondas de al menos 2 s y cotizaciones e intradiarios no más frecuentes que la ronda.")
    if args.api and not (2 <= args.segundos_api <= args.segundos_foco <= args.segundos_libro):
        opciones.error("Con --api use 2 s ≤ --segundos-api ≤ --segundos-foco ≤ --segundos-libro.")
    universo = json.loads((BASE / "universo.json").read_text(encoding="utf-8"))
    if args.reproducir:
        reproducir(args, universo)
        return
    catalogo = {f'{a["market"]}:{a["symbol"]}': a for a in universo["instrumentos"]}
    if args.todos == bool(args.simbolos):
        opciones.error("Elija --todos o una lista de símbolos, por ejemplo BCBA:GGAL.")
    elegidos = list(catalogo) if args.todos else list(dict.fromkeys(s.upper() for s in args.simbolos))
    args.foco = [s.strip().upper() for s in args.foco.split(",") if s.strip()]
    faltantes = [s for s in elegidos + args.foco if s not in catalogo]
    if faltantes:
        opciones.error(f"Símbolos fuera de universo.json: {', '.join(faltantes)}")
    try:
        asyncio.run(ejecutar(args, universo, [catalogo[s] for s in elegidos]))
    except KeyboardInterrupt:
        print("\nGateway detenido.")


if __name__ == "__main__":
    main()
