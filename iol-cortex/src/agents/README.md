# Analistas de la simulación

El proveedor `local` funciona sin red ni modelo. Presenta hasta ocho estrategias y ocho hooks y prioriza las alertas si la pregunta las menciona. El registro `roles` describe las lecturas del analista y la lista vacía de herramientas del modelo. Ningún texto generado dispara acciones.

Claude Code queda apagado de fábrica. Sólo en un servidor local de confianza, con acceso exclusivo del operador, sesión existente y sin políticas administradas que inyecten hooks, iniciar con `CORTEX_CLAUDE=1 bun run start`. Se requiere el binario Homebrew 2.1.322 en macOS. Antes de ofrecerlo y al consultar, se ejecuta `claude auth status --json` en un directorio temporal con un límite de cuatro segundos. Se exige loggedIn verdadero y authMethod igual a claude.ai. No se guarda ni devuelve la identidad. La comprobación no garantiza cuota ni vigencia remota. Usarlo envía la pregunta y el resumen al proveedor y puede consumir cuota. No pegar secretos. Modelos admitidos haiku y sonnet.

Se revisó `claude --help`. La invocación usa stdin en un directorio temporal vacío, sin shell, con --safe-mode, --restricted, --tools vacío y MCP estricto. Se conserva HOME para la autenticación propia del CLI. El proceso de confianza conserva los permisos del usuario del sistema. Si hay políticas externas o se necesita aislamiento de host, dejarlo apagado. Se permiten 1200 caracteres de pregunta, 6000 de resumen, 30 segundos, 32 KiB por flujo, 4000 caracteres de respuesta y un pedido simultáneo. --max-budget-usd solicita un límite de USD 0,20 por consulta al CLI. El tope de diez intentos se reinicia con el proceso, incluido el reinicio por cambios. No es un límite contable de la cuenta.

## Codex con inicio de sesión independiente

Sólo para la demo local individual en macOS, con el binario de Homebrew 0.177.3 de confianza y sin políticas administradas externas. Apagado por defecto. El operador que quiera usarlo puede crear un perfil exclusivo una vez y elegir ChatGPT en el [login oficial](https://developers.openai.com/codex/auth/). El comando falla si ya existe el directorio. No reutilizarlo para otros proyectos, copiar archivos ni vincularlo con ~/.codex.

```sh
(
  set -e
  umask 077
  profile="$HOME/.iol-cortex-codex"
  mkdir -m 700 "$profile"
  cd /private/tmp
  env -i PATH=/usr/bin:/bin HOME="$(mktemp -d)" CODEX_HOME="$profile" \
    /opt/homebrew/Caskroom/codex/0.177.3/bin/codex login -c 'cli_auth_credentials_store="file"'
)
```

Desde la raíz de Cortex iniciar con `CORTEX_CODEX=1 bun run start`. Desactivar reiniciando sin esa variable. Sólo el CLI lee el login en el perfil. Se exige usuario propietario, permisos privados, archivo de autenticación sin enlaces, estructura conocida y `login status` de ChatGPT. Si aparece una configuración, extensión o archivo inesperado se rechaza el perfil. No borrar archivos del perfil habitual para resolverlo.

El servidor envía únicamente el resumen y pregunta por stdin. El CLI agrega sus propias instrucciones y contexto de ejecución, incluidas rutas temporales y del perfil dedicado. Cada ejecución tiene HOME nuevo, cwd vacío y ambiente limitado. Modelo fijo gpt-5.4, máximo diez consultas por proceso, una simultánea, 30 segundos y 64 KiB por flujo. El CLI puede consumir cuota, sin tope monetario garantizado. Un login válido no prueba acceso al modelo. Cualquier evento JSONL inesperado, incluso una advertencia de modelo sin metadatos, invalida el resultado.

### Comprobaciones de aislamiento

Codex CLI 0.177.3 en macOS. Se revisaron `codex exec --help`, `codex app-server --help`, `codex features list` y los tipos generados por `codex app-server generate-ts --experimental --out <temporal>`. En [App Server](https://developers.openai.com/codex/app-server/) se pueden pasar environments vacíos para desactivar acceso al entorno. dynamicTools especifica herramientas adicionales. Ninguno ofrece una lista vacía obligatoria para todas las herramientas nativas. En los tipos locales ThreadStartResponse indica que disabledPluginIds todavía no filtra capacidades. El modo readOnly de SandboxPolicy sólo parametriza la red. Los [perfiles de permisos](https://developers.openai.com/codex/permissions/) restringen los comandos, pero la construcción del contexto también necesita control.

Prueba con HOME y CODEX_HOME temporales, sin login, directorio de trabajo vacío y proveedor Responses simulado en loopback que registra sólo nombres de herramientas y presencia de un marcador. Se ejecutó `codex exec --ephemeral --ignore-user-config --ignore-rules --skip-git-repo-check --strict-config` con aprobación never, búsqueda disabled, mcp_servers vacío, project_doc_max_bytes en cero, skip_host_skill_discovery activo y shell_tool, unified_exec, shell_snapshot, view_image, image_generation, hooks, apps, plugins, multi_agent, multi_agent_v2, code_mode, memories, goals y skill_mcp_dependency_install desactivados.

* Con lectura sólo de :workspace_roots el helper de sandbox falló al ejecutar el binario de Codex (exit 71).
* Al añadir lectura de :minimal y del ejecutable, el servidor recibió message_user y el marcador sintético escrito en CODEX_HOME/AGENTS.md. La configuración del proveedor simulado usó metadatos de modelo de reserva. No se extrapola esa lista a un modelo autenticado.
* En la prueba con perfil separado, sin :minimal y con permiso de lectura únicamente sobre el ejecutable y el directorio de trabajo, desapareció el marcador. El CLI añadió su directorio auxiliar arg0. Sólo se anunció message_user para pedir aclaraciones. El doble envió una llamada exec_command y el CLI respondió unsupported call. No se usaron modelos ni logins reales.
* Para probar `codex sandbox -P replay` con utilitarios del sistema se añadió :minimal y lectura del utilitario sólo en la prueba. cat leyó el marcador de trabajo y recibió Operation not permitted para el externo. curl no pudo acceder al servidor local activo con la red deshabilitada. El proceso principal necesita red para el modelo. Estos controles aplican a las herramientas del agente, no constituyen una VM para el CLI.

Para producción mantener apagadas ambas CLI locales, usar el adaptador de servidor con herramientas vacías, identidad separada y cuotas. Si se necesita el CLI, aislarlo en una máquina descartable sin montajes del host, con egreso limitado al proveedor, credenciales propias y pruebas de aislamiento por versión. No se instalaron contenedores.

Pruebas sin red con `bun test src/agents`. Referencias de [Claude Code](https://code.claude.com/docs/en/cli-reference) y [Codex CLI](https://developers.openai.com/codex/cli/reference/). El adaptador remoto es un punto de integración sin registrar y sin SDK instalado.
