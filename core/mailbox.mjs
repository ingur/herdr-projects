import { randomBytes } from "node:crypto";
import { mkdirSync, renameSync, rmSync, watch as watchFolder } from "node:fs";
import { join } from "node:path";
import { fileNames, readJson, writeJson } from "./state.mjs";

// One file per item. Its name starts with the time it was saved, so names sort oldest first and no lock is needed.
const NAME = /^(\d{13})-(message-[0-9a-f]{8})\.(wakes|aside)\.json$/;
const folder = (stateDir, owner) => join(stateDir, "mailboxes", owner);
let last = 0;

export const newId = () => `message-${randomBytes(4).toString("hex")}`;

export function put(stateDir, owner, item, aside = false) {
  // Strictly increasing, so one sender's items keep their order within a millisecond.
  last = Math.max(Date.now(), last + 1);
  writeJson(join(folder(stateDir, owner), `${last}-${item.id}.${aside ? "aside" : "wakes"}.json`), item);
}

const names = (stateDir, owner) => fileNames(folder(stateDir, owner)).filter(name => NAME.test(name));

export function read(stateDir, owner) {
  const items = [], errors = [];
  for (const name of names(stateDir, owner)) {
    const [, , id, how] = name.match(NAME);
    try {
      const item = readJson(join(folder(stateDir, owner), name));
      if (item) items.push({ ...item, aside: how === "aside" });
    } catch (error) { errors.push({ id, error: error.message }); }
  }
  return { items, ...(errors.length ? { errors } : {}) };
}

// What is set aside is read, but wakes nobody.
export function setAside(stateDir, owner, which = () => true) {
  const ids = read(stateDir, owner).items.filter(which).map(item => item.id);
  for (const name of names(stateDir, owner)) {
    const path = join(folder(stateDir, owner), name);
    if (ids.includes(name.match(NAME)[2])) renameSync(path, path.replace(/wakes\.json$/, "aside.json"));
  }
}

export const unread = (stateDir, owner) => read(stateDir, owner).items.filter(item => !item.aside).length;

export function remove(stateDir, owner, ids) {
  for (const name of names(stateDir, owner)) {
    if (ids.includes(name.match(NAME)[2])) rmSync(join(folder(stateDir, owner), name), { force: true });
  }
}

export const discard = (stateDir, owner) => rmSync(folder(stateDir, owner), { recursive: true, force: true });

export function watch(stateDir, owner, changed) {
  mkdirSync(folder(stateDir, owner), { recursive: true, mode: 0o700 });
  const watcher = watchFolder(folder(stateDir, owner), () => changed());
  watcher.on("error", error => { watcher.close(); changed(error); });
  return () => watcher.close();
}

// Resolves once something waits, or after `seconds`.
export function arrival(stateDir, owner, seconds) {
  return new Promise(resolve => {
    const done = () => { clearTimeout(timer); stop(); resolve(); };
    const stop = watch(stateDir, owner, error => (error || names(stateDir, owner).length) && done());
    const timer = setTimeout(done, seconds * 1000);
    if (names(stateDir, owner).length) done();
  });
}
