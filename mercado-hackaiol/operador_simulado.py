"""Operador simulado: opera en papel con las cotizaciones en vivo y la comisión medida del simulador.

No envía órdenes a IOL. Escucha por MQTT las cotizaciones que publica gateway_mcp.py y, para cada cartera,
compara dos estrategias con el mismo capital:

* cada_minuto: una operación por minuto. Si no tiene acciones, compra con todo el efectivo; si tiene, vende todo.
* mantener: compra una vez al empezar y no vuelve a operar.
* rango (si la cartera trae PISO y TECHO, en lugar de cada_minuto): una orden límite de compra en el piso, que se
  ejecuta cuando la punta vendedora baja hasta él, y una de venta en el techo (o en el equilibrio más 0,2 % si es
  mayor), que se ejecuta cuando la compradora sube hasta ella. Después de vender, vuelve a esperar el piso.

Cada compra se ejecuta contra la punta vendedora y cada venta contra la compradora, nivel por nivel si el gateway
publicó el libro. La comisión es la medida el 12/12 en las compras de la cuenta y con la estimación de la API:
0,5 % del monto, igual en compra y venta, sin mínimo, sin derechos de mercado ni IVA.

Por cada estrategia publica cada minuto en hackaiol/simulacion/<estrategia>/<MERCADO>/<SIMBOLO>:

* resultado_iol: como lo muestra IOL. Ganancia realizada más la abierta al último precio, sin comisiones.
* comisiones: lo que cobró IOL.
* resultado_neto: lo que le queda al usuario si vende ya: efectivo más acciones a la punta compradora, menos la
  comisión de esa venta, menos el capital inicial.

    ~/envs/ciencia/bin/python -B operador_simulado.py --cartera BCBA:PAMP:100000 --cartera BCBA:METAD:100
    ~/envs/ciencia/bin/python -B operador_simulado.py --cada 10 --cartera BCBA:YPFD:500000:5846.40:5945.00
"""

import argparse
import json
import math
import threading
import time
from datetime import datetime, timezone
from pathlib import Path

import paho.mqtt.client as mqtt

BASE = Path(__file__).resolve().parent
ESTADO = BASE / "datos" / "simulacion.json"
COMISION = 0.005
MARGEN = 0.002  # La venta de la estrategia rango nunca se fija por debajo del equilibrio más este margen.


def ahora():
    return datetime.now(timezone.utc)


def ejecutar(niveles, cantidad, mejor):
    """Recorre el libro hasta completar la cantidad. Sin libro, toda la cantidad va a la mejor punta."""
    niveles = [(n["price"], n["size"]) for n in niveles or [] if n.get("price") and n.get("size")] or [(mejor, math.inf)]
    resto, monto = cantidad, 0.0
    for precio, disponible in niveles:
        tomada = min(resto, disponible)
        monto += tomada * precio
        resto -= tomada
        if not resto:
            break
    if resto:  # El libro publicado no alcanza: el resto se toma al último nivel.
        monto += resto * niveles[-1][0]
    return monto / cantidad


class Cartera:
    def __init__(self, mercado, simbolo, capital, estrategia, guardado=None, piso=None, techo=None):
        self.mercado, self.simbolo, self.capital, self.estrategia = mercado, simbolo, capital, estrategia
        self.piso, self.techo = piso, techo
        g = guardado or {}
        self.efectivo = g.get("efectivo", capital)
        self.cantidad = g.get("cantidad", 0)
        self.costo_promedio = g.get("costo_promedio", 0.0)  # Precio de ejecución sin comisión, como lo guarda IOL.
        self.realizado = g.get("realizado", 0.0)  # Ganancia de las ventas sin comisiones, como la mide IOL.
        self.comisiones = g.get("comisiones", 0.0)
        self.spread = g.get("spread", 0.0)  # Lo pagado contra el precio medio al cruzar las puntas.
        self.operaciones = g.get("operaciones", 0)
        self.inicio = g.get("inicio")

    def guardar(self):
        return {k: getattr(self, k) for k in ("efectivo", "cantidad", "costo_promedio", "realizado", "comisiones",
                                               "spread", "operaciones", "inicio")}

    def operar(self, q):
        """Hace la operación del minuto, si corresponde. Devuelve la operación o None."""
        if self.estrategia == "mantener" and self.operaciones:
            return None
        if self.estrategia == "rango":
            # Órdenes límite fijas: la compra se ejecuta si la punta vendedora llegó al piso, a ese precio de punta;
            # la venta, si la compradora llegó al objetivo, al precio de la compradora.
            objetivo = max(self.techo, self.costo_promedio * (1 + COMISION) / (1 - COMISION) * (1 + MARGEN))
            if (self.cantidad == 0 and q["ask"] > self.piso) or (self.cantidad > 0 and q["bid"] < objetivo):
                return None
        medio = (q["bid"] + q["ask"]) / 2
        if self.cantidad == 0:
            cantidad = math.floor(self.efectivo / (q["ask"] * (1 + COMISION)))
            if cantidad < 1:
                return None
            precio = ejecutar((q.get("libro") or {}).get("asks"), cantidad, q["ask"])
            # Si recorrer el libro encarece la compra, se ajusta la cantidad para no gastar más que el efectivo.
            while cantidad > 1 and cantidad * precio * (1 + COMISION) > self.efectivo:
                cantidad -= 1
                precio = ejecutar((q.get("libro") or {}).get("asks"), cantidad, q["ask"])
            monto = cantidad * precio
            comision = round(monto * COMISION, 2)
            self.efectivo -= monto + comision
            self.costo_promedio, self.cantidad, lado = precio, cantidad, "compra"
            self.spread += (precio - medio) * cantidad
        else:
            cantidad = self.cantidad
            precio = ejecutar((q.get("libro") or {}).get("bids"), cantidad, q["bid"])
            monto = cantidad * precio
            comision = round(monto * COMISION, 2)
            self.efectivo += monto - comision
            self.realizado += (precio - self.costo_promedio) * cantidad
            self.cantidad, self.costo_promedio, lado = 0, 0.0, "venta"
            self.spread += (medio - precio) * cantidad
        self.comisiones += comision
        self.operaciones += 1
        self.inicio = self.inicio or ahora().isoformat(timespec="milliseconds")
        disponible = q.get("ask_cantidad") if lado == "compra" else q.get("bid_cantidad")
        return {"lado": lado, "cantidad": cantidad, "precio": round(precio, 4), "monto": round(monto, 2),
                "comision": comision, "medio": round(medio, 4), "con_libro": bool(q.get("libro")),
                "excede_mejor_punta": bool(disponible) and cantidad > disponible, "fuente": q.get("fuente") or "mcp"}

    def estado(self, q):
        ultimo = q.get("precio") or (q["bid"] + q["ask"]) / 2
        abierto_iol = self.cantidad * (ultimo - self.costo_promedio)
        salida = self.cantidad * q["bid"]
        neto = self.efectivo + salida - round(salida * COMISION, 2) - self.capital
        resultado_iol = self.realizado + abierto_iol
        return {
            "estrategia": self.estrategia, "mercado": self.mercado, "simbolo": self.simbolo, "moneda": q.get("moneda"),
            "capital": self.capital, "efectivo": round(self.efectivo, 2), "cantidad": self.cantidad,
            "costo_promedio": round(self.costo_promedio, 4), "precio": ultimo, "bid": q["bid"], "ask": q["ask"],
            "operaciones": self.operaciones, "comisiones": round(self.comisiones, 2), "spread_pagado": round(self.spread, 2),
            "resultado_iol": round(resultado_iol, 2), "resultado_neto": round(neto, 2),
            "rentabilidad_iol_pct": round(resultado_iol / self.capital * 100, 4),
            "rentabilidad_neta_pct": round(neto / self.capital * 100, 4),
            "comisiones_pct": round(self.comisiones / self.capital * 100, 4), "inicio": self.inicio,
        }


def main():
    opciones = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    opciones.add_argument("--cartera", action="append", required=True, metavar="MERCADO:SIMBOLO:CAPITAL[:PISO:TECHO]")
    opciones.add_argument("--cada", type=float, default=60, help="segundos entre operaciones (60)")
    opciones.add_argument("--antiguedad-maxima", type=float, default=90,
                          help="no opera con una cotización más vieja que esto, en segundos (90)")
    opciones.add_argument("--reanudar", action="store_true", help="retoma el estado guardado en datos/simulacion.json")
    opciones.add_argument("--broker", default="127.0.0.1")
    args = opciones.parse_args()

    guardado = json.loads(ESTADO.read_text()) if args.reanudar and ESTADO.exists() else {}
    carteras = []
    for texto in args.cartera:
        mercado, simbolo, capital, *rango = texto.split(":")
        piso, techo = (float(rango[0]), float(rango[1])) if rango else (None, None)
        for estrategia in (("rango" if rango else "cada_minuto"), "mantener"):
            clave = f"{estrategia}/{mercado}/{simbolo}"
            carteras.append(Cartera(mercado, simbolo, float(capital), estrategia, guardado.get(clave), piso, techo))

    cotizaciones, candado = {}, threading.Lock()

    def al_recibir(_cliente, _datos, mensaje):
        try:
            q = json.loads(mensaje.payload)
        except ValueError:
            return
        # Se opera con la cotización más reciente. La del MCP trae los cinco niveles; la de la API, solo la mejor
        # punta: sin libro, la orden entera se ejecuta a ese precio y la operación marca si excede su cantidad.
        if q.get("bid") and q.get("ask") and 0 < q["bid"] <= q["ask"]:
            with candado:
                cotizaciones[mensaje.topic] = q

    cliente = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id="hackaiol-operador-simulado")
    cliente.on_message = al_recibir
    temas = sorted({f"hackaiol/cotizacion/{c.mercado}/{c.simbolo}" for c in carteras})
    cliente.on_connect = lambda c, *_: [c.subscribe(t, qos=0) for t in temas]
    cliente.connect(args.broker, 1883)
    cliente.loop_start()
    print(f"Operador simulado: {len(carteras)} carteras ({', '.join(args.cartera)}), una operación cada "
          f"{args.cada:g} s. No envía órdenes a IOL.", flush=True)

    proximo = time.monotonic() + 5
    try:
        while True:
            time.sleep(max(0, proximo - time.monotonic()))
            proximo += args.cada
            momento = ahora()
            for cartera in carteras:
                tema = f"hackaiol/cotizacion/{cartera.mercado}/{cartera.simbolo}"
                with candado:
                    q = cotizaciones.get(tema)
                if not q:
                    print(f"{cartera.simbolo}: todavía sin cotización.", flush=True)
                    continue
                edad = (momento - datetime.fromisoformat(q["capturado_en"])).total_seconds()
                operacion = None
                if edad <= args.antiguedad_maxima:
                    operacion = cartera.operar(q)
                else:
                    print(f"{cartera.simbolo}: cotización de hace {edad:.0f} s; no se opera este minuto.", flush=True)
                estado = cartera.estado(q)
                estado.update({"capturado_en": momento.isoformat(timespec="milliseconds"),
                               "antiguedad_cotizacion_s": round(edad, 1), "operacion": operacion})
                cliente.publish(f"hackaiol/simulacion/{cartera.estrategia}/{cartera.mercado}/{cartera.simbolo}",
                                json.dumps(estado, ensure_ascii=False), qos=1, retain=True)
                if operacion:
                    print(f'{momento.astimezone():%H:%M:%S} {cartera.estrategia:<11} {cartera.simbolo:<6} '
                          f'{operacion["lado"]} {operacion["cantidad"]} a {operacion["precio"]} · comisión {operacion["comision"]} · '
                          f'IOL muestra {estado["resultado_iol"]:+.2f} · neto {estado["resultado_neto"]:+.2f} '
                          f'· comisiones {estado["comisiones"]:.2f}', flush=True)
            ESTADO.write_text(json.dumps({f"{c.estrategia}/{c.mercado}/{c.simbolo}": c.guardar() for c in carteras},
                                         ensure_ascii=False, indent=1))
    except KeyboardInterrupt:
        pass
    finally:
        cliente.loop_stop()
        cliente.disconnect()
        print("Operador simulado detenido.", flush=True)


if __name__ == "__main__":
    main()
