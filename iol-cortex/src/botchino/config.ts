import { parse } from "yaml"
import type { Rules } from "./engine"
import { readFileSync } from "node:fs"

export const rules: Rules = parse(readFileSync(import.meta.dir + "/../../config/botchino.yaml", "utf8"))
