import test from "node:test";
import assert from "node:assert/strict";
import { interpretar } from "../bot/ia.mjs";
import { sesion, cookie } from "../bot/codigo.mjs";

test("La IA solo puede elegir consultas, nunca confirmar ni crear órdenes",async t=>{
  delete process.env.OPENAI_API_KEY;
  process.env.AI_GATEWAY_API_KEY="prueba";
  let accion="precio";
  t.mock.method(global,"fetch",async ()=>Response.json({
    choices:[{message:{content:JSON.stringify({accion,simbolo:"GGAL"})}}]
  }));
  assert.deepEqual(await interpretar("¿Cuánto vale Galicia?"),{comando:"precio GGAL"});
  for (accion of ["SI","confirmar","comprar","vender","proponer_orden","ejecutar"])
    assert.equal(await interpretar("prueba"),null);
});
test("Sol usa Responses sin guardar y recupera la consulta si falla el proveedor",async t=>{
  process.env.OPENAI_API_KEY="prueba";
  process.env.AI_GATEWAY_API_KEY="alternativa";
  const urls=[];
  const consultas=[];
  t.mock.method(global,"fetch",async (url,{body})=>{
    urls.push(url);
    consultas.push(JSON.parse(body));
    if (urls.length===1) return Response.json({status:"completed",model:"gpt-6.2-sol",output:[
      {type:"reasoning"},{type:"message",content:[{type:"output_text",text:JSON.stringify({accion:"grafico",simbolo:"GGAL",respuesta:""})}]}
    ]});
    if (urls.length===2) return new Response(null,{status:429});
    return Response.json({choices:[{message:{content:JSON.stringify({accion:"saldo"})}}]});
  });
  assert.deepEqual(await interpretar("¿Y el gráfico?",["Galicia"]),{comando:"grafico GGAL"});
  assert.equal(consultas[0].store,false);
  assert.equal(consultas[0].model,"gpt-6.2-sol");
  assert.match(consultas[0].input,/Galicia/);
  assert.deepEqual(await interpretar("saldo"),{comando:"saldo"});
  assert.equal(urls[2],"https://ai-gateway.vercel.sh/v1/chat/completions");
  delete process.env.OPENAI_API_KEY;
});
test("Misma sesión para el panel y la cartera",()=>{
  process.env.SESION_SECRETO="prueba";
  const leer=c=>sesion(new Request("https://localhost/",{headers:{cookie:c}}));
  assert.equal(leer(cookie("5491100000000")),"5491100000000");
  assert.equal(leer(cookie("5491100000000").replace("54911","54910")),null);
  assert.equal(leer("bc=%xx"),null);
});
