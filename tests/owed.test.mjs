import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import test from "node:test";
import { writeActivity } from "../core/state.mjs";
import { fixture, ME } from "./fixture.mjs";

// A project with three threads whose agents are real processes, so that they can die.
function world(t) {
  const f = fixture(t), P = f.project({ conversation: { id: "p", saved: true } }), [A, B, C] = ["A", "B", "C"].map(title => f.thread(P, title, { conversation: { id: title, saved: true } }));
  const agents = new Map(), seen = [];
  f.io.follow = (_label, tell) => { seen.push(tell); return () => {}; };
  t.after(() => { for (const { agent } of agents.values()) agent.kill("SIGKILL"); });
  const open = who => {
    const agent = spawn("sleep", ["60"]), row = f.io.terminal(f.bound(who.id, agent.pid));
    agents.set(who.id, { agent, row });
    writeActivity(f.stateDir, who.id, { pid: agent.pid });
  };
  const told = (box, ...threads) => f.mail(box.id).filter(item => item.type === "thread" && threads.every(who => who.id === item.from)).map(item => [item.from, item.state, item.aside]);
  for (const who of [P, A, B, C]) open(who);
  return {
    f, P, A, B, C, told,
    again: who => f.enter(agents.get(who.id).row, `new-${who.id}`, { pid: agents.get(who.id).agent.pid, replaced: true }),
    begin: who => f.extension.started({ id: who.id }),
    end: (who, more) => f.extension.ended({ id: who.id, state: "idle", text: "bye", ...more }),
    runs: (who, ...running) => f.extension.doing({ id: who.id, activity: { running } }),
    write: (who, to, text = "hi") => f.as(who.id, "message_send", { to: to === P ? "coordinator" : to.id, text }),
    phone: to => f.client.send({ from: "Phone", to: to.id, said: "hello" }),
    user: async () => (await f.client.collect()).messages.map(message => message.text),
    async read(who) {
      const items = f.mail(who.id);
      for (const item of items) f.extension.heard({ id: who.id, item });
      await f.extension.stored({ id: who.id, ids: items.map(item => item.id) });
    },
    async die(who, ending = { state: "finished", reason: "exited" }) {
      const { agent, row } = agents.get(who.id);
      agent.kill("SIGKILL");
      await once(agent, "exit");
      Object.assign(row, ending);
      await Promise.all(seen.map(tell => tell(row)));
    },
    // Herdr starts the agent again in the terminal it had.
    async back(who) {
      const agent = spawn("sleep", ["60"]), { row } = agents.get(who.id);
      agents.set(who.id, { agent, row });
      Object.assign(row, { pid: agent.pid, status: { state: "idle" } });
      await f.enter(row, f.record(who.id).conversation.id, { pid: agent.pid });
    },
    async ask(who, to) {
      await this.write(who, to);
      this.begin(to);
      await this.read(to);
    },
  };
}

test("whoever asked is told once when a thread stops without an answer, with its last words", async t => {
  const w = world(t);
  await w.ask(w.P, w.A);
  await w.end(w.A);
  await w.end(w.A);
  assert.deepEqual(w.told(w.P), [[w.A.id, "idle", false]]);
});

test("asking for status during a job leaves the coordinator's answer for when the job finishes", async t => {
  const w = world(t);
  await w.ask(w.P, w.A);
  w.runs(w.A, { name: "build", holds: true });
  await w.end(w.A, { text: "Building" });
  await w.f.extension.typed({ id: w.A.id, text: "Status?" });
  w.begin(w.A);
  await w.end(w.A, { text: "Still building" });
  assert.deepEqual(w.f.mail(w.P.id).filter(item => !item.aside), []);

  w.runs(w.A);
  w.begin(w.A);
  await w.end(w.A, { text: "Build passed" });
  assert.deepEqual(w.f.mail(w.P.id).filter(item => !item.aside).map(item => item.text), ["Build passed"]);
});

test("after a question goes back, direct discussion stays quiet and a handoff wakes the coordinator once", async t => {
  const w = world(t);
  await w.ask(w.P, w.A);
  await w.end(w.A, { text: "Clear on open or scroll?" });
  assert.deepEqual(w.told(w.P), [[w.A.id, "idle", false]]);
  await w.read(w.P);

  await w.f.extension.typed({ id: w.A.id, text: "On open" });
  w.begin(w.A);
  await w.write(w.A, w.P, "Fixed and tested. Ready for review.");
  await w.end(w.A, { text: "Fixed" });
  await w.f.extension.typed({ id: w.A.id, text: "Thanks" });
  w.begin(w.A);
  await w.end(w.A, { text: "You're welcome" });
  assert.deepEqual(w.f.mail(w.P.id).filter(item => !item.aside).map(item => item.text), ["Fixed and tested. Ready for review."]);
});

test("an answer is the answer: nothing follows it, and it asks for none", async t => {
  const w = world(t);
  await w.ask(w.A, w.B);
  await w.write(w.B, w.A, "here");
  await w.end(w.B);
  assert.deepEqual(w.told(w.A), []);
  await w.read(w.A);
  await w.end(w.A);
  assert.deepEqual([w.told(w.B), w.told(w.P)], [[], []]);
});

test("the coordinator gets how it ends, also after a message", async t => {
  const w = world(t);
  await w.ask(w.P, w.A);
  await w.write(w.A, w.P, "40%");
  await w.end(w.A);
  assert.deepEqual(w.told(w.P), [[w.A.id, "idle", false]]);
});

test("a thread is not done while a command or someone it asked is still busy", async t => {
  const w = world(t);
  await w.ask(w.P, w.A);
  w.runs(w.A, { name: "job-1", holds: true });
  await w.end(w.A);
  assert.deepEqual(w.told(w.P), []);
  w.runs(w.A);
  await w.ask(w.A, w.B);
  await w.end(w.A);
  assert.deepEqual(w.told(w.P), []);
  await w.end(w.B);
  assert.deepEqual(w.told(w.A), [[w.B.id, "idle", false]]);
  await w.read(w.A);
  await w.end(w.A);
  assert.deepEqual(w.told(w.P), [[w.A.id, "idle", false]]);
});

test("a server that keeps running does not keep a thread from being done", async t => {
  const w = world(t);
  await w.ask(w.P, w.A);
  w.runs(w.A, { name: "job-1 (npm run dev)", holds: false });
  await w.end(w.A);
  assert.deepEqual(w.told(w.P), [[w.A.id, "idle", false]]);
});

test("of three that wait for each other in a circle, one is told", async t => {
  const w = world(t);
  await w.ask(w.A, w.B);
  await w.ask(w.B, w.C);
  await w.ask(w.C, w.A);
  for (const who of [w.A, w.B, w.C]) await w.end(who);
  assert.equal([w.A, w.B, w.C].flatMap(who => w.told(who)).length, 1);
});

test("an answer that was read is an answer given, even before its sender's turn is over", async t => {
  const w = world(t), { command } = w.f.io;
  await w.ask(w.P, w.A);
  await w.ask(w.A, w.B);
  let ended;
  w.f.io.command = async (program, args) => {
    if (!ended && w.f.mail(w.A.id).length) { ended = true; await w.read(w.A); await w.end(w.A); }
    return command(program, args);
  };
  await w.write(w.B, w.A);
  await w.end(w.B);
  assert.deepEqual(w.told(w.P), [[w.A.id, "idle", false]]);
});

test("a failure tells everyone who waits and the coordinator, whoever asked", async t => {
  const w = world(t);
  await w.ask(w.A, w.B);
  await w.end(w.B, { state: "failed", text: "usage limit" });
  assert.deepEqual([w.told(w.A), w.told(w.P)], [[[w.B.id, "failed", false]], [[w.B.id, "failed", false]]]);
  await w.end(w.P, { state: "failed", text: "login needed" });
  assert.deepEqual(await w.user(), ["failed: login needed"]);
});

test("a thread the user stopped with Esc is the user's until the user types", async t => {
  const w = world(t);
  await w.ask(w.P, w.A);
  await w.end(w.A, { state: "stopped", text: "" });
  assert.deepEqual(w.told(w.P), [[w.A.id, "stopped", true]]);
  w.begin(w.A);
  await w.end(w.A);
  assert.deepEqual(w.told(w.P, w.A).at(-1), [w.A.id, "idle", false]);
});

test("mail that comes as a thread ends belongs to its work: it is told about after that", async t => {
  const w = world(t);
  await w.ask(w.P, w.A);
  await w.write(w.B, w.A, "the answer");
  await w.end(w.A, { text: "I asked B" });
  assert.deepEqual(w.told(w.P), []);
  w.begin(w.A);
  await w.read(w.A);
  await w.end(w.A, { text: "Built" });
  assert.deepEqual(w.f.mail(w.P.id).filter(item => item.type === "thread").map(item => item.text), ["Built"]);
});

test("/reload and /new end what a thread waited for, but not what the user stopped", async t => {
  const w = world(t);
  await w.ask(w.P, w.A);
  w.runs(w.A, { name: "job-1", holds: true });
  await w.end(w.A);
  assert.deepEqual(w.told(w.P), []);
  await w.again(w.A);
  assert.deepEqual(w.told(w.P), [[w.A.id, "idle", false]]);
  await w.ask(w.P, w.B);
  await w.end(w.B, { state: "stopped", text: "" });
  await w.again(w.B);
  assert.deepEqual(w.told(w.P, w.B), [[w.B.id, "stopped", true]]);
});

test("closing or deleting a project ends the coordinator first, so its threads do not wake it", async t => {
  for (const end of ["close", "delete"]) {
    const w = world(t), { command } = w.f.io, killed = [];
    w.f.io.command = (program, args) => {
      if (args[0] === "kill") killed.push(w.f.io.rows.find(({ address }) => address === args[1]).labels["projects.session"]);
      return command(program, args);
    };
    await w.f.client[end]({ id: w.P.id });
    assert.deepEqual([killed[0], killed.length], [w.P.id, 4]);
  }
});

test("closing a thread tells who waits, and the coordinator gets a copy; who closed it knows", async t => {
  const w = world(t);
  await w.ask(w.A, w.B);
  await w.f.client.close({ id: w.B.id });
  assert.deepEqual([w.told(w.A), w.told(w.P)], [[[w.B.id, "closed", false]], [[w.B.id, "closed", true]]]);
  await w.ask(w.P, w.C);
  await w.f.as(w.P.id, "thread_stop", { id: w.C.id });
  assert.deepEqual(w.told(w.P, w.C), []);
});

test("a turn that closing cuts short is closed, not stopped by the user", async t => {
  const w = world(t), { command } = w.f.io;
  await w.ask(w.P, w.A);
  w.f.io.command = async (program, args) => {
    if (args[0] === "kill") await w.end(w.A, { state: "stopped", text: "" });
    return command(program, args);
  };
  await w.f.client.close({ id: w.A.id });
  assert.deepEqual(w.told(w.P), [[w.A.id, "closed", false]]);
});

test("a wait that runs through a closed thread is over", async t => {
  const w = world(t);
  await w.phone(w.P);
  w.begin(w.P);
  await w.read(w.P);
  await w.ask(w.P, w.A);
  await w.write(w.P, w.A, "more");
  await w.ask(w.A, w.B);
  await w.f.as(w.P.id, "thread_stop", { id: w.A.id });
  await w.end(w.P);
  assert.deepEqual(await w.user(), ["bye"]);
});

test("a message that comes while a thread is closing opens it again", async t => {
  const w = world(t), { command } = w.f.io;
  w.f.io.delay = () => new Promise(resolve => setTimeout(resolve, 5));
  let sending;
  w.f.io.command = async (program, args) => {
    if (args[0] === "kill" && !sending) { sending = w.write(w.P, w.A, "just in time"); await new Promise(resolve => setTimeout(resolve, 50)); }
    return command(program, args);
  };
  await w.f.client.close({ id: w.A.id });
  await sending;
  assert.deepEqual([w.f.runs().length, w.f.mail(w.A.id).length], [1, 1]);
});

test("a thread whose agent dies is told about by the coordinator's agent, at once", async t => {
  const w = world(t);
  w.f.extension.follow({ id: w.P.id }, assert.fail, w.f.io);
  await w.ask(w.P, w.A);
  await w.die(w.A);
  assert.deepEqual([w.told(w.P), await w.f.state(w.A.id)], [[[w.A.id, "failed", false]], "failed"]);
  w.begin(w.B);
  await w.die(w.B);
  assert.deepEqual(w.told(w.P, w.B), [[w.B.id, "failed", false]]);
  await w.die(w.C);
  assert.deepEqual([w.told(w.P, w.C), await w.f.state(w.C.id)], [[[w.C.id, "closed", true]], "closed"]);
});

test("after a restart, what was open comes back: cut off when it was at work, else as it was, in whatever order it ended", async t => {
  for (const order of ["PABC", "CBAP", "APCB"]) {
    const w = world(t), lost = { pid: undefined, status: null };
    w.begin(w.A);
    await w.end(w.B, { state: "failed", text: "a usage limit" });
    for (const who of order) await w.die(w[who], lost);
    assert.deepEqual(await Promise.all([w.P, w.A, w.B, w.C].map(who => w.f.state(who.id))), ["closed", "failed", "failed", "closed"]);
    for (const who of order) await w.back(w[who]);
    assert.deepEqual(await Promise.all([w.P, w.A, w.B, w.C].map(who => w.f.state(who.id))), ["idle", "failed", "failed", "idle"]);
    assert.deepEqual([w.told(w.P, w.A), w.told(w.P, w.C), w.f.runs()], [[[w.A.id, "failed", true]], [], []]);
    w.begin(w.A);
    await w.end(w.A);
    assert.equal(await w.f.state(w.A.id), "idle");
  }
});

test("a terminal the user closes in herdr closes its session, also at work, and a coordinator's threads with it", async t => {
  const w = world(t), closed = { state: "finished", reason: "killed" };
  w.begin(w.A);
  await w.die(w.A, closed);
  assert.equal(await w.f.state(w.A.id), "closed");
  assert.deepEqual(w.told(w.P, w.A), [[w.A.id, "closed", true]]);
  w.begin(w.B);
  await w.die(w.P, closed);
  await w.f.client.list();
  assert.deepEqual(await Promise.all([w.P, w.B, w.C].map(who => w.f.state(who.id))), ["closed", "closed", "closed"]);
});

test("a dialog in a thread tells the coordinator, once for each", async t => {
  const w = world(t), rows = w.f.io.rows;
  let tell;
  w.f.io.follow = (_label, seen) => { tell = seen; return () => {}; };
  w.f.extension.follow({ id: w.P.id }, assert.fail, w.f.io);
  for (const state of ["blocked", "blocked", "working", "blocked"]) await tell({ ...rows[1], status: { state } });
  assert.deepEqual(w.told(w.P), [[w.A.id, "blocked", false], [w.A.id, "blocked", false]]);
});

test("a project that died with its threads settles when it opens: who waits is told, nothing starts, and the endings are copies", async t => {
  const w = world(t);
  await w.ask(w.P, w.A);
  await w.ask(w.A, w.B);
  for (const who of [w.A, w.B, w.P]) await w.die(who);
  await w.f.extension.enter({ folder: w.f.folder, terminal: w.f.io.terminal({}).address, pid: ME, conversation: { id: "p", saved: true }, env: {} });
  assert.deepEqual([w.told(w.P, w.A), w.told(w.P, w.B)], [[[w.A.id, "failed", true]], [[w.B.id, "failed", true]]]);
  assert.equal(w.f.runs().length, 0);
});

// A is on the user's screen when its coordinator resolves it.
async function resolvedWhileShown(t) {
  const w = world(t), view = async who => (await w.f.client.list()).sessions.find(({ id }) => id === who.id);
  await w.f.client.shown({ from: "PC", id: w.A.id, shown: true });
  await w.ask(w.B, w.A);
  await w.ask(w.A, w.C);
  await w.end(w.A);
  assert.equal((await w.f.as(w.P.id, "thread_resolve", { id: w.A.id })).value.state, "resolved");
  return { ...w, state: async who => { const { open, resolved, state } = await view(who); return [open, resolved, state]; }, leave: () => w.f.client.shown({ from: "PC", id: w.A.id, shown: false }) };
}

test("a thread that is resolved while it is shown stays open, is over for everyone else at once, and closes when it is no longer shown", async t => {
  const w = await resolvedWhileShown(t);
  assert.deepEqual(await w.state(w.A), [true, true, "resolved"]);
  assert.deepEqual([w.told(w.B), w.told(w.P)], [[[w.A.id, "resolved", false]], []]);
  await assert.rejects(w.write(w.C, w.A), /resolved/);
  await w.end(w.C);
  assert.deepEqual([w.told(w.A), w.f.mail(w.A.id).filter(item => !item.aside)], [[[w.C.id, "idle", true]], []]);
  await w.leave();
  assert.deepEqual(await w.state(w.A), [false, true, "resolved"]);
  assert.deepEqual([w.told(w.B).length, w.told(w.P).length], [1, 0]);
});

test("what makes a resolved thread active again also keeps it open when the user leaves it", async t => {
  for (const reopen of [
    w => w.f.extension.typed({ id: w.A.id, text: "one more thing" }),
    w => w.write(w.P, w.A, "one more thing"),
    w => w.phone(w.A),
    w => w.f.client.unresolve({ id: w.A.id }),
  ]) {
    const w = await resolvedWhileShown(t);
    await Promise.all([reopen(w), w.leave()]);
    assert.deepEqual(await w.state(w.A), [true, false, "idle"]);
  }
});

test("however a resolved thread closes, its coordinator is not told again", async t => {
  for (const close of [w => w.leave(), w => w.f.client.close({ id: w.A.id }), w => w.f.as(w.P.id, "thread_stop", { id: w.A.id }), w => w.die(w.A), w => w.f.client.close({ id: w.P.id })]) {
    const w = await resolvedWhileShown(t);
    w.f.extension.follow({ id: w.P.id }, assert.fail, w.f.io);
    await close(w);
    assert.deepEqual([(await w.state(w.A))[0], w.told(w.P, w.A), w.told(w.B, w.A).length], [false, [], 1]);
  }
});

test("opening a resolved thread to read it starts nothing and leaves it resolved", async t => {
  const w = await resolvedWhileShown(t);
  await w.leave();
  await w.f.client.open({ id: w.A.id });
  await w.f.enter(w.f.io.rows.at(-1), "a");
  assert.deepEqual([w.f.mail(w.A.id).every(({ aside }) => aside), w.f.record(w.A.id).resolved], [true, true]);
});

test("a thread that two apps show closes when neither shows it", async t => {
  const w = world(t), show = (from, shown) => w.f.client.shown({ from, id: w.A.id, shown });
  await show("PC", true);
  await show("Mac", true);
  await w.f.as(w.P.id, "thread_resolve", { id: w.A.id });
  assert.equal((await show("Mac", false)).open, true);
  assert.equal((await show("PC", false)).open, false);
  await assert.rejects(show("PC"), /true or false/);
});

test("a coordinator cannot resolve a thread that has something to do", async t => {
  for (const given of [w => w.phone(w.A), w => w.f.extension.typed({ id: w.A.id, text: "one more thing" }), w => w.f.client.close({ id: w.A.id }).then(() => w.phone(w.A))]) {
    const w = world(t);
    await given(w);
    await assert.rejects(w.f.as(w.P.id, "thread_resolve", { id: w.A.id }), /still working/);
    assert.equal(w.f.record(w.A.id).resolved, false);
  }
});

test("who was told that a session closed is not told again when it opens", async t => {
  const w = world(t);
  await w.write(w.B, w.A);
  await w.f.client.close({ id: w.A.id });
  await w.f.client.open({ id: w.A.id });
  await w.f.enter(w.f.io.rows.at(-1), "a");
  assert.deepEqual(w.f.mail(w.A.id).map(({ aside }) => aside), [true]);
  await w.read(w.A);
  await w.end(w.A);
  assert.deepEqual(w.told(w.B), [[w.A.id, "closed", false]]);
});

test("an ending has the last words, also when the session is closed", async t => {
  const w = world(t);
  await w.ask(w.P, w.A);
  w.f.extension.doing({ id: w.A.id, activity: { last: "Found the bug" } });
  await w.f.client.close({ id: w.A.id });
  assert.deepEqual(w.f.mail(w.P.id).map(({ state, text }) => [state, text]), [["closed", "Found the bug"]]);
});

test("the first message after a reboot gets its answer, not the end of what died before", async t => {
  const w = world(t);
  await w.die(w.P);
  await w.phone(w.P);
  await w.f.enter(w.f.io.rows.at(-1), "p");
  assert.deepEqual((await w.f.client.collect()).messages, []);
  assert.deepEqual(w.f.mail(w.P.id).map(({ aside }) => aside), [false]);
});

test("a client that collects is told of a session that died", async t => {
  const w = world(t);
  await w.phone(w.P);
  await w.read(w.P);
  await w.die(w.P);
  assert.match((await w.f.client.collect()).messages[0].text, /^failed/);
});

test("the coordinator reads along that the user resolved or deleted a thread that was closed", async t => {
  const w = world(t);
  for (const who of [w.A, w.B]) await w.f.client.close({ id: who.id });
  await w.read(w.P);
  await w.f.client.resolve({ id: w.A.id });
  await w.f.client.delete({ id: w.B.id });
  assert.deepEqual(w.told(w.P), [[w.A.id, "resolved", true], [w.B.id, "deleted", true]]);
});

test("the threads of a project that is resolved are closed", async t => {
  const w = world(t);
  await w.f.client.resolve({ id: w.P.id });
  assert.deepEqual(w.told(w.P).map(([, state]) => state), ["closed", "closed", "closed"]);
});

test("a thread that could not be closed goes on as before", async t => {
  const w = world(t), { command } = w.f.io;
  await w.ask(w.P, w.A);
  w.f.io.command = (program, args) => args[0] === "kill" ? { state: "live" } : command(program, args);
  await assert.rejects(w.f.client.close({ id: w.A.id }), /could not stop/);
  w.f.io.command = command;
  await w.end(w.A);
  assert.deepEqual(w.told(w.P), [[w.A.id, "idle", false]]);
});
