// Cuenta de Botchino: entrar con un código por WhatsApp, guardar la estrategia y administrar los permisos del conector.
//   POST /api/cuenta?accion=codigo     {telefono}          -> manda un código de 6 dígitos por WhatsApp
//   POST /api/cuenta?accion=verificar  {telefono, codigo}  -> abre la sesión (cookie) y habilita el número
//   GET  /api/cuenta?accion=yo                             -> usuario, estrategia, permisos y números
//   POST /api/cuenta?accion=estrategia {preferencias: {metodo, ia, arg, frecuencia}, notas}
//   POST /api/cuenta?accion=permiso    {clave, activo}
//   POST /api/cuenta?accion=numero     {telefono, habilitado}
//   POST /api/cuenta?accion=salir
import crypto from "node:crypto";
import { PERFIL, resumenPerfil } from "../comun/estrategia.js";
import { sql, preparar, PERMISOS, permisos, PREGUNTAS, estrategiaEnTexto } from "../bot/db.mjs";
import { enviar, canon } from "../bot/whatsapp.mjs";

const SECRETO = () => process.env.SESION_SECRETO || process.env.WA_APP_SECRET || "botchino";
const firmar = (v) => crypto.createHmac("sha256", SECRETO()).update(v).digest("base64url");
const hash = (s) => crypto.createHash("sha256").update(SECRETO() + s).digest("hex");
const normal = (t) => {
  let d = String(t ?? "").replace(/\D/g, "");
  if (!d.startsWith("54")) d = "54" + d.replace(/^0/, "");
  if (!d.startsWith("549")) d = "549" + d.slice(2);
  return d.length >= 12 && d.length <= 13 ? d : null;
};
const mascara = (d) => `+${d.slice(0, 2)} ${d.slice(2, 3)} ··· ${d.slice(-4)}`;

function sesion(request) {
  const c = (request.headers.get("cookie") ?? "").match(/(?:^|;\s*)bc=([^;]+)/)?.[1];
  if (!c) return null;
  const [tel, vence, firma] = decodeURIComponent(c).split(".");
  if (!tel || Number(vence) < Date.now() || firma !== firmar(`${tel}.${vence}`)) return null;
  return tel;
}
const cookie = (tel) => {
  const vence = Date.now() + 30 * 86400e3;
  return `bc=${encodeURIComponent(`${tel}.${vence}.${firmar(`${tel}.${vence}`)}`)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${30 * 86400}`;
};
const json = (o, status = 200, extra = {}) => Response.json(o, { status, headers: { "Cache-Control": "no-store", ...extra } });

async function yo(tel) {
  const u = (await sql`select telefono, nombre, estrategia, preferencias, habilitado from usuarios where telefono = ${tel}`)[0];
  const nums = await sql`select telefono, nombre, habilitado from usuarios order by creado`;
  const p = await permisos();
  return {
    usuario: { telefono: mascara(tel), nombre: u?.nombre ?? null, estrategia: u?.estrategia ?? "", preferencias: u?.preferencias ?? null },
    permisos: PERMISOS.map((x) => ({ clave: x.clave, nombre: x.nombre, texto: x.texto, activo: p[x.clave] })),
    numeros: nums.map((n) => ({ id: firmar(n.telefono).slice(0, 12), telefono: mascara(n.telefono), nombre: n.nombre, habilitado: n.habilitado, vos: n.telefono === tel })),
    conector: "/api/mcp",
  };
}

export async function GET(request) {
  await preparar();
  const tel = sesion(request);
  if (!tel) return json({ error: "sin sesión" }, 401);
  return json(await yo(tel));
}

export async function POST(request) {
  if (!(await preparar())) return json({ error: "falta la base de datos" }, 500);
  const accion = new URL(request.url).searchParams.get("accion");
  const b = await request.json().catch(() => ({}));

  if (accion === "codigo") {
    const tel = normal(b.telefono);
    if (!tel) return json({ error: "Revisá el número: con la característica y sin el 15." }, 400);
    const ult = (await sql`select creado from eventos where telefono = ${tel} and tipo = 'codigo' order by creado desc limit 1`)[0];
    if (ult && Date.now() - new Date(ult.creado).getTime() < 30_000) return json({ error: "Esperá unos segundos antes de pedir otro código." }, 429);
    const codigo = String(crypto.randomInt(0, 1e6)).padStart(6, "0");
    await sql`create table if not exists codigos (telefono text primary key, hash text not null, vence timestamptz not null, intentos int not null default 0)`;
    await sql`insert into codigos (telefono, hash, vence) values (${tel}, ${hash(codigo)}, now() + interval '10 minutes')
      on conflict (telefono) do update set hash = excluded.hash, vence = excluded.vence, intentos = 0`;
    await sql`insert into eventos (telefono, tipo) values (${tel}, 'codigo')`;
    const ok = await enviar(tel, `Tu código de Botchino es *${codigo}*. Vence en 10 minutos. Si no lo pediste, ignoralo.`);
    if (!ok) return json({ error: "No pudimos mandarte el código por WhatsApp. ¿Tu número está autorizado en el número de prueba de Meta?" }, 502);
    return json({ ok: true, telefono: mascara(tel) });
  }

  if (accion === "verificar") {
    const tel = normal(b.telefono);
    const c = tel && (await sql`select hash, vence, intentos from codigos where telefono = ${tel}`)[0];
    if (!c || new Date(c.vence) < new Date()) return json({ error: "El código venció. Pedí uno nuevo." }, 400);
    if (c.intentos >= 5) return json({ error: "Demasiados intentos. Pedí un código nuevo." }, 429);
    if (c.hash !== hash(String(b.codigo ?? "").trim())) {
      await sql`update codigos set intentos = intentos + 1 where telefono = ${tel}`;
      return json({ error: "Código incorrecto." }, 400);
    }
    await sql`delete from codigos where telefono = ${tel}`;
    // verificar el número prueba que es tuyo: queda habilitado para hablar con el bot
    await sql`insert into usuarios (telefono, nombre, habilitado) values (${tel}, ${b.nombre ?? null}, true)
      on conflict (telefono) do update set habilitado = true, nombre = coalesce(excluded.nombre, usuarios.nombre)`;
    return json(await yo(tel), 200, { "Set-Cookie": cookie(tel) });
  }

  if (accion === "salir") return json({ ok: true }, 200, { "Set-Cookie": "bc=; Path=/; Max-Age=0" });

  const tel = sesion(request);
  if (!tel) return json({ error: "sin sesión" }, 401);

  if (accion === "estrategia") {
    const p = b.preferencias ?? {};
    for (const k of Object.keys(PREGUNTAS)) if (!Object.hasOwn(PREGUNTAS[k],p[k])) return json({ error: "Completá las preferencias de inversión." }, 400);
    if (!resumenPerfil(p)) return json({ error: "Completá las cinco preguntas de tu perfil." }, 400);
    const pref = { ...Object.fromEntries(PERFIL.map(([k]) => [k,p[k]])), metodo: p.metodo, ia: p.ia, arg: p.arg, frecuencia: p.frecuencia, notas: String(b.notas ?? "").slice(0, 600) };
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
