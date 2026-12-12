const $=s=>document.querySelector(s);
const slides=[...document.querySelectorAll('section')];
const nav=$('nav');
let index=-1;
const pad=n=>String(n).padStart(2,'0');
function go(i){
  if(i<0||i>=slides.length)return;
  location.hash=String(i+1);
}
function render(){
  const n=Number(location.hash.slice(1));
  index=Number.isInteger(n)&&n>=1&&n<=slides.length?n-1:0;
  slides.forEach((s,i)=>{
    s.hidden=i!==index;
    if(i===index)nav.children[i].setAttribute('aria-current','step');
    else nav.children[i].removeAttribute('aria-current');
  });
  $('#count').textContent=pad(index+1)+' / '+pad(slides.length);
  $('#prev').disabled=!index;
  $('#next').disabled=index===slides.length-1;
  document.title='Bochino · '+slides[index].dataset.title;
  decision('options');
  for(const chat of document.querySelectorAll('.chat'))chat.scrollTop=0;
}
slides.forEach((s,i)=>{
  const b=document.createElement('button');
  b.title=(i+1)+' · '+s.dataset.title;b.setAttribute('aria-label',b.title);
  b.onclick=()=>go(i);nav.append(b);
  const phone=s.querySelector('.phone');
  if(phone){
    phone.prepend($('#phone-head').content.cloneNode(true));
    phone.querySelector('.status span').textContent=phone.querySelector('time').textContent.slice(0,5);
  }
});
function decision(view){
  for(const id of ['options','proposal','reply']) $('#'+id).hidden=id!==view;
  $('#decision').scrollTop=0;
}
function result(text){
  $('#reply p').textContent=text;
  decision('reply');
}
function reset(){decision('options')}
$('#reset').onclick=reset;
$('[data-choice=NO]').onclick=reset;
for(const b of document.querySelectorAll('[data-op]'))b.onclick=()=>{
  if(b.dataset.op==='hold')return result('Dejamos todo igual. Te vuelvo a avisar en la próxima revisión.');
  const buy=b.dataset.op==='buy';
  const op=buy?'Comprar 4 GGAL':'Vender 4 MELI';
  $('#operation').textContent=op;
  $('#price').textContent=buy?'$ 5.305':'$ 21.220';
  $('#fee').textContent=buy?'$ 106,10':'$ 424,40';
  $('#verb').textContent=buy?'Pagarías':'Recibirías';
  $('#amount').textContent=buy?'$ 21.326,10':'$ 84.455,60';
  $('#impact').textContent='MELI pasaría del 40% al '+(buy?'38,5%':'28,6%')+' de lo invertido.';
  $('[data-choice=SI]').onclick=()=>result(op+' · Confirmaste la propuesta. Esta demo no envía órdenes.');
  decision('proposal');
};
$('#prev').onclick=()=>go(index-1);$('#next').onclick=()=>go(index+1);
$('#full').hidden=!document.fullscreenEnabled;
$('#full').onclick=async()=>{
  if(document.fullscreenElement)await document.exitFullscreen();
  else await document.documentElement.requestFullscreen();
};
addEventListener('keydown',e=>{
  if(e.ctrlKey||e.altKey||e.metaKey)return;
  if(e.key===' '&&e.target.closest('button,a'))return;
  if(['ArrowRight','PageDown',' '].includes(e.key))go(index+1);
  else if(['ArrowLeft','PageUp'].includes(e.key))go(index-1);
  else if(e.key==='Home')go(0);
  else if(e.key==='End')go(slides.length-1);
  else if(e.key.toLowerCase()==='f')$('#full').click();
  else if(/^[1-9]$/.test(e.key)&&Number(e.key)<=slides.length)go(Number(e.key)-1);
  else return;
  e.preventDefault();
});
let start;
addEventListener('touchstart',e=>{start=e.touches[0]},{passive:true});
addEventListener('touchend',e=>{
  if(!start)return;
  const dx=e.changedTouches[0].clientX-start.clientX,dy=e.changedTouches[0].clientY-start.clientY;
  if(Math.abs(dx)>55&&Math.abs(dx)>Math.abs(dy)*1.5)go(index-Math.sign(dx));
  start=null;
});
addEventListener('hashchange',render);
render();