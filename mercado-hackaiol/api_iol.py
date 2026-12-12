"""Cliente de solo lectura de la API REST de IOL para el gateway HackaIOL.

Usa el screener, que entrega muchas cotizaciones en una sola solicitud, para refrescar el universo en
cada ronda. Las credenciales salen de stack/.env (IOL_USUARIO e IOL_CLAVE): el titular de la cuenta las
escribe allí y este módulo nunca las muestra ni muestra el token.

Solo se permiten consultas GET a rutas de datos de mercado y de catálogo. Las rutas de órdenes, cauciones,
fondos y listas quedan bloqueadas en este archivo.
"""

import asyncio
import math
import re
import time
from datetime import datetime, timezone
from pathlib import Path

import httpx

API = "https://api.iolinversiones.com"
ENTORNO = Path(__file__).resolve().parent / "stack" / ".env"
PERMITIDAS = ("/broker/market-data/screener", "/broker/assets/types", "/broker/assets/panels")
COTIZACION_INDIVIDUAL = re.compile(r"^/broker/market-data/[A-Za-z0-9.\-]+/quote$")
MERCADOS_INDIVIDUALES = ("BCBA", "NYSE", "NASDAQ")  # la cotización individual no admite AMEX (responde 422)
MERCADOS = ("BCBA", "NYSE", "NASDAQ", "AMEX")
MERCADOS_EEUU = ("NYSE", "NASDAQ", "AMEX")
RENTA_VARIABLE = ("accion", "cedear", "stock", "equit", "etf", "adr", "share")
NO_RENTA_VARIABLE = ("bono", "letra", "obligac", "opcion", "caucion", "fci", "fondo", "cheque", "pagare", "futuro", "on")


def credenciales(archivo=ENTORNO):
    valores = {}
    if archivo.exists():
        for linea in archivo.read_text(encoding="utf-8").splitlines():
            if "=" in linea and not linea.lstrip().startswith("#"):
                clave, valor = linea.split("=", 1)
                valores[clave.strip()] = valor.strip().strip('"').strip("'")
    return valores.get("IOL_USUARIO") or None, valores.get("IOL_CLAVE") or None


def epoch(hora):
    return datetime.fromisoformat(hora).timestamp() if hora else None


def cotizacion_individual(datos, clave, capturado, moneda=None):
    """Convierte la cotización individual de la API a la emisión del gateway.

    `volume.shares` es el tamaño de la última operación, no el acumulado del día, así que no se emite como
    unidades. `volume.amount` sí es el monto acumulado y `last_updated` es la hora de la última operación.
    """
    precios, cambio, volumen = datos.get("prices") or {}, datos.get("change") or {}, datos.get("volume") or {}
    hora = datos.get("last_updated")
    mercado, simbolo = clave.split(":", 1)
    return {
        "mercado": mercado, "simbolo": simbolo, "moneda": moneda or datos.get("currency"),
        "precio": precios.get("current"), "variacion": cambio.get("percent"), "apertura": precios.get("open"),
        "maximo": precios.get("high"), "minimo": precios.get("low"), "cierre_anterior": precios.get("previous_close"),
        "monto": volumen.get("amount"), "hora_cotizacion": hora,
        "capturado_en": capturado.isoformat(timespec="milliseconds"),
        "retraso_fuente_s": round(capturado.timestamp() - epoch(hora), 3) if hora else None,
        "fuente": "api",
    }


def nombre_de(item):
    """Los catálogos pueden traer textos u objetos con id y nombre."""
    if isinstance(item, str):
        return item
    return (item or {}).get("id") or (item or {}).get("name")


def cotizacion_api(fila, capturado, moneda=None):
    """Convierte una fila del screener a la emisión de cotización del gateway."""
    instrumento, quotes, libro = fila.get("instrument") or {}, fila.get("quotes") or {}, fila.get("book") or {}
    compra, venta = libro.get("bid") or {}, libro.get("ask") or {}
    bid, ask = compra.get("price") or None, venta.get("price") or None
    spread = (ask - bid) / ((ask + bid) / 2) * 10_000 if bid and ask and 0 < bid <= ask else None
    return {
        "mercado": instrumento.get("market"),
        "simbolo": instrumento.get("symbol"),
        "moneda": moneda or instrumento.get("currency"),
        "precio": quotes.get("last"),
        "variacion": quotes.get("change_percent"),
        "apertura": quotes.get("open"),
        "maximo": quotes.get("high"),
        "minimo": quotes.get("low"),
        "cierre_anterior": quotes.get("close"),
        "unidades": quotes.get("volume"),
        "bid": bid,
        "ask": ask,
        "bid_cantidad": compra.get("size") if bid else None,
        "ask_cantidad": venta.get("size") if ask else None,
        "spread_pb": spread,
        "capturado_en": capturado.isoformat(timespec="milliseconds"),
        "fuente": "api",
    }


class ApiIol:
    """Sesión de la API con renovación automática del token y métricas por ronda."""

    def __init__(self, usuario, clave, concurrencia=4):
        if not usuario or not clave:
            raise SystemExit(f"Faltan IOL_USUARIO e IOL_CLAVE en {ENTORNO}. El titular de la cuenta debe escribirlos allí.")
        self._usuario, self._clave = usuario, clave
        self._acceso = self._renovacion = None
        self._vence = -math.inf
        self.rechazada = False  # tras un rechazo de credenciales no se reintenta, para no bloquear la cuenta
        self._cerrojo = asyncio.Lock()
        self.limite = asyncio.Semaphore(concurrencia)
        self.cliente = httpx.AsyncClient(base_url=API, timeout=15, headers={"Accept": "application/json"})
        self.duraciones, self.fallas = [], {}
        self.paneles = []  # (país, tipo, panel) que cubren los instrumentos pedidos
        self.alias = {}    # (mercado, símbolo) de la API → clave MERCADO:SÍMBOLO del universo
        self.individuales = set()  # claves sin panel que se piden con la cotización individual
        self.pausa_hasta = -math.inf  # ante un 429 se suspenden las cotizaciones individuales

    async def cerrar(self):
        await self.cliente.aclose()

    async def _pedir_token(self, cuerpo):
        r = await self.cliente.post("/auth/token", json=cuerpo)
        datos = (r.json().get("data") or {}) if r.headers.get("content-type", "").startswith("application/json") else {}
        if r.status_code != 200 or not datos.get("access_token"):
            return False
        self._acceso, self._renovacion = datos["access_token"], datos.get("refresh_token")
        self._vence = time.monotonic() + float(datos.get("expires_in") or 600)
        return True

    async def token(self, forzar=False):
        async with self._cerrojo:
            if not forzar and self._acceso and time.monotonic() < self._vence - 60:
                return self._acceso
            if self.rechazada:
                raise PermissionError("La API de IOL rechazó las credenciales de stack/.env.")
            renovado = bool(self._renovacion) and await self._pedir_token(
                {"grant_type": "refresh_token", "refresh_token": self._renovacion})
            if not renovado and not await self._pedir_token(
                    {"grant_type": "password", "username": self._usuario, "password": self._clave}):
                self.rechazada = True
                raise PermissionError("La API de IOL rechazó las credenciales de stack/.env.")
            return self._acceso

    async def get(self, ruta, **parametros):
        if not (ruta.startswith(PERMITIDAS) or COTIZACION_INDIVIDUAL.match(ruta)):
            raise PermissionError(f"La ruta {ruta} no es de lectura de mercado y está bloqueada.")
        async with self.limite:
            inicio = time.monotonic()
            try:
                for intento in range(2):
                    r = await self.cliente.get(ruta, params=parametros,
                                               headers={"Authorization": f"Bearer {await self.token(forzar=intento > 0)}"})
                    if r.status_code != 401:
                        break
                if r.status_code == 429:
                    self.pausa_hasta = time.monotonic() + 60
                if r.status_code != 200:
                    raise httpx.HTTPStatusError(f"HTTP {r.status_code}", request=r.request, response=r)
                return r.json().get("data")
            except Exception as error:
                tipo = f"API {type(error).__name__}"
                self.fallas[tipo] = self.fallas.get(tipo, 0) + 1
                return None
            finally:
                self.duraciones.append(time.monotonic() - inicio)

    def medir(self):
        duraciones, fallas = sorted(self.duraciones), self.fallas
        self.duraciones, self.fallas = [], {}
        p95 = round(duraciones[min(len(duraciones) - 1, math.ceil(0.95 * len(duraciones)) - 1)], 3) if duraciones else None
        return {"api_solicitudes": len(duraciones), "api_latencia_p95_s": p95, "api_fallas": sum(fallas.values()),
                "api_detalle_fallas": fallas}

    async def screener(self, pais, tipo, panel):
        return await self.get("/broker/market-data/screener", country=pais, asset_type=tipo, panel=panel, term="T1") or []

    async def descubrir(self, claves):
        """Elige el menor conjunto de paneles que cubre las claves MERCADO:SÍMBOLO pedidas.

        Recorre los tipos de acciones y CEDEAR de cada país, baja cada panel una vez y se queda con los que
        aportan instrumentos del universo. Devuelve las claves cubiertas; el resto sigue por el MCP.
        """
        buscadas = set(claves)
        # En EE.UU. la API puede informar otro mercado (o uno genérico) para el mismo símbolo: se resuelve por símbolo.
        eeuu = {}
        for clave in buscadas:
            mercado, simbolo = clave.split(":", 1)
            if mercado in MERCADOS_EEUU:
                eeuu.setdefault(simbolo, []).append(clave)
        candidatos, registro = [], []
        for pais in ("AR", "US"):
            tipos = [t for t in (nombre_de(x) for x in await self.get("/broker/assets/types", country=pais) or []) if t]
            elegidos_tipo = [t for t in tipos if any(p in t.lower() for p in RENTA_VARIABLE)]
            if not elegidos_tipo:
                # Sin nombres reconocibles se prueban todos los tipos salvo los que claramente no son acciones.
                elegidos_tipo = [t for t in tipos if not any(t.lower().startswith(p) for p in NO_RENTA_VARIABLE)]
            registro.append(f"{pais}: tipos {tipos or 'ninguno'} → {elegidos_tipo or 'ninguno'}")
            for tipo in elegidos_tipo:
                for panel in [nombre_de(p) for p in await self.get("/broker/assets/panels", country=pais, asset_type=tipo) or []]:
                    if panel and "subasta" not in panel.lower():
                        candidatos.append((pais, tipo, panel))
        filas = await asyncio.gather(*(self.screener(*c) for c in candidatos))
        cobertura, self.alias = {}, {}
        for candidato, lista in zip(candidatos, filas):
            propias, mercados = set(), set()
            for f in lista:
                instrumento = f.get("instrument") or {}
                mercado, simbolo = str(instrumento.get("market") or "").upper(), instrumento.get("symbol")
                mercados.add(mercado)
                clave = f"{mercado}:{simbolo}"
                if clave not in buscadas and mercado != "BCBA" and len(eeuu.get(simbolo, [])) == 1:
                    clave = eeuu[simbolo][0]
                if clave in buscadas:
                    self.alias[(instrumento.get("market"), simbolo)] = clave
                    propias.add(clave)
            cobertura[candidato] = propias
            registro.append(f"{'/'.join(candidato)}: {len(lista)} filas, {len(propias)} del universo, mercados {sorted(mercados)}")
        self.registro = registro
        self.individuales = {c for c in buscadas - set().union(*cobertura.values())
                             if c.split(":", 1)[0] in MERCADOS_INDIVIDUALES} if cobertura else {
            c for c in buscadas if c.split(":", 1)[0] in MERCADOS_INDIVIDUALES}
        elegidos, cubiertas = [], set()
        while True:
            mejor = max(cobertura, key=lambda c: len(cobertura[c] - cubiertas), default=None)
            if mejor is None or not cobertura[mejor] - cubiertas:
                break
            elegidos.append(mejor)
            cubiertas |= cobertura[mejor]
        self.paneles = elegidos
        self.individuales -= cubiertas
        return cubiertas

    async def cotizaciones_individuales(self, claves, monedas):
        """Una solicitud por instrumento; se omiten mientras dure una pausa por 429."""
        if time.monotonic() < self.pausa_hasta:
            return {}

        async def una(clave):
            mercado, simbolo = clave.split(":", 1)
            return clave, await self.get(f"/broker/market-data/{simbolo}/quote", market=mercado, term="T1")

        capturado = datetime.now(timezone.utc)
        return {c: cotizacion_individual(d, c, capturado, monedas.get(c))
                for c, d in await asyncio.gather(*(una(c) for c in claves))
                if d and (d.get("prices") or {}).get("current")}

    async def cotizaciones(self, claves, monedas):
        """Una solicitud por panel elegido; devuelve {clave: emisión} solo para las claves pedidas."""
        filas = await asyncio.gather(*(self.screener(*p) for p in self.paneles))
        capturado = datetime.now(timezone.utc)
        salida = {}
        for fila in (f for lista in filas for f in lista):
            instrumento = fila.get("instrument") or {}
            clave = self.alias.get((instrumento.get("market"), instrumento.get("symbol")))
            if clave in claves and (fila.get("quotes") or {}).get("last"):
                datos = cotizacion_api(fila, capturado, monedas.get(clave))
                datos["mercado"], datos["simbolo"] = clave.split(":", 1)  # etiquetas del universo
                salida[clave] = datos
        return salida
