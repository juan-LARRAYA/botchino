// Conector MCP de Botchino para Claude (HTTP, JSON-RPC). En Claude: Conectores → Agregar conector personalizado →
// https://<dominio>/api/mcp. Cada herramienta respeta los permisos que el dueño prende y apaga en /panel.
import { iol, resumenCuenta } from "../bot/iol.mjs";
import { buscarSimbolo, armarPropuesta } from "../bot/cerebro.mjs";
import { enviar, enviarImagen, canon } from "../bot/whatsapp.mjs";
import { sql, preparar, permitido, evento } from "../bot/db.mjs";
import { carteraResumida } from "./datos.mjs";

import { resumenPerfil } from "../comun/estrategia.js";
import { autorizado, conversar, privadas } from "../bot/agente.mjs";

const dueno = () => process.env.WA_TO;
const fmt = (n, d = 2) => Number(n).toLocaleString("es-AR", { minimumFractionDigits: d, maximumFractionDigits: d });

const HERRAMIENTAS = [
  { name:"enviar_grafico", permiso:"mandar_whatsapp", description:"Envía por WhatsApp el gráfico del rango de precios de un símbolo o la distribución de la cartera en ARS o USD.", inputSchema:{type:"object",properties:{simbolo:{type:"string",description:"GGAL u otro símbolo, o CARTERA"},moneda:{type:"string",enum:["ARS","USD"]}},required:["simbolo"]} },
  { name: "ver_cartera", permiso: "ver_cartera", description: "Saldo disponible, valor total y cada papel de la cuenta de IOL del usuario, con su peso y su resultado.", inputSchema: { type: "object", properties: {} } },
  { name: "ver_precio", permiso: "ver_mercado", description: "Precio actual, variación del día y las 5 mejores puntas de compra y venta de un papel (acción, CEDEAR o bono).", inputSchema: { type: "object", properties: { simbolo: { type: "string", description: "Símbolo, por ejemplo GGAL o MELI" } }, required: ["simbolo"] } },
  { name: "ver_estrategia", permiso: "ver_cartera", description: "La estrategia que el usuario escribió en Botchino: riesgo, plazo y qué le gustaría tener. Usala para decidir qué proponer.", inputSchema: { type: "object", properties: {} } },
  { name: "mandar_whatsapp", permiso: "mandar_whatsapp", description: "Le manda un mensaje de texto al usuario por WhatsApp (análisis, avisos, resúmenes). Breve y en castellano rioplatense.", inputSchema: { type: "object", properties: { texto: { type: "string" } }, required: ["texto"] } },
  { name: "proponer_orden", permiso: "proponer_ordenes", description: "Le propone al usuario por WhatsApp una compra o venta con su porqué. No ejecuta nada: la orden sale solo si el usuario responde SI en WhatsApp dentro de 2 minutos.", inputSchema: { type: "object", properties: { simbolo: { type: "string" }, lado: { type: "string", enum: ["comprar", "vender"] }, cantidad: { type: "number", description: "Cantidad de papeles (o usá monto)" }, monto: { type: "number", description: "Monto en la moneda del papel (o usá cantidad)" }, porque: { type: "string", description: "Una o dos frases con el motivo, en relación con la estrategia del usuario" } }, required: ["simbolo", "lado", "porque"] } },
];

async function llamar(nombre, args = {}, privado = false) {
  const h = HERRAMIENTAS.find((x) => x.name === nombre);
  if (!h) throw new Error(`No existe la herramienta ${nombre}`);
  if (!(await permitido(h.permiso))) return `Permiso apagado: el usuario desactivó "${h.permiso}" en su panel de Botchino. No lo intentes de nuevo; contale que lo puede prender en el panel.`;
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
    const texto = await armarPropuesta(canon(dueno()), args.lado === "vender" ? "sell" : "buy", i, c, args.porque);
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
      serverInfo: { name: "botchino", version: "1.0.0" },
      instructions: "Botchino conecta tu Claude con WhatsApp y con la cuenta de IOL del usuario. Leé la estrategia, revisá la cartera y escribile solo si algo se desvía. Para operar, usá proponer_orden: nada se ejecuta sin el SI del usuario.",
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
  let cuerpo;
  try { cuerpo = await request.json(); } catch { return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "JSON inválido" } }, { status: 400 }); }
  const privado = autorizado(request);
  const lote = Array.isArray(cuerpo);
  const salidas = (await Promise.all((lote ? cuerpo : [cuerpo]).map(m => atender(m, privado)))).filter(Boolean);
  if (!salidas.length) return new Response(null, { status: 202 });
  return Response.json(lote ? salidas : salidas[0]);
}
export function GET() {
  return new Response("Conector MCP de Botchino. Agregalo en Claude como conector personalizado.", { status: 405, headers: { Allow: "POST" } });
}
export function DELETE() { return new Response(null, { status: 405 }); }
