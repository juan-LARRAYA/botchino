import { generarCodigo, firmar, hash, cookie, claveConector } from "../bot/codigo.mjs";
// Cuenta de Botchino: entrar con un código por WhatsApp, guardar la estrategia y administrar los permisos del conector.
//   POST /api/cuenta?accion=codigo     {telefono}          -> manda un código de 6 dígitos por WhatsApp
//   POST /api/cuenta?accion=verificar  {telefono, codigo}  -> abre la sesión (cookie); solo números habilitados
//   GET  /api/cuenta?accion=yo                             -> usuario, estrategia, permisos y números
//   POST /api/cuenta?accion=estrategia {preferencias: {metodo, ia, arg, frecuencia}, notas}
//   POST /api/cuenta?accion=permiso    {clave, activo}
//   POST /api/cuenta?accion=numero     {telefono, habilitado}
//   POST /api/cuenta?accion=salir
import { PERFIL, frecuenciaTexto } from "../comun/estrategia.js";
import { sql, preparar, PERMISOS, permisos, PREGUNTAS, estrategiaEnTexto } from "../bot/db.mjs";
import { demoActiva } from "../comun/demo.js";
import { enviar, permitido, sesionActiva, esDueno } from "../bot/whatsapp.mjs";

const normal = (t) => {
  let d = String(t ?? "").replace(/\D/g, "");
  if (d.length>=12 && d.startsWith("54")) d=d.slice(2);
  d=d.replace(/^0/,"");
  if (d.length===11 && d.startsWith("9")) d=d.slice(1);
  if (d.length===12) d=d.replace(/^(\d{2,4})15(?=\d{6,8}$)/,"$1");
  return d.length===10 ? "549"+d : null;
};
const mascara = (d) => `+${d.slice(0, 2)} ${d.slice(2, 3)} ··· ${d.slice(-4)}`;

const json = (o, status = 200, extra = {}) => Response.json(o, { status, headers: { "Cache-Control": "no-store", ...extra } });

async function yo(tel) {
  const u = (await sql`select telefono, nombre, estrategia, preferencias, habilitado from usuarios where telefono = ${tel}`)[0];
  const nums = await sql`select telefono, nombre, habilitado from usuarios order by creado`;
  const p = await permisos();
  return {
    usuario: { telefono: mascara(tel), nombre: u?.nombre ?? null, estrategia: u?.estrategia ?? "", preferencias: u?.preferencias ?? null },
    permisos: PERMISOS.map((x) => ({ clave: x.clave, nombre: x.nombre, texto: x.texto, activo: p[x.clave] })),
    numeros: nums.map((n) => ({ id: firmar(n.telefono).slice(0, 12), telefono: mascara(n.telefono), nombre: n.nombre, habilitado: n.habilitado, vos: n.telefono === tel })),
    // la dirección con clave da acceso a la cuenta: solo la ve el dueño
    conector: esDueno(tel) ? "/api/mcp?clave=" + encodeURIComponent(claveConector()) : null,
  };
}

export async function GET(request) {
  const tel = await sesionActiva(request);
  if (!tel) return json({ error: "sin sesión" }, 401);
  if (new URL(request.url).searchParams.get("accion") === "sesion") return json({ok:true});
  await preparar();
  return json(await yo(tel));
}

export async function POST(request) {
  const accion = new URL(request.url).searchParams.get("accion");
  if (accion === "salir") return json({ ok:true },200,{ "Set-Cookie":"bc=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0" });
  if (!(await preparar())) return json({ error: "falta la base de datos" }, 500);
  const b = await request.json().catch(() => ({}));

  if (accion === "codigo") {
    const tel = normal(b.telefono);
    if (!tel) return json({ error: "Revisá el número: con la característica y sin el 15." }, 400);
    if (!await permitido(tel)) return demoActiva() ? json({demo:true}) : json({ error: "Este número no está habilitado. Pedile acceso al dueño de la cuenta." }, 403);
    // La primera conversación la inicia el usuario desde WhatsApp.
    const [reciente] = await sql`select 1 from eventos where telefono = ${tel.replace(/^549/, "54")}
      and tipo = 'entra' and creado > now() - interval '23 hours' limit 1`;
    if (!reciente) return json({ iniciarChat:true });
    const mensaje = await generarCodigo(tel);
    if (!mensaje) return json({ error: "Esperá unos minutos antes de pedir otro código." }, 429);
    const ok = await enviar(tel, mensaje);
    if (!ok) return json({ error: "No pudimos mandarte el código por WhatsApp. ¿Tu número está autorizado en el número de prueba de Meta?" }, 502);
    return json({ ok: true, telefono: mascara(tel) });
  }

  if (accion === "verificar") {
    const tel = normal(b.telefono);
    if (!tel || !await permitido(tel)) return json({ error: "Este número no está habilitado." }, 403);
    // se suma el intento y se lee el hash en una sola operación: los pedidos en paralelo no saltean el tope
    const [c] = await sql`update codigos set intentos = intentos + 1 where telefono = ${tel} and intentos < 5 and vence > now() returning hash`;
    if (!c) return json({ error: "El código venció o se agotaron los intentos. Pedí uno nuevo." }, 400);
    if (c.hash !== hash(String(b.codigo ?? "").trim())) return json({ error: "Código incorrecto." }, 400);
    const usado = await sql`delete from codigos where telefono = ${tel} and hash = ${c.hash} returning telefono`;
    if (!usado.length) return json({ error: "Ese código ya se usó." }, 400);
    await sql`insert into usuarios (telefono, nombre, habilitado) values (${tel}, ${b.nombre ?? null}, true)
      on conflict (telefono) do update set habilitado = true, nombre = coalesce(excluded.nombre, usuarios.nombre)`;
    return json(await yo(tel), 200, { "Set-Cookie": cookie(tel) });
  }



  const tel = await sesionActiva(request);
  if (!tel) return json({ error: "sin sesión" }, 401);
  if ((accion === "permiso" || accion === "numero") && !esDueno(tel)) return json({ error: "Solo el dueño de la cuenta puede cambiar esto." }, 403);

  if (accion === "estrategia") {
    const p = b.preferencias ?? {};
    for (const k of ["frecuencia","metodo","ia"]) if (typeof p[k] !== "string" || !Object.hasOwn(PREGUNTAS[k],p[k])) return json({ error: "Elegí la frecuencia, cómo comprar y si priorizás empresas de IA." }, 400);
    if (!frecuenciaTexto(p)) return json({ error: "Elegí un intervalo entero entre 1 y 999 y una unidad de tiempo." }, 400);
    for (const [k,,op] of PERFIL) if (p[k] && !Object.hasOwn(op,p[k])) return json({error:"Revisá los datos opcionales."},400);
    const pref = { ...Object.fromEntries(PERFIL.map(([k]) => [k,p[k]])), metodo: p.metodo, ia: p.ia, arg: Object.hasOwn(PREGUNTAS.arg,p.arg) ? p.arg : undefined, frecuencia: p.frecuencia, ...(p.frecuencia === "personal" ? { intervalo:p.intervalo, unidad:p.unidad } : {}), notas: String(b.notas ?? "").slice(0, 600) };
    await sql`update usuarios set preferencias = ${JSON.stringify(pref)}, estrategia = ${estrategiaEnTexto(pref, pref.notas)} where telefono = ${tel}`;
    return json(await yo(tel));
  }
  if (accion === "permiso") {
    if (!PERMISOS.some((p) => p.clave === b.clave)) return json({ error: "permiso desconocido" }, 400);
    await sql`insert into permisos (clave, activo) values (${b.clave}, ${!!b.activo}) on conflict (clave) do update set activo = excluded.activo, actualizado = now()`;
    await sql`insert into eventos (telefono, tipo, texto) values (${tel}, 'permiso', ${`${b.clave}=${!!b.activo}`})`;
    return json(await yo(tel));
  }
  if (accion === "numero") {
    const todos = await sql`select telefono from usuarios`;
    const t = todos.find((n) => firmar(n.telefono).slice(0, 12) === b.id)?.telefono;
    if (!t) return json({ error: "número desconocido" }, 400);
    if (t === tel && !b.habilitado) return json({ error: "No podés deshabilitar tu propio número." }, 400);
    await sql`update usuarios set habilitado = ${!!b.habilitado} where telefono = ${t}`;
    return json(await yo(tel));
  }
  return json({ error: "acción desconocida" }, 400);
}
