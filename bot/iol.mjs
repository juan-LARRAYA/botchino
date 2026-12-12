// Cliente mínimo de la API de IOL (la del simulador del hackathon) para el bot de WhatsApp.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIR = path.dirname(fileURLToPath(import.meta.url));
export function cargarEnv(archivo) {
  if (!fs.existsSync(archivo)) return;
  for (const linea of fs.readFileSync(archivo, "utf8").split(/\r?\n/)) {
    const m = linea.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}
cargarEnv(path.join(DIR, "..", ".env"));

const BASE = process.env.IOL_BASE || "https://api.iolinversiones.com";
export const hoy = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10); // fecha en hora argentina

let token = null;
async function pedirToken(body) {
  const r = await fetch(`${BASE}/auth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body),
  });
  const txt = await r.text();
  if (!r.ok) throw new Error(`login IOL ${r.status}`);
  const d = JSON.parse(txt).data;
  return { access: d.access_token, refresh: d.refresh_token, vence: Date.now() + (Number(d.expires_in ?? 900) - 60) * 1000 };
}
async function accessToken() {
  if (token && token.vence > Date.now()) return token.access;
  if (token?.refresh) token = await pedirToken({ grant_type: "refresh_token", refresh_token: token.refresh }).catch(() => null);
  if (!token) token = await pedirToken({ grant_type: "password", username: process.env.IOL_USER, password: process.env.IOL_PASS });
  return token.access;
}

async function pedir(metodo, ruta, cuerpo, reintento = true, idem = null) {
  // las órdenes llevan una clave de idempotencia: si reintentamos, IOL no la duplica
  if (metodo === "POST" && /^\/broker\/(orders|repos)$/.test(ruta)) idem ??= crypto.randomUUID();
  const r = await fetch(`${BASE}${ruta}`, {
    method: metodo,
    headers: { Authorization: `Bearer ${await accessToken()}`, Accept: "application/json", "Content-Type": "application/json", ...(idem ? { "X-Idempotency-Key": idem } : {}) },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  });
  if (r.status === 401 && reintento) { token = null; return pedir(metodo, ruta, cuerpo, false, idem); }
  const txt = await r.text();
  let j = null;
  try { j = JSON.parse(txt); } catch {}
  if (!r.ok) {
    const e = new Error(j?.error?.message || `${metodo} ${ruta} ${r.status}`);
    e.detalle = j?.error;
    throw e;
  }
  return j?.data ?? j;
}

export const iol = {
  saldos: () => pedir("GET", "/broker/accounts/AR/balances"),
  posiciones: () => pedir("GET", "/broker/accounts/AR/positions"),
  cotizacion: (s, mercado = "BCBA") => pedir("GET", `/broker/market-data/${encodeURIComponent(s)}/quote?market=${mercado}&term=T1`),
  puntas: (s, mercado = "BCBA") => pedir("GET", `/broker/market-data/${encodeURIComponent(s)}/depth?market=${mercado}&term=T1`),
  activo: (s) => pedir("GET", `/broker/assets/${encodeURIComponent(s)}?country=AR`),
  estimar: (orden) => pedir("POST", "/broker/orders/estimate", orden),
  ordenar: (orden) => pedir("POST", "/broker/orders", orden),
  operaciones: (desde, hasta) => pedir("GET", `/broker/accounts/activities/operations?start_date=${desde}&end_date=${hasta}`),
};

// ---------- universo: todas las acciones, CEDEARs y bonos del screener (cacheado 1 minuto) ----------
let fuentes = null;
let univ = { t: 0, mapa: new Map() };
export async function universo() {
  if (univ.mapa.size && Date.now() - univ.t < 60_000) return univ.mapa;
  if (!fuentes) {
    fuentes = [];
    const tipos = await pedir("GET", "/broker/assets/types?country=AR");
    for (const t of tipos.filter((x) => /acciones|cedears|bonos/i.test(x.name))) {
      const panels = await pedir("GET", `/broker/assets/panels?country=AR&asset_type=${encodeURIComponent(t.id)}`);
      const p = panels.find((x) => /general|todos|todas/i.test(`${x.id} ${x.name}`)) ?? panels[0];
      if (p) fuentes.push({ tipo: t.name, assetType: t.id, panel: p.id });
    }
  }
  const mapa = new Map();
  await Promise.all(fuentes.map(async (f) => {
    const filas = await pedir("GET", `/broker/market-data/screener?country=AR&asset_type=${encodeURIComponent(f.assetType)}&panel=${encodeURIComponent(f.panel)}&term=T1`);
    for (const r of filas ?? []) {
      const s = r.instrument?.symbol;
      if (!s) continue;
      mapa.set(s.toUpperCase(), {
        s, nombre: r.instrument?.name, tipo: f.tipo, moneda: r.instrument?.currency, mercado: r.instrument?.market || "BCBA",
        last: Number(r.quotes?.last), chg: Number(r.quotes?.change_percent), vol: Number(r.quotes?.volume ?? 0),
        bid: Number(r.book?.bid?.price), ask: Number(r.book?.ask?.price),
      });
    }
  }));
  univ = { t: Date.now(), mapa };
  return mapa;
}

// ---------- valor de la cuenta por moneda: disponible + órdenes abiertas + papeles ----------
export async function resumenCuenta() {
  const [saldos, posiciones] = await Promise.all([iol.saldos(), iol.posiciones()]);
  const out = {};
  for (const cod of ["ARS", "USD"]) {
    const sal = saldos?.[cod.toLowerCase()] ?? {};
    const caja = Number(sal.available?.t0 ?? 0) + Number(sal.available?.t1 ?? 0);
    const comprometido = Number(sal.committed?.t0 ?? 0) + Number(sal.committed?.t1 ?? 0);
    let papeles = 0, aLiquidar = 0;
    for (const p of posiciones?.positions ?? []) {
      if (String(p.instrument?.currency).toUpperCase() !== cod) continue;
      const q = Number(p.quantity), pc = Number(p.cost_basis?.average_entry_price), costo = Number(p.cost_basis?.total_cost);
      papeles += q * Number(p.market_value?.current_price) * (q && pc ? costo / (q * pc) : 1); // bonos: precio cada 100
      if (Number(p.availability?.quantity_pending ?? 0) > 0) aLiquidar += costo * 1.005; // compras sin liquidar
    }
    out[cod] = { caja, enOrdenes: Math.max(0, comprometido - aLiquidar), papeles, total: caja + Math.max(0, comprometido - aLiquidar) + papeles };
  }
  return { saldos, posiciones, resumen: out };
}

// cada papel con su valor, su peso dentro de lo invertido en su moneda y cuánto gana o pierde
export function carteraResumida(c) {
  const filas = (c.posiciones?.positions ?? []).map((p) => {
    const q = Number(p.quantity), pc = Number(p.cost_basis?.average_entry_price), costo = Number(p.cost_basis?.total_cost);
    const valor = q * Number(p.market_value?.current_price) * (q && pc ? costo / (q * pc) : 1);
    return { s: p.instrument?.symbol, cantidad:q, moneda: String(p.instrument?.currency).toUpperCase(), valor, ganancia: costo ? (valor / costo - 1) * 100 : 0 };
  });
  const tot = {};
  for (const f of filas) tot[f.moneda] = (tot[f.moneda] ?? 0) + f.valor;
  return filas.map((f) => ({ ...f, peso: tot[f.moneda] ? (f.valor / tot[f.moneda]) * 100 : 0 })).sort((x, y) => y.valor - x.valor);
}
