import * as messages from "./messages.mjs";
import { send } from "./send.mjs";
import { list, member, rename } from "./sessions.mjs";
import { session, stateDirectory } from "./state.mjs";
import * as texts from "./texts.mjs";
import * as threads from "./threads.mjs";

const STATES = ["working", "idle", "blocked", "failed", "closed", "resolved"], THINKING = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
const ALL = ["plain", "coordinator", "thread"], PROJECT = ["coordinator", "thread"], COORDINATOR = ["coordinator"];

const string = { type: "string", minLength: 1 }, number = { type: "number" };
const object = (properties, required = Object.keys(properties)) => ({ type: "object", properties, required, additionalProperties: false });
const row = {
  id: string, title: string, state: { type: "string", enum: STATES }, state_seconds: number, error: string, context: number, running: number, last: string,
};
const rowSchema = object(row, ["id"]);
const attached = { type: "array", items: object({ id: string, text: string }) };

const rowOf = ({ id, title, state, since, error, context, running, last }) => ({
  id, title, state, state_seconds: Math.round((Date.now() - since) / 1000), error, context, running: running.length || undefined, last,
});

const shown = value => ({ text: messages.tag("thread", value), value });

function thread(stateDir, me, id) {
  const found = member(stateDir, me, id);
  if (found.kind !== "thread") throw new Error(`${id} is not a thread`);
  return found;
}

async function rows(stateDir, me, io) {
  const { sessions } = await list(stateDir, io);
  return sessions.filter(view => view.kind === "thread" && view.project === me.project);
}

async function sendEach(stateDir, me, { to, text, attach }, io) {
  const one = address => send(stateDir, me, address, text, attach, io);
  if (typeof to === "string") return [await one(to)];
  return Promise.all(to.map(address => one(address).catch(error => ({ id: address, error: error.message }))));
}

function lineOf({ id, title, error, closed }) {
  const name = messages.inert(title ?? id);
  if (error) return `${name}: ${messages.inert(error)}`;
  return closed ? `${name} is closed, and reads this when the user opens it.` : `Sent to ${name}.`;
}

const actions = {
  thread_start: {
    label: "Start thread",
    kinds: COORDINATOR,
    output: rowSchema,
    parameters: object({
      title: { ...string, maxLength: 80 }, instruction: string, folder: string, model: string,
      thinking: { type: "string", enum: THINKING }, attach: { type: "array", items: string },
    }, ["title", "instruction"]),
    run: async (stateDir, me, args, io) => shown(rowOf(await threads.start(stateDir, me, args, "agent", io))),
  },
  thread_list: {
    label: "List threads",
    kinds: PROJECT,
    output: object({ threads: { type: "array", items: rowSchema }, ended: object({ resolved: number }) }),
    parameters: object({ state: { type: "string", enum: STATES } }, []),
    async run(stateDir, me, { state }, io) {
      const all = await rows(stateDir, me, io), resolved = all.filter(view => view.state === "resolved").length;
      const listed = all.filter(view => state ? view.state === state : view.state !== "resolved").map(rowOf);
      const lines = listed.length ? listed.map(each => messages.tag("thread", each)) : [`No ${state ?? "open"} threads.`];
      if (resolved && !state) lines.push(`Also ${resolved} resolved.`);
      return { text: lines.join("\n"), value: { threads: listed, ended: { resolved } } };
    },
  },
  thread_read: {
    label: "Read thread",
    kinds: PROJECT,
    output: object({ ...row, text: { type: "string" }, file: string }, ["id", "text"]),
    parameters: object({ id: string }),
    async run(stateDir, me, { id }, io) {
      const { conversation } = thread(stateDir, me, id);
      const view = rowOf((await rows(stateDir, me, io)).find(each => each.id === id)), { last, ...rest } = view;
      const { text, file } = conversation ? io.adapter.read(conversation) : { text: "" };
      return { text: messages.tag("thread", { ...rest, file }, text), value: { ...view, text, file } };
    },
  },
  thread_stop: {
    label: "Stop thread",
    kinds: COORDINATOR,
    output: rowSchema,
    parameters: object({ id: string }),
    run: async (stateDir, me, { id }, io) => shown(rowOf(await threads.stop(stateDir, thread(stateDir, me, id), io))),
  },
  thread_resolve: {
    label: "Resolve thread",
    kinds: COORDINATOR,
    output: rowSchema,
    parameters: object({ id: string }),
    run: async (stateDir, me, { id }, io) => shown(rowOf(await threads.resolve(stateDir, thread(stateDir, me, id), "agent", io))),
  },
  message_send: {
    label: "Send message",
    kinds: ALL,
    output: object({ recipients: { type: "array", items: object({ id: string, title: string, error: string, closed: { type: "boolean" } }, ["id"]) } }),
    parameters: object({
      to: { anyOf: [string, { type: "array", items: string, minItems: 1 }] }, text: { ...string, maxLength: 100000 },
      attach: { type: "array", items: string },
    }, ["to", "text"]),
    async run(stateDir, me, args, io) {
      const recipients = await sendEach(stateDir, me, args, io);
      return { text: recipients.map(lineOf).join("\n"), value: { recipients } };
    },
  },
  message_read: {
    label: "Read message",
    kinds: PROJECT,
    output: object({
      id: string, from: string, from_title: string, to: string, to_title: string, attached, text: { type: "string" }, created: string,
    }, ["id", "from", "to", "text"]),
    parameters: object({ id: string }),
    async run(stateDir, me, { id }) {
      const { from, fromTitle, to, toTitle, text, attached, created } = messages.read(stateDir, me, id);
      return {
        text: messages.wrap({ id, from, fromTitle, to, toTitle, text, attached, aside: true }),
        value: { id, from, from_title: fromTitle, to, to_title: toTitle, attached, text, created },
      };
    },
  },
  no_reply: {
    label: "No reply",
    kinds: COORDINATOR,
    output: object({}),
    parameters: object({}),
    run: () => ({ text: "", value: {} }),
  },
  title_set: {
    label: "Set title",
    kinds: ALL,
    output: object({ title: string }),
    parameters: object({ title: { ...string, maxLength: 80 } }),
    async run(stateDir, me, args, io) {
      const { title } = await rename(stateDir, me, args.title, "agent", io);
      return { text: `Your title is now "${messages.inert(title)}".`, value: { title } };
    },
  },
};

const described = (name, { properties, ...rest }) =>
  ({ ...rest, properties: Object.fromEntries(Object.entries(properties).map(([key, schema]) => [key, { ...schema, description: texts.parameters[name][key] }])) });

export const tools = Object.entries(actions).map(([name, { label, kinds, parameters, output }]) =>
  ({ name, label, kinds, description: texts.tools[name], parameters: described(name, parameters), output }));

export async function act(options, io) {
  const stateDir = stateDirectory(options.stateDir), me = session(stateDir, options.id), { kinds, run } = actions[options.tool];
  if (!kinds.includes(me.kind)) throw new Error(`${options.tool} is not a tool of a ${me.kind} session`);
  try { return await run(stateDir, me, options.args, io); }
  catch (error) { throw new Error(messages.inert(error.message), { cause: error }); }
}

export function instructions(options) {
  const stateDir = stateDirectory(options.stateDir), me = session(stateDir, options.id);
  return texts.instructions(me, me.project && session(stateDir, me.project));
}
