import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const installer = fileURLToPath(new URL("../app/install.mjs", import.meta.url));
const MAIN = { id: "root", type: "row", children: [{ id: "sidebar", type: "column", children: [{ id: "sidebar-top", type: "block" }, { id: "spaces", type: "block" }] }, { id: "work", type: "column", children: [] }] };
const KEYS = { global: { "ctrl-shift-n": "space.new", "ctrl-shift-e": "pane.split:down", "alt-2": "space.select:2", "ctrl-0": "app.zoom_reset" }, terminal: { "ctrl-shift-c": "terminal.copy" } };

function herdr(t) {
  const folder = mkdtempSync(join(tmpdir(), "install-test-")), home = join(folder, "home");
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const read = name => JSON.parse(readFileSync(join(home, name), "utf8"));
  const write = (name, value) => writeFileSync(join(home, name), JSON.stringify(value));
  const install = () => promisify(execFile)(process.execPath, [installer, home], { env: { ...process.env, PROJECTS_STATE_DIR: join(folder, "state") } });
  mkdirSync(join(home, "layouts"), { recursive: true });
  return { folder, home, read, write, install };
}

function stock(t) {
  const h = herdr(t);
  h.write("layouts/main.json", MAIN);
  h.write("keys.json", KEYS);
  return h;
}

test("installing adds Projects and leaves herdr's own layout and keys alone", async t => {
  const h = stock(t);
  h.write("settings.json", { zoom: 1.2, layouts: { main: { pane_gaps: "4" } } });
  await h.install();
  assert.deepEqual(h.read("layouts/main.json"), MAIN);
  assert.deepEqual(readdirSync(join(h.home, "layouts")).sort(), ["Projects.json", "main.json"]);
  assert.deepEqual(h.read("settings.json"), { zoom: 1.2, layouts: { Projects: { pane_gaps: "4" }, main: { pane_gaps: "4" } } });
  const { global, terminal, "layout:Projects": ours } = h.read("keys.json"), [swap] = Object.keys(global).filter(key => !(key in KEYS.global));
  assert.deepEqual([global, terminal], [{ ...KEYS.global, [swap]: "layout.switch:Projects" }, KEYS.terminal]);
  assert.deepEqual(ours, { "ctrl-shift-n": "projects.new-project", "ctrl-shift-e": "projects.nothing", "alt-2": "projects.project:2", [swap]: "layout.switch:main", "ctrl-`": "projects.reach-terminal" });
  assert.ok(existsSync(join(h.home, "mods/projects/main.js")) && existsSync(join(h.folder, "state/bin/control")));
});

test("installing again changes nothing, and keeps what the user chose for Projects and the layout to go back to", async t => {
  const h = stock(t), files = ["keys.json", "settings.json", "layouts/Projects.json"], all = () => files.map(h.read);
  h.write("settings.json", { layouts: { main: { pane_gaps: "4" }, Projects: { pane_gaps: "8" } } });
  h.write("layouts/mine.json", MAIN);
  await h.install();
  const keys = h.read("keys.json"), swap = Object.keys(keys["layout:Projects"]).find(key => keys["layout:Projects"][key] === "layout.switch:main");
  h.write("keys.json", { ...keys, "layout:Projects": { ...keys["layout:Projects"], [swap]: "layout.switch:mine" } });
  const before = all();
  assert.equal(h.read("settings.json").layouts.Projects.pane_gaps, "8");
  await h.install();
  assert.deepEqual(all(), before);
});

test("the copy of herdr's layout that 0.5.0 made goes, and the way back is herdr's own layout", async t => {
  const h = stock(t);
  await h.install();
  const keys = h.read("keys.json"), swap = Object.keys(keys["layout:Projects"]).find(key => keys["layout:Projects"][key] === "layout.switch:main");
  h.write("layouts/Herdr.json", { ...MAIN, children: [...MAIN.children, { id: "projects-keep", type: "block", content: { mod: "projects" } }] });
  h.write("keys.json", { ...keys, "layout:Projects": { ...keys["layout:Projects"], [swap]: "layout.switch:Herdr" } });
  await h.install();
  assert.ok(!existsSync(join(h.home, "layouts/Herdr.json")));
  assert.deepEqual(h.read("keys.json"), keys);
});

test("someone else's layout called Projects is kept under another name", async t => {
  const h = stock(t);
  h.write("layouts/Projects.json", { id: "root", type: "row", children: [] });
  await h.install();
  assert.deepEqual(h.read("layouts/Projects (old).json"), { id: "root", type: "row", children: [] });
});

test("without herdr's files there is nothing to install into", async t => {
  const h = herdr(t);
  await assert.rejects(h.install(), /Open herdr once/);
  assert.ok(!existsSync(join(h.home, "mods")));
});
