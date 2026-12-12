# Tu cartera en el panel: espacio para insights

En `/panel`, arriba de los permisos, está la sección **Tu cartera**: un gráfico chico con el peso de cada papel y, para cada uno, cuándo se compró y por qué. Debajo queda un espacio vacío reservado para **insights del análisis** (`#cartera-insights`). Esa parte la arma el equipo.

## Dónde está cada cosa

| Qué | Archivo |
|---|---|
| Datos (con sesión) | `api/cartera.mjs` → `GET /api/cartera` |
| Dibujo de la sección | `panel/cartera.js` |
| Lugar en la página | `panel/index.html`, `<section id="cartera-seccion">` |

`.vercelignore` es una lista blanca: si agregás archivos nuevos fuera de `api/`, `panel/`, `comun/` o `bot/db.mjs`, sumalos ahí.

## Qué devuelve `GET /api/cartera`

```json
{
  "resumen": { "ARS": { "caja": 0, "enOrdenes": 0, "papeles": 0, "total": 0 }, "USD": { "...": 0 } },
  "papeles": [
    {
      "simbolo": "MELI", "moneda": "ARS", "valor": 1487262, "peso": 26.8, "ganancia": 0.12,
      "compras": [{ "fecha": "2026-12-12T13:31:05", "cantidad": 70, "precio": 21220.17 }],
      "porque": "Cayó 1,2% en la última media hora y tu estrategia es comprar más cuando cae."
    }
  ],
  "insights": []
}
```

- `peso`: porcentaje dentro de lo invertido en su moneda.
- `compras`: compras ejecutadas de los últimos 30 días según IOL (`/broker/accounts/activities/operations`), la más nueva primero.
- `porque`: el motivo de la última propuesta que Botchino mandó por WhatsApp para ese papel (sale de la tabla `eventos`, tipo `propuesta`). `null` si se compró sin propuesta.
- `insights`: **vacío a propósito**. Es el lugar para el análisis del equipo.

## Cómo sumar insights

Opción A, desde el servidor: completá `insights` en `api/cartera.mjs` con objetos `{ titulo, texto }`. El panel ya los muestra como filas debajo de la cartera.

Opción B, dibujo propio: en un script que cargue después de `panel/cartera.js`, reemplazá la función de dibujo:

```js
window.BotchinoCartera.insights = (contenedor, datos) => {
  // contenedor: <div id="cartera-insights"> vacío
  // datos: la respuesta completa de /api/cartera
  contenedor.innerHTML = "...";
};
```

Mantené el sistema visual del panel: negro, grises, líneas de 1px, Geist / Geist Mono para números y el verde `#25d366` solo para un acento.
