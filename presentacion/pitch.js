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
  $('.actions').hidden=false;$('#reply').hidden=true;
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
for(const b of document.querySelectorAll('[data-choice]'))b.onclick=()=>{
  $('.actions').hidden=true;
  const r=$('#reply');
  r.textContent=b.dataset.choice==='SI'?'Simulación confirmada. Enviaríamos la orden a IOL.':'Cancelaste la propuesta. Tu cartera sigue igual.';
  r.hidden=false;r.scrollIntoView({block:'nearest'});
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
  else if(/^[1-7]$/.test(e.key))go(Number(e.key)-1);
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