# IOL Cortex

Mesa local para simular estrategias sobre una captura de GGAL del simulador de IOL. No envía órdenes ni requiere credenciales. El replay usa la captura incluida en `src/engine/ggal.json`. El spread y las comisiones son supuestos de la simulación.

## Ronda autónoma

Con Bun 1.3.14 y las dependencias instaladas con `bun install --frozen-lockfile`, corré desde la raíz

```sh
bun run replay
```

Bun completa la ronda a ocho velas por segundo e imprime el resumen en JSON. El comando usa el motor, el reloj y la persistencia de la mesa sin cargar React, abrir puertos ni invocar agentes. Empieza en cero, continúa desde la última vela confirmada si se interrumpió y vuelve a cero si ya había terminado. Guarda su estado en `.data/replay.sqlite`.

## Mesa con visor local

Con Bun 1.3.14, desde la raíz del proyecto, ejecutá

```sh
bun install --frozen-lockfile
bun run dev
```

Abrí [la mesa local](http://127.0.0.1:3000). Para elegir otro puerto usá `PORT=3100 bun run dev`. Para correr sin reinicios automáticos usá `bun run start`. Usá un solo proceso por base de datos. La API controla Host y Origin y el servidor escucha únicamente en la interfaz local. No lo expongas mediante un túnel o proxy.

El reloj vive en Bun. Iniciar una ronda y cerrar el navegador la deja corriendo. Abrir dos pestañas muestra la misma mesa. El visor consulta cambios cada 350 ms y manda comandos solo por acciones del usuario. Al reiniciar el proceso, la mesa vuelve en pausa en la última vela confirmada y a velocidad 1×. Para una demo sin reinicios automáticos usá `PORT=3417 bun run start`.

El servidor usa `.data/cortex.sqlite` por defecto para dejar la demo independiente de las rondas de consola. Para ver la misma ronda de consola en el servidor, una vez que termine el comando anterior ejecutá `CORTEX_DB=.data/replay.sqlite bun run start`. Ambos modos aceptan `CORTEX_DB`. Nunca abras la misma base en dos procesos de la aplicación a la vez.

## Uso

La primera ronda del visor arranca en la vela 60. Avanzá, pausá o reiniciá desde la interfaz. Con el reloj en pausa podés editar en las velas 0 y 60 o al final. Un cambio al final vuelve a la vela 60 por defecto. Las dos estrategias comparten un cupo de $200.000 simulados, contando también las pausadas. Para aumentar un cupo, bajá primero el otro.

El analista local resume la simulación con reglas. El chat guarda cada intercambio completado en SQLite. No ingreses secretos. El servidor guarda el cursor, las configuraciones versionadas, las consultas y los eventos en `.data/cortex.sqlite`. Los eventos se identifican por revisión e ID. Volver atrás recalcula la vista sin mostrar eventos futuros.

Si la configuración guardada es incompatible, el servidor abre una revisión con los valores iniciales y conserva las versiones, eventos y mensajes anteriores en SQLite. No hay restauración automática de una base dañada físicamente. El historial de Chat muestra los últimos 50 intercambios de la revisión activa hasta la vela visible.

## API

- `GET /api/state` devuelve la ronda con `revision`, `playing`, `speed`, `clockError` y `token`. Con `?since=<token>` devuelve JSON `null` si no hubo cambios.
- `POST /api/control` recibe `{"action":"play"}`, `{"action":"pause"}`, `{"action":"reset"}` o `{"action":"speed","speed":2}`. Las velocidades válidas son 0.5, 1, 2, 4 y 8. Reiniciar deja el cursor en cero y pausa.
- `POST /api/state` admite un JSON parcial con `cursor`, `strategies` y/o `hooks`. Enviá las listas completas con sus IDs y versiones actuales. Al editar hooks incluí también la `revision` recibida en el estado. La API rechaza una revisión ausente o vieja con 409. Los eventos admitidos son `signal`, `fill`, `blocked` y `review`, con sufijo opcional `:breakout` o `:vwap`. Cambiar el cursor manualmente pausa el reloj. El servidor incrementa la versión de cada estrategia modificada. Usá `99999` como cursor para avanzar al final.
- `GET /api/providers` informa los agentes disponibles.
- `GET /api/chat` devuelve el historial visible.
- `POST /api/chat` acepta `{"provider":"local","message":"Resumen"}` y un campo opcional `model`. Devuelve `{text}`.

Los POST requieren `Content-Type: application/json`. Un conflicto de ronda o versión devuelve HTTP 409. Los tipos compartidos están en `src/contracts.ts`. Los tiempos son segundos Unix y los porcentajes se expresan en puntos porcentuales.

## Pruebas

```sh
bun run typecheck
bun test src/backend
bun test
```

Las pruebas del servidor usan SQLite en memoria, el motor real y el analista local.

## Alcance y límites

- El analista local funciona sin modelos. [Claude y Codex](src/agents/README.md) están desactivados de fábrica y se habilitan por separado. Codex exige `CORTEX_CODEX=1` y un perfil privado exclusivo en `~/.iol-cortex-codex`. Nunca reutilices el perfil habitual. Las pruebas usan dobles sin consultar modelos reales. Un login no garantiza cuota o acceso al modelo.
- Los archivos [Pine](src/engine/PINE.md) son referencias de señales. La compilación en TradingView y la equivalencia de ejecuciones no están verificadas.
- [Cloudflare](deploy/cloudflare/README.md) contiene un Worker preliminar. Sólo responde a `GET /health` con 200 y al resto con 503. El chequeo de tipos lo incluye. Faltan Wrangler, validar la fecha de compatibilidad con workerd, los servicios de replay y las pruebas de despliegue. No se publicó.
