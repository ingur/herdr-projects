import assert from "node:assert/strict";
import test from "node:test";
import { instructions, tools } from "../core/texts.mjs";
import * as agent from "../core/agent.mjs";
import { fixture } from "./fixture.mjs";

const names = kind => agent.tools.filter(tool => tool.kinds.includes(kind)).map(tool => tool.name);

test("a session has the tools of its kind, each with a text for every parameter", () => {
  assert.deepEqual(names("plain"), ["message_send", "title_set"]);
  assert.deepEqual(names("thread"), ["thread_list", "thread_read", "message_send", "message_read", "title_set"]);
  assert.deepEqual(names("coordinator"), Object.keys(tools));
  for (const { name, description, parameters } of agent.tools) {
    assert.ok(description, name);
    for (const [key, { description }] of Object.entries(parameters.properties)) assert.ok(description, `${name} ${key}`);
  }
});

test("core refuses a tool that is not of the session's kind, whoever asks", async t => {
  const f = fixture(t), plain = f.save(), worker = f.thread(f.project(), "Worker");
  await assert.rejects(f.as(plain.id, "thread_list", {}), /thread_list is not a tool of a plain session/);
  await assert.rejects(f.as(worker.id, "thread_resolve", { id: worker.id }), /is not a tool of a thread session/);
  await assert.rejects(f.as(worker.id, "no_reply", {}), /is not a tool of a thread session/);
  await assert.rejects(f.as("thread-99", "message_send", { to: "user", text: "hi" }), /No session thread-99/);
});

test("an agent sets its own title, and never one the user chose", async t => {
  const f = fixture(t), coordinator = f.project(), worker = f.thread(coordinator, "Worker", { titleSource: "placeholder" });
  assert.equal((await f.as(worker.id, "title_set", { title: "Parser" })).value.title, "Parser");
  assert.deepEqual([f.record(worker.id).title, f.record(worker.id).titleSource], ["Parser", "agent"]);
  await assert.rejects(f.as(coordinator.id, "title_set", { title: "Theirs" }), /user chose/);
});

test("thread_list shows the threads of the asker's project, what they do, and counts the resolved ones", async t => {
  const f = fixture(t), coordinator = f.project(), worker = f.thread(coordinator, "Worker"), peer = f.thread(coordinator, "Peer", { rank: 2 });
  f.thread(coordinator, "Done", { resolved: true });
  f.thread(f.project({ title: "Other" }), "Stranger");
  f.open(worker);
  f.extension.started({ id: worker.id });
  f.extension.doing({ id: worker.id, activity: { context: 41, last: "bash npm test", running: [{ name: "job-1 (npm test)", holds: true }] } });

  const { text, value } = await f.as(worker.id, "thread_list", {});
  assert.deepEqual(value.threads.map(({ id, state, context, running }) => [id, state, context, running]), [[worker.id, "working", 41, 1], [peer.id, "closed", undefined, undefined]]);
  assert.deepEqual(value.ended, { resolved: 1 });
  assert.match(text, /^<thread id="thread-1" title="Worker" state="working" state_seconds="0" context="41" running="1" last="bash npm test"\/>\n<thread id="thread-2"[^\n]+\nAlso 1 resolved\.$/);
  assert.deepEqual((await f.as(worker.id, "thread_list", { state: "resolved" })).value.threads.map(each => each.title), ["Done"]);
  assert.equal((await f.as(worker.id, "thread_list", { state: "failed" })).text, "No failed threads.");
});

test("thread_read gives the newest part of a thread's conversation and where all of it is", async t => {
  const f = fixture(t), coordinator = f.project(), worker = f.thread(coordinator, "Worker", { conversation: { id: "talk" } });
  const { text, value } = await f.as(coordinator.id, "thread_read", { id: worker.id });
  assert.match(text, /^<thread id="thread-1" title="Worker" state="closed" state_seconds="0" file="\/talks\/talk">\nwhat was said in talk\n<\/thread>$/);
  assert.deepEqual([value.text, value.file], ["what was said in talk", "/talks/talk"]);
  await assert.rejects(f.as(coordinator.id, "thread_read", { id: "coordinator" }), /not a thread/);
});

test("the instructions follow the session's kind, and only plain chats retitle themselves on a change of subject", () => {
  const told = (kind, titleSource = "user") => instructions({ id: "thread-3", kind, title: "Parser", titleSource }, { title: "Compiler" });
  for (const kind of ["plain", "coordinator", "thread"]) {
    assert.match(told(kind), /The user's own words are/);
    assert.match(told(kind, "placeholder"), /title_set/);
    assert.doesNotMatch(told(kind), /title_set/);
  }
  assert.match(told("plain", "agent"), /title_set/);
  assert.match(told("thread"), /message_send.*answer or blocker/);
  assert.match(told("coordinator"), /no_reply/);
  assert.doesNotMatch(told("thread", "agent"), /title_set/);
  assert.doesNotMatch(told("plain"), /thread|coordinator|`attach`/);
  assert.match(told("coordinator"), /coordinator of the project "Parser"/);
  assert.match(told("thread"), /You are "Parser", a thread in the project "Compiler"\. Your id is thread-3\./);
  for (const kind of ["coordinator", "thread"]) assert.match(told(kind), /thread titles.*ids in tool calls/);
});
