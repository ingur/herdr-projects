import { exec, machines, notify, run, setShared, shared } from "herdr";

const CONTROL = 'exec "${PROJECTS_STATE_DIR:-${XDG_STATE_HOME:-$HOME/.local/state}/herdr-projects}/bin/control" "$@"';
const SESSIONS = "projects.sessions";

// What is on another machine is `machine/id` here, as herdr has it, and `id` over there. This computer is null.
export const machineOf = id => id?.includes("/") ? id.slice(0, id.indexOf("/")) : null;
export const localId = id => id.slice(id.indexOf("/") + 1);
export const idOn = (machine, id) => machine && id ? `${machine}/${id}` : id;
const IDS = ["id", "project", "space", "terminal"];
const from = (machine, session) => ({ ...session, ...Object.fromEntries(IDS.map(key => [key, idOn(machine, session[key])])) });

// The sessions of each machine that has Projects, this one first.
const lists = () => shared(SESSIONS) ?? {};
export const ready = () => machines().filter(({ layout }) => layout === "ready").map(({ name }) => name);
export const known = () => machines().map(({ name }) => name).filter(name => lists()[name ?? ""]);
export const sessions = () => known().flatMap(name => lists()[name ?? ""]);
export const session = id => sessions().find(session => session.id === id);
export const projects = () => sessions().filter(({ kind, resolved }) => kind === "coordinator" && !resolved);
export const threadsOf = project => sessions().filter(session => session.kind === "thread" && session.project === project);
export const isActive = ({ open, state }) => open || ["working", "failed"].includes(state);
export const sessionWord = ({ kind }) => kind === "coordinator" ? "project" : "thread";

function share(machine, next) {
  const key = machine ?? "";
  if (JSON.stringify(next) !== JSON.stringify(lists()[key])) setShared(SESSIONS, { ...lists(), [key]: next });
}

const call = (machine, action, options, timeout = 150_000) => exec("sh", ["-c", CONTROL, "control", action, JSON.stringify(options)], { timeout, on: machine });

function answer({ code, stdout, stderr }) {
  if (code !== 0) throw new Error(stderr.trim().replace(/^projects: /, ""));
  return JSON.parse(stdout);
}

export async function control(action, { id, ...options }, machine = machineOf(id)) {
  return from(machine, answer(await call(machine, action, { ...options, id: id && localId(id) })));
}

// An older list never replaces a newer one.
const asked = {}, answered = {};
async function refreshOne(machine) {
  const mine = asked[machine] = (asked[machine] ?? 0) + 1, result = await call(machine, "list", {}, 20_000);
  // Projects is not on that machine.
  if (machine && result.code === 127) return share(machine);
  const next = answer(result).sessions.map(session => from(machine, session));
  if (mine < answered[machine]) return;
  answered[machine] = mine;
  share(machine, next);
}

// A machine that is away keeps the list it had.
export async function refresh() {
  const failed = (await Promise.allSettled(ready().map(refreshOne))).find(({ status }) => status === "rejected");
  if (failed) throw failed.reason;
}

export const report = error => notify({ title: error.message, level: "error" });

// `expected` shows on the session until core says how it went.
export async function ask(action, options, expected) {
  const machine = machineOf(options.id);
  if (expected) share(machine, lists()[machine ?? ""].map(session => session.id === options.id ? { ...session, ...expected } : session));
  try { return await control(action, options); }
  catch (error) { report(error); }
  finally { await refresh().catch(report); }
}

// herdr ends the calls of a menu or dialog that closes, so keep.js makes them.
const queued = [];
export function later(call) {
  queued.push(call);
  run("projects.flush");
}
export const flush = () => Promise.all(queued.splice(0).map(call => call()));
