# Replay de terminal

Desde la raíz del repo ejecutá `bun run tui`. El replay aislado usa las capturas locales de GGAL. No inicia servidor ni accede a la base web. Cada ronda hereda las posiciones de la anterior. El neto del tramo parte de su última valuación.

- Espacio pausa o reanuda. Al final reinicia.
- `+` y `-` ajustan la velocidad. Las flechas horizontales avanzan o retroceden un cuadro en pausa.
- `n` salta de ronda, `c` al siguiente cierre o página de retrospectiva, `r` al resumen y `q` sale.
- `e` abre la ficha de equipos y vuelve al punto guardado en pausa. La ficha inicial avanza sola.
- Para guardar texto plano usá `bun run tui > /tmp/replay.txt`.
- `bun run tui --record` escribe `/tmp/iol-cortex-replay.html` y `/tmp/iol-cortex-replay.cast`. Admite una ruta de salida terminada en `.html` después de la opción. Ambos archivos contienen todos los cuadros ANSI de 110×32. El HTML se abre sin servidor, permite buscar y empieza en pausa. El CAST usa asciicast v2.

La configuración de [equipos](../../config/teams.yaml) indica permisos. Las reglas simulan la mesa. La [transcripción opcional](discussion.json) se incorpora al cierre, separada del Comité. Cada clave es el ID de ronda y su valor es una lista de objetos con `team`, `action` y `evidence`. Se incluye en las exportaciones. Si cambia la captura, revisá la correspondencia antes de grabar.

Sólo `--agents` solicita [debate LLM](../debate/README.md). Prepara las retrospectivas antes de reproducir, con hasta dos turnos por ronda de 35 segundos cada uno. Si el proveedor no está habilitado o falla, quedan las reglas y las grabaciones disponibles. El HTML nunca llama al proveedor.

Pruebas locales con `bun test src/tui`.
