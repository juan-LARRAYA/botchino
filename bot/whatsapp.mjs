// WhatsApp Cloud API (Meta): verificar el webhook, validar la firma, procesar mensajes y contestar.
// Lo usan el server local (bot/server.mjs) y la función de Vercel (api/whatsapp.mjs).
import crypto from "node:crypto";
import "./iol.mjs"; // carga el .env en local
import { responder } from "./cerebro.mjs";

const WA = () => ({
  token: process.env.WA_TOKEN,
  phoneId: process.env.WA_PHONE_ID,
  version: process.env.WA_API_VERSION || "v21.0",
  secreto: process.env.WA_APP_SECRET,
  verificar: process.env.WA_VERIFY_TOKEN,
});

// En Argentina WhatsApp entrega "549..." pero a veces hay que escribirle a "54...": comparamos sin el 9.
export const canon = (n) => String(n).replace(/\D/g, "").replace(/^549/, "54");
const habilitados = () => [process.env.WA_TO, ...(process.env.WA_PERMITIDOS ?? "").split(",")].map((x) => x?.trim()).filter(Boolean);
const permitido = (de) => habilitados().some((n) => canon(n) === canon(de));
// A quién le escribimos: si el número está habilitado usamos esa forma exacta (la que Meta tiene verificada).
const destino = (de) => habilitados().find((n) => canon(n) === canon(de)) ?? de;

export function verificar(params) {
  const ok = params.get("hub.mode") === "subscribe" && params.get("hub.verify_token") === WA().verificar;
  return ok ? params.get("hub.challenge") ?? "" : null;
}

export function firmaValida(crudo, firma) {
  if (!firma?.startsWith("sha256=") || !WA().secreto) return false;
  const esperada = Buffer.from("sha256=" + crypto.createHmac("sha256", WA().secreto).update(crudo).digest("hex"));
  const recibida = Buffer.from(firma);
  return esperada.length === recibida.length && crypto.timingSafeEqual(esperada, recibida);
}

export async function enviar(a, texto) {
  const w = WA();
  const r = await fetch(`https://graph.facebook.com/${w.version}/${w.phoneId}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${w.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", to: a, type: "text", text: { body: texto, preview_url: false } }),
  });
  if (!r.ok) console.error("WhatsApp envío", r.status, (await r.text()).slice(0, 300));
  return r.ok;
}

const vistos = new Set(); // Meta reintenta el mismo mensaje si tardamos: no operar dos veces
export async function procesar(cuerpo, anotar = () => {}) {
  for (const entrada of cuerpo.entry ?? []) {
    for (const cambio of entrada.changes ?? []) {
      for (const m of cambio.value?.messages ?? []) {
        if (vistos.has(m.id)) continue;
        vistos.add(m.id);
        const de = m.from;
        const texto = m.type === "text" ? m.text?.body ?? "" : m.type === "button" ? m.button?.text ?? "" : m.interactive?.button_reply?.title ?? "";
        anotar({ de: canon(de), dir: "entra", texto });
        let resp;
        if (!permitido(de)) resp = "Este número no está habilitado para operar con botchino. Pedile acceso al dueño de la cuenta.";
        else if (!texto) resp = "Por ahora entiendo solo texto. Escribí *ayuda*.";
        else resp = await responder(canon(de), texto);
        anotar({ de: canon(de), dir: "sale", texto: resp });
        await enviar(destino(de), resp);
      }
    }
  }
}
