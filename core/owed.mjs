import * as mailbox from "./mailbox.mjs";
import * as messages from "./messages.mjs";
import { readActivity, readRecord, readRecords, writeActivity } from "./state.mjs";
import { endings } from "./texts.mjs";
import { alive } from "../herdr/terminals.mjs";

const asks = item => !item.aside && !item.answer && item.type !== "thread";

// Who waits for an answer to this item, if anyone.
function asker(record, item) {
  if (!asks(item)) return undefined;
  if (!item.session) return item.attached && "user";
  return record.kind === "thread" ? item.session : undefined;
}

function askers(stateDir, record) {
  const unread = mailbox.read(stateDir, record.id).items.map(item => asker(record, item)).filter(Boolean);
  return new Set([...readActivity(stateDir, record.id).owes, ...unread]);
}

export const owes = (stateDir, id, to) => readActivity(stateDir, id).owes.includes(to);

export function heard(stateDir, record, item) {
  const to = asker(record, item);
  if (asks(item)) writeActivity(stateDir, record.id, { user: !item.session });
  if (to && !owes(stateDir, record.id, to)) writeActivity(stateDir, record.id, { owes: [...readActivity(stateDir, record.id).owes, to] });
}

export function answered(stateDir, id, to) {
  if (owes(stateDir, id, to)) writeActivity(stateDir, id, { owes: readActivity(stateDir, id).owes.filter(other => other !== to) });
}

const unsettled = activity => Boolean(activity.starting || activity.pid && !alive(activity.pid));
export const holding = activity => activity.running.some(each => each.holds);

const goesOn = (stateDir, record, activity) => holding(activity) || mailbox.unread(stateDir, record.id) > 0;

// A session the user stopped counts as busy: the user decides how it goes on.
function busy(stateDir, record, activity) {
  if (unsettled(activity)) return true;
  return alive(activity.pid) && (activity.turn || activity.stopped || goesOn(stateDir, record, activity));
}

// Whether something the session waits for can still come, directly or through another session.
function waits(stateDir, record) {
  if (goesOn(stateDir, record, readActivity(stateDir, record.id))) return true;
  const { records } = readRecords(stateDir), seen = new Set([record.id]), todo = [record.id];
  while (todo.length) {
    const waiting = todo.pop();
    for (const other of records) {
      if (seen.has(other.id) || !askers(stateDir, other).has(waiting)) continue;
      const activity = readActivity(stateDir, other.id);
      if (busy(stateDir, other, activity)) return true;
      seen.add(other.id);
      if (alive(activity.pid)) todo.push(other.id);
    }
  }
  return false;
}

export function tell(stateDir, record, to, state, text, aside) {
  if (to === "user") {
    messages.save(stateDir, record, undefined, { text: state === "idle" ? text : `${state}: ${text}`.trim() });
    return;
  }
  mailbox.put(stateDir, to, {
    type: "thread", id: mailbox.newId(), from: record.id, fromTitle: record.title, state, text, created: new Date().toISOString(),
  }, aside ?? readRecord(stateDir, to)?.resolved);
}

const above = record => record.kind === "thread" ? record.project : "user";

// Its last words go to whoever waits for it, once nothing it waits for can still come.
export function answer(stateDir, record, { state, text }) {
  const failed = state === "failed";
  if (!failed && waits(stateDir, record)) return;
  for (const to of new Set([...readActivity(stateDir, record.id).owes, ...(failed ? [above(record)] : [])])) tell(stateDir, record, to, state, text);
  writeActivity(stateDir, record.id, { owes: [] });
}

// What it says is for the user, except in a thread that another session spoke to last. A phone gets all that the chat shows.
// Its activity is written before the others are read, so of two sessions that end at once, one sees the other.
export function ended(stateDir, record, { state, text }) {
  const failed = state === "failed", stopped = state === "stopped", { user, owes } = readActivity(stateDir, record.id);
  writeActivity(stateDir, record.id, { turn: false, typed: undefined, stopped, error: failed ? text : undefined, since: Date.now() });
  if (stopped) {
    if (record.kind === "thread") tell(stateDir, record, record.project, state, endings.stopped, true);
    return;
  }
  if (!failed && owes.includes("user")) {
    if (waits(stateDir, record)) tell(stateDir, record, "user", state, text);
  } else if (!failed && (user || record.kind !== "thread")) messages.said(stateDir, record, text);
  answer(stateDir, record, { state, text });
}

// Whoever waits for the session gets no answer anymore, and its last words instead. `except` did this, and knows.
export function over(stateDir, record, { state, text = readActivity(stateDir, record.id).last ?? "", except, quiet }) {
  const to = askers(stateDir, record);
  if (state === "failed") to.add(above(record));
  for (const each of to) if (each !== except) tell(stateDir, record, each, state, text);
  if (record.kind === "thread" && !quiet && !to.has(record.project) && record.project !== except) tell(stateDir, record, record.project, state, text, true);
  mailbox.setAside(stateDir, record.id, item => asker(record, item));
  writeActivity(stateDir, record.id, { owes: [] });
}

export function gone(stateDir, record, how) {
  over(stateDir, record, how);
  writeActivity(stateDir, record.id, {
    pid: undefined, starting: undefined, turn: false, stopped: undefined, running: [], since: Date.now(), error: how.state === "failed" ? how.text : undefined,
  });
}
