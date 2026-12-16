import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import test from "node:test";
import { follow } from "../herdr/hc.mjs";

const event = (type, terminal) => JSON.stringify({ params: { type, terminal } });
const EVENTS = [JSON.stringify({ terminals: [{ address: "t1" }, { address: "box/t1" }] }), event("status", "box/t1"), event("restarted", "t2"), event("lost", "t3"), event("finished", "t4")];

test("following sees every terminal of this computer that ends or loses its program, and none of another", async t => {
  const bin = mkdtempSync(join(tmpdir(), "hc-")), path = process.env.PATH, seen = [];
  writeFileSync(join(bin, "hc"), `#!/bin/sh\ncase $1 in\nevents) cat <<'END'\n${EVENTS.join("\n")}\nEND\n;;\nget) echo "{\\"address\\":\\"$2\\"}" ;;\nesac\n`);
  chmodSync(join(bin, "hc"), 0o755);
  process.env.PATH = bin + delimiter + path;
  let stop;
  t.after(() => {
    stop?.();
    process.env.PATH = path;
    rmSync(bin, { recursive: true });
  });
  await new Promise((resolve, reject) => {
    stop = follow({}, "label", { seen: row => { seen.push(row.address); if (seen.length === 3) resolve(); }, connected() {}, failed: reject });
  });
  assert.deepEqual(seen.sort(), ["t1", "t3", "t4"]);
});
