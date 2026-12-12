// Base de datos (Neon Postgres): números habilitados, estrategia, permisos del conector y propuestas que esperan un SI.
import { neon } from "@neondatabase/serverless";
import "./iol.mjs"; // carga el .env en local

const url = process.env.DATABASE_URL;
export const sql = url ? neon(url) : null;

// Lo que el conector de Claude puede hacer. Se prenden y apagan desde /panel.
export const PERMISOS = [
  { clave: "ver_cartera", nombre: "Ver tu cartera", texto: "Saldo, tenencias y resultado de tu cuenta de IOL.", def: true },
  { clave: "ver_mercado", nombre: "Ver el mercado", texto: "Precios, variaciones y caja de puntas.", def: true },
  { clave: "mandar_whatsapp", nombre: "Escribirte por WhatsApp", texto: "Mandarte análisis y avisos a tu número.", def: true },
  { clave: "proponer_ordenes", nombre: "Proponer compras y ventas", texto: "Te manda la propuesta con su porqué y espera tu respuesta.", def: true },
  { clave: "ejecutar_con_si", nombre: "Ejecutar cuando respondés SI", texto: "Si lo apagás, el SI no manda nada: solo mirás.", def: true },
];

let listo = null;
export function preparar() {
  if (!sql) return Promise.resolve(false);
  listo ??= (async () => {
    await sql`create table if not exists usuarios (telefono text primary key, nombre text, estrategia text, habilitado boolean not null default false, creado timestamptz not null default now())`;
    await sql`create table if not exists permisos (clave text primary key, activo boolean not null, actualizado timestamptz not null default now())`;
    await sql`create table if not exists propuestas (telefono text primary key, orden jsonb not null, resumen text not null, porque text, creada timestamptz not null default now())`;
    await sql`create table if not exists eventos (id bigserial primary key, telefono text, tipo text not null, texto text, creado timestamptz not null default now())`;
    return true;
  })();
  return listo;
}

export async function permisos() {
  if (!(await preparar())) return Object.fromEntries(PERMISOS.map((p) => [p.clave, p.def]));
  const filas = await sql`select clave, activo from permisos`;
  const m = Object.fromEntries(filas.map((f) => [f.clave, f.activo]));
  return Object.fromEntries(PERMISOS.map((p) => [p.clave, m[p.clave] ?? p.def]));
}
export async function permitido(clave) {
  return (await permisos())[clave] !== false;
}
export async function evento(telefono, tipo, texto) {
  if (await preparar()) await sql`insert into eventos (telefono, tipo, texto) values (${telefono}, ${tipo}, ${texto})`.catch(() => {});
}
