import { readFileSync } from "node:fs";
import { Resvg } from "@resvg/resvg-js";
import { createRequire } from "node:module";
import { iol, resumenCuenta, carteraResumida } from "./iol.mjs";
const require = createRequire(import.meta.url);
const fonts = [require.resolve("dejavu-fonts-ttf/ttf/DejaVuSans.ttf"), require.resolve("dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf")];
const fmt = n => Number(n).toLocaleString("es-AR",{maximumFractionDigits:2});
const verde = "#50e491", gris = "#b4bec2";
const texto = (x,y,s,size,color="#fff",bold=false,align="start") =>
  `<text x="${x}" y="${y}" text-anchor="${align}" font-size="${size}" font-weight="${bold?700:400}" fill="${color}">${String(s).replace(/[<>&]/g,"")}</text>`;
function imagen(titulo, subtitulo, cuerpo, alto, caption) {
  const hora = new Date().toLocaleString("es-AR",{timeZone:"America/Argentina/Buenos_Aires",dateStyle:"short",timeStyle:"short"});
  let mascota = "";
  try {
    const data = readFileSync(new URL("./idea.png",import.meta.url)).toString("base64");
    mascota = '<image x="850" y="106" width="170" height="160" xlink:href="data:image/png;base64,'+data+'"/>';
  } catch {}
  const svg = `<svg xmlns:xlink="http://www.w3.org/1999/xlink" width="1080" height="${alto}" xmlns="http://www.w3.org/2000/svg" font-family="DejaVu Sans">
    <rect width="100%" height="100%" fill="#0b1012"/>
    ${texto(56,74,"botchino",36,verde,true)}${texto(1024,74,"IOL   /   SIMULADOR",24,gris,false,"end")}
    <path d="M56 110H1024" stroke="#344044" stroke-width="2"/>
    ${texto(56,190,titulo,54,"white",true)}${texto(56,246,subtitulo,31,gris)}
    ${mascota}${cuerpo}
    ${texto(56,alto-40,"Consulta · "+hora+" (Argentina)",24,gris)}
  </svg>`;
  return { png:new Resvg(svg,{font:{fontFiles:fonts,loadSystemFonts:false}}).render().asPng(), caption };
}

export async function cotizacionGrafica(simbolo) {
  if (!/^[A-Z0-9.]{1,12}$/.test(simbolo)) throw Error("Símbolo inválido");
  const q = await iol.cotizacion(simbolo,"BCBA");
  const {low,high,current,previous_close:prev} = q.prices ?? {};
  if (![low,high,current].every(n=>Number(n)>0) || +high < +low || +current < +low || +current > +high) throw Error("Sin rango de precios");
  const pos = high > low ? 56+968*(current-low)/(high-low) : 540;
  const cambio = prev>0 ? (current/prev-1)*100 : null;
  const delta = cambio===null?"":(cambio>=0?"+":"")+fmt(cambio)+"%";
  const dato = q.currency+" "+fmt(current);
  return imagen(simbolo,"Rango de precios de la rueda",[
    texto(56,355,dato,64,"white",true),
    texto(1024,351,delta,45,cambio<0?"#ff9088":verde,true,"end"),
    '<rect x="56" y="428" width="968" height="14" rx="7" fill="#354047"/>',
    `<rect x="56" y="428" width="${pos-56}" height="14" rx="7" fill="${verde}"/><circle cx="${pos}" cy="435" r="19" fill="white" stroke="#0b1012" stroke-width="5"/>`,
    texto(56,511,"Mín. "+fmt(low),32),texto(1024,511,"Máx. "+fmt(high),32,"white",false,"end"),
    texto(56,595,prev>0?"Cierre anterior   "+fmt(prev):"Último precio disponible",29,gris)
  ].join(""),710,`*${simbolo}* · ${dato} ${delta}\nMínimo ${fmt(low)} · Máximo ${fmt(high)}. Fuente: simulador IOL.`);
}

export async function carteraGrafica(moneda="ARS") {
  const filas = carteraResumida(await resumenCuenta()).filter(f=>f.moneda===moneda && f.peso>0);
  if (!filas.length) return null;
  const items = filas.slice(0,6);
  if (filas.length>6) items.push({s:"Otros",peso:filas.slice(6).reduce((sum,f)=>sum+f.peso,0)});
  const barras = items.map(({s,peso},i)=>{
    const y=318+i*82;
    return texto(56,y,s,31,"white",true)+
      `<rect x="315" y="${y-24}" width="530" height="24" rx="8" fill="#293335"/>
       <rect x="315" y="${y-24}" width="${530*peso/100}" height="24" rx="8" fill="${verde}"/>`+
      texto(1024,y,fmt(peso)+"%",31,"white",false,"end");
  }).join("");
  return imagen("Tu cartera en "+moneda,"Distribución de lo invertido · sin efectivo",barras,390+items.length*82,
    "Lo que más pesa en "+moneda+" es *"+items[0].s+"* ("+fmt(items[0].peso)+" %). ¿Querés que veamos cómo te fue con esa inversión?");
}

export function imagenTenencias(filas) {
  const dinero = (valor,m) => (m==="ARS"?"$ ":"US$ ")+valor.toLocaleString("es-AR",{minimumFractionDigits:m==="ARS"?0:2,maximumFractionDigits:m==="ARS"?0:2});
  let y=295, cuerpo="";
  const totales=[];
  for (const moneda of [...new Set(filas.map(f=>f.moneda))].sort()) {
    const grupo=filas.filter(f=>f.moneda===moneda);
    const total=dinero(grupo.reduce((sum,f)=>sum+f.valor,0),moneda);
    totales.push(total);
    const pesos=moneda==="ARS", color=pesos?verde:"#93c5ff";
    cuerpo+='<rect x="38" y="'+(y-18)+'" width="1004" height="94" rx="22" fill="'+(pesos?"#103029":"#13263e")+'"/>'+
      texto(66,y+43,pesos?"Pesos":"Dólares",38,color,true)+texto(1014,y+43,total,44,color,true,"end");
    y+=128;
    cuerpo+=texto(66,y,"Activo",29,gris)+texto(494,y,"Cantidad",29,gris,false,"end")+
      texto(782,y,"Valor",29,gris,false,"end")+texto(1014,y,"Desde compra",27,gris,false,"end");
    y+=66;
    for(const f of grupo) {
      const g=Math.round(f.ganancia*100)/100;
      const valor=dinero(f.valor,moneda);
      const cambio=(g>0?"+":"")+g.toLocaleString("es-AR",{minimumFractionDigits:2,maximumFractionDigits:2})+"%";
      cuerpo+=texto(66,y,f.s,f.s.length>9?32:38,"white",true)+
        texto(494,y,fmt(f.cantidad),33,gris,false,"end")+
        texto(782,y,valor,valor.length>12?28:34,"white",true,"end")+
        '<rect x="815" y="'+(y-43)+'" width="207" height="58" rx="16" fill="'+(g<0?"#3f1c27":g>0?"#103429":"#273036")+'"/>'+
        texto(919,y,cambio,cambio.length>8?28:34,g<0?"#ff8797":g>0?verde:gris,true,"middle")+
        '<rect x="66" y="'+(y+27)+'" width="948" height="9" rx="4.5" fill="#243135"/>'+
        '<rect x="66" y="'+(y+27)+'" width="'+(948*f.peso/100)+'" height="9" rx="4.5" fill="'+color+'"/>';
      y+=111;
    }
    y+=16;
  }
  const caption="Tenés *"+totales.join("* y *")+"* invertidos. Los porcentajes muestran cómo te fue desde que compraste.";
  return imagen("Tu cartera","Las barras muestran el peso por moneda",cuerpo,y+46,caption);
}
