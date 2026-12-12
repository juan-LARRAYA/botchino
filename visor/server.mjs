// Visor del simulador de IOL (HackaIOL) — SOLO LECTURA.
// Cada ciclo pide el screener de IOL (todas las acciones, CEDEARs y bonos en pocas llamadas) y,
// para los símbolos que alguien está mirando, la caja de puntas completa (/depth).
// Guarda cada cambio en .data/ticks-AAAA-MM-DD.jsonl y lo empuja a index.html por SSE.
// No hay ningún endpoint de órdenes a propósito: mirar no puede costar plata.
//
//   node visor/server.mjs   -> usa IOL_USER / IOL_PASS (env o .env en la raíz). Sin credenciales no arranca:
//   este visor muestra SOLO datos de la cuenta de IOL (el simulador del hackathon), nunca datos inventados.
//
// Variables: IOL_USER, IOL_PASS, IOL_BASE (def. https://api.iolinversiones.com), PLAZO (T1),
// TIPOS (def. "Acciones,Cedears,Bonos,Opciones"), PANEL (forzar nombre de panel), INTERVALO_MS (3000),
// PUERTO (4600), ABRIR (1 = abrir el visor en Zen al arrancar), HOST (127.0.0.1; 0.0.0.0 para verlo en la red local).
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const DIR = path.dirname(fileURLToPath(import.meta.url));
cargarEnv(path.join(DIR, "..", ".env"));
cargarEnv(path.join(DIR, ".env"));

const CFG = {
  base: process.env.IOL_BASE || "https://api.iolinversiones.com",
  user: process.env.IOL_USER,
  pass: process.env.IOL_PASS,
  tipos: (process.env.TIPOS || "Acciones,Cedears,Bonos,Opciones").split(",").map((s) => s.trim()).filter(Boolean),
  panel: process.env.PANEL || null,
  plazo: (process.env.PLAZO || "T1").toUpperCase(),
  intervalo: Number(process.env.INTERVALO_MS || 3000),
  puerto: Number(process.env.PUERTO || 4600),
  abrir: process.env.ABRIR !== "0",
};

const HOST = process.env.HOST || "127.0.0.1";
const DATA = path.join(DIR, ".data");
fs.mkdirSync(DATA, { recursive: true });
const MAX_TICKS = 20_000;
const ticks = new Map(); // simbolo -> tick[]
const info = new Map(); // simbolo -> { s, nombre, tipo, moneda }
const foco = new Map(); // simbolo -> último pedido de un cliente (ms)
const clientes = new Set();
let cuenta = { t: 0, dato: null };

// ---------- Cuenta del equipo ----------
// Saldo y tenencias (cacheado 10 s para no castigar la API).
async function leerCuenta() {
  if (cuenta.dato && Date.now() - cuenta.t < 10_000) return cuenta.dato;
  const [saldos, posiciones] = await Promise.all([get(`/broker/accounts/AR/balances`), get(`/broker/accounts/AR/positions`).catch(() => null)]);
  const dato = { saldos, posiciones, t: Date.now() };
  dato.resumen = resumirCuenta(dato);
  cuenta = { t: Date.now(), dato };
  return cuenta.dato;
}
// Valor de la cuenta por moneda: lo disponible más lo que valen los papeles comprados en esa moneda.
function resumirCuenta(d) {
  const out = {};
  for (const cod of ["ARS", "USD"]) {
    const sal = d.saldos?.[cod.toLowerCase()] ?? {};
    const caja = Number(sal.available?.t0 ?? 0) + Number(sal.available?.t1 ?? 0);
    const comprometido = Number(sal.committed?.t0 ?? 0) + Number(sal.committed?.t1 ?? 0);
    let papeles = 0, aLiquidar = 0;
    for (const p of d.posiciones?.positions ?? []) {
      if (String(p.instrument?.currency).toUpperCase() !== cod) continue;
      const q = Number(p.quantity), pc = Number(p.cost_basis?.average_entry_price), costo = Number(p.cost_basis?.total_cost);
      papeles += q * Number(p.market_value?.current_price) * (q && pc ? costo / (q * pc) : 1); // bonos: precio cada 100
      // compras ya ejecutadas que todavía no liquidaron: su costo (más 0,5% de comisión) sigue figurando como comprometido
      if (Number(p.availability?.quantity_pending ?? 0) > 0) aLiquidar += costo * 1.005;
    }
    // lo comprometido que no es de compras ejecutadas son órdenes abiertas: esa plata sigue siendo nuestra
    const enOrdenes = Math.max(0, comprometido - aLiquidar);
    const r = (n) => Math.round(n * 100) / 100;
    out[cod] = { caja: r(caja), enOrdenes: r(enOrdenes), papeles: r(papeles), total: r(caja + enOrdenes + papeles) };
  }
  return out;
}
// Foto de la cuenta cada minuto, para graficar el valor contra el camino al objetivo.
const historiaCuenta = [];
const archivoCuenta = () => path.join(DATA, `cuenta-${hoy()}.jsonl`);
setTimeout(() => {
  if (!fs.existsSync(archivoCuenta())) return;
  for (const l of fs.readFileSync(archivoCuenta(), "utf8").split("\n")) if (l) try { historiaCuenta.unshift(JSON.parse(l)); } catch {}
  historiaCuenta.sort((a, b) => a.t - b.t);
}, 0);
async function fotoCuenta() {
  try {
    const d = await leerCuenta();
    const f = { t: Date.now(), ...resumirCuenta(d) };
    historiaCuenta.push(f);
    fs.appendFile(archivoCuenta(), JSON.stringify(f) + "\n", () => {});
  } catch (e) { console.error("foto de cuenta:", e.message ?? e); }
}
setTimeout(fotoCuenta, 2000);
setInterval(fotoCuenta, 60_000);
if (!CFG.user || !CFG.pass) {
  console.error("Faltan IOL_USER e IOL_PASS (en el .env de la raíz o en la terminal). Son el usuario y la clave de la cuenta de IOL del equipo.");
  process.exit(1);
}
const estado = { modo: "iol", error: null, ultimoOk: null, plazo: CFG.plazo, fuentes: [] };

function cargarEnv(archivo) {
  if (!fs.existsSync(archivo)) return;
  for (const linea of fs.readFileSync(archivo, "utf8").split(/\r?\n/)) {
    const m = linea.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

const hoy = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10); // fecha en hora argentina
const archivoDelDia = () => path.join(DATA, `ticks-${hoy()}.jsonl`);

// ---------- Auth IOL ----------
let token = null;
async function pedirToken(body) {
  const r = await fetch(`${CFG.base}/auth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body),
  });
  const txt = await r.text();
  if (!r.ok) throw new Error(`login IOL ${r.status}: ${txt.slice(0, 200)}`);
  const d = JSON.parse(txt).data ?? JSON.parse(txt);
  return { access: d.access_token, refresh: d.refresh_token, vence: Date.now() + (Number(d.expires_in ?? 900) - 60) * 1000 };
}
async function accessToken() {
  if (token && token.vence > Date.now()) return token.access;
  if (token?.refresh) token = await pedirToken({ grant_type: "refresh_token", refresh_token: token.refresh }).catch(() => null);
  if (!token) token = await pedirToken({ grant_type: "password", username: CFG.user, password: CFG.pass });
  return token.access;
}
async function get(ruta, reintento = true) {
  const r = await fetch(`${CFG.base}${ruta}`, { headers: { Authorization: `Bearer ${await accessToken()}`, Accept: "application/json" } });
  if (r.status === 401 && reintento) { token = null; return get(ruta, false); }
  const txt = await r.text();
  if (!r.ok) throw new Error(`GET ${ruta} ${r.status}: ${txt.slice(0, 200)}`);
  const j = JSON.parse(txt);
  return j.data ?? j;
}

// Descubre qué (tipo, panel) pedir al screener: para cada tipo buscado elige el panel "general"/"todos".
async function descubrirFuentes() {
  const tipos = await get(`/broker/assets/types?country=AR`);
  const fuentes = [];
  for (const buscado of CFG.tipos) {
    const t = tipos.find((x) => [x.id, x.name].some((v) => String(v).toLowerCase() === buscado.toLowerCase()))
      ?? tipos.find((x) => String(x.name).toLowerCase().includes(buscado.toLowerCase().slice(0, 5)));
    if (!t) { console.warn(`Tipo ${buscado} no existe. Disponibles: ${tipos.map((x) => x.name).join(", ")}`); continue; }
    const panels = await get(`/broker/assets/panels?country=AR&asset_type=${encodeURIComponent(t.id)}`);
    const p = (CFG.panel && panels.find((x) => [x.id, x.name].includes(CFG.panel)))
      ?? panels.find((x) => /general|todos|todas/i.test(`${x.id} ${x.name}`))
      ?? panels[0];
    if (p) fuentes.push({ tipo: t.name, assetType: t.id, panel: p.id, panelNombre: p.name, panelesDisponibles: panels.map((x) => x.name) });
  }
  console.log("Fuentes del screener:", fuentes.map((f) => `${f.tipo}/${f.panelNombre}`).join(", "));
  return fuentes;
}

async function cicloIol() {
  if (!estado.fuentes.length) estado.fuentes = await descubrirFuentes();
  const lote = [];
  for (const f of estado.fuentes) {
    const filas = await get(`/broker/market-data/screener?country=AR&asset_type=${encodeURIComponent(f.assetType)}&panel=${encodeURIComponent(f.panel)}&term=${CFG.plazo}`);
    for (const r of filas) {
      const s = r.instrument?.symbol;
      if (!s) continue;
      if (!info.has(s)) info.set(s, { s, nombre: r.instrument.name, tipo: f.tipo, moneda: r.instrument.currency, mercado: r.instrument.market || "BCBA" });
      const q = r.quotes ?? {};
      lote.push({
        s, last: num(q.last ?? q.close), chg: num(q.change_percent), vol: num(q.volume),
        bids: r.book?.bid?.price ? [{ p: num(r.book.bid.price), q: num(r.book.bid.size) }] : [],
        asks: r.book?.ask?.price ? [{ p: num(r.book.ask.price), q: num(r.book.ask.size) }] : [],
      });
    }
  }
  // libro completo sólo para lo que está mirando alguien
  const mirados = [...foco].filter(([, t]) => Date.now() - t < 30_000).map(([s]) => s);
  await Promise.all(mirados.map(async (s) => {
    const d = await get(`/broker/market-data/${encodeURIComponent(s)}/depth?market=${info.get(s)?.mercado ?? "BCBA"}&term=${CFG.plazo}`).catch(() => null);
    const t = lote.find((x) => x.s === s);
    if (!d || !t) return;
    const nivel = (x) => ({ p: num(x.price), q: num(x.size) });
    t.bids = (d.bids ?? []).map(nivel).sort((a, b) => b.p - a.p).slice(0, 10);
    t.asks = (d.asks ?? []).map(nivel).sort((a, b) => a.p - b.p).slice(0, 10);
  }));
  return lote;
}
const num = (v) => (v == null || v === "" ? null : Number(v));

// ---------- Loop ----------
// Recupera los ticks de hoy si el server se reinicia.
if (fs.existsSync(archivoDelDia())) {
  for (const l of fs.readFileSync(archivoDelDia(), "utf8").split("\n")) {
    if (!l) continue;
    try {
      const t = JSON.parse(l);
      if ((t.modo ?? "iol") !== estado.modo) continue;
      if (t.info && !info.has(t.s)) info.set(t.s, t.info);
      delete t.info;
      (ticks.get(t.s) ?? ticks.set(t.s, []).get(t.s)).push(t);
    } catch {}
  }
}

const igual = (a, b) => a && a.last === b.last && a.vol === b.vol && a.bids[0]?.p === b.bids[0]?.p && a.asks[0]?.p === b.asks[0]?.p
  && a.bids[0]?.q === b.bids[0]?.q && a.asks[0]?.q === b.asks[0]?.q && a.bids.length === b.bids.length;

async function ciclo() {
  try {
    const lote = await cicloIol();
    const ahora = Date.now();
    const nuevos = [];
    const lineas = [];
    for (const r of lote) {
      if (!Number.isFinite(r.last)) continue;
      const arr = ticks.get(r.s) ?? ticks.set(r.s, []).get(r.s);
      if (igual(arr.at(-1), r)) continue; // sólo guardamos cambios
      const t = { t: ahora, modo: estado.modo, ...r };
      lineas.push(JSON.stringify(arr.length ? t : { ...t, info: info.get(r.s) }));
      arr.push(t);
      if (arr.length > MAX_TICKS) arr.splice(0, arr.length - MAX_TICKS);
      nuevos.push(t);
    }
    if (lineas.length) fs.appendFile(archivoDelDia(), lineas.join("\n") + "\n", () => {});
    if (nuevos.length) {
      const msg = `data: ${JSON.stringify(nuevos)}\n\n`;
      for (const c of clientes) c.write(msg);
    }
    estado.error = null;
    estado.ultimoOk = ahora;
  } catch (e) {
    estado.error = String(e.message ?? e);
    console.error(new Date().toISOString(), estado.error);
  }
}
(async function loop() {
  const t0 = Date.now();
  await ciclo();
  setTimeout(loop, Math.max(500, CFG.intervalo - (Date.now() - t0)));
})();

// ---------- HTTP ----------
http
  .createServer((req, res) => {
    if (HOST === "127.0.0.1" && !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host ?? "")) return res.writeHead(403).end();
    const url = new URL(req.url, "http://x");
    if (url.pathname === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return fs.createReadStream(path.join(DIR, "index.html")).pipe(res);
    }
    if (url.pathname === "/inicio") {
      // la landing (la misma que va a Vercel), servida también desde acá
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return fs.createReadStream(path.join(DIR, "..", "landing", "index.html")).pipe(res);
    }
    if (url.pathname === "/empezar") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return fs.createReadStream(path.join(DIR, "empezar.html")).pipe(res);
    }
    if (url.pathname === "/api/prompt") {
      // el prompt del operador: lo que está debajo de la primera línea "---" de operador/PROMPT.md
      try {
        const md = fs.readFileSync(path.join(DIR, "..", "operador", "PROMPT.md"), "utf8");
        const i = md.indexOf("\n---\n");
        res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
        return res.end((i >= 0 ? md.slice(i + 5) : md).trim() + "\n");
      } catch { res.writeHead(404); return res.end(); }
    }
    if (url.pathname === "/api/estado") return json(res, estado);
    if (url.pathname === "/api/universo") {
      // info + último tick de cada símbolo, para la lista con filtro
      return json(res, [...info.values()].map((i) => ({ ...i, ult: ticks.get(i.s)?.at(-1) ?? null })));
    }
    if (url.pathname === "/api/cuenta") {
      leerCuenta()
        .then((d) => json(res, d))
        .catch((e) => { res.writeHead(502, { "Content-Type": "application/json" }); res.end(JSON.stringify({ error: String(e.message ?? e) })); });
      return;
    }
    if (url.pathname === "/api/historia-cuenta") return json(res, historiaCuenta);
    if (url.pathname === "/api/operador") {
      // estado del operador VCA (lo escribe la sesión de Claude que opera, en ../operador/estado.json)
      try { return json(res, JSON.parse(fs.readFileSync(path.join(DIR, "..", "operador", "estado.json"), "utf8"))); }
      catch { return json(res, null); }
    }
    if (url.pathname === "/api/ranking") {
      // Lo que más cayó (o subió) en los últimos N minutos, solo instrumentos que operaron en esa ventana.
      // ?minutos=30&moneda=ARS|USD&top=15&orden=caida|suba&spreadMax=1 (en %)
      const min = Number(url.searchParams.get("minutos") || 30);
      const moneda = (url.searchParams.get("moneda") || "").toUpperCase();
      const top = Number(url.searchParams.get("top") || 15);
      const suba = url.searchParams.get("orden") === "suba";
      const spreadMax = Number(url.searchParams.get("spreadMax") || 1);
      const ahora = Date.now(), corte = ahora - min * 60_000;
      const filas = [];
      for (const [s, arr] of ticks) {
        if (arr.length < 2) continue;
        const i = info.get(s) ?? {};
        if (moneda && String(i.moneda ?? "").toUpperCase() !== moneda) continue;
        let k = 0;
        for (let j = arr.length - 1; j >= 0; j--) if (arr[j].t <= corte) { k = j; break; }
        const ini = arr[k], fin = arr.at(-1);
        const vol = Math.max(0, fin.vol - ini.vol);
        if (!vol) continue;
        const bid = fin.bids[0]?.p, ask = fin.asks[0]?.p;
        const spread = bid && ask ? (ask / bid - 1) * 100 : null;
        if (spread == null || spread > spreadMax) continue;
        let max = -Infinity;
        for (let j = k; j < arr.length; j++) max = Math.max(max, arr[j].last);
        filas.push({
          simbolo: s, tipo: i.tipo, moneda: i.moneda, nombre: i.nombre, precio: fin.last, bid, ask,
          tamanoAsk: fin.asks[0]?.q, spreadPct: +spread.toFixed(3),
          variacionVentanaPct: +((fin.last / ini.last - 1) * 100).toFixed(3),
          caidaDesdeMaxPct: +((fin.last / max - 1) * 100).toFixed(3),
          variacionDiaPct: fin.chg, volumenVentana: vol, montoVentana: Math.round(vol * fin.last),
          ventanaRealMin: +((fin.t - ini.t) / 60_000).toFixed(1),
        });
      }
      filas.sort((a, b) => (suba ? b.variacionVentanaPct - a.variacionVentanaPct : a.variacionVentanaPct - b.variacionVentanaPct));
      return json(res, { generado: new Date(ahora).toISOString(), minutos: min, moneda: moneda || "todas", total: filas.length, ranking: filas.slice(0, top) });
    }
    if (url.pathname === "/api/cambios") {
      // por símbolo: cómo se movió desde que el visor empezó a grabar (y desde el máximo de ese rato)
      let desde = Infinity;
      const out = {};
      for (const [s, arr] of ticks) {
        if (!arr.length) continue;
        const f = arr[0], l = arr.at(-1);
        desde = Math.min(desde, f.t);
        let max = -Infinity, min = Infinity;
        for (const t of arr) { if (t.last > max) max = t.last; if (t.last < min) min = t.last; }
        out[s] = { primero: f.last, ultimo: l.last, max, min, rato: (l.last / f.last - 1) * 100, desdeMax: (l.last / max - 1) * 100, vol: Math.max(0, l.vol - f.vol) };
      }
      return json(res, { desde: Number.isFinite(desde) ? desde : null, hasta: Date.now(), simbolos: out });
    }
    if (url.pathname === "/api/ticks") {
      const s = (url.searchParams.get("s") || "").toUpperCase();
      foco.set(s, Date.now());
      return json(res, ticks.get(s) ?? []);
    }
    if (url.pathname === "/api/foco") {
      for (const s of (url.searchParams.get("s") || "").toUpperCase().split(",").filter(Boolean)) foco.set(s, Date.now());
      return json(res, { ok: true });
    }
    if (url.pathname === "/api/stream") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
      res.write(": hola\n\n");
      clientes.add(res);
      req.on("close", () => clientes.delete(res));
      return;
    }
    res.writeHead(404).end();
  })
  .listen(CFG.puerto, HOST, () => {
    const url = `http://localhost:${CFG.puerto}`;
    console.log(`Visor del simulador en ${url}  (modo ${estado.modo}, ${CFG.tipos.join("/")}, ${CFG.plazo}, cada ${CFG.intervalo} ms)`);
    if (CFG.abrir) abrirEnZen(url);
  });

function abrirEnZen(url) {
  const zen = process.env.NAVEGADOR || "C:\\Program Files\\Zen Browser\\zen.exe";
  if (process.platform === "win32" && fs.existsSync(zen)) spawn(zen, [url], { detached: true, stdio: "ignore" }).unref();
  else console.log(`Abrí ${url} en el navegador.`);
}

function json(res, obj) {
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify(obj));
}
