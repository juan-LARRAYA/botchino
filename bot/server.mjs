// botchino por WhatsApp: recibe mensajes por el webhook de WhatsApp Cloud API (Meta),
// los entiende con cerebro.mjs y contesta con datos de la cuenta de IOL.
//
//   node bot/server.mjs
//
// Puertos:
//   4700  webhook público (exponerlo con: tailscale funnel --bg --set-path /whatsapp 4700)
//   4701  solo en esta máquina: POST /probar {"texto":"saldo"} para probar sin WhatsApp
//
// Variables (.env en la raíz): IOL_USER, IOL_PASS, WA_TOKEN, WA_PHONE_ID, WA_API_VERSION,
// WA_APP_SECRET (firma del webhook), WA_VERIFY_TOKEN, WA_TO (tu número) y WA_PERMITIDOS
// (otros números habilitados, separados por coma). Solo los números habilitados pueden operar.
import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import "./iol.mjs"; // carga el .env
import { responder } from "./cerebro.mjs";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.join(DIR, ".data");
fs.mkdirSync(DATA, { recursive: true });
const LOG = path.join(DATA, "conversacion.jsonl");

const WA = {
  token: process.env.WA_TOKEN,
  phoneId: process.env.WA_PHONE_ID,
  version: process.env.WA_API_VERSION || "v21.0",
  secreto: process.env.WA_APP_SECRET,
  verificar: process.env.WA_VERIFY_TOKEN,
};
for (const k of ["token", "phoneId", "secreto", "verificar"]) if (!WA[k]) { console.error(`Falta WA_${k} en .env`); process.exit(1); }

// En Argentina WhatsApp entrega "549..." pero a veces hay que escribirle a "54...": comparamos sin el 9.
const canon = (n) => String(n).replace(/\D/g, "").replace(/^549/, "54");
const permitidos = new Set([process.env.WA_TO, ...(process.env.WA_PERMITIDOS ?? "").split(",")].filter(Boolean).map(canon));
// A quién le escribimos: si el número está en .env, usamos esa forma exacta (la que Meta tiene verificada).
const destino = (de) => [process.env.WA_TO, ...(process.env.WA_PERMITIDOS ?? "").split(",")].find((n) => n && canon(n) === canon(de)) ?? de;

function anotar(reg) {
  fs.appendFile(LOG, JSON.stringify({ t: Date.now(), ...reg }) + "\n", () => {});
}

async function enviar(a, texto) {
  const r = await fetch(`https://graph.facebook.com/${WA.version}/${WA.phoneId}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${WA.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", to: a, type: "text", text: { body: texto, preview_url: false } }),
  });
  if (!r.ok) console.error("WhatsApp envío", r.status, (await r.text()).slice(0, 300));
  return r.ok;
}

const vistos = new Set(); // Meta reintenta el mismo mensaje si tardamos: no operar dos veces
async function procesar(cuerpo) {
  for (const entrada of cuerpo.entry ?? []) {
    for (const cambio of entrada.changes ?? []) {
      for (const m of cambio.value?.messages ?? []) {
        if (vistos.has(m.id)) continue;
        vistos.add(m.id);
        const de = m.from;
        const texto = m.type === "text" ? m.text?.body ?? "" : m.type === "button" ? m.button?.text ?? "" : m.interactive?.button_reply?.title ?? "";
        anotar({ de: canon(de), dir: "entra", texto });
        let resp;
        if (!permitidos.has(canon(de))) resp = "Este número no está habilitado para operar con botchino. Pedile acceso al dueño de la cuenta.";
        else if (!texto) resp = "Por ahora entiendo solo texto. Escribí *ayuda*.";
        else resp = await responder(canon(de), texto);
        anotar({ de: canon(de), dir: "sale", texto: resp });
        await enviar(destino(de), resp);
      }
    }
  }
}

function firmaValida(crudo, firma) {
  if (!firma?.startsWith("sha256=")) return false;
  const esperada = Buffer.from("sha256=" + crypto.createHmac("sha256", WA.secreto).update(crudo).digest("hex"));
  const recibida = Buffer.from(firma);
  return esperada.length === recibida.length && crypto.timingSafeEqual(esperada, recibida);
}

// ---------- webhook público ----------
http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  if (!/^\/(whatsapp\/?)?$/.test(url.pathname)) { res.writeHead(404); return res.end(); }
  if (req.method === "GET") {
    // verificación de Meta al configurar el webhook
    const ok = url.searchParams.get("hub.mode") === "subscribe" && url.searchParams.get("hub.verify_token") === WA.verificar;
    res.writeHead(ok ? 200 : 403, { "Content-Type": "text/plain" });
    return res.end(ok ? url.searchParams.get("hub.challenge") ?? "" : "no");
  }
  if (req.method !== "POST") { res.writeHead(405); return res.end(); }
  const partes = [];
  req.on("data", (c) => partes.push(c));
  req.on("end", () => {
    const crudo = Buffer.concat(partes);
    if (!firmaValida(crudo, req.headers["x-hub-signature-256"])) { res.writeHead(401); return res.end(); }
    res.writeHead(200); res.end(); // Meta quiere el 200 rápido; procesamos después
    let cuerpo; try { cuerpo = JSON.parse(crudo); } catch { return; }
    procesar(cuerpo).catch((e) => console.error("webhook:", e.message));
  });
}).listen(4700, () => console.log("botchino WhatsApp: webhook en :4700"));

// ---------- prueba local (no se expone) ----------
http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  const json = (o) => { res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*" }); res.end(JSON.stringify(o)); };
  if (url.pathname === "/conversacion") {
    const l = fs.existsSync(LOG) ? fs.readFileSync(LOG, "utf8").trim().split("\n").slice(-60).map((x) => JSON.parse(x)) : [];
    return json(l);
  }
  if (url.pathname === "/probar" && req.method === "POST") {
    let b = ""; req.on("data", (c) => (b += c));
    req.on("end", async () => {
      const { texto = "", enviarWhatsApp = false } = JSON.parse(b || "{}");
      const tel = canon(process.env.WA_TO ?? "local");
      anotar({ de: tel, dir: "entra", texto, prueba: true });
      const resp = await responder(tel, texto);
      anotar({ de: tel, dir: "sale", texto: resp, prueba: true });
      if (enviarWhatsApp && process.env.WA_TO) await enviar(process.env.WA_TO, resp);
      json({ respuesta: resp });
    });
    return;
  }
  res.writeHead(404); res.end();
}).listen(4701, "127.0.0.1", () => console.log("prueba local en http://127.0.0.1:4701/probar"));
