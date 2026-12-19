import { randomUUID } from "node:crypto";
import { linkSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { alive } from "../herdr/terminals.mjs";

// LOCK_STALE is far more than any real hold. After a reboot the pid of an owner may be another process.
const LOCK_WAIT = 120_000, LOCK_STALE = 10 * 60_000;
const ID = /^(session|thread)-\d+$/;

export function stateDirectory(value = process.env.PROJECTS_STATE_DIR || join(process.env.XDG_STATE_HOME || join(homedir(), ".local", "state"), "herdr-projects")) {
  if (typeof value !== "string" || !isAbsolute(value)) throw new Error("stateDir must be an absolute path");
  return resolve(value);
}

function writeFile(path, content) {
  const temporary = join(dirname(path), `.${basename(path)}.${randomUUID()}`);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  try {
    writeFileSync(temporary, content, { mode: 0o600 });
    renameSync(temporary, path);
  } finally { rmSync(temporary, { force: true }); }
}

export const writeJson = (path, value) => writeFile(path, JSON.stringify(value, null, 2) + "\n");

export function readJson(path) {
  try { return JSON.parse(readFileSync(path, "utf8")); }
  catch (error) { if (error.code === "ENOENT") return undefined; throw error; }
}

export function fileNames(directory) {
  try { return readdirSync(directory).sort(); }
  catch (error) { if (error.code === "ENOENT") return []; throw error; }
}

const recordPath = (stateDir, id) => join(stateDir, "records", `${id}.json`);

export const isSessionId = id => typeof id === "string" && ID.test(id);
export const readRecord = (stateDir, id) => isSessionId(id) ? readJson(recordPath(stateDir, id)) : undefined;

export function readRecords(stateDir) {
  const records = [], errors = [];
  for (const id of fileNames(join(stateDir, "records")).map(name => basename(name, ".json")).filter(id => ID.test(id))) {
    try { records.push(readRecord(stateDir, id)); }
    catch (error) { errors.push({ id, error: error.message }); }
  }
  return { records: records.filter(Boolean), errors };
}

export function session(stateDir, id) {
  const record = readRecord(stateDir, id);
  if (!record) throw new Error(`No session ${id}`);
  return record;
}

export function writeRecord(stateDir, record) {
  writeJson(recordPath(stateDir, record.id), record);
  return record;
}

export const removeRecord = (stateDir, id) => rmSync(recordPath(stateDir, id), { force: true });

// The session's own agent writes this, or whoever holds its lock while it has none or is not at work.
const activityPath = (stateDir, id) => join(stateDir, "activity", `${id}.json`);
export const readActivity = (stateDir, id) => ({ turn: false, running: [], ...readJson(activityPath(stateDir, id)) });
export const writeActivity = (stateDir, id, fields) => writeJson(activityPath(stateDir, id), { ...readActivity(stateDir, id), ...fields });
export const removeActivity = (stateDir, id) => rmSync(activityPath(stateDir, id), { force: true });

const newsPath = (stateDir, id) => join(stateDir, "news", id);
export const addNews = (stateDir, id) => writeFile(newsPath(stateDir, id), "");
export const removeNews = (stateDir, id) => rmSync(newsPath(stateDir, id), { force: true });
export const newsOf = stateDir => new Set(fileNames(join(stateDir, "news")));

const environmentPath = stateDir => join(stateDir, "environment.json");
export const readEnvironment = stateDir => readJson(environmentPath(stateDir)) ?? {};
export const writeEnvironment = (stateDir, env) => writeJson(environmentPath(stateDir), env);

const locks = stateDir => join(stateDir, "locks");

// An id belongs to whoever makes its lock folder. The folder stays, so an id is never used twice.
export function claim(stateDir, kind) {
  mkdirSync(locks(stateDir), { recursive: true, mode: 0o700 });
  const numbers = fileNames(locks(stateDir)).filter(name => ID.test(name) && name.startsWith(kind)).map(name => Number(name.split("-")[1]));
  for (let number = Math.max(0, ...numbers) + 1; ; number++) {
    const id = `${kind}-${number}`;
    try { mkdirSync(join(locks(stateDir), id), { mode: 0o700 }); return id; }
    catch (error) { if (error.code !== "EEXIST") throw error; }
  }
}

// A lock is the newest file in its folder. It is free when it is empty or its owner is gone.
// Taking it adds the next number, which only one process can do, so two never hold it.
function free(path) {
  const owner = readFileSync(path, "utf8");
  return owner === "" || Date.now() - statSync(path).mtimeMs > LOCK_STALE || !alive(Number(owner));
}

function take(folder, ticket) {
  const newest = () => Math.max(0, ...fileNames(folder).map(Number));
  const last = newest(), mine = join(folder, String(last + 1));
  try {
    if (last && !free(join(folder, String(last)))) return undefined;
    linkSync(ticket, mine);
  } catch (error) { if (["ENOENT", "EEXIST"].includes(error.code)) return undefined; throw error; }
  if (newest() === last + 1) return mine;
  rmSync(mine, { force: true });
  return undefined;
}

export async function locked(stateDir, id, fn, io = {}) {
  const folder = join(locks(stateDir), id), ticket = `${folder}.${randomUUID()}`;
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  let mine;
  try {
    for (let waited = 0; ; waited += 100) {
      writeFileSync(ticket, String(process.pid), { mode: 0o600 });
      mine = take(folder, ticket);
      if (mine) break;
      if (waited >= LOCK_WAIT) throw new Error("This session is busy; try again");
      await (io.delay ?? delay)(100);
    }
  } finally { rmSync(ticket, { force: true }); }
  for (const name of fileNames(folder)) if (Number(name) < Number(basename(mine))) rmSync(join(folder, name), { force: true });
  try { return await fn(); }
  finally { writeFileSync(mine, ""); }
}

// For a caller that already holds the session's lock.
export function rewrite(stateDir, id, change) {
  const record = session(stateDir, id);
  return writeRecord(stateDir, { ...record, ...change(record) });
}

export const update = (stateDir, id, change, io) => locked(stateDir, id, () => rewrite(stateDir, id, change), io);
