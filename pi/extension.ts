import { existsSync } from "node:fs";
import type { ExtensionAPI, ExtensionContext, Theme, ToolDefinition } from "@earendil-works/pi-coding-agent";
import * as agent from "../core/agent.mjs";
import * as core from "../core/extension.mjs";
import * as adapter from "./adapter.mjs";
import { conversation, did, short } from "./shared/conversation.ts";
import { arrived, folding, listing, mailLine, plain, reading, sending, toolLine } from "./shared/look.ts";

type Session = { id: string; kind: "plain" | "coordinator" | "thread"; title: string; titleSource: string };
type Mail = { type: "message" | "thread"; id: string; aside: boolean; from: string; fromTitle?: string; state?: string; text: string; attached?: { text: string }[]; content: string };
type Args = { to?: string | string[]; text?: string; title?: string; instruction?: string; attach?: string[]; model?: string; thinking?: string };
type Sent = { content: { text: string }[]; details: { recipients?: { id: string; error?: string }[] } };
type Work = { name: string; holds: boolean };
type Arrived = { id: string; title: string; state?: string; text: string };
type Draws = Pick<ToolDefinition<any, any>, "renderCall" | "renderResult">;

const MAIL_TYPES = ["message", "thread"];
const usage = "Usage: /projects new [name]";
// Only pi can load what reads a conversation; a client never reads one.
const io = { adapter: { ...adapter, read: ({ file }: { file: string }) => ({ text: conversation(file), file }) } };

const party = (name: string) => name === "user" ? "you" : name;
const titleOf = (id = "") => core.current({ id }).session?.title ?? party(id);
const withAttached = (text = "", attach: string[] = []) => [text, attach.length && `+ ${attach.length} of your messages`].filter(Boolean).join("\n\n");

function refused({ content, details: { recipients } }: Sent) {
  if (!recipients) return content[0].text;
  return recipients.filter(({ error }) => error).map(({ id, error }) => `${titleOf(id)}: ${error}`).join("\n");
}

const drawn = {
  thread_start: sending<Args>(({ title = "" }) => `To ${title}`, ({ instruction, attach }) => withAttached(instruction, attach), "new thread"),
  thread_list: listing("thread"),
  thread_read: reading("thread_read", titleOf),
  thread_stop: reading("thread_stop", titleOf),
  thread_resolve: reading("thread_resolve", titleOf),
  message_send: {
    ...sending<Args>(({ to = [] }) => `To ${[to].flat().map(titleOf).join(", ")}`, ({ text, attach }) => withAttached(text, attach)),
    renderResult: (sent: Sent, _options: object, theme: Theme) => plain(theme, refused(sent), "error"),
  },
  message_read: reading("message_read", id => id),
  title_set: { ...reading("title_set", titleOf), renderCall: ({ title }: Args, theme: Theme) => toolLine(theme, "title_set", title) },
} as Record<string, Draws>;

function checkModel(name: string, ctx: ExtensionContext) {
  if (!ctx.modelRegistry.getAll().some(each => `${each.provider}/${each.id}` === name)) throw new Error(`Unknown model: ${name}. Run \`pi --list-models\` to see all models.`);
}

const textOf = (message: any): string => message.content.map((part: { text?: string }) => part.text ?? "").join("").trim();
const lastAnswer = (ctx: ExtensionContext): any => ctx.sessionManager.getBranch().findLast(entry => entry.type === "message" && entry.message.role === "assistant");

const SIGNALS = ["SIGHUP", "SIGTERM"] as const;

export default function projects(pi: ExtensionAPI) {
  const terminal = process.env.HC_TERMINAL_ID, pid = process.pid;
  const running = new Map<string, Work[]>(), unreadable = new Set<string>();
  let me: Session | undefined;
  let stopWatching = () => {};
  let stopFollowing: (() => void) | undefined;
  let outcome = "completed";
  let again: ReturnType<typeof setTimeout>;
  let wokenBy: string | undefined;

  const notify = (ctx: ExtensionContext, error: unknown) => ctx.ui.notify(`Projects: ${error instanceof Error ? error.message : String(error)}`, "error");
  // Herdr or the computer ends pi, in any order with the others. It writes nothing anymore; core finds out afterwards what happened.
  const silence = () => { me = undefined; };
  const doing = (activity: object) => { if (me) core.doing({ id: me.id, activity }); };

  function show(session: Session | undefined, ctx: ExtensionContext) {
    me = session;
    if (session?.kind === "coordinator") stopFollowing ??= core.follow({ id: session.id }, (error: Error) => notify(ctx, error), io);
    const mine = agent.tools.filter(tool => session && tool.kinds.includes(session.kind)).map(tool => tool.name);
    pi.setActiveTools([...pi.getActiveTools().filter(name => !agent.tools.some(tool => tool.name === name)), ...mine]);
    const name = session?.titleSource === "placeholder" ? undefined : session?.title;
    if (session && name !== pi.getSessionName()) pi.setSessionName(name ?? "");
  }

  // A name the user gives the session in pi is its title. One that core refuses is taken back in pi.
  async function named(session: Session, title: string, ctx: ExtensionContext) {
    try { show((await core.named({ id: session.id, title }, io)).session, ctx); }
    catch (error) { show(session, ctx); notify(ctx, error); }
  }

  // What wakes the agent is shown; copies are not.
  function entryOf({ type, id, aside, from, fromTitle, state, text, attached = [], content }: Mail) {
    const details: Arrived = { id, title: fromTitle ?? party(from), state, text: [...attached.map(part => part.text), text].filter(Boolean).join("\n\n") };
    return { type: "custom_message" as const, customType: type, content, display: !aside, details };
  }

  function read(session: Session, ctx: ExtensionContext) {
    const { items, errors = [] } = core.mail({ id: session.id }) as { items: Mail[]; errors?: { id: string; error: string }[] };
    for (const { id, error } of errors) {
      if (!unreadable.has(id)) notify(ctx, `Couldn't read message ${id}: ${error}`);
      unreadable.add(id);
    }
    return items;
  }

  function held(items: Mail[], ctx: ExtensionContext) {
    const ids = new Set(ctx.sessionManager.getEntries().map(entry => entry.type === "custom_message" && MAIL_TYPES.includes(entry.customType) && (entry.details as Arrived).id));
    return items.filter(item => ids.has(item.id));
  }

  // Mail that is neither in the conversation nor with pi.
  function due(items: Mail[], ctx: ExtensionContext) {
    const kept = held(items, ctx);
    return items.filter(item => !kept.includes(item) && item.id !== wokenBy);
  }

  function entriesOf(session: Session, mail: Mail[]) {
    for (const item of mail) core.heard({ id: session.id, item });
    return mail.map(entryOf);
  }

  // What made this session fail, such as a usage limit, often makes others fail too. Waking for each of them would only fail again.
  const wakes = ({ aside, state }: Mail) => !aside && !(outcome === "error" && state === "failed");

  // One item starts a run. Mail behind it is for the end of a turn.
  function give(session: Session, items: Mail[], ctx: ExtensionContext) {
    const mail = due(items, ctx), first = mail.findIndex(wakes), given = first < 0 ? mail : mail.slice(0, first + 1);
    if (first >= 0) wokenBy = mail[first].id;
    entriesOf(session, given).forEach((entry, index) => pi.sendMessage(entry, { triggerTurn: index === first }));
  }

  // pi writes a new conversation to its file with the first prompt or answer; until then nothing is safe on disk.
  async function store(session: Session, items: Mail[], ctx: ExtensionContext) {
    const ids = held(items, ctx).map(item => item.id);
    if (ids.length && existsSync(ctx.sessionManager.getSessionFile()!)) await core.stored({ id: session.id, ids }, io);
  }

  // What pi cannot take yet, such as while it compacts, is tried again every second.
  function later(ctx: ExtensionContext) {
    clearTimeout(again);
    again = setTimeout(() => look(ctx).catch(error => notify(ctx, error)), 1000);
  }

  async function look(ctx: ExtensionContext) {
    clearTimeout(again);
    if (!me) return;
    const items = read(me, ctx);
    if (ctx.isIdle() && !wokenBy) give(me, items, ctx);
    if (due(items, ctx).length) later(ctx);
    await store(me, items, ctx);
  }

  const reporting = <Event, Result>(handle: (event: Event, ctx: ExtensionContext) => Promise<Result>) =>
    async (event: Event, ctx: ExtensionContext) => {
      try { return await handle(event, ctx); }
      catch (error) { notify(ctx, error); }
    };

  pi.events.on("running", data => {
    const { of, list } = data as { of: string; list: Work[] };
    running.set(of, list);
    doing({ running: [...running.values()].flat() });
  });

  pi.on("session_start", reporting(async (event, ctx) => {
    const file = ctx.sessionManager.getSessionFile();
    if (!terminal || ctx.mode !== "tui" || !file) return show(undefined, ctx);
    for (const signal of SIGNALS) process.prependListener(signal, silence);
    const { session } = await core.enter({
      terminal, pid, folder: ctx.cwd, env: process.env, replaced: event.reason === "new" || event.reason === "fork",
      conversation: { id: ctx.sessionManager.getSessionId(), file },
    }, io);
    const name = pi.getSessionName();
    if (session.titleSource === "placeholder" && name) await named(session, name, ctx);
    else show(session, ctx);
    stopWatching = core.watch({ id: session.id }, (failed?: Error) => failed ? notify(ctx, failed) : look(ctx).catch(error => notify(ctx, error)));
    await look(ctx);
  }));

  pi.on("session_shutdown", reporting(async event => {
    stopWatching();
    stopFollowing?.();
    clearTimeout(again);
    for (const signal of SIGNALS) process.off(signal, silence);
    const leaving = me;
    me = undefined;
    if (leaving && event.reason === "quit") await core.leave({ terminal, pid }, io);
  }));

  pi.on("session_info_changed", reporting(async (event, ctx) => {
    if (!me || event.name === me.title) return;
    if (event.name) await named(me, event.name, ctx);
    else show(me, ctx);
  }));

  pi.on("input", reporting(async event => {
    if (!me || event.source !== "interactive") return;
    const { content } = await core.typed({ id: me.id, text: event.text }, io);
    if (content) pi.sendMessage({ customType: "typed", content, display: false }, { triggerTurn: false });
  }));

  pi.on("before_agent_start", reporting(async (event, ctx) => {
    if (!me) return;
    show(core.current({ id: me.id }).session, ctx);
    event.systemPromptOptions.sections.projects = agent.instructions({ id: me.id });
    doing({ model: ctx.model && `${ctx.model.provider}/${ctx.model.id}`, thinking: pi.getThinkingLevel() });
  }));

  pi.on("agent_start", () => { if (me) core.started({ id: me.id }); });
  // By then the mail it works on is in the conversation, so what it answers with a tool counts as answered.
  pi.on("tool_execution_start", reporting(({ toolName, args }, ctx) => {
    doing({ last: did(toolName, args) });
    return look(ctx);
  }));
  pi.on("message_end", ({ message }, ctx) => {
    if (message.role === "assistant" && textOf(message)) doing({ last: short(textOf(message)), context: Math.round(ctx.getContextUsage()?.percent ?? 0) });
  });

  // A run that is stopping takes no mail. Esc during a tool still ends the turn as completed, with the run's signal aborted.
  pi.on("turn_end", reporting(async (event, ctx) => {
    if (!me || event.outcome !== "completed" || ctx.signal?.aborted) return;
    const mail = due(read(me, ctx), ctx);
    if (mail.length) return { entries: [...event.entries, ...entriesOf(me, mail)], continue: event.continue || mail.some(item => !item.aside) };
  }));

  pi.on("agent_before_settle", event => { outcome = event.outcome; });
  pi.on("agent_settled", reporting(async (event, ctx) => {
    if (!me) return;
    wokenBy = undefined;
    await store(me, read(me, ctx), ctx);
    const answer = lastAnswer(ctx)?.message, failed = outcome === "error";
    const state = event.aborted ? "stopped" : failed ? "failed" : "idle";
    const text = failed ? answer?.errorMessage : answer && textOf(answer);
    await core.ended({ id: me.id, state, text: text ?? "" }, io);
    later(ctx);
  }));

  pi.registerMessageRenderer<Arrived>("thread", arrived as never);
  pi.registerMessageRenderer<Arrived>("message", ({ details }, { expanded, outputPad }, theme) =>
    folding(theme, (said = details!.text) => mailLine(theme, `From ${details!.title}`, said), details!.text, expanded, outputPad));

  for (const { name, label, description, parameters, output } of agent.tools) {
    pi.registerTool({
      name, label, description, parameters, outputSchema: output, defaultActive: false, ...drawn[name],
      async execute(_call, args: Args, _signal, _update, ctx) {
        if (args.model) checkModel(args.model, ctx);
        const { text, value } = await agent.act({ id: me!.id, tool: name, args }, io);
        show(core.current({ id: me!.id }).session, ctx);
        const details = JSON.parse(JSON.stringify(value));
        return { content: [{ type: "text" as const, text }], details, structuredContent: details };
      },
    });
  }

  pi.registerCommand("projects", {
    description: "Turn this session into a project",
    handler: reporting(async (args: string, ctx) => {
      const [verb, ...name] = args.trim().split(/\s+/);
      if (verb !== "new") return ctx.ui.notify(usage, "info");
      if (!me) return ctx.ui.notify("Run pi in a herdr terminal to use projects.", "error");
      const { session } = await core.project({ id: me.id, title: name.join(" ") || undefined }, io);
      show(session, ctx);
      ctx.ui.notify(`${session.title} is now a project.`, "info");
    }),
  });
}
