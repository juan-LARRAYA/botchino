import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHmac } from "node:crypto";

const clave = randomUUID();
const tel = "000" + randomUUID().replace(/\D/g, "");
Object.assign(process.env, { WA_PUENTE_EXTERNO:"1", WA_TO: tel, WA_TOKEN: "test", WA_APP_SECRET: clave, AGENTE_TOKEN: clave });
const { POST: mcp } = await import("../api/mcp.mjs");
const { POST: webhook } = await import("../api/whatsapp.mjs");
const { sql } = await import("../bot/db.mjs");
const { claveConector } = await import("../bot/codigo.mjs");

async function rpc(method, params, token = clave) {
  const req = new Request("https://localhost/api/mcp", {
    method: "POST", headers: { authorization: "Bearer " + token },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })
  });
  return (await (await mcp(req)).json()).result;
}
const call = (name, args) => rpc("tools/call", { name, arguments: args });
function entrada(texto, id = randomUUID(), key = clave) {
  const messages = [{ type: "text", from: tel, id, text: { body: texto } }];
  const body = JSON.stringify({ entry: [{ changes: [{ value: { messages } }] }] });
  const firma = createHmac("sha256", key).update(body).digest("hex");
  return webhook(new Request("https://localhost/api/whatsapp", {
    method: "POST", headers: { "x-hub-signature-256": "sha256=" + firma }, body
  }));
}

test("El MCP exige la clave, el conector no lee la bandeja y se rechazan firmas falsas", async () => {
  const pedir = (url, headers = {}) => mcp(new Request(url, { method: "POST", headers,
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "leer_whatsapp" } }) }));
  assert.equal((await pedir("https://localhost/api/mcp")).status, 401);
  assert.equal((await pedir("https://localhost/api/mcp?clave=otra")).status, 401);
  assert.equal((await pedir("https://localhost/api/mcp", { authorization: "Bearer otra" })).status, 401);
  const conector = await pedir("https://localhost/api/mcp?clave=" + claveConector());
  assert.equal(conector.status, 200);
  assert.ok((await conector.json()).result.isError);
  assert.equal((await entrada("hola", randomUUID(), "otra")).status, 401);
});

test("Bot y agente con Neon y Meta simulada", { skip: process.env.TEST_NEON !== "1" }, async t => {
  const original = global.fetch;
  const enviados = [];
  t.mock.method(global, "fetch", async (url, opts) => {
    if (!String(url).startsWith("https://graph.facebook.com/")) return original(url, opts);
    enviados.push(JSON.parse(opts.body).text.body);
    return Response.json({ messages: [{ id: "test" }] });
  });
  try {
    await entrada("hola");
    assert.match(enviados[0], /botchino/i);
    assert.equal((await call("leer_whatsapp")).content[0].text, "[]");
    const id = randomUUID();
    await entrada("hola agente", id);
    await entrada("hola agente", id);
    const pendientes = JSON.parse((await call("leer_whatsapp")).content[0].text);
    assert.deepEqual(pendientes.map(m => m.id), [id]);
    assert.equal(enviados.length, 1);
    const respuestas = await Promise.all([1,2].map(() => call("responder_whatsapp", { id, texto: "hola usuario" })));
    assert.equal(respuestas.filter(r => r.isError).length, 1);
    assert.equal(enviados[1], "hola usuario");
    await entrada("NO");
    assert.match(enviados[2], /cancelar/);
    assert.equal((await call("leer_whatsapp")).content[0].text, "[]");
  } finally {
    await sql`delete from eventos where telefono = ${tel}`;
    await sql`delete from bandeja_wa where telefono = ${tel}`;
    await sql`delete from escucha_wa where telefono = ${tel}`;
  }
});
