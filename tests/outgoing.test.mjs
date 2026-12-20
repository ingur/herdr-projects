import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { navigation, outgoing } from "../pi/outgoing.ts";

const theme = { bold: text => `\x1b[1m${text}\x1b[22m`, fg: (_, text) => `\x1b[35m${text}\x1b[39m` };
const first = { id: "thread-42", title: "Keyboard navigation" };
const second = { id: "thread-9", title: "Big 漢字" };

function row(details, { width = 100, expanded = false, enabled = true, titles = {}, isPartial = false, isError = false } = {}) {
  const visits = [], visit = id => visits.push(id);
  const tool = outgoing(details?.recipients ? "message_send" : "thread_start", (id, title) => titles[id] ?? title ?? id, () => enabled ? visit : undefined);
  const args = { title: first.title, instruction: "Check the shortcuts.", text: "Check the shortcuts.", attach: ["message-1"] };
  const context = { args, expanded, isPartial, isError };
  const call = tool.renderCall(args, theme, context);
  const result = tool.renderResult({ content: [{ type: "text", text: "Failure" }], details }, context, theme, context);
  const lines = [...call.render(width), ...result.render(width)];
  for (const line of lines) assert.ok(!line.includes("\x1b]8;"));
  const text = lines.map(stripTerminalSequences);
  const click = (part, event = {}) => {
    const y = text.findIndex(line => line.includes(part));
    assert.notEqual(y, -1, JSON.stringify(text));
    const x = visibleWidth(text[y].slice(0, text[y].indexOf(part)));
    return result.handleMouse?.({ type: "click", button: "left", x, y, width, height: lines.length, ...event })?.handled;
  };
  return { text, click, visits };
}

test("the new thread's title and icon open it, but a normal tool click and a drag still belong to pi", () => {
  const { text, click, visits } = row(first);
  assert.equal(text.length, 1);
  assert.match(text[0], /To Keyboard navigation .*new thread · Check the shortcuts\. \+ 1 of your messages/);
  for (const part of ["To", "new thread", "shortcuts"]) assert.equal(click(part), undefined);
  for (const event of [{ type: "press" }, { type: "drag" }, { button: "right" }, { ctrl: true }]) assert.equal(click("navigation", event), undefined);
  assert.equal(click("navigation"), true);
  assert.equal(click(""), true);
  assert.deepEqual(visits, [first.id, first.id]);
});

test("recipients are separate targets, never found by parsing the displayed names or preview", () => {
  const { click, visits } = row({ recipients: [{ id: "client:voice" }, { ...first, title: "Big 漢字,  test" }, second, { id: "coordinator" }] });
  assert.equal(click("client:voice"), undefined);
  assert.equal(click("coordinator"), undefined);
  click("test");
  click("漢字 ");
  assert.deepEqual(visits, [first.id, second.id]);
});

test("a rename changes the displayed title but not the destination; missing titles fall back to the saved ones", () => {
  const { click, visits } = row({ recipients: [first, second] }, { titles: { [first.id]: "Hotkeys" } });
  click("Hotkeys");
  click(second.title);
  assert.deepEqual(visits, [first.id, second.id]);
});

test("navigation needs fullscreen and a local app socket, and warns if the window has closed", async t => {
  const home = mkdtempSync(join(tmpdir(), "projects-app-")), original = process.env.HERDR_APP_HOME;
  process.env.HERDR_APP_HOME = home;
  t.after(() => {
    if (original === undefined) delete process.env.HERDR_APP_HOME;
    else process.env.HERDR_APP_HOME = original;
    rmSync(home, { recursive: true, force: true });
  });
  const warnings = [], ctx = { ui: { notify: text => warnings.push(text) } };
  const calls = [], io = { async command(program, args) { calls.push([program, args]); throw new Error("No window"); } };
  const gate = tuiMode => navigation({ getSettings: () => ({ tuiMode }) }, ctx, "session-1", io);
  assert.equal(gate("fullscreen"), undefined);
  writeFileSync(join(home, "herdr-app.sock"), "");
  assert.equal(gate("regular"), undefined);
  await gate("fullscreen")(first.id);
  assert.deepEqual(calls, [["herdr-app", ["do", "projects.visit:session-1/thread-42"]]]);
  assert.match(warnings[0], /Open Projects/);
});

test("clipping and wrapping track the visible cells, not the original character offsets", () => {
  const details = { recipients: [first, second] };
  const clipped = row(details, { width: 18 });
  assert.equal(clipped.click("Keyboard"), true);
  assert.equal(clipped.click("…"), undefined);
  const wrapped = row(details, { width: 18, expanded: true });
  wrapped.click("navigation");
  wrapped.click("漢字");
  assert.equal(wrapped.click("shortcuts"), undefined);
  assert.deepEqual(wrapped.visits, [first.id, second.id]);
});

test("no navigation on pending, failed, unrecognized or unsupported rows; partial refusals remain visible", () => {
  for (const options of [{ isPartial: true }, { isError: true }, { enabled: false }]) assert.doesNotMatch(row(first, options).text.join(""), //);
  assert.doesNotMatch(row(undefined).text.join(""), //);
  const mixed = row({ recipients: [first, { ...second, error: "Not delivered" }] });
  assert.match(mixed.text.join(""), /thread-9: Not delivered/);
  mixed.click("漢字");
  mixed.click("Keyboard");
  assert.deepEqual(mixed.visits, [first.id]);
});
