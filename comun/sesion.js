(() => {
  const nav = document.querySelector("header nav");
  const salida = nav.querySelector("[data-salir]");
  const canal = "BroadcastChannel" in window ? new BroadcastChannel("botchino-sesion") : null;
  const panel = location.pathname.replace(/\/$/,"")==="/panel";
  const login = "/empezar?entrar=1";
  const ocultar = () => {
    document.querySelectorAll("[data-privado]").forEach(el=>el.hidden=true);
    if (panel) document.getElementById("dentro").hidden=true;
  };
  const salir = () => { ocultar(); location.replace("/"); };
  canal?.addEventListener("message",e=>{if(e.data==="salir") salir();});
  salida.onclick=async()=>{
    salida.disabled=true;
    try {
      const r=await fetch("/api/cuenta?accion=salir",{method:"POST"});
      if(!r.ok)throw Error();
      canal?.postMessage("salir");
      salir();
    } catch { salida.disabled=false; salida.textContent="Reintentar salida"; }
  };
  window.mostrarSesion=activa=>{
    document.querySelectorAll("[data-privado]").forEach(el=>el.hidden=!activa);
    document.querySelectorAll("[data-publico]").forEach(el=>el.hidden=activa);
  };
  if (!panel) fetch("/api/cuenta?accion=sesion",{cache:"no-store"})
    .then(r=>window.mostrarSesion(r.ok)).catch(()=>window.mostrarSesion(false));
  addEventListener("pagehide",ocultar);
  addEventListener("pageshow",e=>{if(e.persisted)location.reload()});
})();