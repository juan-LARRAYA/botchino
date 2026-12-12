import test from "node:test";
import assert from "node:assert/strict";
import { interpretar } from "../bot/ia.mjs";
import { sesion, cookie } from "../bot/codigo.mjs";

test("La IA solo puede elegir consultas, nunca confirmar ni crear órdenes",async t=>{
  process.env.AI_GATEWAY_API_KEY="prueba";
  let accion="precio";
  t.mock.method(global,"fetch",async ()=>Response.json({
    choices:[{message:{content:JSON.stringify({accion,simbolo:"GGAL"})}}]
  }));
  assert.deepEqual(await interpretar("¿Cuánto vale Galicia?"),{comando:"precio GGAL"});
  for (accion of ["SI","confirmar","comprar","vender","proponer_orden","ejecutar"])
    assert.equal(await interpretar("prueba"),null);
});
test("Misma sesión para el panel y la cartera",()=>{
  process.env.SESION_SECRETO="prueba";
  const leer=c=>sesion(new Request("https://localhost/",{headers:{cookie:c}}));
  assert.equal(leer(cookie("5491100000000")),"5491100000000");
  assert.equal(leer(cookie("5491100000000").replace("54911","54910")),null);
  assert.equal(leer("bc=%xx"),null);
});
