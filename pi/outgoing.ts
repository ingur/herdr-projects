import type { ExtensionAPI, ExtensionContext, Theme, ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Container, getOsc8LinkAtColumn, hyperlink, MouseRegion, stripTerminalSequences } from "@earendil-works/pi-tui";
import * as core from "../core/extension.mjs";
import { plain, sending } from "./shared/look.ts";

type Args = { to?: string | string[]; text?: string; title?: string; instruction?: string; attach?: string[] };
type Recipient = { id: string; title?: string; error?: string };
export type Visit = (id: string) => void;

export function navigation(pi: ExtensionAPI, ctx: ExtensionContext, source: string, io = {}): Visit | undefined {
  if (pi.getSettings().tuiMode === "regular") return;
  const visit = core.navigation({ id: source }, io);
  if (visit) return id => visit(id).catch(() => ctx.ui.notify("Open Projects in herdr to visit this thread.", "warning"));
}

export function outgoing(tool: "thread_start" | "message_send", titleOf: (id: string, fallback?: string) => string, getVisit: () => Visit | undefined): Pick<ToolDefinition<any, any>, "renderCall" | "renderResult"> {
  const start = tool === "thread_start";
  const names = ({ to = [], title = "" }: Args) => start ? title : [to].flat().map(id => titleOf(id)).join(", ");
  const body = ({ text, instruction, attach = [] }: Args) => [start ? instruction : text, attach.length && `+ ${attach.length} of your messages`].filter(Boolean).join("\n\n");
  const draw = (who: (args: Args) => string) => sending<Args>(args => `To ${who(args)}`, body, start ? "new thread" : "");
  const pending = draw(names);

  function sent(args: Args, theme: Theme, expanded: boolean, recipients: Recipient[]) {
    const visit = getVisit(), context = { expanded, isError: false };
    const labels = recipients.map(({ id, title, error }) => {
      const label = titleOf(id, title);
      if (!visit || error || !title || !/^thread-[1-9]\d*$/.test(id)) return { text: label };
      return { id, text: `${label} ${theme.fg("accent", "")} ` };
    });
    const row = draw(() => labels.map(label => label.text).join(", ")).renderCall(args, theme, context);
    if (!visit || !labels.some(label => label.id)) return row;
    return new MouseRegion(row, event => {
      if (event.type !== "click" || event.button !== "left" || event.ctrl || event.alt || event.shift) return;
      const { x, y, width } = event;
      // Only the hit test gets links. Pi would otherwise open them in the system browser.
      const marked = labels.map(({ id, text }) => id ? hyperlink(text, id) : text).join(", ");
      const header = sending(() => `To ${marked}`, () => expanded ? "" : stripTerminalSequences(body(args)), start ? "new thread" : "");
      const line = header.renderCall(args, theme, context).render(width)[y];
      if (!line || stripTerminalSequences(line) !== stripTerminalSequences(row.render(width)[y] ?? "")) return;
      const id = getOsc8LinkAtColumn(line, x);
      if (!id || !labels.some(label => label.id === id)) return;
      visit(id);
      return { handled: true };
    });
  }

  return {
    renderCall(args, theme, context) {
      return context.isPartial || context.isError ? pending.renderCall(args as Args, theme, context) : new Container();
    },
    renderResult(result, options, theme, context) {
      if (context.isPartial || context.isError) return pending.renderResult(result, options, theme, context);
      const recipients: Recipient[] = start ? result.details?.id && [result.details] : result.details?.recipients;
      const args = context.args as Args;
      if (!recipients?.length) return pending.renderCall(args, theme, context);
      const row = sent(args, theme, context.expanded, recipients);
      const errors = recipients.filter(({ error }) => error).map(({ id, error }) => `${titleOf(id)}: ${error}`);
      if (!errors.length || start) return row;
      const box = new Container();
      box.addChild(row);
      box.addChild(plain(theme, errors.join("\n"), "error"));
      return box;
    },
  };
}
