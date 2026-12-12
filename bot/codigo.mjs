import crypto from "node:crypto";
import { sql, preparar } from "./db.mjs";

export async function generarCodigo(tel) {
  if (!await preparar()) throw new Error("Falta Neon");
  const ult = (await sql`select creado from eventos where telefono = ${tel} and tipo = 'codigo' order by creado desc limit 1`)[0];
  if (ult && Date.now() - new Date(ult.creado).getTime() < 30_000) return null;
  // cada código nuevo reinicia los intentos: sin este tope se podría probar sin límite
  const [{ n }] = await sql`select count(*)::int as n from eventos where telefono = ${tel} and tipo = 'codigo' and creado > now() - interval '1 hour'`;
  if (n >= 6) return null;
  const codigo = String(crypto.randomInt(0, 1e6)).padStart(6, "0");
  await sql`create table if not exists codigos (telefono text primary key, hash text not null, vence timestamptz not null, intentos int not null default 0)`;
  await sql`insert into codigos (telefono, hash, vence) values (${tel}, ${hash(codigo)}, now() + interval '10 minutes')
    on conflict (telefono) do update set hash = excluded.hash, vence = excluded.vence, intentos = 0`;
  await sql`insert into eventos (telefono, tipo) values (${tel}, 'codigo')`;
  return `Tu código de Botchino es *${codigo}*. Vence en 10 minutos. Si no lo pediste, ignoralo.`;
}

const SECRETO = () => process.env.SESION_SECRETO || process.env.WA_APP_SECRET;
export const firmar = (v) => crypto.createHmac("sha256", SECRETO()).update(v).digest("base64url");
export const hash = (s) => crypto.createHash("sha256").update(SECRETO() + s).digest("hex");
// Clave del conector MCP: sale del secreto del servidor, así no hay que guardar otra variable.
export const claveConector = () => firmar("conector-mcp");
export function claveValida(clave) {
  if (!clave || !SECRETO()) return false;
  const a = Buffer.from(clave), b = Buffer.from(claveConector());
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
export function sesion(request) {
  const c = (request.headers.get("cookie") ?? "").match(/(?:^|;\s*)bc=([^;]+)/)?.[1];
  if (!c) return null;
  let valor;
  try { valor = decodeURIComponent(c); } catch { return null; }
  const [tel, vence, firma] = valor.split(".");
  if (!tel || !(Number(vence) > Date.now()) || firma !== firmar(`${tel}.${vence}`)) return null;
  return tel;
}
export const cookie = (tel) => {
  const vence = Date.now() + 30 * 86400e3;
  return `bc=${encodeURIComponent(`${tel}.${vence}.${firmar(`${tel}.${vence}`)}`)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${30 * 86400}`;
};
