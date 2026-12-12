import crypto from "node:crypto";
import { sql, preparar } from "./db.mjs";

export async function generarCodigo(tel) {
  if (!await preparar()) throw new Error("Falta Neon");
  const hash = s => crypto.createHash("sha256").update((process.env.SESION_SECRETO || process.env.WA_APP_SECRET || "botchino") + s).digest("hex");
  const ult = (await sql`select creado from eventos where telefono = ${tel} and tipo = 'codigo' order by creado desc limit 1`)[0];
  if (ult && Date.now() - new Date(ult.creado).getTime() < 30_000) return null;
  const codigo = String(crypto.randomInt(0, 1e6)).padStart(6, "0");
  await sql`create table if not exists codigos (telefono text primary key, hash text not null, vence timestamptz not null, intentos int not null default 0)`;
  await sql`insert into codigos (telefono, hash, vence) values (${tel}, ${hash(codigo)}, now() + interval '10 minutes')
    on conflict (telefono) do update set hash = excluded.hash, vence = excluded.vence, intentos = 0`;
  await sql`insert into eventos (telefono, tipo) values (${tel}, 'codigo')`;
  return `Tu código de Botchino es *${codigo}*. Vence en 10 minutos. Si no lo pediste, ignoralo.`;
}
