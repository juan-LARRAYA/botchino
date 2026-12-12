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

async function pedir(metodo, ruta, cuerpo, reintento = true) {
  const r = await fetch(`${BASE}${ruta}`, {
    method: metodo,
    headers: { Authorization: `Bearer ${await accessToken()}`, Accept: "application/json", "Content-Type": "application/json" },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  });
  if (r.status === 401 && reintento) { token = null; return pedir(metodo, ruta, cuerpo, false); }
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
};
