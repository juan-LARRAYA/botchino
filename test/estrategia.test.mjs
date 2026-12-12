import test from "node:test";
import assert from "node:assert/strict";
import { pedidoClaude, frecuenciaTexto, resumenPerfil } from "../comun/estrategia.js";
import { estrategiaEnTexto } from "../bot/db.mjs";

test("El perfil corto alcanza y las tres respuestas son obligatorias",()=>{
  const perfil={frecuencia:"1mo",metodo:"dca",ia:"no"};
  for(const clave of Object.keys(perfil)) assert.equal(pedidoClaude({...perfil,[clave]:undefined}),"");
  assert.match(pedidoClaude(perfil),/mismo monto/);
  assert.match(pedidoClaude(perfil),/No sobreponderes/);
  assert.match(resumenPerfil({...perfil,horizonte:"largo"}),/Largo plazo/);
});
test("Claude y el servidor reciben la misma frecuencia",()=>{
  for(const frecuencia of ["30m","1h","1d","1w","1mo","personal"]){
    const p={frecuencia,metodo:"vca",ia:"si",intervalo:3,unidad:"w"};
    const texto=frecuenciaTexto(p);
    assert.ok(texto && pedidoClaude(p).includes(texto) && estrategiaEnTexto(p).includes(texto));
    if(frecuencia==="personal") assert.equal(texto,"cada 3 semanas");
  }
  for(const intervalo of [0,1.2,1000]) assert.equal(frecuenciaTexto({frecuencia:"personal",intervalo,unidad:"h"}),null);
});
