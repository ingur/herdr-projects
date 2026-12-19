import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { DEAD, fixture, ME, OTHER } from "./fixture.mjs";

test("every agent in a terminal is a session: a new conversation becomes a plain session", async t => {
  const f = fixture(t), terminal = f.io.terminal({});
  const { session } = await f.enter(terminal, "talk");
  assert.deepEqual([session.kind, session.title, session.titleSource, session.project], ["plain", "New session", "placeholder", undefined]);
  assert.deepEqual([f.record(session.id).folder, f.record(session.id).conversation], [f.folder, { id: "talk" }]);
  assert.equal(await f.state(session.id), "idle");
  assert.deepEqual(f.extension.current({ id: session.id }), { session });
});

test("the command a session's terminal advertises reaches core with that session's state folder", async t => {
  const f = fixture(t), terminal = f.io.terminal({}), { session } = await f.enter(terminal, "said-in");
  const { version, command: [program, ...args] } = JSON.parse(terminal.labels["projects.control"]);
  assert.equal(version, 5);
  const { stdout } = await promisify(execFile)(program, [...args, "seen", JSON.stringify({ id: session.id })], { env: { ...process.env, PROJECTS_STATE_DIR: "/elsewhere" } });
  assert.deepEqual(JSON.parse(stdout), {});
});

test("a clean restart advertises the current control version and lists the saved session once", async t => {
  const f = fixture(t), project = f.project({ conversation: { id: "saved", saved: true } });
  const terminal = f.io.terminal(f.waiting(project.id));
  const descriptor = JSON.parse(terminal.labels["projects.control"]);
  terminal.labels["projects.control"] = JSON.stringify({ ...descriptor, version: 4 });
  const { session } = await f.enter(terminal, "saved");
  assert.equal(session.id, project.id);
  assert.equal(JSON.parse(terminal.labels["projects.control"]).version, 5);
  assert.deepEqual((await f.client.list()).sessions.map(view => [view.id, view.open]), [[project.id, true]]);
});

test("a session core started is entered by the first agent in its terminal, and by no other process after it", async t => {
  const f = fixture(t), coordinator = f.project(), worker = f.thread(coordinator, "Worker");
  const terminal = f.io.terminal(f.started(worker.id));
  assert.equal(await f.state(worker.id), "working");

  const { session } = await f.enter(terminal, "first", { pid: OTHER });
  assert.deepEqual([session.id, session.kind, await f.state(worker.id)], [worker.id, "thread", "idle"]);
  assert.equal(f.record(worker.id).conversation.id, "first");

  await assert.rejects(f.enter(terminal, "nested"), /t1 already runs the session Worker/);
  assert.equal(f.record(worker.id).conversation.id, "first");
});

test("a replaced conversation keeps the session; another conversation is another session", async t => {
  const f = fixture(t), project = f.project({ conversation: { id: "one" } }), other = f.save({ title: "Other", conversation: { id: "elsewhere", saved: true } });
  const terminal = f.io.terminal({});

  assert.equal((await f.enter(terminal, "one")).session.id, project.id);
  assert.equal((await f.enter(terminal, "two", { replaced: true })).session.id, project.id);
  assert.equal(f.record(project.id).conversation.id, "two");

  assert.equal((await f.enter(terminal, "elsewhere", { conversation: other.conversation })).session.id, other.id);
  assert.deepEqual([await f.state(project.id), await f.state(other.id)], ["closed", "idle"]);

  const fresh = (await f.enter(terminal, "unknown")).session;
  assert.deepEqual([fresh.kind, await f.state(other.id), terminal.labels["projects.session"]], ["plain", "closed", fresh.id]);

  assert.equal((await f.enter(terminal, "two")).session.id, project.id);
  assert.equal(f.record(fresh.id), undefined, "a plain session nothing was said in goes when its terminal runs another session");
});

test("a session is open in one terminal", async t => {
  const f = fixture(t), project = f.project({ conversation: { id: "one" } });
  await f.enter(f.io.terminal({}), "one");
  const second = f.io.terminal({});
  await assert.rejects(f.enter(second, "one"), /already open in terminal t1/);
  assert.deepEqual(second.labels, {});
  assert.equal(await f.state(project.id), "idle");
  const other = f.project({ conversation: { id: "two" } });
  await f.enter(second, "two");
  await assert.rejects(f.enter(second, "one"), /already open in terminal t1/);
  assert.equal(await f.state(other.id), "idle", "what ran there stays open");
});

test("/projects new makes a plain session a coordinator, once, and a thread never", async t => {
  const f = fixture(t), plain = f.save({ title: "New session", titleSource: "placeholder" }), named = f.save({ title: "Parser" });
  const worker = f.thread(f.project(), "Worker");

  const untitled = (await f.extension.project({ id: plain.id })).session;
  assert.deepEqual([untitled.kind, untitled.project, untitled.title, untitled.titleSource], ["coordinator", plain.id, "New project", "placeholder"]);
  assert.equal((await f.extension.project({ id: named.id })).session.title, "Parser");
  await assert.rejects(f.extension.project({ id: plain.id, title: "Again" }), /already a project/);
  await assert.rejects(f.extension.project({ id: worker.id }), /thread cannot become a project/);

  const mine = f.save();
  assert.deepEqual((({ title, titleSource }) => [title, titleSource])((await f.extension.project({ id: mine.id, title: "Mine" })).session), ["Mine", "user"]);
});

test("a client makes a project in a folder; it opens in a space of its own", async t => {
  const f = fixture(t), made = await f.client.createProject({ title: "Recipe site", folder: f.folder });
  assert.deepEqual([made.kind, made.project, made.title, made.space, f.io.rows[0].labels["herdr.space"]], ["coordinator", made.id, "Recipe site", `space-${made.id}`, `space-${made.id}`]);
  await assert.rejects(f.client.createProject({ title: "Nowhere", folder: "/nowhere" }), /Folder not found/);
  const home = process.env.HOME;
  t.after(() => { process.env.HOME = home; });
  process.env.HOME = f.folder;
  assert.equal((await f.client.createProject({ title: "Home", folder: "~" })).folder, f.folder);
  for (const folder of ["tests", "~other"]) await assert.rejects(f.client.createProject({ title: "Nowhere", folder }), /Folder not found/);
});

test("a thread of a closed project opens where the project was", async t => {
  const f = fixture(t), project = await f.client.createProject({ title: "Recipe site", folder: f.folder });
  await f.client.close({ id: project.id });
  assert.equal((await f.client.createThread({ id: project.id })).space, project.space);
});

test("a name the user gives inside the agent is the title, under the one rule for titles", async t => {
  const f = fixture(t), plain = f.save({ title: "New session", titleSource: "placeholder" });
  await assert.rejects(f.extension.named({ id: plain.id, title: "x".repeat(81) }), /1 to 80/);
  await assert.rejects(f.extension.named({ id: plain.id, title: "User" }), /used as a title/);
  await assert.rejects(f.extension.named({ id: plain.id, title: "Thread-3" }), /used as a title/);
  for (const title of ["ｕser", "client:voice", "Client:0_A-b", "ｃｌｉｅｎｔ:voice"]) await assert.rejects(f.extension.named({ id: plain.id, title }), /used as a title/);
  for (const hidden of ["user\u200b", "u\u00adser", "\u200b", "\u202eresu"]) await assert.rejects(f.extension.named({ id: plain.id, title: hidden }), /1 to 80 characters/);
  const { session } = await f.extension.named({ id: plain.id, title: "Parser" });
  assert.deepEqual([session.title, session.titleSource], ["Parser", "user"]);
});

test("a terminal waits for the session its agent left, whoever started it", async t => {
  const f = fixture(t), launched = f.project({ conversation: { id: "a", saved: true } }), own = f.save({ title: "Own", conversation: { id: "b", saved: true } });
  const cores = f.io.terminal({ ...f.started(launched.id), "projects.bound": "1" }), users = f.io.terminal(f.bound(own.id));

  await f.extension.leave({ terminal: users.address, pid: OTHER });
  assert.equal(await f.state(own.id), "idle");

  await f.extension.leave({ terminal: cores.address, pid: ME });
  await f.extension.leave({ terminal: users.address, pid: ME });
  assert.deepEqual(cores.labels, f.left(launched.id));
  assert.deepEqual(users.labels, f.waiting(own.id));
  assert.deepEqual([await f.state(launched.id), await f.state(own.id)], ["closed", "closed"]);
});

test("a plain session with no conversation to come back to and no mail does not outlive its agent", async t => {
  const f = fixture(t), empty = f.io.terminal({}), asked = f.io.terminal({});
  const gone = (await f.enter(empty, "never-saved")).session, kept = (await f.enter(asked, "also-never-saved")).session;
  await f.client.send({ client: "build", to: kept.id, text: "for later" });

  await f.extension.leave({ terminal: empty.address, pid: ME });
  await f.extension.leave({ terminal: asked.address, pid: ME });
  assert.deepEqual([f.record(gone.id), empty.labels], [undefined, {}]);
  assert.equal((await f.client.list()).sessions.find(view => view.id === kept.id).unread, 1);
});

test("nor does one whose terminal the user closed, or that a restart ended", async t => {
  for (const ending of [{ state: "finished", reason: "killed" }, { pid: undefined, status: null }]) {
    const f = fixture(t), terminal = f.io.terminal({}), { session } = await f.enter(terminal, "never-saved");
    Object.assign(terminal, ending);
    await f.client.list();
    assert.deepEqual([f.record(session.id), (await f.client.list()).sessions], [undefined, []]);
  }
});

test("a message sent while a plain session goes with its agent is refused, not dropped", async t => {
  const f = fixture(t), terminal = f.io.terminal({}), { session } = await f.enter(terminal, "never-saved");
  let reached, proceed;
  const unlabelling = new Promise(resolve => { reached = resolve; }), gate = new Promise(resolve => { proceed = resolve; });
  const slow = { ...f.io, command: async (program, args) => {
    if (args[0] === "label" && args.includes("projects.session=")) { reached(); await gate; }
    return f.io.command(program, args);
  } };
  const leaving = f.extension.leave({ terminal: terminal.address, pid: ME }, slow);
  await unlabelling;
  const refused = assert.rejects(f.client.send({ client: "build", to: session.id, text: "too late" }), /No session/);
  proceed();
  await Promise.all([leaving, refused]);
  assert.deepEqual([f.record(session.id), existsSync(join(f.stateDir, "mailboxes", session.id))], [undefined, false]);
});

test("an agent starts with the environment its adapter named, as last seen, in the session's folder", async t => {
  const f = fixture(t), coordinator = f.project({ conversation: { id: "talk" } }), elsewhere = join(f.folder, "sub");
  mkdirSync(elsewhere);
  await f.enter(f.io.terminal({}), "talk", { env: { PATH: "/bin", TOOL_HOME: "/home", SECRET: "no" } });

  const fresh = await f.client.createThread({ id: coordinator.id, title: "Fresh", folder: "sub" });
  assert.deepEqual(f.io.rows.at(-1).argv, ["env", "PATH=/bin", "TOOL_HOME=/home", `PROJECTS_STATE_DIR=${f.stateDir}`, "tool"]);
  assert.deepEqual([fresh.state, fresh.kind, fresh.project, f.io.rows.at(-1).folder], ["working", "thread", coordinator.id, elsewhere]);

  const saved = f.thread(coordinator, "Saved", { conversation: { id: "kept", saved: true } });
  await f.client.open({ id: saved.id });
  assert.deepEqual(f.io.rows.at(-1).argv.slice(-3), ["tool", "--resume", "kept"]);

  f.io.missing = "tool";
  const lost = await f.client.createThread({ id: coordinator.id, title: "Lost" });
  assert.deepEqual([lost.state, /Couldn't find tool/.test(lost.error)], ["failed", true]);
  assert.equal(f.runs().length, 2);
});

test("a thread is started under a coordinator; titles may repeat, and one without a title has a placeholder", async t => {
  const f = fixture(t), coordinator = f.project(), first = f.thread(coordinator, "Parser");
  const second = await f.client.createThread({ id: coordinator.id, title: "Parser" });
  assert.deepEqual([second.title, second.id === first.id], ["Parser", false]);
  const unnamed = await f.client.createThread({ id: coordinator.id });
  assert.deepEqual([unnamed.title, f.record(unnamed.id).titleSource], ["New thread", "placeholder"]);
  assert.equal((await f.client.rename({ id: unnamed.id, title: "Parser" })).title, "Parser");
  await assert.rejects(f.client.createThread({ id: coordinator.id, title: "user" }), /used as a title/);
  await assert.rejects(f.client.createThread({ id: first.id }), /started under a coordinator/);
});

test("a thread starts on the model it was given, or else its coordinator's; a saved conversation goes on as it was", async t => {
  const f = fixture(t), project = f.project();
  const program = () => { const args = f.runs().at(-1); return args.slice(args.indexOf("tool")); };
  const { value: worker } = await f.as(project.id, "thread_start", { title: "Worker", instruction: "go", model: "a/model", thinking: "high" });
  assert.deepEqual(program(), ["tool", "a/model", "high"]);

  await f.enter(f.io.rows.at(-1), "unsaved");
  await f.client.close({ id: worker.id });
  await f.client.open({ id: worker.id });
  assert.deepEqual(program(), ["tool", "a/model", "high"]);

  await f.extension.enter({ folder: f.folder, terminal: f.io.rows.at(-1).address, pid: ME, conversation: { id: "kept", saved: true }, env: {} });
  await f.client.close({ id: worker.id });
  await f.client.open({ id: worker.id });
  assert.deepEqual(program(), ["tool", "--resume", "kept"]);

  f.extension.doing({ id: project.id, activity: { model: "b/model", thinking: "low" } });
  await f.as(project.id, "thread_start", { title: "Like yours", instruction: "go" });
  assert.deepEqual(program(), ["tool", "b/model", "low"]);
});

test("closing a project closes its threads, and opening it starts none of them", async t => {
  const f = fixture(t), project = f.project({ conversation: { id: "talk" } }), bystander = f.io.terminal({});
  const threads = ["One", "Two"].map(title => f.thread(project, title)), terminals = [project, ...threads].map(record => f.open(record));
  await f.client.close({ id: project.id });
  assert.deepEqual(terminals.map(row => row.state), ["finished", "finished", "finished"]);
  assert.equal(bystander.state, "live");

  await f.enter(f.io.terminal({}), "talk");
  assert.deepEqual([await f.state(project.id), await f.state(threads[0].id), f.runs().length], ["idle", "closed", 0]);
});

test("opening a session starts it in its tab, then closes the empty shell hc put there, and no shell the user is in", async t => {
  const f = fixture(t), worker = f.thread(f.project(), "Worker");
  const empty = f.io.terminal(f.waiting(worker.id), null), busy = f.io.terminal(f.left(worker.id), null);
  const restored = f.io.terminal({ ...f.started(worker.id), "projects.bound": "1" }, null), own = f.io.terminal(f.waiting(worker.id), null);
  for (const row of [empty, busy, restored]) row.pid = ME + 1;
  for (const row of [empty, restored, own]) row.foreground = { pid: row.pid };
  busy.foreground = { pid: 4242 };
  assert.equal(await f.state(worker.id), "closed");

  await f.client.open({ id: worker.id });
  const order = f.io.calls.map(args => `${args[0]} ${args[1]}`);
  assert.ok(order.indexOf("run --bg") < order.indexOf(`kill ${empty.address}`));
  assert.deepEqual([empty.state, restored.state, busy.state, busy.labels, own.state, own.labels], ["finished", "finished", "live", {}, "live", {}]);
  assert.equal(f.io.rows.at(-1).labels["projects.launched"], "1");
});

test("a stopped session whose tab came back as an empty shell has that shell as its terminal, and no other stopped one has any", async t => {
  const f = fixture(t), restored = f.save({ title: "Restored", rank: 1 }), closed = f.save({ title: "Closed", rank: 2 }), running = f.save({ title: "Running", rank: 3 });
  const shell = f.io.terminal(f.left(restored.id), null);
  shell.pid = ME + 1;
  shell.foreground = { pid: shell.pid };
  f.io.terminal(f.waiting(closed.id), null);
  f.io.terminal(f.bound(running.id));

  assert.deepEqual((await f.client.list()).sessions.map(view => [view.title, view.state, view.terminal]),
    [["Restored", "closed", shell.address], ["Closed", "closed", undefined], ["Running", "idle", "t3"]]);
});

test("the list has each project with its threads under it, unresolved first, then plain sessions, lowest rank first", async t => {
  const f = fixture(t), low = f.project({ title: "Low", rank: 1 }), high = f.project({ title: "High", rank: 2 });
  f.save({ title: "Plain 1", rank: 5 });
  f.save({ title: "Plain 9", rank: 9 });
  f.thread(low, "Low a", { rank: 1 });
  f.thread(high, "High resolved", { rank: 0, resolved: true });
  f.thread(high, "High a", { rank: 1 });
  f.thread(high, "High b", { rank: 2 });
  assert.deepEqual((await f.client.list()).sessions.map(view => view.title),
    ["Low", "Low a", "High", "High a", "High b", "High resolved", "Plain 1", "Plain 9"]);
});

test("a session whose folder is gone says so, and opens when it is back", async t => {
  const f = fixture(t), folder = join(f.folder, "old"), moved = f.save({ folder });
  assert.match((await f.client.open({ id: moved.id })).error, /Folder not found: .*old/);
  assert.equal(f.runs().length, 0);
  mkdirSync(folder);
  assert.deepEqual([(await f.client.open({ id: moved.id })).state, f.io.rows.at(-1).folder], ["working", folder]);
});

test("resolving closes a thread; an agent cannot resolve one that works or still runs something, the user can", async t => {
  const f = fixture(t), project = f.project(), worker = f.thread(project, "Worker"), resolve = () => f.as(project.id, "thread_resolve", { id: worker.id });
  f.open(worker);
  f.extension.started({ id: worker.id });
  await assert.rejects(resolve(), /still working/);
  f.extension.doing({ id: worker.id, activity: { turn: false, running: [{ name: "job-1 (npm run dev)", holds: false }] } });
  await assert.rejects(resolve(), /still runs job-1 \(npm run dev\)/);
  f.extension.doing({ id: worker.id, activity: { running: [] } });
  assert.equal((await resolve()).value.state, "resolved");
  assert.equal((await f.client.unresolve({ id: worker.id })).state, "closed");

  f.open(worker);
  f.extension.started({ id: worker.id });
  assert.equal((await f.client.resolve({ id: worker.id })).state, "resolved");
  f.open(project);
  f.open(worker);
  assert.equal((await f.client.resolve({ id: project.id })).state, "resolved");
  assert.equal(f.record(worker.id).resolved, true);
  assert.deepEqual(f.io.rows.map(row => row.state), ["finished", "finished", "finished", "finished"]);
});

test("a thread that is resolved while its turn ends is resolved once it has ended", async t => {
  const f = fixture(t), project = f.project(), worker = f.thread(project, "Worker"), { delay } = f.io;
  f.open(worker);
  f.extension.started({ id: worker.id });
  let waits = 0;
  f.io.delay = async () => {
    if (++waits === 2) await f.end({ id: worker.id, text: "done" });
    return delay();
  };
  assert.deepEqual([(await f.as(project.id, "thread_resolve", { id: worker.id })).value.state, waits], ["resolved", 2]);
});

test("a session has one state, the same for agents and the sidebar", async t => {
  const f = fixture(t), project = f.project(), worker = f.thread(project, "Worker"), states = [];
  const see = async () => states.push(await f.state(worker.id), (await f.as(project.id, "thread_list", {})).value.threads[0].state);
  await see();
  const terminal = f.open(worker);
  await see();
  f.extension.started({ id: worker.id });
  await see();
  terminal.status.state = "blocked";
  await see();
  terminal.status.state = "idle";
  f.extension.doing({ id: worker.id, activity: { turn: false, running: [{ name: "job-1", holds: true }] } });
  await see();
  f.extension.doing({ id: worker.id, activity: { running: [{ name: "job-1", holds: false }] } });
  await see();
  await f.extension.ended({ id: worker.id, state: "failed", error: "usage limit" });
  await see();
  assert.deepEqual(states, ["closed", "idle", "working", "blocked", "working", "idle", "failed"].flatMap(state => [state, state]));
});

test("a session has news when it said something to the user, until the user has seen it", async t => {
  const f = fixture(t), coordinator = f.project(), worker = f.thread(coordinator, "Worker");
  const news = async ({ id }) => (await f.client.list()).sessions.find(view => view.id === id).news;
  const says = ({ id }) => f.end({ id, text: "done" });
  for (const each of [coordinator, worker]) f.open(each);
  await says(coordinator);
  assert.equal(await news(coordinator), true);
  await f.client.seen({ id: coordinator.id });
  assert.equal(await news(coordinator), false);

  await f.as(coordinator.id, "message_send", { to: worker.id, text: "build it" });
  await says(worker);
  assert.equal(await news(worker), true, "even when the coordinator started the conversation");
  await f.extension.typed({ id: worker.id, text: "run the tests" });
  assert.equal(await news(worker), false);
  for (let turn = 0; turn < 2; turn++) {
    await says(worker);
    assert.equal(await news(worker), true, "the answer, and later what came of it");
    await f.client.seen({ id: worker.id });
  }
});

test("delete removes the sessions, their conversations, mail and project log, and nothing else", async t => {
  const f = fixture(t), project = f.project({ conversation: { id: "a" } }), other = f.project({ title: "Other", conversation: { id: "c" } });
  const worker = f.thread(project, "Worker", { conversation: { id: "b" } }), unstarted = f.thread(project, "Unstarted");
  const running = f.open(worker);
  const { id } = (await f.extension.typed({ id: project.id, text: "remember this" }));
  await f.client.send({ client: "build", to: unstarted.id, text: "waiting" });
  await f.client.send({ client: "build", to: other.id, text: "stays" });

  const { deleted } = await f.client.delete({ id: project.id });
  assert.deepEqual(deleted.sort(), [project.id, worker.id, unstarted.id].sort());
  assert.deepEqual([running.state, f.removed.sort(), f.record(project.id)], ["finished", ["a", "b"], undefined]);
  assert.throws(() => f.extension.mail({ id: unstarted.id }), /No session/);
  await assert.rejects(f.as(other.id, "message_read", { id }), /No message/);
  assert.deepEqual([Boolean(f.record(other.id)), f.extension.mail({ id: other.id }).items.length], [true, 1]);
});

test("deleting a plain session nothing was said in, which its own agent removes as it leaves, is no error", async t => {
  const f = fixture(t), terminal = f.io.terminal({}), { session } = await f.enter(terminal, "never-saved"), command = f.io.command;
  f.io.command = async (program, args) => {
    const result = await command(program, args);
    if (args[0] === "kill") await f.extension.leave({ terminal: terminal.address, pid: ME });
    return result;
  };
  assert.deepEqual(await f.client.delete({ id: session.id }), { deleted: [session.id] });
  assert.equal(f.record(session.id), undefined);
});

test("without hc the list says why, and no session counts as lost", async t => {
  const f = fixture(t), project = f.project();
  f.open(project);
  f.io.down = true;
  await assert.rejects(f.client.list(), /no server/);
  assert.equal(f.activity(project.id).pid, ME);
});

test("a lock whose owner died is taken over", async t => {
  const f = fixture(t), project = f.project();
  mkdirSync(join(f.stateDir, "locks", project.id), { recursive: true });
  writeFileSync(join(f.stateDir, "locks", project.id, "1"), String(DEAD));
  assert.equal((await f.client.order({ id: project.id, rank: 5 })).rank, 5);
});

test("an id is never used twice", async t => {
  const f = fixture(t), project = f.project(), first = await f.client.createThread({ id: project.id });
  await f.client.delete({ id: first.id });
  assert.deepEqual([first.id, (await f.client.createThread({ id: project.id })).id], ["thread-1", "thread-2"]);
});
