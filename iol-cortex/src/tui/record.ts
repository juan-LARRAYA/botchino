import type { Frame } from "./screen"

export function cast(frames: Frame[]) {
  let time = 0
  const rows = [JSON.stringify({ version: 2, width: 110, height: 32, title: "IOL Cortex · GGAL" })]
  for (const f of frames) {
    rows.push(JSON.stringify([time / 1000, "o", "\x1b[2J\x1b[H" + f.text.replaceAll("\n", "\r\n")]))
    time += f.ms
  }
  return rows.join("\n") + "\n"
}

export function html(frames: Frame[]) {
  return `<!doctype html>
<html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>IOL Cortex · Replay GGAL</title>
<style>
*{box-sizing:border-box}body{background:#090e15;color:#c1d2df;margin:0;font:14px system-ui}
main{margin:1.5vh auto;width:min(96vw,1160px)}
header,footer{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
header{margin-bottom:16px;color:#9ab1c5}strong{font-size:18px;color:#f0f8ff}output{margin-left:auto}
article{background:#101922;border:1px solid #273847;border-radius:14px;overflow:hidden}
pre{margin:0;padding:1.3em .7em;overflow:auto;font:clamp(12px,min(1.39vw,1.96vh),16px)/1.35 ui-monospace,Menlo,monospace;height:42em;white-space:pre-wrap;overflow-wrap:anywhere}
.c90{color:#92a8b8}.c91{color:#ff908e}.c92{color:#75e9ad}.c93{color:#ffcf7a}.c96{color:#5ddfd7}.c97{color:#f3f9ff}
footer{background:#182432;padding:16px}button,select{cursor:pointer;background:#243649;color:#edf6ff;border:1px solid #3d5061;border-radius:7px;padding:9px 13px;font:inherit}
button:hover{border-color:#5ddfd7}#play{background:#5ddfd7;color:#071d24;font-weight:700;min-width:122px}
input{flex:1;min-width:140px;accent-color:#5ddfd7;cursor:pointer}
@media(max-width:800px){input{order:-1;flex-basis:100%}footer{gap:6px}button,select{padding:7px}pre{height:min(42em,68vh)}}
</style>
<main><header><strong>IOL / CORTEX</strong> GGAL · Simulación en ARS <output></output></header>
<article><pre></pre><footer>
<button id="play">Reproducir</button><button id="back" aria-label="Anterior">←</button><button id="next" aria-label="Siguiente">→</button>
<input type="range" aria-label="Fotograma" min="0" value="0">
<select aria-label="Velocidad"><option value=".5">0,5×</option><option value="1" selected>1×</option><option value="2">2×</option><option value="4">4×</option></select>
<button id="teams">Equipos</button><button id="review">Cierre</button><button id="round">Ronda ›</button><button id="end">Resumen</button>
</footer></article></main>
<script>
const frames=${JSON.stringify(frames).replaceAll("<","\\u003c")};
const $=s=>document.querySelector(s), slider=$("input"), play=$("#play"), screenEl=$("pre");
let i=0, running=false, timer;
slider.max=frames.length-1;
function draw(index,auto=false){
 clearTimeout(timer);
 i=Math.max(0,Math.min(+slider.max,index));
 running=auto && i<+slider.max;
 slider.value=i;
 const f=frames[i];
 screenEl.replaceChildren();
 screenEl.scrollTop=0;
 for(const row of f.text.split("\\n")){
  const span=document.createElement("span");
  span.className="c"+row.slice(3,5);
  span.textContent=row.replace(/\\x1b\\[\\d+m/g,"")+"\\n";
  screenEl.append(span);
 }
 $("output").textContent=(f.round?"Ronda "+f.round:f.kind==="roster"?"Equipos":"Resumen")+"   ·   "+(i+1)+" / "+frames.length;
 play.textContent=running?"Pausar":i===+slider.max?"Reiniciar":"Reproducir";
 if(running)timer=setTimeout(()=>draw(i+1,true),f.ms/+$("select").value)
}
play.onclick=()=>draw(i===+slider.max?0:i,!running);
slider.oninput=()=>draw(+slider.value);
$("select").onchange=()=>draw(i,running);
$("#back").onclick=()=>draw(i-1);
$("#next").onclick=()=>draw(i+1);
$("#end").onclick=()=>draw(frames.findIndex(f=>f.kind==="summary"));
$("#teams").onclick=()=>draw(0);
function jump(test){const n=frames.findIndex((f,k)=>k>i&&test(f));if(n>=0)draw(n)}
$("#round").onclick=()=>jump(f=>f.round!==frames[i].round);
$("#review").onclick=()=>jump(f=>f.kind==="review"||f.kind==="summary");
document.onkeydown=e=>{
 if(e.target.matches("select,input,button"))return;
 if(e.key===" "){e.preventDefault();play.click()}
 if(e.key==="ArrowRight")draw(i+1);
 if(e.key==="ArrowLeft")draw(i-1)
};
draw(0)
</script></html>`
}
