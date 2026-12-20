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
| Post | A user's prompt or a standalone chat reply, not a tool step. |
| Update | A copy of a post or peer message, a message from a thread, or a notice about its state. The coordinator can act or stay silent. |
| Mailbox | Where one recipient’s mail waits. Each session has one. Each client has one across sessions in the same state folder. |
| Project log | The project's messages, prompts and thread replies in full. |
| Title | A session's name, 1 to 80 printable characters. Use titles with the user and ids in tool calls. Titles may repeat. `titleSource` says who set it: `placeholder` (nobody yet), `agent` or `user`. An agent cannot change a title the user set. Names that core uses itself, such as `user`, `coordinator`, `thread-3` or `client:voice`, are refused. |

Rules for every call:

- A call that breaks a rule throws with the reason, and nothing is saved. An agent that does not start breaks no rule: the call answers with the session, `failed` and with the reason in `error`.
- `receive` and `listen` wait for client mail. Only `thread_resolve` waits for an agent to finish.
- A call takes `options` and, when needed, `io`. `io.adapter` is the adapter, handed in by the caller. `listen` takes a handler instead of `io`. `options.stateDir` is optional; the default is `$PROJECTS_STATE_DIR`, else `${XDG_STATE_HOME:-~/.local/state}/herdr-projects`.

## Who hears what

- What an agent says appears in its own chat. To reach a peer or a client, it uses `message_send`. Nobody is sent an automatic reply, not even when a job finishes or a session closes.
- A coordinator follows all its threads. It gets each user submission as it happens, each standalone reply, and messages from threads to peers and clients. It does not get a second copy of mail it sent or received itself.
- A copy gives up to 1,500 characters of the text and of each attachment. Longer copies carry `cut`, such as `cut="1500 of 95010"` for a longest part of 95,010 characters. `message_read` gives the original in full. Even so, a large burst of mail can exceed a model's context window.
- These updates can wake the coordinator. They don't appear in its chat. One wake can cover several updates. The coordinator can end with `no_reply` without posting, adding news or starting another agent.
- A run can have several posts. A command, a tool call and its preamble, a job notification, thinking and an empty turn are not posts. No idle or last-words report follows a post. Ending a turn says nothing about whether the work is finished.

## When work stops

- An error during a run, an agent dying at work or a dialog in a thread alerts the coordinator. A failed launch is reported to the caller instead; queued mail stays put. A failure notice carries up to 1,000 characters of the error. A coordinator whose own run failed reads further failure notices without starting another run for them.
- Esc, closing, resolving and deleting a thread tell the coordinator quietly. What the coordinator did itself needs no notice. A notice never repeats the thread's last words or a tool call.
- `/reload`, `/new` and `/fork` in pi cut off background work. If the thread was waiting for it, the coordinator gets an `interrupted` update.
- Direct mail not yet received still wakes a session after Esc or when it reopens. Old copies and notices do not. Resolving a session sets aside its pending mail, so opening it to read it starts nothing.
- Core notices that an agent died when anyone lists, opens or writes to that session, and at once while its coordinator is open. When a coordinator's agent dies, its threads go on.
- After a restart of herdr or the computer, herdr brings back the open sessions with a saved conversation. A session that was at work has failed; the restart itself starts no turn.
- Agents end in any order, so core goes by what herdr says of their terminals afterwards. A terminal that the user closed in herdr closes its session, and a coordinator's threads with it.

## Messages

| Sender | May send to |
|---|---|
| A client | Any session |
| A coordinator | Its threads and known clients |
| A thread | Its coordinator, the other threads of its project and known clients |
| A plain session | Known clients |

- A text is 1 to 100,000 characters. A client supplies `userText`, `text` or both. Each supplied part must be a nonblank string within that limit.
- Sending means queued, not read or acted on. Direct mail wakes an idle agent and reaches a working one before its next step. A coordinator handles thread updates together or after its current request.
- A message opens a closed thread. Any other closed session opens for the user's words only; other mail waits until it is opened.
- A resolved session is made active again by the user's words, by a message from its coordinator, and for a coordinator also by one from its threads. A message from anyone else is refused.

A message in `receive`: `{type: "message", id, from, fromTitle?, session, to, text, created}`. A notice to the coordinator: `{type: "thread", id, from, fromTitle, state, text, created}`. `from` and `to` are `user`, `coordinator`, the id of a thread or a plain session, or a `client:<name>` address. `session` is the sending session's id.

What an agent reads:

```
<message id="message-4f2a91c0" from="thread-3" from_title="Parser">
<attached from="user" id="message-0c1d2e3f">
the user's exact words
</attached>
the sender's text
</message>

<message id="…" from="user" to="thread-3" to_title="Parser">
<attached from="user" id="…">
the user's words in the thread
</attached>
</message>

<thread id="thread-3" title="Parser" state="blocked">
A dialog is open in its terminal. Only the user can answer it.
</thread>

<typed id="message-7a8b9c0d">
the first words of what the user typed next to it…
</typed>
```

A `<message>` with a `to` is a copy. A `<thread>` notice reports `blocked`, `failed`, `interrupted`, `stopped`, `closed`, `resolved` or `deleted`. Neither the end of a reply nor an idle thread means the assignment is finished.

Only core writes these tags. In every other text that core gives an agent, except a title in its instructions, their `<` is shown as `&lt;`.

## What a client can ask: `core/client.mjs`

A client runs `command ACTION 'JSON'`, or gives the JSON on standard input. The command is `bin/control` in the state folder, and works on that folder. It prints one JSON object (`listen`: one per line); an error prints `projects: message` on stderr and exits 1.

A session's terminal carries labels that a client reads:

| Label | Says |
|---|---|
| `projects.control` | `{version: 5, command}`: the command a client runs. |
| `projects.session` | The session this terminal runs, or waits for while that session is closed. |
| `projects.changed` | When the session last changed. A thread without a terminal sets it on its coordinator's. |

An action answers with the session as it is now, unless its row says otherwise:

```
id, kind, project (not for plain), title, titleSource, folder, resolved, rank,
space, terminal (where herdr shows it, or last did), open,
state, since (when that began), error?, last? (what it last said or did), context? (percent full),
running (names of its jobs and subagents), unread (mail not set aside), news
```

`errors`, where an answer lists things, is `[{id, error}]`: the records or mail files that could not be read.

| Action | Options | What it does |
|---|---|---|
| `list` | | `{sessions, errors?}`: each coordinator, then its threads with unresolved ones first, then plain sessions; lowest rank first. |
| `send` | `client`, `to` (a session id), `userText?`, `text?` | Queues a message for the session. Only `userText` is the user's own words. `text` is from the program. |
| `receive` | `client` | Waits for the oldest pending message, removes it and returns the message itself. |
| `listen` | `client` | Keeps receiving messages, one at a time. The command writes each as one JSON line. |
| `open` | `id`, `space?` | Opens a closed session: in `space`, else where its project is or last was. Only this one. |
| `close` | `id` | Closes the session, and a coordinator's threads. |
| `seen` | `id` | `{}`: the user has seen its news. |
| `shown` | `from` (a unique display name, not a messaging address), `id`, `shown` (true or false) | Whether this client has the session on screen. A thread that its coordinator resolves while a client shows it stays open. A resolved session closes when the last client that showed it says `false`. |
| `rename` | `id`, `title` | Sets the title, as the user's. |
| `order` | `id`, `rank` | Sets its rank. |
| `delete` | `id` | `{deleted}`: closes the session and removes it with its conversation and mailbox; for a coordinator also its threads and the project log. |
| `create-project` | `title`, `folder` (absolute, or from `~`) | Makes a project in a space of its own, and opens it. |
| `create-thread` | `id` (the coordinator), `title?`, `folder?` | Makes a thread with no first message, and opens it. |
| `resolve` | `id` | Marks the session resolved and closes it. A coordinator's threads are closed too, and stay as they were. |
| `unresolve` | `id` | Marks it unresolved. It stays closed if it was. |

### Client messages

Here `control` means the `bin/control` command in the state folder. A trusted local app can start a listener and read its stdout one line at a time:

```sh
control listen '{"client":"voice"}'
```

Choose a session id from `control list '{}'`. When the user speaks, make a separate call:

```sh
control send '{"client":"voice","to":"thread-3","userText":"I’m in the kitchen. How far along are we?"}'
```

The agent sees `from="client:voice"` and the user's words in `<attached from="user">`. It can answer in chat and use `message_send` to `client:voice` for the answer or a later update. Each explicit send gives the listener one line. The `session` is where to send a follow-up:

```json
{"type":"message","id":"message-4f2a91c0","from":"thread-3","fromTitle":"Parser","session":"thread-3","to":"client:voice","text":"All tests passed.","created":"2026-01-01T10:00:00.000Z"}
```

- For just one message, run `control receive '{"client":"voice"}'` **instead**. It waits if the mailbox is empty, prints one message and exits. Stop a waiting command or listener by terminating it.
- A client's first valid `send`, `receive` or `listen` establishes its address. Use 1–63 lowercase ASCII letters, digits, underscores or dashes, starting with a letter or digit. The name identifies a mailbox, not an authenticated principal. Any session in this state folder can write to a known address. Deleting a session does not remove client mail.
- No chat, state or failure goes to a client automatically. Check the `send` result for launch errors and `list` for the current state. The agent follows the user when they change where they want to hear from it. The listener can stay open.
- While an agent is busy, a client message can reach it before an earlier prompt queued in pi. Don't rely on submission order across the two inputs.
- In Node, use `await receive({client: "voice"})` or `await listen({client: "voice"}, message => speak(message.text))` from `core/client.mjs`. The listener awaits each handler before taking the next message and rejects if the handler throws. An optional `signal` (an `AbortSignal`, Node only) cancels the wait.
- Both calls consume the same mailbox, not a broadcast. Taking a message counts as reading it. A handler failure, broken pipe or crash can lose a message already taken, including lines buffered in the pipe. Nothing is replayed. Messages not yet taken stay queued. An unreadable message stops the call and stays on disk. Repair or move the named file out of `mailboxes/client:<name>` in the state folder before resuming.

## What an agent can ask: `core/agent.mjs`

`tools` is the list: `name`, `label`, `description`, `parameters` and `output` (JSON Schema) and `kinds`, the kinds of session that have the tool. `act({id, tool, args}, io)` runs one for the session `id` and answers `{text, value}`: what the agent reads, and the same as data. `instructions({id})` is what the agent is told.

| Tool | Kinds | Takes | Does |
|---|---|---|---|
| `thread_start` | coordinator | `title`, `instruction`, `folder?`, `model?`, `thinking?`, `attach?` | Makes a thread, sends it the instruction and opens it. Folder, model and thinking are the coordinator's unless given. |
| `thread_list` | coordinator, thread | `state?` | The threads of its project. Resolved ones are only counted, unless asked for. |
| `thread_read` | coordinator, thread | `id` | The newest part of a thread's conversation, and the file that holds all of it. |
| `thread_stop` | coordinator | `id` | Closes a thread and everything it runs. |
| `thread_resolve` | coordinator | `id` | Resolves a thread and closes it, or lets `shown` close it. Allows up to 20 seconds for work, a prompt or pending mail to finish. Refuses if the thread is still busy, runs a job or subagent, or is closed with unread mail. |
| `message_send` | all | `to` (one or a list), `text`, `attach?` | Sends a message. Only messages to other agents can `attach` ids of what the user said in this project. For each recipient it gives the id, the thread title when available, and what happened: sent, waiting for the user to open the session, kept after a failed launch, or refused. A refusal does not stop the other deliveries. |
| `message_read` | coordinator, thread | `id` | One message of its project, in full. |
| `no_reply` | coordinator | | Ends a turn on thread activity without a visible reply. The extension accepts it only by itself, never to answer a direct request. |
| `title_set` | all | `title` | Sets its own title. |

A thread in an answer is `{id, title, state, state_seconds, error?, context?, running?, last?}`. `running` is how many jobs and subagents it has.

## What the extension tells core: `core/extension.mjs`

| Function | Options | When, and what core does |
|---|---|---|
| `enter` | `terminal`, `pid`, `conversation`, `folder`, `env`, `replaced?` | The agent started, or changed its conversation. Answers `{session}`: the session this is. |
| `leave` | `terminal`, `pid` | The user quit the agent; not when it reloads, changes its conversation or is ended by a signal. The session is closed, and a coordinator's threads with it. |
| `current` | `id` | `{session?}` as it is now. |
| `navigation` | `id` | If there is a local herdr socket, returns a function that takes a thread id. On a user click it asks Projects to open that thread from this session. The app checks that the source is visible and focused and both belong to the same project. |
| `project` | `id`, `title?` | The user asked for a project. A plain session becomes a coordinator. Answers `{session}`. |
| `named` | `id`, `title` | The user named the session inside the agent. Answers `{session}`. |
| `mail` | `id` | `{items, prompting, errors?}`: what waits in the mailbox, oldest first. Each has `content`, what the agent reads, `update` for coordinator updates, and `aside` when it should wake nobody. `prompting` says the user has submitted a prompt that has not yet started. |
| `stored` | `id`, `ids` | The conversation holds these. Core removes them from the mailbox. |
| `typed` | `id`, `text` | The user typed a prompt. In a project core logs it and answers `{id, content}`, the `<typed>` line for the conversation. |
| `started` | `id` | A run began. |
| `doing` | `id`, `activity` | Any of `last`, `context`, `model`, `thinking` and `running`: `[{name, holds}]`, where `holds` says the agent waits for it. |
| `posted` | `id`, `text` | A standalone reply, before the next message is taken. One run can have several. Words alongside a tool call or cut short by an output limit are not a reply. |
| `ended` | `id`, `state`, `error?` | A run ended `idle`, `failed` or `stopped`. Only a failure has an error. |
| `watch(options, changed)` | `id` | Calls `changed` when mail comes or goes, and once with an error when it can no longer tell. Answers a function that stops it. |
| `follow(options, failed, io)` | `id` | For a coordinator: notices threads whose agent dies or whose dialog needs the user. Answers a function that stops it. |

`session` is `{id, kind, project?, title, titleSource}`. `terminal` is `$HC_TERMINAL_ID`, `pid` the agent's process, `folder` its working folder and `env` its environment. `conversation` is an object with the agent's own `id` for the conversation, plus whatever its adapter needs. `replaced` says the conversation took the place of the one before in the same session.

Which session an agent is, the first that applies:

1. The session core opened this terminal for.
2. The session this terminal already runs, when the conversation is the same or `replaced`.
3. The session the conversation belongs to.
4. A new plain session.

A session the terminal ran before is closed. A plain session with no conversation to resume and no mail is removed when it closes this way or when its agent is gone. Even set-aside or unreadable mail keeps the session.

What the extension does with mail:

- It gives an idle agent its mail at once, and a working agent its direct mail before its next step. Earlier updates come with the request. Other updates wait for a queued prompt or the current run to finish. Only a run that began on a thread update can end silently with `no_reply`, and only until it takes a direct request.
- A mail wake waits up to one minute for a submitted prompt to start; longer preparation can still race a wake.
- What waits `aside` starts no turn; it goes along with the next one.
- It tells core `stored` once the conversation holds the mail on disk. A matching message id already in the conversation prevents a second delivery. That is not a guarantee that an interrupted agent acted on the message.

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
