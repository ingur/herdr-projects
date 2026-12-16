#!/usr/bin/env node
// Adds Projects to a herdr home: the mod, its layout and the keys.
import { cpSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { stateDirectory } from "../core/state.mjs";
import { writeControl } from "../herdr/terminals.mjs";

// In Projects, a key of herdr's does what fits there, or nothing.
const KEYS = {
  "space.new": "new-project", "space.rename": "rename:project", "space.next": "next-project", "space.prev": "previous-project",
  "tab.new": "new-terminal", "tab.rename": "rename", "tab.next": "next", "tab.prev": "previous", "tab.close": "close", "pane.close": "close", "pane.zoom": "alone",
  "agent.next": "next-open", "agent.prev": "previous-open",
  "pane.go:left": "left", "pane.go:right": "right", "pane.go:up": "up", "pane.go:down": "down",
  "pane.split:right": "nothing", "pane.split:down": "nothing",
  "pane.swap:left": "nothing", "pane.swap:right": "nothing", "pane.swap:up": "nothing", "pane.swap:down": "nothing",
};
for (let number = 1; number <= 9; number++) {
  KEYS[`space.select:${number}`] = `project:${number}`;
  KEYS[`tab.select:${number}`] = `pick:${number}`;
}
const SWITCH = process.platform === "darwin" ? "cmd-shift-s" : "alt-shift-s";

const here = fileURLToPath(new URL(".", import.meta.url));
const home = process.argv[2] ?? process.env.HERDR_APP_HOME ?? join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "herdr-app");
const read = name => JSON.parse(readFileSync(join(home, name), "utf8"));

// herdr watches these files, so it never sees half of one.
function write(name, value) {
  const path = join(home, name);
  writeFileSync(`${path}.new`, JSON.stringify(value, null, 2) + "\n");
  renameSync(`${path}.new`, path);
}

const PROJECTS = JSON.parse(readFileSync(join(here, "layouts", "Projects.json"), "utf8"));
const isOurs = name => existsSync(join(home, name)) && JSON.stringify(read(name)).includes('"mod":"projects"');

function install() {
  if (!existsSync(join(home, "layouts", "main.json"))) throw new Error("Couldn't find herdr. Open herdr once, then try again.");
  writeControl(stateDirectory());
  rmSync(join(home, "mods", "projects"), { recursive: true, force: true });
  cpSync(join(here, "mod"), join(home, "mods", "projects"), { recursive: true });

  const layout = join(home, "layouts", "Projects.json");
  if (existsSync(layout) && !isOurs("layouts/Projects.json")) renameSync(layout, join(home, "layouts", "Projects (old).json"));
  write("layouts/Projects.json", PROJECTS);
  // 0.5.0 kept a copy of herdr's own layout.
  if (isOurs("layouts/Herdr.json")) rmSync(join(home, "layouts", "Herdr.json"));

  // Projects starts with what was chosen for herdr's own layout.
  const settings = existsSync(join(home, "settings.json")) ? read("settings.json") : {};
  const { main, ...chosen } = settings.layouts ?? {};
  if (main) write("settings.json", { ...settings, layouts: { Projects: main, ...chosen, main } });

  const keys = read("keys.json");
  const ours = Object.entries(keys.global).filter(([, action]) => KEYS[action]).map(([key, action]) => [key, `projects.${KEYS[action]}`]);
  // The way back is to herdr's own layout, or to the one the user wrote here.
  const back = keys["layout:Projects"]?.[SWITCH]?.split(":")[1];
  write("keys.json", {
    ...keys,
    global: { ...keys.global, [SWITCH]: "layout.switch:Projects" },
    "layout:Projects": { ...Object.fromEntries(ours), [SWITCH]: `layout.switch:${existsSync(join(home, "layouts", `${back}.json`)) ? back : "main"}`, "ctrl-`": "projects.reach-terminal" },
  });
  console.log(`Projects is installed. Press ${SWITCH} in herdr to open it.`);
}

try {
  install();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
