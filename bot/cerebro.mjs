import { readFileSync } from "node:fs";
// El cerebro del asistente: entiende mensajes en castellano y contesta con datos de IOL.
// Nada se compra ni se vende sin un SI explícito del usuario, y la propuesta vence a los 2 minutos.
import { iol, hoy, universo as universoIol, resumenCuenta, carteraResumida } from "./iol.mjs";
import { interpretar, explicarCartera } from "./ia.mjs";
import { resumenPerfil } from "../comun/estrategia.js";
import { sql, preparar, permitido, evento } from "./db.mjs";

// Si corre al lado del visor usa su historia (caídas de la última media hora); si no, va directo a IOL.
const VISOR = process.env.VISOR_URL || null;
const VENCE_MS = 2 * 60 * 1000;
const pendientes = new Map(); // telefono -> { orden, resumen, t } (sin base de datos)

// Las propuestas se guardan en Neon: en Vercel cada mensaje puede caer en otra instancia.
async function guardarPropuesta(tel, orden, resumen, porque) {
  if (await preparar()) await sql`insert into propuestas (telefono, orden, resumen, porque, creada) values (${tel}, ${JSON.stringify(orden)}, ${resumen}, ${porque ?? null}, now())
    on conflict (telefono) do update set orden = excluded.orden, resumen = excluded.resumen, porque = excluded.porque, creada = now()`;
  else pendientes.set(tel, { orden, resumen, t: Date.now() });
}
async function tomarPropuesta(tel) {
  if (await preparar()) {
    const f = await sql`delete from propuestas where telefono = ${tel} returning orden, resumen, extract(epoch from creada) * 1000 as t`;
    return f[0] ? { orden: typeof f[0].orden === "string" ? JSON.parse(f[0].orden) : f[0].orden, resumen: f[0].resumen, t: Number(f[0].t) } : null;
  }
  const p = pendientes.get(tel); pendientes.delete(tel); return p ?? null;
}

// ---------- formato ----------
const fmt = (n, d = 2) => Number(n).toLocaleString("es-AR", { minimumFractionDigits: d, maximumFractionDigits: d });
const signo = (moneda) => (String(moneda).toUpperCase() === "USD" ? "US$" : "$");
const pct = (n) => (n > 0 ? "+" : "") + fmt(n) + "%";
const normalizar = (t) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

// ---------- universo (símbolo -> nombre, moneda, mercado), lo lee del visor ----------
let universo = { t: 0, mapa: new Map() };
async function leerUniverso() {
  if (!VISOR) return universoIol();
  if (universo.mapa.size && Date.now() - universo.t < 60_000) return universo.mapa;
  try {
    const lista = await fetch(`${VISOR}/api/universo`).then((r) => r.json());
    universo = { t: Date.now(), mapa: new Map(lista.map((i) => [i.s.toUpperCase(), i])) };
  } catch {}
  return universo.mapa;
}
async function buscarSimbolo(palabras) {
  const mapa = await leerUniverso();
  for (const p of palabras) {
    const s = p.toUpperCase().replace(/[^A-Z0-9.]/g, "");
    if (s && mapa.has(s)) return mapa.get(s);
  }
  // por nombre: "galicia", "mercado libre"
  const texto = palabras.join(" ").toLowerCase();
  if (texto.length >= 4) {
    for (const i of mapa.values()) {
      const n = normalizar(i.nombre ?? "");
      for (const p of palabras) if (p.length >= 5 && n.includes(normalizar(p))) return i;
    }
  }
  return null;
}

// ---------- respuestas ----------
const AYUDA = "¡Hola! Soy Sol 👋 ¿Qué querés mirar hoy?\n\nPuedo mostrarte cómo viene tu cartera o ayudarte a simular tu primera compra en IOL.";

async function saldo() {
  const s = await iol.saldos();
  const disp = (m) => Number(m?.available?.t0 ?? 0) + Number(m?.available?.t1 ?? 0);
  const comp = (m) => Number(m?.committed?.t0 ?? 0) + Number(m?.committed?.t1 ?? 0);
  let txt = `*Tu plata*\nPesos disponibles: $ ${fmt(disp(s.ars), 0)}\nDólares disponibles: US$ ${fmt(disp(s.usd))}`;
  if (comp(s.ars) || comp(s.usd)) txt += `\n_Comprometido en operaciones: $ ${fmt(comp(s.ars), 0)} · US$ ${fmt(comp(s.usd))}_`;
  const c = await resumenCuenta().catch(() => null);
  if (c?.resumen) txt += `\n\n*Total con lo invertido*\n$ ${fmt(c.resumen.ARS.total, 0)} · US$ ${fmt(c.resumen.USD.total)}`;
  return txt;
}

async function cartera(detalle) {
  const p = await iol.posiciones();
  const pos = p.positions ?? [];
  if (!pos.length) return "Todavía no tenés papeles. Escribí *caídas* para ver oportunidades.";
  if (!detalle) {
    const filas = carteraResumida({posiciones:p});
    const resumen = [...new Set(filas.map(f=>f.moneda))].map(m=>{
      const grupo = filas.filter(f=>f.moneda===m);
      const total = grupo.reduce((a,f)=>a+f.valor,0);
      return "*"+signo(m)+" "+fmt(total,m==="ARS"?0:2)+"* en "+grupo.map(f=>f.s).join(", ");
    });
    return "Tenés "+pos.length+(pos.length===1?" inversión":" inversiones")+" en el simulador.\n\n"+resumen.join("\n\n")+"\n\n¿Te muestro un gráfico o preferís el detalle?";
  }
  const lineas = pos.map((x) => {
    const q = Number(x.quantity), pc = Number(x.cost_basis?.average_entry_price), costo = Number(x.cost_basis?.total_cost);
    const valor = q * Number(x.market_value?.current_price) * (q && pc ? costo / (q * pc) : 1);
    const g = costo ? (valor / costo - 1) * 100 : 0;
    const m = signo(x.instrument?.currency);
    return `${g >= 0 ? "🟢" : "🔴"} *${x.instrument?.symbol}* × ${fmt(q, 0)} — ${m} ${fmt(valor, m === "$" ? 0 : 2)} (${pct(g)})`;
  });
  return `*Tu cartera*\n${lineas.join("\n")}`;
}

async function precio(i) {
  const q = await iol.cotizacion(i.s, i.mercado || "BCBA");
  const m = signo(q.currency);
  return `*${i.s}* · ${i.nombre ?? ""}\n${m} ${fmt(q.prices?.current)} (${pct(Number(q.change?.percent ?? 0))} hoy)\nMáx ${fmt(q.prices?.high)} · Mín ${fmt(q.prices?.low)}\n\nEscribí *comprar 10 ${i.s}* o *puntas ${i.s}*.`;
}

async function puntas(i) {
  const d = await iol.puntas(i.s, i.mercado || "BCBA");
  const m = signo(i.moneda);
  const asks = (d.asks ?? []).slice(0, 5).reverse().map((a) => `   ${fmt(a.price)}  ×${fmt(a.size, 0)}`);
  const bids = (d.bids ?? []).slice(0, 5).map((b) => `   ${fmt(b.price)}  ×${fmt(b.size, 0)}`);
  const sp = d.asks?.[0] && d.bids?.[0] ? ((d.asks[0].price - d.bids[0].price) / d.asks[0].price) * 100 : null;
  return `*Caja de puntas ${i.s}* (${m})\n_Venden_\n\`\`\`\n${asks.join("\n")}\n\`\`\`\n_Compran_\n\`\`\`\n${bids.join("\n")}\n\`\`\`${sp != null ? `\nSpread ${fmt(sp)}%` : ""}`;
}

async function caidas() {
  if (!VISOR) {
    // sin el visor no hay historia intradiaria: usamos la variación del día de los papeles en pesos que operaron
    const l = [...(await universoIol()).values()].filter((i) => String(i.moneda).toUpperCase() === "ARS" && i.vol > 0 && i.ask && i.tipo !== "Bonos").sort((a, b) => a.chg - b.chg).slice(0, 5);
    if (!l.length) return "Por ahora no veo caídas claras hoy.";
    return `*Lo que más cayó hoy* (pesos)\n${l.map((x, n) => `${n + 1}. *${x.s}* ${pct(x.chg)} → ${fmt(x.ask)}`).join("\n")}\n\nSi querés aprovechar, escribí *comprar $100.000 de ${l[0].s}*.`;
  }
  const r = await fetch(`${VISOR}/api/ranking?minutos=30&moneda=ARS&top=5&orden=caida&spreadMax=1`).then((x) => x.json());
  const lista = Array.isArray(r) ? r : r.ranking ?? r.items ?? [];
  if (!lista.length) return "Por ahora no veo caídas claras en la última media hora.";
  const l = lista.slice(0, 5).map((x, n) => `${n + 1}. *${x.s ?? x.simbolo}* ${pct(Number(x.variacionVentanaPct))} → ${fmt(x.ask)}`);
  return `*Lo que más cayó en 30 min* (pesos)\n${l.join("\n")}\n\nSi querés aprovechar, escribí *comprar $100.000 de ${lista[0].s ?? lista[0].simbolo}*.`;
}

// "comprar 10 GGAL", "comprá $100.000 de MELI", "vender 5 ggal", "compra 2 millones de ypfd"
function leerCantidad(texto) {
  const t = normalizar(texto).replace(/(\d)\.(\d{3})/g, "$1$2").replace(/(\d),(\d+)/g, "$1.$2");
  const mill = /(\d+(?:\.\d+)?)\s*(millones|millon|palos|palo|m\b)/.exec(t);
  if (mill) return { monto: Number(mill[1]) * 1e6 };
  const mil = /(\d+(?:\.\d+)?)\s*(mil|k\b|lucas)/.exec(t);
  if (mil) return { monto: Number(mil[1]) * 1e3 };
  const plata = /(?:\$|us\$|u\$s|usd|dolares|pesos)\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*(?:pesos|dolares|usd)/.exec(t);
  if (plata) return { monto: Number(plata[1] ?? plata[2]) };
  const n = /(\d+(?:\.\d+)?)/.exec(t);
  if (n) return { cantidad: Math.floor(Number(n[1])) };
  return null;
}

async function proponer(tel, lado, texto, palabras) {
  const i = await buscarSimbolo(palabras.filter((p) => !/^(comprar?|compra|compra|vender?|vende|vend|de|del|acciones?|por|\$.*|\d.*|mil|millones?|pesos|dolares|usd)$/.test(normalizar(p))));
  if (!i) return `¿Qué papel querés ${lado === "buy" ? "comprar" : "vender"}? Escribí el símbolo, por ejemplo *${lado === "buy" ? "comprar" : "vender"} 10 GGAL*.`;
  const c = leerCantidad(texto);
  if (!c) return `¿Cuánto? Por ejemplo *${lado === "buy" ? "comprar" : "vender"} 10 ${i.s}* o *${lado === "buy" ? "comprar" : "vender"} $100.000 de ${i.s}*.`;
  return armarPropuesta(tel, lado, i, c);
}

// Arma la propuesta con la mejor punta y el costo que calcula IOL, la guarda y devuelve el mensaje para WhatsApp.
export async function armarPropuesta(tel, lado, i, c, porque) {
  const d = await iol.puntas(i.s, i.mercado || "BCBA");
  const mejor = lado === "buy" ? d.asks?.[0] : d.bids?.[0];
  if (!mejor) return `Ahora no hay nadie ${lado === "buy" ? "vendiendo" : "comprando"} ${i.s}. Probá en un rato.`;
  const precio = Number(mejor.price);
  const lote = Number(d.lot_size ?? 1);
  // bonos cotizan cada 100 nominales
  const factor = i.tipo === "Bonos" ? 0.01 : 1;
  let cantidad = c.cantidad ?? Math.floor(c.monto / (precio * factor) / lote) * lote;
  if (!cantidad || cantidad < 1) return `Con ese monto no alcanza para 1 ${i.s} (cuesta ${signo(i.moneda)} ${fmt(precio * factor)}).`;
  const orden = { symbol: i.s, market_id: i.mercado || "BCBA", side: lado, order_type: "limit", quantity: cantidad, limit_price: precio, due_date: hoy(), settlement_term: "T1" };
  const est = await iol.estimar(orden);
  const m = signo(est.amount?.currency ?? i.moneda);
  const importe = Number(est.amount?.value), com = Number(est.commission?.value ?? 0);
  await guardarPropuesta(tel, orden, `${lado === "buy" ? "Compra" : "Venta"} de ${fmt(cantidad, 0)} ${i.s} a ${m} ${fmt(precio)}`, porque);
  return `${porque ? `${porque}\n\n` : ""}*${lado === "buy" ? "Comprar" : "Vender"} ${fmt(cantidad, 0)} ${i.s}*\nPrecio: ${m} ${fmt(precio)} (la mejor punta ahora)\nImporte: ${m} ${fmt(importe)}\nComisión: ${m} ${fmt(com)}\n*Total: ${m} ${fmt(lado === "buy" ? importe + com : importe - com)}*\n\nRespondé *SI* para confirmar o *NO* para cancelar. La propuesta vence en 2 minutos.`;
}

async function confirmar(tel) {
  const p = await tomarPropuesta(tel);
  if (!p) return "No tengo ninguna operación esperando tu SI. Escribí *ayuda* para ver qué puedo hacer.";
  if (!(await permitido("ejecutar_con_si"))) return "La ejecución con SI está apagada en tu panel de permisos, así que no mandé la orden.";
  if (Date.now() - p.t > VENCE_MS) return "La propuesta venció (pasaron más de 2 minutos y el precio pudo cambiar). Pedímela de nuevo.";
  const r = await iol.ordenar(p.orden);
  await evento(tel, "orden", p.resumen);
  const id = r?.order_id ?? r?.id ?? r?.order?.id ?? "";
  return `✅ Listo. Mandé la orden: ${p.resumen}.${id ? `\nNúmero de orden: ${id}` : ""}\n\nEscribí *cartera* para verla.`;
}

export { buscarSimbolo, leerCantidad, saldo, cartera, precio };

async function contexto(tel, actual) {
  if (!sql) return [];
  const filas = await sql`select texto from eventos where telefono = ${tel} and tipo='entra'
    and creado > now() - interval '15 minutes' order by id desc limit 5`;
  if (filas[0]?.texto === actual) filas.shift();
  return filas.map(f=>f.texto).filter(t=>t && !/^(?:s[ií]|no|c[oó]digo|compr|vend)|clave|contrase|token|pin\b/i.test(t)).slice(0,3).reverse();
}

// El MCP privado puede consultar a Sol sin escribir al chat ni operar.
export async function consultarSol(tel, texto) {
  if (typeof texto !== "string" || !texto.trim()) throw Error("Falta la consulta");
  const lectura = await interpretar(texto);
  if (!lectura) throw Error("Sol no pudo consultar el modelo");
  if (lectura.respuesta) return lectura.respuesta;
  const resultado = await resolverComando(tel, lectura.comando, texto);
  return resultado.caption ?? resultado;
}

export async function responder(tel, texto, derivarAlAgente) {
  // Solo el texto original del usuario puede autorizar una operación.
  if (/^si[.!]*$/.test(normalizar(texto))) {
    try { return await confirmar(tel); }
    catch { return "No pude verificar el resultado. Revisá tus operaciones en el simulador antes de volver a intentarlo."; }
  }
  const original = texto;
  texto = texto.replace(/^(?:hola[,! ]+)?sol\b[,:! ]*/i, "").trim() || "hola";
  const consulta = normalizar(texto);
  if (/^si[.!]*$/.test(consulta)) return "Para confirmar, enviá solamente *SI*.";
  if (/^(?:dale|confirmo|de una)[.!]*$/.test(consulta)) return "Revisá la propuesta. Mandá *SI* para confirmar o *NO* para cancelar.";
  if (/^(?:el |dame el |mostrame el )?detalle[.!]*$/.test(consulta)) return resolverComando(tel,"cartera detalle");
  if (/^(?:un |el )?grafico[.!]*$/.test(consulta)) return resolverComando(tel,"gráfico cartera");
  const directo = /^si[.!]*$|^(?:no|cancelar?|cancela)[.!]*$|^(?:codigo|ayuda|menu|perfil|saldo|cartera|caidas|puntas|grafico|grafica)\b|^(?:compr|vend|quiero comprar|quiero vender)|^¿?como (compro|comprar)\b/;
  if (!directo.test(consulta)) {
    if (derivarAlAgente && await derivarAlAgente()) return null;
    if (/^(hola|buenas)[! .]*$/.test(consulta)) { try { return {png:readFileSync(new URL("./saludo.png",import.meta.url)),caption:AYUDA}; } catch { return AYUDA; } }
    if (/^¿?como (?:esta|va) mi cartera/.test(consulta)) return resolverComando(tel,"gráfico cartera");
    const anteriores = await contexto(tel,original).catch(()=>[]);
    const lectura = await interpretar(texto, anteriores);
    if (lectura?.respuesta) return lectura.respuesta;
    if (lectura?.comando) texto = lectura.comando;
  }
  return resolverComando(tel, texto, original);
}

async function resolverComando(tel, texto, pregunta = texto) {
  const t = normalizar(texto);
  const palabras = texto.trim().split(/\s+/);
  try {
    if (/^(no|cancelar?|cancela)[.!]*$/.test(t)) return (await tomarPropuesta(tel)) ? "Cancelado. No se operó nada." : "Nada que cancelar.";
    const analisis = /^analiz(?:a|ame|ar) (?:mi |la )?cartera/.test(t);
    if (analisis || /^(mi )?perfil[.!?]*$/.test(t)) {
      if (analisis && !await permitido("ver_cartera")) return "Activá el permiso de cartera en el panel.";
      const [fila] = await preparar() ? await sql`select preferencias from usuarios where telefono in (${tel}, ${tel.replace(/^54/, "549")}) and habilitado order by preferencias is not null desc limit 1` : [];
      const perfil = resumenPerfil(fila?.preferencias ?? {});
      if (analisis) return await explicarCartera(pregunta,perfil,carteraResumida(await resumenCuenta()));
      return (perfil ? "*Tu perfil orientativo de Botchino*\n" + perfil.split(" · ").join("\n") : "Todavía no completaste tu perfil.") + "\nhttps://bochino.vercel.app/panel";
    }
    if (/^¿?como (compro|comprar)\b/.test(t)) return "1. Mandá *GGAL* para ver el precio.\n2. Con *comprar 1 GGAL* pedís una propuesta. Revisá cantidad, precio, comisión y total.\n3. *NO* cancela. Solo *SI* envía la orden al simulador dentro de los 2 minutos.";
    const sinPermiso = (q) => `Eso está apagado en tu panel de permisos (${q}).`;
    if (/(saldo|plata|cuanto tengo|cuanta plata|dinero|cartera|activos|tenencias|posiciones|que tengo)/.test(t) && !(await permitido("ver_cartera"))) return sinPermiso("ver tu cartera");
    if (/^(compr|quiero comprar|vend|quiero vender)/.test(t) && !(await permitido("proponer_ordenes"))) return sinPermiso("proponer compras y ventas");
    if (/\bgrafic[oa]s?\b/.test(t)) {
      const { carteraGrafica, cotizacionGrafica } = await import("./grafico.mjs");
      if (/cartera|portafolio|tenencias/.test(t)) {
        if (!await permitido("ver_cartera")) return sinPermiso("ver tu cartera");
        const moneda = /usd|dolar/.test(t) ? "USD" : "ARS";
        return await carteraGrafica(moneda) ?? "No hay tenencias para graficar en " + moneda + ".";
      }
      if (!await permitido("ver_mercado")) return sinPermiso("ver el mercado");
      const i = await buscarSimbolo(palabras.filter(p=>!/^(grafico|grafica|de|del|un|me|mi|el|la|mostrame|mandame)$/.test(normalizar(p))));
      if (!i) return "Pedime *gráfico GGAL* o *gráfico cartera*.";
      return await cotizacionGrafica(i.s);
    }
    if (/^(hola|buenas|ayuda|menu|que podes hacer|\?)/.test(t) || !t) return AYUDA;
    if (/^(precio|puntas|caja|libro|book)\b/.test(t) && !await permitido("ver_mercado")) return sinPermiso("ver el mercado");
    if (/(saldo|plata|cuanto tengo|cuanta plata|dinero)/.test(t)) return await saldo();
    if (/(cartera|activos|tenencias|posiciones|que tengo)/.test(t)) return await cartera(/detalle|completa|cantidad|una por una/.test(normalizar(pregunta)));
    if (/(caida|caidas|cayo|bajo|barato|oportunidad)/.test(t)) return await caidas();
    if (/^(compr|quiero comprar)/.test(t)) return await proponer(tel, "buy", texto, palabras);
    if (/^(vend|quiero vender)/.test(t)) return await proponer(tel, "sell", texto, palabras);
    if (/^(puntas|caja|libro|book)/.test(t)) {
      const i = await buscarSimbolo(palabras.slice(1));
      return i ? await puntas(i) : "¿De qué papel? Por ejemplo *puntas GGAL*.";
    }
    if (!await permitido("ver_mercado")) return sinPermiso("ver el mercado");
    const i = await buscarSimbolo(palabras.filter((p) => !/^(precio|cotizacion|cuanto|esta|vale|de|el|la)$/.test(normalizar(p))));
    if (i) return await precio(i);
    return `No te entendí. ${AYUDA.split("\n").slice(2).join("\n")}`;
  } catch (e) {
    console.error("bot:", e.message, e.detalle ?? "");
    return `No pude hacerlo: ${e.message}. Probá de nuevo en un momento.`;
  }
}
