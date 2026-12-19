import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, watch as watchFolder } from "node:fs";
import { join } from "node:path";
import { fileNames, isSessionId, readJson, writeJson } from "./state.mjs";

// One file per item. Its name starts with the time it was saved, so names sort oldest first and no lock is needed.
const NAME = /^(\d{13})-(message-[0-9a-f]{8})\.(wakes|aside)\.json$/;
const folder = (stateDir, owner) => join(stateDir, "mailboxes", owner);

export const newId = () => `message-${randomBytes(4).toString("hex")}`;

export function put(stateDir, owner, item, aside = false) {
  // A burst can run ahead of the clock. Follow the mailbox's newest item, even from another sender.
  const last = names(stateDir, owner).at(-1)?.match(NAME)[1];
  const next = Math.max(Date.now(), Number(last ?? 0) + 1);
  writeJson(join(folder(stateDir, owner), `${next}-${item.id}.${aside ? "aside" : "wakes"}.json`), item);
}

export const isClientAddress = address => /^client:[a-z0-9][a-z0-9_-]{0,62}$/.test(address);

export function address(name) {
  if (typeof name !== "string" || !isClientAddress(`client:${name}`)) throw new Error("A client name is 1 to 63 lowercase letters, digits, underscores or dashes, starting with a letter or digit");
  return `client:${name}`;
}

export function admit(stateDir, owner) {
  mkdirSync(folder(stateDir, owner), { recursive: true, mode: 0o700 });
}

export function client(stateDir, address) {
  if (!isClientAddress(address) || !statSync(folder(stateDir, address), { throwIfNoEntry: false })?.isDirectory()) throw new Error(`Unknown client address: ${address}`);
  return address;
}

const names = (stateDir, owner) => fileNames(folder(stateDir, owner)).filter(name => NAME.test(name));

// Even set-aside and unreadable mail must survive closing an unsaved session.
export const pending = (stateDir, owner) => names(stateDir, owner).length > 0;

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
  admit(stateDir, owner);
  const watcher = watchFolder(folder(stateDir, owner), () => changed());
  watcher.on("error", error => { watcher.close(); changed(error); });
  return () => watcher.close();
}

async function arrival(stateDir, owner, signal) {
  const { promise, resolve, reject } = Promise.withResolvers();
  const stop = watch(stateDir, owner, error => error ? reject(error) : resolve());
  // A folder watch can miss a change, especially at startup. Recheck even without an event.
  const again = setTimeout(resolve, 1000);
  signal?.addEventListener("abort", resolve);
  try {
    if (!pending(stateDir, owner)) await promise;
  } finally {
    signal?.removeEventListener("abort", resolve);
    clearTimeout(again);
    stop();
  }
}

const utf8 = new TextDecoder("utf-8", { fatal: true });

function validMessage(item, id, owner) {
  return item?.type === "message" && item.id === id && item.to === owner && isSessionId(item.session)
    && (item.from === item.session || item.from === "coordinator" && item.session.startsWith("session-"))
    && (item.fromTitle === undefined || typeof item.fromTitle === "string")
    && typeof item.created === "string" && Number.isFinite(Date.parse(item.created))
    && typeof item.text === "string" && item.text.length > 0;
}

// Competing readers may see the same file. Only the one that removes it gets the message.
export async function take(stateDir, owner, signal) {
  for (;;) {
    signal?.throwIfAborted();
    const [name] = names(stateDir, owner);
    if (!name) {
      await arrival(stateDir, owner, signal);
      continue;
    }
    const path = join(folder(stateDir, owner), name);
    try {
      const item = JSON.parse(utf8.decode(readFileSync(path)));
      if (!validMessage(item, name.match(NAME)[2], owner)) throw new Error("Invalid client message");
      unlinkSync(path);
      return item;
    } catch (error) {
      if (error.code !== "ENOENT") throw new Error(`Cannot receive ${name}: ${error.message}`, { cause: error });
    }
  }
}
