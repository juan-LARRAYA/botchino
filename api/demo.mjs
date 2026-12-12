import { demoActiva,finDemo } from "../comun/demo.js";
import { consultarDemo } from "../bot/cerebro.mjs";
const json=(datos,status=200)=>Response.json(datos,{status,headers:{"Cache-Control":"no-store"}});
export function GET(){return json({activa:demoActiva(),finDemo})}
const usos=new Map();
export async function POST(req){
  if(!demoActiva())return json({error:"La demo terminó."},410);
  if(!req.headers.get("content-type")?.startsWith("application/json"))return json({},415);
  const ip=req.headers.get("x-real-ip")||"local";
  const ahora=Date.now();
  const bucket=usos.get(ip);
  if(!bucket||ahora>bucket.fin) usos.set(ip,{fin:ahora+60000,n:0});
  if(++usos.get(ip).n>60)return json({error:"Muchas consultas juntas. Probá en un minuto."},429);
  const b=await req.json().catch(()=>null);
  if(typeof b?.texto!=="string"||!b.texto.trim()||b.texto.length>400)return json({error:"Escribí una pregunta breve."},400);
  try{
    const r=await consultarDemo(b.texto.trim());
    return json(r.png?{texto:r.caption,imagen:r.png.toString("base64")}:{texto:r});
  }catch{return json({error:"No pude consultar el simulador. Probá de nuevo."},502)}
}
