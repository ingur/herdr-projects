import * as mailbox from "./mailbox.mjs";
import { checkLength, draft, save } from "./messages.mjs";
import { bury, changed, launch, member } from "./sessions.mjs";
import { locked, rewrite, session } from "./state.mjs";

function recipient(stateDir, sender, to) {
  if (to === "user") throw new Error("The user reads this chat, so say it here");
  if (!sender.project) throw new Error("A plain session can only send to clients");
  const found = member(stateDir, sender, to);
  if (found.id === sender.id) throw new Error("Send to another session, not yourself");
  return found;
}

export async function send(stateDir, sender, to, text, attach, io) {
  if (to.startsWith("client:")) {
    if (attach?.length) throw new Error("User words can only be attached to a message in this project");
    save(stateDir, sender, to, draft(stateDir, sender, text));
    return { id: to };
  }
  const message = draft(stateDir, sender, text, attach), receiver = recipient(stateDir, sender, to);
  const { view, error } = await deliver(stateDir, sender, receiver, message, io);
  return {
    id: to, title: view.kind === "thread" ? view.title : undefined,
    error: error && `could not be opened, and keeps your message: ${error}`, closed: view.open || error ? undefined : true,
  };
}

// Only userText carries the user's words. The program's own text is never an attachment.
export async function fromClient(stateDir, { client, to, text, userText }, io) {
  const address = mailbox.address(client), id = mailbox.newId();
  if ([text, userText].some(value => value !== undefined && (typeof value !== "string" || !value.trim()))) throw new Error("text and userText must be nonblank strings when supplied");
  checkLength(text ?? "", userText ?? "");
  const message = { id, text: text ?? "", attached: userText ? [{ id, text: userText }] : [] };
  return (await deliver(stateDir, address, session(stateDir, to), message, io)).view;
}

async function deliver(stateDir, sender, receiver, message, io) {
  const client = typeof sender === "string", fromUser = client && message.attached.length > 0;
  await locked(stateDir, receiver.id, async () => {
    await bury(stateDir, receiver.id, io);
    const current = session(stateDir, receiver.id);
    if (current.resolved) {
      if (!fromUser && (client || sender.kind === receiver.kind)) throw new Error("This session is resolved; only its coordinator or the user can reopen it");
      rewrite(stateDir, receiver.id, () => ({ resolved: false }));
    }
    if (client) mailbox.admit(stateDir, sender);
    save(stateDir, sender, current, message);
  }, io);
  const { error } = receiver.kind === "thread" || fromUser ? await launch(stateDir, receiver.id, io) : {};
  return { view: await changed(stateDir, receiver.id, io, { error }), error };
}
