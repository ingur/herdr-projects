import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { conversation } from "../pi/shared/conversation.ts";

test("a conversation reads as the user sees it, also with notes that have only text", t => {
  const folder = mkdtempSync(join(tmpdir(), "projects-"));
  t.after(() => rmSync(folder, { recursive: true }));
  const session = SessionManager.create(folder, folder);
  session.appendMessage({ role: "user", content: "how are you", timestamp: 0 });
  session.appendCustomMessageEntry("typed", "<typed>how are you</typed>", false);
  session.appendCustomMessageEntry("message", "<message/>", true, { title: "Search", text: "Two tests fail." });
  session.appendCustomMessageEntry("todo", "3 left", true);
  session.appendMessage({ role: "assistant", content: [{ type: "text", text: "Fine." }], timestamp: 0 });
  assert.equal(conversation(session.getSessionFile()), "user: how are you\n\nmessage · Search: Two tests fail.\n\ntodo: 3 left\n\nagent: Fine.");
});
