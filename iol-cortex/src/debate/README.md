# Retrospectiva opcional

## Contratar o pausar un agente

Editá [config/teams.yaml](../../config/teams.yaml) y reiniciá la TUI para que la lista y las rondas usen la misma configuración. Para incorporar a alguien, copiá un bloque de `members`, asignale un `id` único, cambiá `name` y apuntá `team` al ID de un equipo de `teams`. Los IDs comienzan con letra minúscula y admiten hasta 40 caracteres ASCII en minúscula, dígitos, guiones y guiones bajos. Los nombres visibles admiten hasta 48 caracteres. Para pausar un equipo o un miembro usá `enabled: false`. Ambos deben estar habilitados para participar. `loadRoster()` devuelve el nombre visible del equipo y el estado efectivo.

La selección se hace al final de cada ronda. Por cada rol participa el primer miembro elegible en orden de archivo. Para reemplazarlo, mové el nuevo bloque antes del anterior o pausá al titular. Los eventos de `hooks` se combinan con «o». `round:end` activa siempre al cierre, mientras que `signal`, `blocked` y `fill` requieren ese evento en la ronda. Una lista vacía impide la activación.

| Rol | Lecturas permitidas |
| --- | --- |
| `analista` | Requiere `replay.metrics` y `replay.strategies` para proponer una hipótesis con evidencia. |
| `riesgo` | Requiere las mismas dos lecturas. Con `debate.proposal` recibe la hipótesis si existe. En otro caso evalúa la ronda por separado. Con `replay.hooks` ve también el resumen de alertas del replay. |
| `investigacion` | Reservado, sin integración de datos públicos. Requiere `tools: []` y `hooks: []`. No realiza consultas. |

Las lecturas se traducen en contexto para el modelo. El YAML no concede herramientas ejecutables, acceso al broker ni capacidad de operar. Pausar a Riesgo sólo afecta su comentario. Los límites y bloqueos del motor y las notas de reglas siguen activos. Los campos desconocidos, referencias rotas, IDs repetidos en la misma lista, permisos inválidos o eventos duplicados invalidan todo el archivo, incluso en miembros pausados. Para validar localmente sin proveedor ejecutá `bun -e 'import { loadRoster } from "./src/debate/roster"; console.table(loadRoster())'`.

## Proveedores

La TUI llama a `debate(round)` únicamente con `--agents`. Sin selección explícita y permiso para ese proveedor, devuelve `[]` sin consultar sesiones. Elegí una sola de estas invocaciones en un equipo local de confianza con el perfil ya preparado según [los controles del CLI](../agents/README.md).

```sh
CORTEX_DEBATE_PROVIDER=claude CORTEX_CLAUDE=1 CORTEX_DEBATE_MODEL=haiku bun run tui --agents
CORTEX_DEBATE_PROVIDER=codex CORTEX_CODEX=1 CORTEX_DEBATE_MODEL=gpt-5.4 bun run tui --agents
```

Claude admite `haiku` (predeterminado) y `sonnet`. Codex usa exclusivamente `gpt-5.4`. Los CLI envían al proveedor el resumen del replay y las preguntas, incluida la propuesta al consultar a Riesgo. Pueden consumir cuota. El adaptador conserva sus límites de diez intentos por proceso y proveedor, uno simultáneo, 4 s de verificación y 30 s de generación. Claude solicita un máximo de USD 0,20 por consulta. Codex carece de tope monetario garantizado.

Cada ID de ronda identifica un snapshot final inmutable durante el proceso. Se comparte el primer intento, incluso si falla. Hay hasta dos consultas secuenciales, con espera máxima de 35 s cada una. El adaptador controla el cierre del CLI. La salida debe ser JSON con una frase de hasta 160 caracteres y un índice de evidencia válido. Se eliminan controles y se muestran neto y caída del snapshot para la estrategia elegida entre las primeras ocho que entren en el mensaje. La interpretación del modelo puede ser errónea. Ante cualquier fallo se devuelve `[]` para mostrar las notas de reglas. Probá sin red con `bun test src/debate`.

## Posible integración de grabaciones

Propuesta pendiente de coordinación. Un lector separado podría devolver `Round["notes"]` desde registros revisados con `roundId`, hash del snapshot, `workerId`, fecha, referencia a la intervención original y campos `team`, `action`, `evidence`. La TUI indicaría «Grabación» junto al autor y la fuente. Si no coincide la ronda o el hash, usar reglas. Mantener el orden original y distinguir comentarios independientes de respuestas que efectivamente vieron la propuesta. Este módulo no carga grabaciones.
