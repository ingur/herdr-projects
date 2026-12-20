import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { command } from "./hc.mjs";

export function navigation({ id }, io = {}) {
  const home = process.env.HERDR_APP_HOME || join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "herdr-app");
  if (!existsSync(join(home, "herdr-app.sock"))) return;
  return thread => (io.command ?? command)("herdr-app", ["do", `projects.visit:${id}/${thread}`], 3000);
}
