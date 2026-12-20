import { execFile, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { promisify } from "node:util";

const run = promisify(execFile);

export async function command(program, args, timeout = 120_000) {
  try {
    const { stdout } = await run(program, args, { timeout, maxBuffer: 16 * 1024 * 1024 });
    return JSON.parse(stdout);
  } catch (error) {
    let message;
    try { message = JSON.parse(error.stderr).error.message; } catch {}
    throw new Error(`${program} ${args[0]}: ${message ?? error.message}`);
  }
}

const hc = (io, args) => (io.command ?? command)("hc", args);
// An address on another machine starts with its name.
const isHere = address => !address.includes("/");
const pairs = labels => Object.entries(labels).map(([key, value]) => `${key}=${value ?? ""}`);

export const terminal = (io, address) => hc(io, ["get", address, "--json"]);

// `hc ls` rows are short; `hc get` gives labels, pid and status.
export async function terminals(io, label) {
  const { terminals } = await hc(io, ["ls", "--json", "--label", label]);
  return Promise.all(terminals.filter(row => row.state === "live" && isHere(row.address)).map(row => terminal(io, row.address)));
}

// Why the last terminal with this label ended.
export async function ending(io, label) {
  const { terminals } = await hc(io, ["ls", "--all", "--json", "--label", label]);
  return terminals.findLast(row => row.state === "finished" && isHere(row.address))?.reason;
}

// An empty value takes the label off.
export const label = (io, address, labels) => hc(io, ["label", address, "--json", ...pairs(labels)]);

export async function found(io, env, program) {
  const { code } = await hc(io, ["exec", "--json", ...pairs(env).flatMap(pair => ["--env", pair]), "--", "sh", "-c", 'command -v "$1"', "sh", program]);
  return code === 0;
}

// With `env … program`, env execs the program, so the pid hc reports for the terminal is the program's.
export async function start(io, { folder, labels, env, argv }) {
  const { address } = await hc(io, ["run", "--bg", "--json", "--no-parent", "--cwd", folder,
    ...pairs(labels).flatMap(pair => ["--label", pair]), "--", "env", ...pairs(env), ...argv]);
  return address;
}

export const stop = (io, address) => hc(io, ["kill", address, "--json"]);

// Every terminal with this label that ends, loses its program or whose agent changes state, until the returned function is called.
// It starts with the live ones, also when hc is back after a restart.
export function follow(io, label, { seen, connected, failed }) {
  if (io.follow) return io.follow(label, seen);
  let child, again;
  const look = address => isHere(address) && terminal(io, address).then(seen).catch(failed);
  const connect = () => {
    child = spawn("hc", ["events", "--json", "--label", label], { stdio: ["ignore", "pipe", "ignore"] });
    createInterface({ input: child.stdout }).on("line", line => {
      const { terminals, params: { type, terminal: address } = {} } = JSON.parse(line);
      if (terminals) {
        terminals.forEach(row => look(row.address));
        connected();
      }
      if (["finished", "lost", "status"].includes(type)) look(address);
    });
    child.on("error", failed);
    child.on("close", () => { again = setTimeout(connect, 1000); });
  };
  connect();
  return () => {
    child.removeAllListeners("close");
    child.kill();
    clearTimeout(again);
  };
}
