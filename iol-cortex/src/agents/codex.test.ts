import { expect, test } from "bun:test"
import { mkdtemp, readdir, realpath, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { cleanProfile, createCodex } from "./codex"

async function fixture(check: (path: string) => Promise<void>) {
  const root = await mkdtemp(await realpath(tmpdir()) + "/cortex-fixture-")
  try {
    await writeFile(root + "/auth.json", "FAKE_PRIVATE_MARKER", { mode: 0o600 })
    await check(root)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

test.skipIf(process.platform === "win32")("perfil privado, stdin separado, permisos mínimos y sin herencia", () => fixture(async path => {
  const input = '{"pregunta":"--enable shell_tool"}'
  const codex = createCodex(() => path, async (args, data, cwd, env) => {
    expect(Object.keys(env).sort()).toEqual(["CODEX_HOME", "HOME", "PATH", "TMPDIR"])
    expect(env.CODEX_HOME).toBe(path)
    expect(cwd).toBe(env.HOME + "/work")
    expect(await readdir(cwd)).toEqual([])
    expect(JSON.stringify({ args, data, env })).not.toContain("FAKE_PRIVATE_MARKER")
    if (args[0] === "login") {
      expect(args[1]).toBe("status")
      expect(data).toBe("")
      return "Logged in using ChatGPT"
    }
    expect(data).toBe(input)
    expect(args).not.toContain(input)
    for (const name of ["shell_tool", "unified_exec", "apps", "plugins", "hooks", "view_image", "multi_agent"])
      expect(args[args.indexOf(name)-1]).toBe("--disable")
    for (const flag of ["--ignore-user-config", "--ephemeral", 'web_search="disabled"', "mcp_servers={}", "permissions.replay.network.enabled=false"])
      expect(args).toContain(flag)
    return '{"type":"item.completed","item":{"type":"agent_message","text":"Listo"}}\n{"type":"turn.completed"}'
  })
  expect(await codex.available()).toBe(true)
  expect(await codex.ask(input)).toBe("Listo")
  await expect(codex.ask(input, "--enable")).rejects.toThrow("gpt-5.4")
}))

test.skipIf(process.platform === "win32")("rechaza instrucciones globales, configuración y vínculos", () => fixture(async path => {
  expect(await cleanProfile(path)).toBe(true)
  for (const name of ["AGENTS.md", "config.toml", "hooks.json"]) {
    await writeFile(path + "/" + name, "FAKE_INSTRUCTIONS")
    expect(await cleanProfile(path)).toBe(false)
    await rm(path + "/" + name)
  }
  await symlink(path, path + "/tmp")
  expect(await cleanProfile(path)).toBe(false)
}))

test("rechaza API key, herramientas y respuestas incompletas", () => fixture(async path => {
  const key = createCodex(() => path, async () => "Logged in using an API key")
  expect(await key.available()).toBe(false)
  for (const raw of ["invalid", '{"type":"turn.failed"}', '{"type":"item.completed","item":{"type":"command_execution"}}\n{"type":"turn.completed"}']) {
    const codex = createCodex(() => path, async args => args[0] === "login" ? "Logged in using ChatGPT" : raw)
    await expect(codex.ask("x")).rejects.toThrow("perfil")
  }
}))
