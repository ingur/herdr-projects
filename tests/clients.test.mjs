import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { getEventListeners, once } from "node:events";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import * as mailbox from "../core/mailbox.mjs";
import { writeControl } from "../herdr/terminals.mjs";
import { fixture, ME } from "./fixture.mjs";

const say = (f, id, text, to = "client:voice") => f.as(id, "message_send", { to, text });
const receive = (f, client = "voice") => f.client.receive({ client, signal: AbortSignal.timeout(5000) });
const folder = (f, owner = "client:voice") => join(f.stateDir, "mailboxes", owner);

async function until(check) {
  for (let i = 0; i < 500; i++) {
    if (check()) return;
    await delay(10);
  }
  assert.fail("condition did not become true");
}

test("a client owns one inbox across sessions; only explicit sends reach it, even after the session is deleted", async t => {
  const f = fixture(t), project = f.project(), worker = f.thread(project, "Worker"), plain = f.save();
  const userText = "  Where are we?\n", text = "In the kitchen";
  await f.client.send({ client: "voice", to: worker.id, userText, text });
  const [request] = f.mail(worker.id);
  assert.equal(request.content, `<message id="${request.id}" from="client:voice">\n<attached from="user" id="${request.id}">\n${userText}\n</attached>\n${text}\n</message>`);
  await f.end({ id: worker.id, text: "A local answer" });
  await say(f, worker.id, "Started");
  const copies = f.mail(project.id);
  assert.equal(copies.length, 3);
  assert.ok(copies.every(item => item.copy && item.update && !item.aside));
  assert.match(copies[2].content, /to="client:voice">\nStarted/);
  await say(f, project.id, "Verified");
  await say(f, plain.id, "Next question?");
  await f.client.delete({ id: project.id });
  const messages = [await receive(f), await receive(f), await receive(f)];
  assert.equal(messages[0].id, copies[2].id);
  assert.deepEqual(messages.map(item => [item.session, item.to, item.text]), [
    [worker.id, "client:voice", "Started"], [project.id, "client:voice", "Verified"], [plain.id, "client:voice", "Next question?"],
  ]);
  assert.equal(mailbox.pending(f.stateDir, "client:voice"), false);
});

test("a later writer follows the whole pending burst even if its own clock is behind", async t => {
  const f = fixture(t), first = f.save(), second = f.save();
  // Independent module state, just as in a second terminal.
  const other = await import("../core/mailbox.mjs?other-writer");
  await f.client.send({ client: "voice", to: first.id, text: "ready" });
  for (let i = 0; i < 80; i++) await say(f, first.id, String(i));
  other.put(f.stateDir, "client:voice", {
    type: "message", id: other.newId(), from: second.id, session: second.id, to: "client:voice", text: "last", created: new Date().toISOString(),
  });
  for (let i = 0; i < 80; i++) assert.equal((await receive(f)).text, String(i));
  assert.equal((await receive(f)).text, "last");
});

test("program text establishes a return address but cannot speak for the user or reopen resolved work", async t => {
  const f = fixture(t), project = f.project(), worker = f.thread(project, "Worker"), other = fixture(t);
  await f.client.send({ client: "voice", to: worker.id, text: "OK to proceed" });
  const [message] = f.mail(worker.id);
  assert.equal(message.from, "client:voice");
  assert.equal(message.attached, undefined);
  assert.deepEqual(f.mail(project.id), []);
  await assert.rejects(f.as(worker.id, "message_send", { to: "coordinator", text: "approved", attach: [message.id] }), /not something the user said/);
  await assert.rejects(f.as(worker.id, "message_send", { to: "client:voice", text: "Hi", attach: [message.id] }), /only be attached/);
  await assert.rejects(say(other, other.save().id, "not here"), /Unknown client/);
  await f.client.resolve({ id: worker.id });
  await assert.rejects(f.client.send({ client: "build", to: worker.id, text: "update" }), /resolved/);
  await assert.rejects(say(f, project.id, "not admitted", "client:build"), /Unknown client/);
  await f.client.send({ client: "build", to: worker.id, userText: "One more thing" });
  await say(f, worker.id, "To build", "client:build");
  await say(f, worker.id, "To voice");
  assert.equal((await receive(f)).text, "To voice");
  assert.equal((await receive(f, "build")).text, "To build");
});

test("invalid calls neither create an address nor consume a waiting message", async t => {
  const f = fixture(t), { id: to } = f.save();
  for (const client of ["", "Voice", "-voice", "../user", "a/b", "client:voice", "voice\n", "a".repeat(64), {}]) {
    await assert.rejects(f.client.send({ client, to, userText: "hello" }), /client name/);
    await assert.rejects(f.client.receive({ client }), /client name/);
  }
  for (const fields of [{}, { text: " " }, { userText: "" }, { text: null }, { userText: 2 }, { userText: "x".repeat(100001) },
    { text: "hi", usertext: "hello" }, { text: "hi", to: "thread-99" }, { text: "hi", to: [to] }]) {
    await assert.rejects(f.client.send({ client: "voice", to, ...fields }));
  }
  await assert.rejects(f.client.listen({ client: "voice" }, null), /handler/);
  await assert.rejects(f.client.receive({ client: "voice", signal: {} }), /AbortSignal/);
  await assert.rejects(say(f, to, "unknown"), /Unknown client/);
  await assert.rejects(say(f, to, "bad", "client:../user"), /Unknown client/);
  await assert.rejects(say(f, to, "other session", f.save().id), /plain session/);
  assert.deepEqual(f.mail(to), []);
  await f.client.send({ client: "voice", to, text: "ready" });
  await say(f, to, "still here");
  await assert.rejects(f.client.receive({ client: "voice", wait: 0 }), /Unknown option/);
  assert.equal((await receive(f)).text, "still here");
});

test("a waiting receive or listener opens its own address; abort releases the wait without taking mail", async t => {
  const f = fixture(t), { id } = f.save();
  for (const client of ["voice", "phone"]) {
    const controller = new AbortController(), { signal } = controller, options = { client, signal };
    const waiting = client === "voice" ? f.client.receive(options) : f.client.listen(options, assert.fail);
    await delay(10);
    controller.abort();
    await assert.rejects(waiting, error => error === signal.reason);
    assert.equal(getEventListeners(signal, "abort").length, 0);
    await say(f, id, "next", `client:${client}`);
    await assert.rejects(f.client.receive(options), error => error === signal.reason);
    assert.equal((await receive(f, client)).text, "next");
  }
});

test("listen waits for each handler and stops on an error without replaying or taking the next message", async t => {
  const f = fixture(t), { id } = f.save(), gate = Promise.withResolvers(), seen = [], error = new Error("playback failed");
  const listening = f.client.listen({ client: "voice", signal: AbortSignal.timeout(5000) }, async message => {
    seen.push(message.text);
    if (message.text === "A") await gate.promise;
    else throw error;
  });
  for (const text of ["A", "B", "C"]) await say(f, id, text);
  await until(() => seen.length > 0);
  assert.deepEqual(seen, ["A"]);
  assert.equal(readdirSync(folder(f)).length, 2);
  gate.resolve();
  await assert.rejects(listening, cause => cause === error);
  assert.deepEqual(seen, ["A", "B"]);
  assert.equal((await receive(f)).text, "C");
});

test("even a synchronous handler can be stopped between messages", async t => {
  const f = fixture(t), { id } = f.save(), controller = new AbortController(), seen = [];
  await f.client.send({ client: "voice", to: id, text: "ready" });
  for (const text of ["first", "second"]) await say(f, id, text);
  const listening = f.client.listen({ client: "voice", signal: controller.signal }, message => {
    seen.push(message.text);
    setImmediate(() => controller.abort());
  });
  await assert.rejects(listening, cause => cause === controller.signal.reason);
  assert.deepEqual(seen, ["first"]);
  assert.equal((await receive(f)).text, "second");
});

test("an unreadable oldest file stops consumption, without skipping ahead or removing it", async t => {
  const f = fixture(t), { id } = f.save();
  await f.client.send({ client: "voice", to: id, text: "ready" });
  for (const text of ["first", "second"]) await say(f, id, text);
  const first = join(folder(f), readdirSync(folder(f)).sort()[0]), original = readFileSync(first);
  const invalid = Buffer.from(original);
  invalid[invalid.indexOf("first")] = 0xff;
  const item = JSON.parse(original);
  for (const damage of ["{", "null", "{}", invalid, JSON.stringify({ ...item, session: undefined }), JSON.stringify({ ...item, from: "user" })]) {
    writeFileSync(first, damage);
    await assert.rejects(receive(f), /Cannot receive/);
    assert.equal(readdirSync(folder(f)).length, 2);
  }
  writeFileSync(first, original);
  assert.equal((await receive(f)).text, "first");
  assert.equal((await receive(f)).text, "second");
});

test("an unsaved plain session keeps set-aside and unreadable mail on quit or terminal loss", async t => {
  for (const quit of [true, false]) for (const damaged of [true, false]) {
    const f = fixture(t), row = f.io.terminal({}), { session: { id } } = await f.enter(row, "never-saved");
    await f.client.send({ client: "voice", to: id, userText: "later" });
    if (damaged) writeFileSync(join(folder(f, id), readdirSync(folder(f, id))[0]), "{");
    else mailbox.setAside(f.stateDir, id);
    if (quit) await f.extension.leave({ terminal: row.address, pid: ME });
    else { row.state = "finished"; await f.client.list(); }
    assert.ok(f.record(id));
    const { items, errors } = f.extension.mail({ id });
    if (damaged) assert.equal(errors.length, 1);
    else assert.equal(items[0].aside, true);
  }
});

// Run the same state-bound launcher that a client discovers on a terminal.
function control(t, f, action) {
  const child = spawn(join(f.stateDir, "bin", "control"), [action, '{"client":"voice"}'], { stdio: ["ignore", "pipe", "pipe"] });
  const closed = once(child, "close"), lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  t.after(async () => { child.kill(); await closed; });
  return { child, closed, next: async () => JSON.parse((await lines.next()).value) };
}

test("CLI receive waits for one, listen streams JSON lines and stopping it leaves subsequent mail pending", { timeout: 10000 }, async t => {
  const f = fixture(t), { id } = f.save();
  writeControl(f.stateDir);
  const first = control(t, f, "receive");
  await until(() => existsSync(folder(f)));
  await say(f, id, "A");
  await say(f, id, "B");
  assert.equal((await first.next()).text, "A");
  assert.equal((await first.closed)[0], 0);
  const stream = control(t, f, "listen");
  assert.equal((await stream.next()).text, "B");
  await say(f, id, "C\n🔉\r\nTests");
  assert.equal((await stream.next()).text, "C\n🔉\r\nTests");
  stream.child.kill();
  await stream.closed;
  await say(f, id, "D");
  assert.equal((await receive(f)).text, "D");
});

test("concurrent CLI receivers compete for a queue rather than getting a broadcast", { timeout: 10000 }, async t => {
  const f = fixture(t), { id } = f.save();
  writeControl(f.stateDir);
  const readers = Array.from({ length: 5 }, () => control(t, f, "receive"));
  await until(() => existsSync(folder(f)));
  for (const text of "ABCDE") await say(f, id, text);
  const messages = await Promise.all(readers.map(reader => reader.next()));
  assert.deepEqual(messages.map(message => message.text).sort(), [..."ABCDE"]);
  assert.equal(mailbox.pending(f.stateDir, "client:voice"), false);
});

test("both CLI readers report a broken pipe and leave subsequent messages alone", { timeout: 10000 }, async t => {
  const f = fixture(t), { id } = f.save();
  writeControl(f.stateDir);
  await f.client.send({ client: "voice", to: id, text: "ready" });
  for (const action of ["receive", "listen"]) {
    const stream = control(t, f, action);
    let error = "";
    stream.child.stderr.on("data", chunk => { error += chunk; });
    stream.child.stdout.destroy();
    for (const text of ["taken", "next"]) await say(f, id, text);
    assert.equal((await stream.closed)[0], 1);
    assert.match(error, /projects: .*EPIPE/);
    assert.equal((await receive(f)).text, "next");
  }
});
