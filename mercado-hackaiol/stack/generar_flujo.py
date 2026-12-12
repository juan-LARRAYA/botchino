"""Genera stack/nodered/flows.json. Uso: python generar_flujo.py nodered/flows.json"""
import json
import sys
from pathlib import Path

DESTINO = Path(sys.argv[1])
TAB, API, BROKER = "hk_tab_mercado", "hk_tab_api", "hk_broker"
GRAFANA_PORTAFOLIO = "http://127.0.0.1:3000/d/hackaiol-portafolio"

LP = r"""
// Arma una línea de line protocol; descarta campos vacíos o no finitos.
const tag = v => String(v).replace(/[ ,=]/g, m => '\\' + m);
const str = v => '"' + String(v).replace(/["\\]/g, m => '\\' + m) + '"';
function linea(medida, etiquetas, campos, tiempoMs) {
    const t = Object.entries(etiquetas).filter(([, v]) => v !== null && v !== undefined && v !== '')
        .map(([k, v]) => `${k}=${tag(v)}`).join(',');
    const c = Object.entries(campos).filter(([, v]) => v !== null && v !== undefined && (typeof v !== 'number' || Number.isFinite(v)))
        .map(([k, v]) => `${k}=${typeof v === 'number' || typeof v === 'boolean' ? v : str(v)}`).join(',');
    if (!c) return null;
    return `${medida}${t ? ',' + t : ''} ${c} ${Math.round(tiempoMs)}`;
}
"""

COTIZACION = LP + r"""
// Una emisión por instrumento: hackaiol/cotizacion/<MERCADO>/<SIMBOLO>. Llega del screener de la API
// (cada ronda, sin libro ni monto) o del MCP (con los cinco niveles del libro y el monto).
const q = msg.payload;
if (!q || q.precio == null) return null;
const t = Date.parse(q.capturado_en);
const etiquetas = { mercado: q.mercado, simbolo: q.simbolo, moneda: q.moneda };
const medio = q.bid && q.ask ? (q.bid + q.ask) / 2 : null;
const lineas = [linea('cotizacion', etiquetas, {
    precio: q.precio, medio, variacion: q.variacion, apertura: q.apertura, maximo: q.maximo, minimo: q.minimo,
    cierre_anterior: q.cierre_anterior, unidades: q.unidades, monto: q.monto, bid: q.bid, ask: q.ask,
    bid_cantidad: q.bid_cantidad, ask_cantidad: q.ask_cantidad, profundidad_bid: q.profundidad_bid,
    profundidad_ask: q.profundidad_ask, spread_pb: q.spread_pb, retraso_fuente_s: q.retraso_fuente_s,
    desequilibrio_libro: q.profundidad_bid != null && q.profundidad_ask != null && (q.profundidad_bid + q.profundidad_ask) > 0
        ? (q.profundidad_bid - q.profundidad_ask) / (q.profundidad_bid + q.profundidad_ask) : null,
    hora_cotizacion_ms: q.hora_cotizacion ? Date.parse(q.hora_cotizacion) : null, fuente: q.fuente || 'mcp',
}, t)];
for (const [lado, puntas] of [['compra', q.libro?.bids || []], ['venta', q.libro?.asks || []]]) {
    for (const p of puntas) {
        lineas.push(linea('libro', { ...etiquetas, lado, posicion: p.position }, { precio: p.price, cantidad: p.size }, t));
    }
}
const vistos = global.get('vistos') || {};
const id = q.mercado + ':' + q.simbolo;
vistos[id] = { ...(vistos[id] || {}), cotizacion: q.capturado_en, hora_fuente: q.hora_cotizacion, precio: q.precio };
global.set('vistos', vistos);
msg.lineas = lineas.filter(Boolean);
return msg;
"""

OPERACIONES = LP + r"""
// Operaciones nuevas del intradiario: hackaiol/operaciones/<MERCADO>/<SIMBOLO>.
// lado: +1 la inició un comprador, -1 un vendedor (regla del tick), 0 sin dato.
const d = msg.payload;
if (!d || !Array.isArray(d.operaciones)) return null;
const etiquetas = { mercado: d.mercado, simbolo: d.simbolo, moneda: d.moneda };
msg.lineas = d.operaciones.map(o => linea('operacion', etiquetas, {
    precio: o.precio, volumen_fuente: o.volumen_fuente, volumen: o.volumen, tipo_volumen: d.tipo_volumen, lado: o.lado,
    volumen_compra: o.volumen != null ? (o.lado === 1 ? o.volumen : 0) : null,
    volumen_venta: o.volumen != null ? (o.lado === -1 ? o.volumen : 0) : null,
}, o.t_ms)).filter(Boolean);
const vistos = global.get('vistos') || {};
const id = d.mercado + ':' + d.simbolo;
const previo = vistos[id] || {};
const ultima = d.operaciones[d.operaciones.length - 1];
vistos[id] = { ...previo, operaciones: (previo.operaciones || 0) + d.operaciones.length,
    ultima_operacion: ultima ? new Date(ultima.t_ms).toISOString() : previo.ultima_operacion, tipo_volumen: d.tipo_volumen };
global.set('vistos', vistos);
node.status({ fill: 'blue', shape: 'dot', text: `${id}: ${d.operaciones.length} nuevas` });
return msg;
"""

ESTADO = LP + r"""
// Salud del gateway: duración de ronda, cobertura y latencia de las consultas al MCP.
const e = msg.payload;
global.set('gateway', e);
if (!e || !e.conectado) {
    node.status({ fill: 'red', shape: 'ring', text: 'gateway desconectado' });
    return null;
}
node.status({ fill: e.duracion_s <= e.objetivo_s ? 'green' : 'yellow', shape: 'dot',
    text: `ronda ${e.ronda}: ${e.api_solicitudes != null ? `API ${e.api_cotizadas}/${e.cubiertos} · ` : ''}` +
        `MCP ${e.cotizadas}/${e.pedidas} · ${e.intradiarios} cintas · ${e.duracion_s} s` });
msg.lineas = [linea('gateway', {}, {
    ronda: e.ronda, duracion_s: e.duracion_s, objetivo_s: e.objetivo_s, pedidas: e.pedidas, cotizadas: e.cotizadas,
    total: e.total, foco: e.foco, tenencias: e.tenencias, intradiarios: e.intradiarios,
    intradiarios_sin_cambio: e.intradiarios_sin_cambio, operaciones_nuevas: e.operaciones_nuevas,
    errores_consecutivos: e.errores_consecutivos, solicitudes: e.solicitudes, latencia_p50_s: e.latencia_p50_s,
    latencia_p95_s: e.latencia_p95_s, fallas: Object.values(e.fallas || {}).reduce((a, b) => a + b, 0),
    api_cotizadas: e.api_cotizadas, api_solicitudes: e.api_solicitudes, api_latencia_p95_s: e.api_latencia_p95_s,
    api_fallas: e.api_fallas, cubiertos: e.cubiertos, api_individuales: e.api_individuales,
}, Date.parse(e.hora))].filter(Boolean);
return msg;
"""

ALERTAS = LP + r"""
// Movimientos atípicos calculados por dashboard.py frente a la mediana de su mercado.
const a = msg.payload;
if (!a || !Array.isArray(a.datos)) return null;
global.set('alertas', a);
const t = Date.parse(a.capturado_en);
msg.lineas = [linea('alertas_corte', {}, { evaluadas: a.evaluadas, senales: a.datos.length }, t),
    ...a.datos.map(x => linea('alerta', { mercado: x.mercado, simbolo: x.simbolo, direccion: x.direccion }, {
        retorno_pct: x.retorno_pct, mediana_pares_pct: x.mediana_pares_pct, z_robusto: x.z_robusto, pares: x.pares,
    }, t))].filter(Boolean);
node.status({ fill: a.datos.length ? 'yellow' : 'green', shape: 'dot', text: `${a.datos.length} señales · ${a.evaluadas} evaluadas` });
return msg;
"""

PORTAFOLIO = LP + r"""
// Portafolio separado por moneda: cada posición en la moneda con que se compró. Salida 2: resumen legible.
const p = msg.payload;
if (!p || !Array.isArray(p.posiciones)) return null;
global.set('portafolio', p);
const t = Date.parse(p.capturado_en);
const pe = p.pesos || {}, us = p.dolares || {}, a = p.actividad || {};
const lineas = [linea('portafolio', {}, {
    tipo_cambio: p.tipo_cambio, total_ars: p.total_ars, total_usd: p.total_usd, cartera_ars: p.cartera_ars,
    ganancia_ars: p.ganancia_ars, ganancia_pct: p.ganancia_pct, posiciones: p.posiciones.length,
    pesos_total: pe.total, pesos_disponible: pe.disponible, pesos_comprometido: pe.comprometido,
    dolares_total: us.total, dolares_disponible: us.disponible, dolares_comprometido: us.comprometido,
    cartera_pesos: p.cartera_pesos, cartera_dolares: p.cartera_dolares,
    ganancia_pesos: p.ganancia_pesos, ganancia_dolares: p.ganancia_dolares,
    operaciones: a.operaciones, compras: a.compras, ventas: a.ventas, canceladas: a.canceladas, pendientes: a.pendientes,
    comisiones_pesos: a.comisiones_pesos, comisiones_dolares: a.comisiones_dolares, comisiones_ars: a.comisiones_ars,
    operado_pesos: a.operado_pesos, operado_dolares: a.operado_dolares,
}, t)];
// Cada operación ejecutada se escribe en su hora: repetirla en cada foto la sobrescribe sin duplicarla.
for (const o of a.ejecutadas || []) {
    lineas.push(linea('operacion_cuenta', { mercado: o.mercado, simbolo: o.simbolo, tipo: o.tipo, lado: o.lado, moneda: o.moneda }, {
        id: o.id, cantidad: o.cantidad, precio: o.precio, monto: o.monto, comision: o.comision,
    }, Date.parse(o.fecha)));
}
for (const x of p.posiciones) {
    lineas.push(linea('posicion', { mercado: x.mercado, simbolo: x.simbolo, tipo: x.tipo, moneda: x.moneda }, {
        cantidad: x.cantidad, precio: x.precio, precio_promedio: x.precio_promedio, valuacion: x.valuacion,
        ganancia: x.ganancia, ganancia_pct: x.ganancia_pct, valuacion_ars: x.valuacion_ars, peso_pct: x.peso_pct,
        variacion_diaria_pct: x.variacion_diaria_pct,
        antiguedad_cotizacion_s: x.cotizado_en ? (t - Date.parse(x.cotizado_en)) / 1000 : null,
    }, t));
}
const f = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 });
const resumen = `Pesos: disponible ${f.format(pe.disponible)} · comprometido ${f.format(pe.comprometido)} · cartera ` +
    `${f.format(p.cartera_pesos)} (${f.format(p.ganancia_pesos)}) | Dólares: disponible ${f.format(us.disponible)} · ` +
    `comprometido ${f.format(us.comprometido)} · cartera ${f.format(p.cartera_dolares)} (${f.format(p.ganancia_dolares)}) | ` +
    `Total ${f.format(p.total_ars)} ARS = ${f.format(p.total_usd)} USD MEP` +
    (p.actividad ? ` | ${a.operaciones} operaciones · comisiones ${f.format(a.comisiones_pesos)} ARS y ${f.format(a.comisiones_dolares)} USD` : '');
node.status({ fill: p.ganancia_ars >= 0 ? 'green' : 'red', shape: 'dot', text: resumen });
return [{ lineas: lineas.filter(Boolean) }, { payload: {
    resumen, posiciones: p.posiciones.map(x => `${x.simbolo} (${x.moneda}): ${x.cantidad} u · valuación ${f.format(x.valuacion)} ` +
        `· ganancia ${f.format(x.ganancia)} (${f.format(x.ganancia_pct)} %)`),
} }];
"""

SIMULACION = LP + r"""
// Operador simulado (operador_simulado.py): una emisión por minuto y estrategia. No hay órdenes reales.
const e = msg.payload;
if (!e || e.capital == null) return null;
const t = Date.parse(e.capturado_en);
const etiquetas = { estrategia: e.estrategia, mercado: e.mercado, simbolo: e.simbolo, moneda: e.moneda };
const lineas = [linea('simulacion', etiquetas, {
    capital: e.capital, efectivo: e.efectivo, cantidad: e.cantidad, precio: e.precio, bid: e.bid, ask: e.ask,
    operaciones: e.operaciones, comisiones: e.comisiones, spread_pagado: e.spread_pagado,
    resultado_iol: e.resultado_iol, resultado_neto: e.resultado_neto, rentabilidad_iol_pct: e.rentabilidad_iol_pct,
    rentabilidad_neta_pct: e.rentabilidad_neta_pct, comisiones_pct: e.comisiones_pct,
    antiguedad_cotizacion_s: e.antiguedad_cotizacion_s,
}, t)];
const o = e.operacion;
if (o) {
    lineas.push(linea('simulacion_operacion', { ...etiquetas, lado: o.lado }, {
        cantidad: o.cantidad, precio: o.precio, monto: o.monto, comision: o.comision, medio: o.medio,
        con_libro: o.con_libro, excede_mejor_punta: o.excede_mejor_punta,
    }, t));
}
node.status({ fill: e.resultado_neto >= 0 ? 'green' : 'red', shape: 'dot',
    text: `${e.simbolo} ${e.estrategia}: IOL ${e.rentabilidad_iol_pct.toFixed(2)} % · neto ${e.rentabilidad_neta_pct.toFixed(2)} % · ${e.operaciones} op.` });
return { lineas: lineas.filter(Boolean) };
"""

ESCRIBIR = r"""
// Agrupa las líneas que llegan en medio segundo y las envía juntas a InfluxDB.
const cola = context.get('cola') || [];
cola.push(...msg.lineas);
context.set('cola', cola);
if (context.get('programado')) return null;
context.set('programado', true);
setTimeout(() => {
    const lineas = context.get('cola') || [];
    context.set('cola', []);
    context.set('programado', false);
    if (!lineas.length) return;
    const org = encodeURIComponent(env.get('INFLUX_ORG'));
    const bucket = encodeURIComponent(env.get('INFLUX_BUCKET'));
    node.send({
        url: `${env.get('INFLUX_URL')}/api/v2/write?org=${org}&bucket=${bucket}&precision=ms`,
        method: 'POST',
        headers: { 'Authorization': 'Token ' + env.get('INFLUX_TOKEN'), 'Content-Type': 'text/plain; charset=utf-8' },
        payload: lineas.join('\n'),
        cantidad: lineas.length,
    });
}, 500);
return null;
"""

REVISAR = r"""
// InfluxDB responde 204 cuando acepta el lote. Las fallas salen hacia el nodo de depuración.
const ok = msg.statusCode === 204;
const totales = global.get('escrituras') || { ok: 0, fallas: 0, puntos: 0, ultima_falla: null };
if (ok) { totales.ok += 1; totales.puntos += msg.cantidad || 0; }
else { totales.fallas += 1; totales.ultima_falla = { estado: msg.statusCode, detalle: String(msg.payload).slice(0, 300) }; }
global.set('escrituras', totales);
node.status({ fill: ok ? 'green' : 'red', shape: 'dot', text: `${totales.puntos} puntos · ${totales.fallas} fallas` });
return ok ? null : msg;
"""

PEDIR_WEB = r"""
// Botón de Grafana: publica el pedido y devuelve una página que vuelve al tablero del portafolio.
const destino = '__GRAFANA__';
msg.headers = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' };
msg.payload = `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="4;url=${destino}">` +
    `<body style="font:16px system-ui;background:#111217;color:#ccc;padding:40px">Pedido de actualización enviado al gateway. ` +
    `El portafolio llega en la próxima ronda (hasta 10 s). Volviendo a <a style="color:#8ab8ff" href="${destino}">Grafana</a>…</body>`;
return [msg, { payload: JSON.stringify({ origen: 'grafana', hora: new Date().toISOString() }) }];
""".replace("__GRAFANA__", GRAFANA_PORTAFOLIO)

VER_PORTAFOLIO = r"""
msg.headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
msg.payload = global.get('portafolio') || { error: 'Todavía no llegó el portafolio. Use el botón Actualizar portafolio.' };
return msg;
"""

VERIFICAR = r"""
// GET /hackaiol/verificacion: estado de cada emisión recibida por Node-RED.
const ahora = Date.now();
const vistos = global.get('vistos') || {};
const instrumentos = Object.entries(vistos).map(([id, v]) => ({ id, ...v,
    antiguedad_s: v.cotizacion ? Math.round((ahora - Date.parse(v.cotizacion)) / 100) / 10 : null }))
    .sort((a, b) => a.id.localeCompare(b.id));
msg.headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
msg.payload = { hora: new Date(ahora).toISOString(), gateway: global.get('gateway') || null,
    escrituras: global.get('escrituras') || null, instrumentos_recibidos: instrumentos.length,
    instrumentos_frescos_60s: instrumentos.filter(i => i.antiguedad_s !== null && i.antiguedad_s <= 60).length,
    sin_operaciones: instrumentos.filter(i => !i.operaciones).map(i => i.id), instrumentos };
return msg;
"""

CONJUNTOS = r"""
const conjuntos = new Map([['mercados', 'mercados.json'], ['acciones', 'acciones.json'], ['velas', 'velas.json'], ['alertas', 'alertas.json']]);
const archivo = conjuntos.get(msg.req.params.conjunto);
msg.headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
if (!archivo) {
    msg.statusCode = 404;
    msg.payload = { error: 'Conjunto desconocido', disponibles: [...conjuntos.keys()] };
    return [null, msg];
}
msg.filename = (env.get('HACKAIOL_DIR') || '/hackaiol').replace(/\/$/, '') + '/datos/' + archivo;
return [msg, null];
"""

FALTA = r"""
msg.statusCode = 503;
msg.headers = { 'content-type': 'application/json; charset=utf-8' };
msg.payload = { error: 'Todavía no hay datos publicados para este conjunto' };
return msg;
"""

nodos, grupos = [], []


def nodo(id_, tipo, z, nombre, x, y, cables=None, grupo=None, **extra):
    n = {"id": id_, "type": tipo, "z": z, "name": nombre, "x": x, "y": y, "wires": cables if cables is not None else [], **extra}
    if grupo:
        n["g"] = grupo
    nodos.append(n)
    return n


def funcion(id_, z, nombre, x, y, codigo, cables, grupo, salidas=1):
    return nodo(id_, "function", z, nombre, x, y, cables, grupo, func=codigo.strip() + "\n", outputs=salidas,
                timeout=0, noerr=0, initialize="", finalize="", libs=[])


def mqtt_in(id_, nombre, tema, x, y, cable, grupo, qos="0"):
    return nodo(id_, "mqtt in", TAB, nombre, x, y, [[cable]], grupo, topic=tema, qos=qos, datatype="json",
                broker=BROKER, nl=False, rap=True, rh=0, inputs=0)


def comentario(id_, z, nombre, x, y, grupo, info=""):
    return nodo(id_, "comment", z, nombre, x, y, None, grupo, info=info)


def grupo(id_, z, nombre, color, borde):
    grupos.append({"id": id_, "type": "group", "z": z, "name": nombre,
                   "style": {"label": True, "fill": color, "stroke": borde, "fill-opacity": "0.35", "color": "#000000"}})


# ─── Pestaña 1: mercado en vivo ────────────────────────────────────────────────
grupo("hk_g1", TAB, "1 · Llegan las emisiones del gateway (MQTT)", "#d1e9ff", "#4a90d9")
grupo("hk_g2", TAB, "2 · Se convierten en puntos de InfluxDB", "#e3f3d3", "#5fa344")
grupo("hk_g3", TAB, "3 · Se guardan en InfluxDB", "#fdf0c2", "#c9a227")
grupo("hk_g4", TAB, "4 · Portafolio: botón para actualizar", "#f3d9fa", "#a35fc2")
grupo("hk_g7", TAB, "5 · Operador simulado: en papel, sin órdenes reales", "#ffe4d1", "#d9822b")

comentario("hk_c1", TAB, "gateway_mcp.py publica un tópico por instrumento", 210, 60, "hk_g1",
           "El gateway consulta el MCP de IOL (solo lectura) y publica aquí. Node-RED no habla con IOL directamente.")
mqtt_in("hk_in_cot", "Cotizaciones", "hackaiol/cotizacion/+/+", 160, 110, "hk_fn_cot", "hk_g1")
mqtt_in("hk_in_ops", "Operaciones", "hackaiol/operaciones/+/+", 160, 170, "hk_fn_ops", "hk_g1", qos="1")
mqtt_in("hk_in_est", "Estado del gateway", "hackaiol/gateway/estado", 180, 230, "hk_fn_est", "hk_g1", qos="1")
mqtt_in("hk_in_ale", "Alertas", "hackaiol/alertas", 150, 290, "hk_fn_ale", "hk_g1", qos="1")
mqtt_in("hk_in_por", "Portafolio", "hackaiol/portafolio", 150, 350, "hk_fn_por", "hk_g1", qos="1")
mqtt_in("hk_in_sim", "Operador simulado", "hackaiol/simulacion/+/+/+", 170, 680, "hk_fn_sim", "hk_g7", qos="1")

funcion("hk_fn_cot", TAB, "Cotización y libro", 450, 110, COTIZACION, [["hk_fn_escribir"]], "hk_g2")
funcion("hk_fn_ops", TAB, "Operaciones y lado comprador/vendedor", 490, 170, OPERACIONES, [["hk_fn_escribir"]], "hk_g2")
funcion("hk_fn_est", TAB, "Salud del gateway", 450, 230, ESTADO, [["hk_fn_escribir"]], "hk_g2")
funcion("hk_fn_ale", TAB, "Alertas", 430, 290, ALERTAS, [["hk_fn_escribir"]], "hk_g2")
funcion("hk_fn_por", TAB, "Portafolio", 440, 350, PORTAFOLIO, [["hk_fn_escribir"], ["hk_dbg_por"]], "hk_g2", salidas=2)
funcion("hk_fn_sim", TAB, "Simulación: IOL frente a neto", 470, 680, SIMULACION, [["hk_fn_escribir"]], "hk_g7")

funcion("hk_fn_escribir", TAB, "Juntar en lotes", 800, 200, ESCRIBIR, [["hk_http_influx"]], "hk_g3")
nodo("hk_http_influx", "http request", TAB, "Escribir en InfluxDB", 990, 200, [["hk_fn_revisar"]], "hk_g3",
     method="use", ret="txt", paytoqs="ignore", url="", tls="", persist=True, proxy="", insecureHTTPParser=False,
     authType="", senderr=False, headers=[])
funcion("hk_fn_revisar", TAB, "Contar escrituras", 1180, 200, REVISAR, [["hk_dbg_fallas"]], "hk_g3")
nodo("hk_dbg_fallas", "debug", TAB, "Fallas de escritura", 1370, 200, [], "hk_g3", active=True, tosidebar=True,
     console=True, tostatus=False, complete="true", targetType="full", statusVal="", statusType="auto")

comentario("hk_c4", TAB, "Clic en el botón azul del nodo para pedir el portafolio", 260, 450, "hk_g4",
           "El pedido viaja por MQTT al gateway, que llama a get_portfolio (lectura) en la próxima ronda. "
           "La respuesta vuelve por el tópico hackaiol/portafolio y se ve en el panel de depuración y en Grafana.")
nodo("hk_inj_por", "inject", TAB, "Actualizar portafolio", 180, 500, [["hk_out_pedido"]], "hk_g4",
     props=[{"p": "payload"}], repeat="", crontab="", once=False, onceDelay=0.1, topic="",
     payload='{"origen":"node-red"}', payloadType="json")
nodo("hk_out_pedido", "mqtt out", TAB, "Pedir al gateway", 440, 500, [], "hk_g4", topic="hackaiol/pedido/portafolio",
     qos="1", retain="false", respTopic="", contentType="", userProps="", correl="", expiry="", broker=BROKER)
nodo("hk_dbg_por", "debug", TAB, "Resumen del portafolio", 730, 420, [], "hk_g4", active=True, tosidebar=True,
     console=False, tostatus=True, complete="payload", targetType="msg", statusVal="payload.resumen", statusType="msg")
nodo("hk_http_pedir", "http in", TAB, "GET /hackaiol/portafolio/actualizar", 230, 560, [["hk_fn_pedir"]], "hk_g4",
     url="/hackaiol/portafolio/actualizar", method="get", upload=False, swaggerDoc="")
funcion("hk_fn_pedir", TAB, "Botón de Grafana", 500, 560, PEDIR_WEB, [["hk_res_pedir"], ["hk_out_pedido"]], "hk_g4", salidas=2)
nodo("hk_res_pedir", "http response", TAB, "Página de confirmación", 740, 560, [], "hk_g4", statusCode="", headers={})

# ─── Pestaña 2: API local ──────────────────────────────────────────────────────
grupo("hk_g5", API, "Datos publicados por dashboard.py", "#e8e8e8", "#888888")
grupo("hk_g6", API, "Verificación y portafolio", "#e8e8e8", "#888888")
nodo("hk_http_datos", "http in", API, "GET /hackaiol/datos/:conjunto", 190, 80, [["hk_fn_conjunto"]], "hk_g5",
     url="/hackaiol/datos/:conjunto", method="get", upload=False, swaggerDoc="")
funcion("hk_fn_conjunto", API, "Elegir el conjunto", 430, 80, CONJUNTOS, [["hk_file"], ["hk_res"]], "hk_g5", salidas=2)
nodo("hk_file", "file in", API, "Leer la publicación", 650, 60, [["hk_res"]], "hk_g5",
     filename="filename", filenameType="msg", format="utf8", chunk=False, sendError=False, encoding="none", allProps=False)
nodo("hk_catch", "catch", API, "Si falta el archivo", 420, 140, [["hk_fn_falta"]], "hk_g5", scope=["hk_file"], uncaught=False)
funcion("hk_fn_falta", API, "Responder 503", 640, 140, FALTA, [["hk_res"]], "hk_g5")
nodo("hk_res", "http response", API, "Entregar JSON", 860, 100, [], "hk_g5", statusCode="", headers={})

nodo("hk_http_verif", "http in", API, "GET /hackaiol/verificacion", 180, 260, [["hk_fn_verif"]], "hk_g6",
     url="/hackaiol/verificacion", method="get", upload=False, swaggerDoc="")
funcion("hk_fn_verif", API, "Estado de las emisiones", 440, 260, VERIFICAR, [["hk_res_verif"]], "hk_g6")
nodo("hk_res_verif", "http response", API, "Entregar verificación", 680, 260, [], "hk_g6", statusCode="", headers={})
nodo("hk_http_por", "http in", API, "GET /hackaiol/portafolio", 170, 320, [["hk_fn_por_ver"]], "hk_g6",
     url="/hackaiol/portafolio", method="get", upload=False, swaggerDoc="")
funcion("hk_fn_por_ver", API, "Último portafolio", 420, 320, VER_PORTAFOLIO, [["hk_res_por"]], "hk_g6")
nodo("hk_res_por", "http response", API, "Entregar portafolio", 650, 320, [], "hk_g6", statusCode="", headers={})

# Límites de cada grupo a partir de sus nodos
for g in grupos:
    miembros = [n for n in nodos if n.get("g") == g["id"]]
    g["nodes"] = [n["id"] for n in miembros]
    xs, ys = [n["x"] for n in miembros], [n["y"] for n in miembros]
    g["x"], g["y"] = min(xs) - 150, min(ys) - 45
    g["w"], g["h"] = max(xs) - min(xs) + 300, max(ys) - min(ys) + 85

flujo = [
    {"id": TAB, "type": "tab", "label": "HackaIOL · mercado en vivo", "disabled": False,
     "info": "1. Llegan las emisiones MQTT del gateway. 2. Se convierten en puntos. 3. Se guardan en InfluxDB. "
             "4. Portafolio: botón para pedir una actualización. 5. Operador simulado en papel."},
    {"id": API, "type": "tab", "label": "HackaIOL · API local", "disabled": False,
     "info": "Rutas GET para leer los datos publicados, la verificación de las emisiones y el último portafolio."},
    {"id": BROKER, "type": "mqtt-broker", "name": "Mosquitto HackaIOL", "broker": "mosquitto", "port": "1883",
     "clientid": "hackaiol-nodered", "autoConnect": True, "usetls": False, "protocolVersion": "4",
     "keepalive": "60", "cleansession": False, "autoUnsubscribe": True,
     "birthTopic": "", "birthQos": "0", "birthPayload": "", "birthMsg": {},
     "closeTopic": "", "closeQos": "0", "closePayload": "", "closeMsg": {},
     "willTopic": "", "willQos": "0", "willPayload": "", "willMsg": {}, "userProps": "", "sessionExpiry": ""},
    *grupos, *nodos,
]
DESTINO.write_text(json.dumps(flujo, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print(f"{len(nodos)} nodos en {len(grupos)} grupos escritos en {DESTINO}")
