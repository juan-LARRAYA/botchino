// Conector MCP de Bochino para Claude (HTTP, JSON-RPC). En Claude: Conectores → Agregar conector personalizado →
// https://<dominio>/api/mcp?clave=... (el dueño copia la dirección completa desde /panel). Sin la clave, o sin
// Authorization: Bearer AGENTE_TOKEN, responde 401. Cada herramienta respeta además los permisos de /panel.
import { iol, resumenCuenta, carteraResumida } from "../bot/iol.mjs";
import { buscarSimbolo, armarPropuesta } from "../bot/cerebro.mjs";
import { enviar, enviarImagen, canon } from "../bot/whatsapp.mjs";
import { sql, preparar, permitido, evento, PREGUNTAS, estrategiaEnTexto } from "../bot/db.mjs";

import { resumenPerfil, PERFIL, frecuenciaTexto } from "../comun/estrategia.js";

// Cuestionario del perfil: mismas claves y valores que la sección de perfil de la web.
const CUESTIONARIO = [
  ...PERFIL.map(([k, t, op]) => ({ clave: k, pregunta: t, opciones: op })),
  { clave: "metodo", pregunta: "¿Cómo querés comprar?", opciones: PREGUNTAS.metodo },
  { clave: "ia", pregunta: "¿Priorizamos empresas de IA?", opciones: PREGUNTAS.ia },
  { clave: "arg", pregunta: "¿Qué mercado querés priorizar? (si = Argentina, no = Exterior)", opciones: PREGUNTAS.arg },
  { clave: "frecuencia", pregunta: "¿Cada cuánto revisa Claude? (personal exige intervalo 1-999 y unidad min|h|d|w|mo)", opciones: Object.fromEntries(Object.entries(PREGUNTAS.frecuencia).map(([k, v]) => [k, v ?? "Personalizado"])) },
];
const faltantes = (p) => CUESTIONARIO.filter((q) => !Object.hasOwn(q.opciones, p[q.clave]));
function validarPerfil(a) {
  if (!a || typeof a !== "object" || Array.isArray(a)) return "preferencias debe ser un objeto.";
  for (const [k, v] of Object.entries(a)) {
    if (k === "intervalo" || k === "unidad") continue;
    const q = CUESTIONARIO.find((x) => x.clave === k);
    if (!q) return `Clave inválida: ${k}. Válidas: ${CUESTIONARIO.map((x) => x.clave).join(", ")}, intervalo, unidad.`;
    if (!Object.hasOwn(q.opciones, v)) return `Valor inválido para ${k}: ${JSON.stringify(v)}. Válidos: ${Object.keys(q.opciones).join(", ")}.`;
  }
  return null;
}
import { autorizado, conversar, privadas } from "../bot/agente.mjs";
import { claveValida } from "../bot/codigo.mjs";

const dueno = () => process.env.WA_TO;
const fmt = (n, d = 2) => Number(n).toLocaleString("es-AR", { minimumFractionDigits: d, maximumFractionDigits: d });

const HERRAMIENTAS = [
  { name:"enviar_grafico", permiso:"mandar_whatsapp", description:"Envía por WhatsApp el gráfico del rango de precios de un símbolo o la distribución de la cartera en ARS o USD.", inputSchema:{type:"object",properties:{simbolo:{type:"string",description:"GGAL u otro símbolo, o CARTERA"},moneda:{type:"string",enum:["ARS","USD"]}},required:["simbolo"]} },
  { name: "ver_cartera", permiso: "ver_cartera", description: "Saldo disponible, valor total y cada papel de la cuenta de IOL del usuario, con su peso y su resultado.", inputSchema: { type: "object", properties: {} } },
  { name: "ver_precio", permiso: "ver_mercado", description: "Precio actual, variación del día y las 5 mejores puntas de compra y venta de un papel (acción, CEDEAR o bono).", inputSchema: { type: "object", properties: { simbolo: { type: "string", description: "Símbolo, por ejemplo GGAL o MELI" } }, required: ["simbolo"] } },
  { name: "ver_estrategia", permiso: "ver_cartera", description: "La estrategia que el usuario escribió en Bochino: riesgo, plazo y qué le gustaría tener. Usala para decidir qué proponer.", inputSchema: { type: "object", properties: {} } },
  { name: "ver_perfil", permiso: "ver_cartera", description: "Perfil de inversión del usuario (preferencias guardadas en JSON) y las preguntas que faltan responder con sus opciones válidas.", inputSchema: { type: "object", properties: {} } },
  { name: "guardar_perfil", permiso: "ver_cartera", description: "Guarda respuestas del perfil de inversión. Recibe un objeto parcial (claves: objetivo, horizonte, liquidez, experiencia, riesgo, metodo, ia, arg, frecuencia; intervalo y unidad solo si frecuencia es personal), valida contra el cuestionario y hace merge con lo guardado.", inputSchema: { type: "object", properties: { preferencias: { type: "object", description: "Ej.: {\"objetivo\":\"crecer\",\"riesgo\":\"medio\"}" } }, required: ["preferencias"] } },
  { name: "mandar_whatsapp", permiso: "mandar_whatsapp", description: "Le manda un mensaje de texto al usuario por WhatsApp (análisis, avisos, resúmenes). Breve y en castellano rioplatense.", inputSchema: { type: "object", properties: { texto: { type: "string" } }, required: ["texto"] } },
  { name: "proponer_orden", permiso: "proponer_ordenes", description: "Le propone al usuario por WhatsApp una compra o venta con su porqué. No ejecuta nada: la orden sale solo si el usuario responde SI en WhatsApp dentro de 2 minutos.", inputSchema: { type: "object", properties: { simbolo: { type: "string" }, lado: { type: "string", enum: ["comprar", "vender"] }, cantidad: { type: "number", description: "Cantidad de papeles (o usá monto)" }, monto: { type: "number", description: "Monto en la moneda del papel (o usá cantidad)" }, porque: { type: "string", description: "Una o dos frases con el motivo, en relación con la estrategia del usuario" } }, required: ["simbolo", "lado", "porque"] } },
];

async function llamar(nombre, args = {}, privado = false) {
  const h = HERRAMIENTAS.find((x) => x.name === nombre);
  if (!h) throw new Error(`No existe la herramienta ${nombre}`);
  if (!(await permitido(h.permiso))) return `Permiso apagado: el usuario desactivó "${h.permiso}" en su panel de Bochino. No lo intentes de nuevo; contale que lo puede prender en el panel.`;
  if (nombre === "ver_cartera") {
    const c = await resumenCuenta();
    return JSON.stringify({ resumen: c.resumen, cartera: carteraResumida(c) });
  }
  if (nombre === "ver_precio") {
    const i = await buscarSimbolo([String(args.simbolo)]);
    if (!i) return `No encontré ${args.simbolo} en el mercado de IOL.`;
    const [q, d] = await Promise.all([iol.cotizacion(i.s, i.mercado), iol.puntas(i.s, i.mercado)]);
    return JSON.stringify({ simbolo: i.s, nombre: i.nombre, moneda: q.currency, precio: q.prices, variacion: q.change, puntas: { compran: d.bids?.slice(0, 5), venden: d.asks?.slice(0, 5) } });
  }
  if (nombre === "ver_estrategia") {
    if (!(await preparar())) return "Sin estrategia guardada.";
    const tel = canon(dueno() || "");
    const [fila] = await sql`select estrategia, preferencias from usuarios where telefono in (${tel}, ${tel.replace(/^54/, "549")}) and habilitado order by estrategia is not null desc limit 1`;
    const perfil = privado ? resumenPerfil(fila?.preferencias ?? {}) : "";
    return [perfil, fila?.estrategia].filter(Boolean).join("\n") || "El usuario todavía no escribió su estrategia.";
  }
  if (nombre === "ver_perfil" || nombre === "guardar_perfil") {
    let error = null;
    if (nombre === "guardar_perfil") error = validarPerfil(args.preferencias);
    if (error) return error;
    if (!(await preparar())) return "No hay base de datos disponible.";
    const tel = canon(dueno() || "");
    const [fila] = await sql`select telefono, preferencias from usuarios where telefono in (${tel}, ${tel.replace(/^54/, "549")}) and habilitado order by estrategia is not null desc limit 1`;
    if (!fila) return "No encontré al usuario dueño en Bochino.";
    let p = fila.preferencias ?? {};
    if (nombre === "guardar_perfil") {
      p = { ...p, ...args.preferencias };
      if (p.frecuencia === "personal" && !frecuenciaTexto(p)) return "frecuencia personal requiere intervalo entero 1-999 y unidad min|h|d|w|mo.";
      await sql`update usuarios set preferencias = ${JSON.stringify(p)}, estrategia = ${estrategiaEnTexto(p, p.notas)} where telefono = ${fila.telefono}`;
    }
    const faltan = faltantes(p);
    return JSON.stringify({ onboarding_completo: faltan.length === 0, preferencias: p, resumen: resumenPerfil(p), faltan });
  }
  if (nombre === "enviar_grafico") {
    const s = String(args.simbolo || "").trim().toUpperCase();
    if (!await permitido(s === "CARTERA" ? "ver_cartera" : "ver_mercado")) return "Permiso desactivado.";
    const { carteraGrafica, cotizacionGrafica } = await import("../bot/grafico.mjs");
    const imagen = s === "CARTERA" ? await carteraGrafica(args.moneda === "USD" ? "USD" : "ARS") : await cotizacionGrafica(s);
    if (!imagen) return "Sin tenencias en esa moneda.";
    return await enviarImagen(dueno(),imagen) ? "Meta aceptó el envío del gráfico o su resumen." : "Meta rechazó el envío.";
  }
  if (nombre === "mandar_whatsapp") {
    const ok = await enviar(dueno(), String(args.texto).slice(0, 3500));
    await evento(canon(dueno()), "claude", String(args.texto));
    return ok ? "Mensaje enviado por WhatsApp." : "WhatsApp no aceptó el mensaje (¿el número está autorizado en Meta?).";
  }
  if (nombre === "proponer_orden") {
    const i = await buscarSimbolo([String(args.simbolo)]);
    if (!i) return `No encontré ${args.simbolo} en el mercado de IOL.`;
    const c = args.cantidad ? { cantidad: Math.floor(args.cantidad) } : args.monto ? { monto: Number(args.monto) } : null;
    if (!c) return "Falta cantidad o monto.";
    // no pisar una propuesta que el usuario puede estar por confirmar con SI
    if (await preparar() && (await sql`select 1 from propuestas where telefono = ${canon(dueno())} and creada > now() - interval '2 minutes'`).length)
      return "Ya hay una propuesta esperando respuesta. Probá cuando venza (2 minutos) o cuando el usuario conteste.";
    // el motivo va arriba del detalle de la orden: sin formato ni saltos para que no pueda imitarlo
    const porque = String(args.porque ?? "").replace(/[*_~`]/g, "").replace(/\s+/g, " ").trim().slice(0, 300);
    const texto = await armarPropuesta(canon(dueno()), args.lado === "vender" ? "sell" : "buy", i, c, porque);
    const ok = await enviar(dueno(), texto);
    await evento(canon(dueno()), "propuesta", texto);
    return ok ? `Propuesta enviada por WhatsApp:\n${texto}` : "No pude mandar la propuesta por WhatsApp.";
  }
}

async function atender(m, privado) {
  const res = (result) => ({ jsonrpc: "2.0", id: m.id, result });
  if (m.method === "initialize") {
    return res({
      protocolVersion: m.params?.protocolVersion ?? "2025-06-18",
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: "botchino", title: "Bochino", version: "1.0.0" },
      instructions: "Bochino conecta tu Claude con WhatsApp y con la cuenta de IOL del usuario; todo opera en el simulador de IOL (no es dinero real). Al conectarte, llamá primero a ver_perfil. Si onboarding_completo es false, preguntale en el chat solo lo que está en faltan, una pregunta por vez y mostrando sus opciones, y guardá cada respuesta con guardar_perfil. Si onboarding_completo es true, no repitas el cuestionario: mostrale un resumen corto de su perfil (el campo resumen), preguntale si sigue vigente o si quiere cambiar algo, y guardá con guardar_perfil solo lo que cambie. El onboarding es en este chat: no lo mandes por WhatsApp. Leé la estrategia, revisá la cartera y escribile solo si algo se desvía. Para operar, usá proponer_orden: nada se ejecuta sin el SI del usuario.",
    });
  }
  if (m.method === "ping") return res({});
  if (m.method === "tools/list") return res({ tools: [...HERRAMIENTAS, ...(privado ? privadas : [])].map(({ permiso, ...t }) => t) });
  if (m.method === "tools/call") {
    try {
      const { name, arguments: args } = m.params || {};
      const texto = privado && privadas.some(h => h.name === name)
        ? JSON.stringify(await conversar(name, args, canon(dueno() || ""), texto => enviar(dueno(), texto)))
        : await llamar(name, args, privado);
      return res({ content: [{ type: "text", text: texto }] });
    } catch (e) {
      return res({ content: [{ type: "text", text: `Error: ${e.message}` }], isError: true });
    }
  }
  if (m.id === undefined) return null; // notificación
  return { jsonrpc: "2.0", id: m.id, error: { code: -32601, message: `Método no soportado: ${m.method}` } };
}

export async function POST(request) {
  const privado = autorizado(request);
  if (!privado && !claveValida(new URL(request.url).searchParams.get("clave")))
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "No autorizado" } }, { status: 401 });
  let cuerpo;
  try { cuerpo = await request.json(); } catch { return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "JSON inválido" } }, { status: 400 }); }
  const lote = Array.isArray(cuerpo);
  if (lote && cuerpo.length > 10) return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Lote demasiado grande" } }, { status: 400 });
  const salidas = (await Promise.all((lote ? cuerpo : [cuerpo]).map(m => atender(m, privado)))).filter(Boolean);
  if (!salidas.length) return new Response(null, { status: 202 });
  return Response.json(lote ? salidas : salidas[0]);
}
export function GET() {
  return new Response("Conector MCP de Bochino. Agregalo en Claude como conector personalizado.", { status: 405, headers: { Allow: "POST" } });
}
export function DELETE() { return new Response(null, { status: 405 }); }
