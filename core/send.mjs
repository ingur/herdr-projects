import * as mailbox from "./mailbox.mjs";
import { checkLength, draft, save } from "./messages.mjs";
import * as owed from "./owed.mjs";
import { bury, changed, launch, member, title } from "./sessions.mjs";
import { locked, rewrite, session } from "./state.mjs";

function recipient(stateDir, sender, to) {
  if (to === "user") throw new Error("The user reads this chat, so say it here");
  const found = member(stateDir, sender, to);
  if (found.id === sender.id) throw new Error("Send to another session, not yourself");
  return found;
}

export async function send(stateDir, sender, to, text, attach, io) {
  const message = draft(stateDir, sender, text, attach), receiver = recipient(stateDir, sender, to);
  const { view, error } = await deliver(stateDir, sender, receiver, { ...message, answer: owed.owes(stateDir, sender.id, receiver.id) || undefined }, io);
  return {
    id: to, title: view.kind === "thread" ? view.title : undefined,
    error: error && `could not be opened, and keeps your message: ${error}`, closed: view.open || error ? undefined : true,
  };
}

// What a client sends: `text` is its own, `said` is the user's, word for word.
export async function fromClient(stateDir, { from, to, text = "", said = "" }, io) {
  const name = title(from), id = mailbox.newId();
  checkLength(text, said);
  return (await deliver(stateDir, name, session(stateDir, to), { id, text, attached: said ? [{ id, text: said }] : [] }, io)).view;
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
    save(stateDir, sender, current, message);
    // The coordinator also gets how it ends. What it was sent before may have been only how far it was.
    if (!client && current.kind === "thread") owed.answered(stateDir, sender.id, receiver.id);
  }, io);
  const { error } = receiver.kind === "thread" || fromUser ? await launch(stateDir, receiver.id, io) : {};
  return { view: await changed(stateDir, receiver.id, io, { error }), error };
}
