# The contract

Everything core can be asked, and by whom.

| Part | Its job |
|---|---|
| The agent | The program that runs in a terminal and holds a conversation. pi is the first. |
| The extension | Runs inside the agent. Tells core what happens there, gives the agent its tools and instructions, and hands it its mail. |
| The adapter | Says how to start, resume, read and remove a conversation of that agent. |
| Core | Keeps the sessions, the mailboxes and the project logs, and enforces every rule. It is code that runs inside whoever calls it, not a running program. |
| herdr | Runs the terminals. Core asks it which terminal runs what, and to start and end them. |
| A client | Acts for the user from outside an agent: the sidebar, a phone, a script. |

| Word | What it means |
|---|---|
| Session | What core keeps for one agent: an id, a kind, a title, a folder, a mailbox and at most one conversation. |
| Kind | `plain`, `coordinator` or `thread`. |
| Project | A coordinator and its threads. A session's `project` is its coordinator's id. |
| Open | Its agent runs in a terminal, or is being started in one. Whether the user sees that terminal is something else: see `shown`. |
| Space | Where herdr keeps the terminals of a project: a group of tabs in its own sidebar. |
| State | The first that fits. `blocked`: a dialog is open in its terminal. `working`: it is in a turn, is starting, or waits for a command or a subagent. `resolved`: finished and kept, also while it is open to be read. `failed`: its last turn ended in an error, or its agent did not start or ended while it was working. `idle`: nothing happens until someone writes to it. `closed`: not open. |
| News | The session said something to the user that the user has not seen. |
| Message | Text from one sender to one recipient. Every message has an id. |
| Attached | The user's own words inside a message, word for word. |
| Answer | A message from a thread to another thread that it owes one. A message to its coordinator never counts as one. |
| Ending | What everyone else gets who is owed an answer: the session's state and its last words. |
| Mailbox | Where messages and endings for one recipient wait. Every session has one; the user has one. |
| Project log | Every message of a project, every prompt the user typed in it and each thread's answer to it, in full. |
| Title | A session's name, 1 to 80 printable characters. Use titles with the user and ids in tool calls. Titles may repeat. `titleSource` says who set it: `placeholder` (nobody yet), `agent` or `user`. An agent cannot change a title the user set. Names that core uses itself, such as `user`, `coordinator` or `thread-3`, are refused. |

Rules for every call:

- A call that breaks a rule throws with the reason, and nothing is saved. An agent that does not start breaks no rule: the call answers with the session, `failed` and with the reason in `error`.
- No call waits for an agent, except `collect` and `thread_resolve`.
- A call takes `options` and `io`. `io.adapter` is the adapter, handed in by the caller. `options.stateDir` is optional; the default is `$PROJECTS_STATE_DIR`, else `${XDG_STATE_HOME:-~/.local/state}/herdr-projects`.

## Who gets an answer

Whoever writes to a session gets an answer or an ending, as far as the table below says. The session owes it from the moment the message is in its mailbox. An answer asks for no answer.

An ending comes when the session fails or closes, or when it ends a turn and nothing it waits for can still come: a command, a subagent, mail, or an answer from another session. Sessions that wait only for each other wait for nothing.

| Who wrote | Who owes an answer |
|---|---|
| A coordinator or a thread | The thread it wrote to. A coordinator owes other sessions nothing. |
| A client, with words of the user | Whoever it wrote to, coordinator included. |
| A client, with text of its own | Nobody. |

- A session that fails tells everyone it owes, and also its coordinator, or the user when it has none. That does not wake a session whose own last turn failed: it reads it in its next turn.
- Closing, resolving or deleting a session tells everyone it owes, except the coordinator when that did it. Otherwise the coordinator gets a copy at least.
- Who was told that a session ended is not told twice: what they had written stays in its mailbox as a copy.
- When the user stops a session with Esc, nobody is told that its turn ended: how it goes on is up to the user. A thread's coordinator gets a copy that says it was stopped. New mail still wakes it, also mail that came before the Esc. Whom it owes is told at the end of a later turn.
- `/reload`, `/new` and `/fork` in pi end what a session was waiting for, so whoever it owes gets an ending.
- A session that opens gets copies of what ended while it was closed. Opening starts no turn for that.
- Once a session is resolved, nothing in its mailbox wakes it. So opening it to read it starts nothing, and it stays resolved.
- Core notices that an agent died when anyone lists, collects, or opens or writes to that session, and at once while its coordinator is open. When a coordinator's agent dies, its threads go on.
- After a restart of herdr or the computer, herdr brings back every session that was open. No turn starts, and a session that was at work has failed. One that had not finished a first answer stays closed: its agent has saved no conversation yet.
- Agents end in any order, so core goes by what herdr says of their terminals afterwards. A terminal that the user closed in herdr closes its session, and a coordinator's threads with it.

## Messages

| Sender | May send to |
|---|---|
| A client | Any session |
| A coordinator | Its own threads |
| A thread | Its coordinator, and the other threads of its project |

- An agent does not send messages to the user: what it says in its chat is for them. When the user wrote through a client, what it says goes to `collect` too, until that is answered.
- A text is 1 to 100,000 characters. Only an ending can be empty: that of a turn that ended without words. A client's `text` may be empty when it gives `said`.
- A message wakes an idle agent, and reaches a working one before its next step.
- A message opens a closed thread. Any other closed session opens for the user's words only; other mail waits until it is opened.
- A resolved session is made active again by the user's words, by a message from its coordinator, and for a coordinator also by one from its threads. A message from anyone else is refused.
- A coordinator gets copies of what the user types in its threads, what they answer, and what they send each other with `message_send`. An answer that a thread gives another by ending its turn is not copied. A copy has the first 200 characters, also of each attached part, and wakes nobody.

A message in `collect`: `{type: "message", id, from, fromTitle?, session, to: "user", text, created}`. An ending that an agent gets: `{type: "thread", id, from, fromTitle, state, text, created}`. The user gets an ending as a message whose text starts with the state, such as `failed: …`; after a turn that ended well it is only the text. `from` and `to` are `user`, `coordinator`, the id of a thread or a plain session, or a client's name. `session` is the sending session's id.

What an agent reads:

```
<message id="message-4f2a91c0" from="thread-3" from_title="Parser">
<attached from="user" id="message-0c1d2e3f">
the user's exact words
</attached>
the sender's text
</message>

<message id="…" from="user" to="thread-3" to_title="Parser" cut="200 of 5120">
<attached from="user" id="…">
a copy: the first 200 characters…
</attached>
</message>

<thread id="thread-3" title="Parser" state="idle">
its last words
</thread>

<typed id="message-7a8b9c0d">
the first words of what the user typed next to it…
</typed>
```

The state of a `<thread>` is `idle`, `blocked`, `failed`, `stopped`, `closed`, `resolved` or `deleted`.

Only core writes these tags. In every other text that core gives an agent, except a title in its instructions, their `<` is shown as `&lt;`.

## What a client can ask: `core/client.mjs`

A client runs `command ACTION 'JSON'`, or gives the JSON on standard input. The command is `bin/control` in the state folder, and works on that folder. It prints one JSON object; an error prints `projects: message` on stderr and exits 1.

A session's terminal carries labels that a client reads:

| Label | Says |
|---|---|
| `projects.control` | `{version: 4, command}`: the command a client runs. |
| `projects.session` | The session this terminal runs, or waits for while that session is closed. |
| `projects.changed` | When the session last changed. A thread without a terminal sets it on its coordinator's. |

An action answers with the session as it is now, unless its row says otherwise:

```
id, kind, project (not for plain), title, titleSource, folder, resolved, rank,
space, terminal (where herdr shows it, or last did), open,
state, since (when that began), error?, last? (what it last said or did), context? (percent full),
running (names of its jobs and subagents), unread (messages that still wake it), news
```

`errors`, where an answer lists things, is `[{id, error}]`: the records or mail files that could not be read.

| Action | Options | What it does |
|---|---|---|
| `list` | | `{sessions, errors?}`: each coordinator, then its threads with unresolved ones first, then plain sessions; lowest rank first. |
| `send` | `from`, `to` (a session id), `said?`, `text?` | Sends a message. `from` is the client's name, `said` the user's words, `text` its own. |
| `collect` | `taken?` (ids), `wait?` (seconds) | `{messages, errors?}`: the mail waiting for the user, oldest first, after removing what `taken` names. With `wait`, it answers when mail is there, or after that time. |
| `open` | `id`, `space?` | Opens a closed session: in `space`, else where its project is or last was. Only this one. |
| `close` | `id` | Closes the session, and a coordinator's threads. |
| `seen` | `id` | `{}`: the user has seen its news. |
| `shown` | `from` (a name that only this client has), `id`, `shown` (true or false) | Whether this client has the session on screen. A thread that its coordinator resolves while a client shows it stays open. A resolved session closes when the last client that showed it says `false`. |
| `rename` | `id`, `title` | Sets the title, as the user's. |
| `order` | `id`, `rank` | Sets its rank. |
| `delete` | `id` | `{deleted}`: closes the session and removes it with its conversation and mailbox; for a coordinator also its threads and the project log. |
| `create-project` | `title`, `folder` (absolute, or from `~`) | Makes a project in a space of its own, and opens it. |
| `create-thread` | `id` (the coordinator), `title?`, `folder?` | Makes a thread with no first message, and opens it. |
| `resolve` | `id` | Marks the session resolved and closes it. A coordinator's threads are closed too, and stay as they were. |
| `unresolve` | `id` | Marks it unresolved. It stays closed if it was. |

## What an agent can ask: `core/agent.mjs`

`tools` is the list: `name`, `label`, `description`, `parameters` and `output` (JSON Schema) and `kinds`, the kinds of session that have the tool. `act({id, tool, args}, io)` runs one for the session `id` and answers `{text, value}`: what the agent reads, and the same as data. `instructions({id})` is what the agent is told.

| Tool | Kinds | Takes | Does |
|---|---|---|---|
| `thread_start` | coordinator | `title`, `instruction`, `folder?`, `model?`, `thinking?`, `attach?` | Makes a thread, sends it the instruction and opens it. Folder, model and thinking are the coordinator's unless given. |
| `thread_list` | coordinator, thread | `state?` | The threads of its project. Resolved ones are only counted, unless asked for. |
| `thread_read` | coordinator, thread | `id` | The newest part of a thread's conversation, and the file that holds all of it. |
| `thread_stop` | coordinator | `id` | Closes a thread and everything it runs. |
| `thread_resolve` | coordinator | `id` | Resolves a thread and closes it, or lets `shown` close it. One that is working, or has mail or a prompt to start on, gets 20 seconds to finish; then, or while it still runs something, the call is refused. |
| `message_send` | coordinator, thread | `to` (one or a list), `text`, `attach?` | Sends a message. `attach` takes ids of what the user said in this project. For each recipient it gives the id, the thread title when available, and what happened: sent, waiting for the user to open the session, kept after a failed launch, or refused. A refusal does not stop the other deliveries. |
| `message_read` | coordinator, thread | `id` | One message of its project, in full. |
| `title_set` | all | `title` | Sets its own title. |

A thread in an answer is `{id, title, state, state_seconds, error?, context?, running?, last?}`. `running` is how many jobs and subagents it has.

## What the extension tells core: `core/extension.mjs`

| Function | Options | When, and what core does |
|---|---|---|
| `enter` | `terminal`, `pid`, `conversation`, `folder`, `env`, `replaced?` | The agent started, or changed its conversation. Answers `{session}`: the session this is. |
| `leave` | `terminal`, `pid` | The user quit the agent; not when it reloads, changes its conversation or is ended by a signal. The session is closed, and a coordinator's threads with it. |
| `current` | `id` | `{session?}` as it is now. |
| `project` | `id`, `title?` | The user asked for a project. A plain session becomes a coordinator. Answers `{session}`. |
| `named` | `id`, `title` | The user named the session inside the agent. Answers `{session}`. |
| `mail` | `id` | `{items, errors?}`: what waits in the mailbox, oldest first. Each has `content`, what the agent reads, and `aside` when it should wake nobody. |
| `stored` | `id`, `ids` | The conversation holds these. Core removes them from the mailbox. |
| `heard` | `id`, `item` | The agent starts on this message. Core remembers who is owed an answer once it is out of the mailbox. |
| `typed` | `id`, `text` | The user typed a prompt. In a project core logs it and answers `{id, content}`, the `<typed>` line for the conversation. |
| `started` | `id` | A turn began. |
| `doing` | `id`, `activity` | Any of `last`, `context`, `model`, `thinking` and `running`: `[{name, holds}]`, where `holds` says the agent waits for it. |
| `ended` | `id`, `state`, `text` | A turn ended `idle`, `failed` or `stopped`, with its last words. Core tells whoever is owed. |
| `watch(options, changed)` | `id` | Calls `changed` when mail comes or goes, and once with an error when it can no longer tell. Answers a function that stops it. |
| `follow(options, failed, io)` | `id` | For a coordinator: notices threads whose agent dies or whose dialog needs the user. Answers a function that stops it. |

`session` is `{id, kind, project?, title, titleSource}`. `terminal` is `$HC_TERMINAL_ID`, `pid` the agent's process, `folder` its working folder and `env` its environment. `conversation` is an object with the agent's own `id` for the conversation, plus whatever its adapter needs. `replaced` says the conversation took the place of the one before in the same session.

Which session an agent is, the first that applies:

1. The session core opened this terminal for.
2. The session this terminal already runs, when the conversation is the same or `replaced`.
3. The session the conversation belongs to.
4. A new plain session.

A session the terminal ran before is closed. A plain session with no conversation to resume and no mail is removed when it closes this way or when its agent is gone.

What the extension does with mail:

- It gives an idle agent its mail at once, and a working agent its mail before its next step.
- What waits `aside` starts no turn; it goes along with the next one.
- It tells core `stored` once the conversation holds the mail, and not before. Mail that the conversation already holds is not given again. So a message is never lost and never given twice.

## What core asks the adapter

| Part | What it is |
|---|---|
| `variables` | Names of the environment variables the agent needs. Core takes their values from `enter` and opens agents with them. |
| `start(settings)` | The command for a new conversation, on `settings.model` and `settings.thinking` where given. |
| `resume(conversation)` | The command that resumes a conversation, or nothing when it cannot be resumed. |
| `read(conversation)` | `{text, file}`: its newest part, and the file that holds all of it. |
| `remove(conversation)` | Removes a conversation. |

## What other pi extensions can say

An extension that keeps something running for the agent emits it, so that the session counts as `working` while the agent waits for it: `pi.events.emit("running", { of: "job", list: [{ name: "job-3 (npm test)", holds: true }] })`. pi-background and pi-subagents do.
