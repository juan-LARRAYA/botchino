// WhatsApp Cloud API (Meta): verificar el webhook, validar la firma, procesar mensajes y contestar.
// Lo usan el server local (bot/server.mjs) y la función de Vercel (api/whatsapp.mjs).
import crypto from "node:crypto";
import { generarCodigo, sesion } from "./codigo.mjs";
import "./iol.mjs"; // carga el .env en local
import { derivar, puenteActivo } from "./agente.mjs";
import { permitido as permisoPanel } from "./db.mjs";
import { demoActiva } from "../comun/demo.js";
import { consultarDemo, responder } from "./cerebro.mjs";
import { sql, preparar, evento } from "./db.mjs";

const WA = () => ({
  token: process.env.WA_TOKEN,
  phoneId: process.env.WA_PHONE_ID,
  version: process.env.WA_API_VERSION || "v21.0",
  secreto: process.env.WA_APP_SECRET,
  verificar: process.env.WA_VERIFY_TOKEN,
});

// En Argentina WhatsApp entrega "549..." pero a veces hay que escribirle a "54...": comparamos sin el 9.
export const canon = (n) => String(n).replace(/\D/g, "").replace(/^549/, "54");
const habilitadosEnv = () => [process.env.WA_TO, ...(process.env.WA_PERMITIDOS ?? "").split(",")].map((x) => x?.trim()).filter(Boolean);
// habilitados: los del .env más los que el dueño aprobó en el panel
let cacheHab = { t: 0, lista: [] };
async function habilitadosDb() {
  if (Date.now() - cacheHab.t < 15_000) return cacheHab.lista;
  let lista = [];
  if (await preparar()) lista = (await sql`select telefono from usuarios where habilitado`).map((f) => f.telefono);
  cacheHab = { t: Date.now(), lista };
  return lista;
}
const habilitados = () => habilitadosEnv();
export const permitido = async (de) => [...habilitadosEnv(), ...(await habilitadosDb())].some((n) => canon(n) === canon(de));
// La cookie sola no alcanza: el número tiene que seguir habilitado.
export async function sesionActiva(request) {
  const tel = sesion(request);
  return tel && await permitido(tel) ? tel : null;
}
export const esDueno = (tel) => !!process.env.WA_TO && canon(tel) === canon(process.env.WA_TO);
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

// Argentina: según cómo se cargó el número en Meta, acepta 549 + área + número, 54 + área + número
// o 54 + área + 15 + número. Probamos en ese orden y recordamos el que anduvo.
const formaQueAnda = new Map();
function formasArgentinas(n) {
  const d = String(n).replace(/\D/g, "");
  if (!d.startsWith("54")) return [d];
  const local = d.replace(/^549?/, ""); // área + número, 10 dígitos
  const out = ["54" + local, "549" + local];
  for (const largoArea of [2, 3, 4]) out.push("54" + local.slice(0, largoArea) + "15" + local.slice(largoArea));
  return [...new Set([...out, d])];
}

export async function enviar(a, texto) {
  return mandar(a, { type:"text", text:{body:texto,preview_url:false} });
}

export async function enviarImagen(a, {png,caption,respaldo}) {
  const w = WA();
  const body = new FormData();
  body.set("messaging_product","whatsapp");
  body.set("file", new Blob([png], {type:"image/png"}), "botchino.png");
  try {
    const r = await fetch(`https://graph.facebook.com/${w.version}/${w.phoneId}/media`,{
      method:"POST", headers:{Authorization:"Bearer "+w.token}, body
    });
    const j = await r.json();
    if (j.id && await mandar(a,{type:"image",image:{id:j.id,caption}})) return true;
    console.warn("Meta no aceptó la imagen", j.error?.code);
  } catch { console.warn("Falló la carga de imagen"); }
  return enviar(a,respaldo ?? caption);
}

async function mandar(a, contenido) {
  const clave = canon(a);
  const formas = new Set([formaQueAnda.get(clave), ...formasArgentinas(a)].filter(Boolean));
  for (const forma of formas) {
    const r = await enviarA(forma, contenido);
    if (r === true) { formaQueAnda.set(clave, forma); return true; }
    if (r !== 131030) return false; // otro error: no tiene sentido probar otras formas
  }
  console.warn("WhatsApp destinatario sin habilitar en Meta", 131030);
  return false;
}

async function enviarA(a, contenido) {
  const w = WA();
  const r = await fetch(`https://graph.facebook.com/${w.version}/${w.phoneId}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${w.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", to: a, ...contenido }),
  });
  if (r.ok) return true;
  const j = await r.json().catch(() => ({}));
  if (j.error?.code !== 131030) console.error("WhatsApp envío", r.status, j.error?.code, (j.error?.message ?? "").slice(0, 120));
  return j.error?.code ?? false;
}

const vistos = new Set(); // Meta reintenta el mismo mensaje si tardamos: no operar dos veces
export async function procesar(cuerpo, anotar = () => {}) {
  for (const entrada of cuerpo.entry ?? []) {
    for (const cambio of entrada.changes ?? []) {
      for (const estado of cambio.value?.statuses ?? []) {
        anotar({ estado: estado.status, error: estado.errors?.[0]?.code });
      }
      for (const m of cambio.value?.messages ?? []) {
        if (vistos.has(m.id)) continue;
        vistos.add(m.id);
        const de = m.from;
        const texto = m.type === "text" ? m.text?.body ?? "" : m.type === "button" ? m.button?.text ?? "" : m.interactive?.button_reply?.title ?? "";
        anotar({ de: canon(de), dir: "entra", texto });
        await evento(canon(de), "entra", texto);
        let resp;
        if (!(await permitido(de))) {
          if(demoActiva()){
            resp=await consultarDemo(texto.slice(0,400)).catch(()=>"Probá desde la web en https://bochino.vercel.app/demo");
            const aviso="Demo · Simulador compartido de IOL\n\n";
            if(resp.png)resp.caption=aviso+resp.caption;
            else resp=aviso+resp;
          }else resp="Este número no está habilitado para operar con botchino. Pedile acceso al dueño de la cuenta.";
        }
        else if (/^c[oó]digo[.!]?$/i.test(texto.trim())) {
          const tel = canon(de).replace(/^54/, "549");
          const respuesta = await generarCodigo(tel);
          const ok = await enviar(destino(de), respuesta || "Esperá unos minutos y mandá *código* de nuevo.");
          anotar({ estado: ok ? "codigo_aceptado" : "codigo_rechazado" });
          continue;
        }
        else if (!texto) resp = "Por ahora entiendo solo texto. Escribí *ayuda*.";
        else resp = await responder(canon(de), texto, async () => {
          if (!puenteActivo() || !process.env.AGENTE_TOKEN || canon(de) !== canon(process.env.WA_TO) || !await permisoPanel("mandar_whatsapp")) return false;
          return derivar(canon(de), m.id, texto).catch(() => {
            console.error("Agente sin conexión, responde el bot");
            return false;
          });
        });
        if (resp === null) continue;
        if (resp.png) {
          const ok = await enviarImagen(destino(de), resp);
          await evento(canon(de), "sale", resp.caption);
          anotar({ estado:ok ? "grafico_aceptado" : "rechazado" });
          continue;
        }
        anotar({ de: canon(de), dir: "sale", texto: resp });
        await evento(canon(de), "sale", resp);
        if (!await enviar(destino(de), resp)) anotar({ estado: "rechazado" });
      }
    }
  }
}
