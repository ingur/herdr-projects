<p align="center">
  <h1 align="center">herdr-projects</h1>
</p>

![herdr-projects](preview.png)

<p align="center">
  Projects for <a href="https://pi.dev">pi</a> in <a href="https://herdr.dev">herdr</a>: one main chat (the coordinator) and a thread for each task.
  Inspired by <a href="https://code.claude.com/docs/en/claude-projects">projects</a> in Claude.
</p>

## Features

- The coordinator starts threads for focused discussions and tasks, and routes follow-ups to the same thread
- Work through the coordinator or talk directly in any thread
- The coordinator follows each thread, brings you results and stays out of conversations you're already having
- Files, changes and terminals next to your chats
- Projects and threads come back after a restart

## Install

Requires herdr 0.1.21+ (with `hc` 0.1.23+), pi 1.10+ and Node 22.19+ on Linux or macOS.

```sh
pi install git:github.com/ingur/herdr-projects
node ~/.pi/agent/git/github.com/ingur/herdr-projects/app/install.mjs  # adds Projects to herdr
```

To update, finish outstanding work and drain client mail with the old version. Stop all agents and clients, run `pi update --extensions` and the installer (the second line) again, then restart with updated clients. Don’t mix versions; old mail isn't moved into client mailboxes.

> [!TIP]
> Works well with [pi-background](https://github.com/ingur/pi-background) and [pi-subagents](https://github.com/ingur/pi-subagents).

## Quick Start

1. Press `alt-shift-s` (`cmd-shift-s` on macOS) to open Projects.
2. Click `+`, name your project and pick a folder.
3. Type what you want to do.

In a **To** row, click a thread title or its open icon to go there. Click elsewhere on the row to expand or collapse the message. Thread links work in fullscreen pi on the same computer as herdr.

Right-click a project or thread to rename, close or delete it. To turn an open pi session into a project, type `/projects new` in it.

## Shortcuts

| Linux | macOS | Action |
| --- | --- | --- |
| `alt-shift-s` | `cmd-shift-s` | switch between Projects and your own layout |
| `alt-h/j/k/l` | `cmd-alt-←/↓/↑/→` | move between the coordinator, thread and terminals |
| `alt-1` … `alt-9` | `ctrl-1` … `ctrl-9` | go to a project |
| `ctrl-1` … `ctrl-9` | `cmd-1` … `cmd-9` | go to the coordinator or a thread |
| ``ctrl-` `` | ``ctrl-` `` | show or hide the terminal |

Your own herdr shortcuts work here too: a new tab is a new terminal, the next space is the next project. After changing them, run the installer again.

## Good to know

- A red `!` means an agent needs you, a blue dot means there is something new to read.
- The coordinator sees up to 1,500 characters per part of each copy and can read the original. A prompt and its reply can each use a coordinator model turn, even when it stays silent.
- Writing a client? [Send user input and listen for replies](CONTRACT.md#client-messages). Agents choose when to send to your client; chats are not forwarded automatically.
- Right-click a thread to resolve it when it's done. You can always open it again.
- Agents don't see variables you only set in one terminal, such as an API key. Put those in your shell profile.
- Projects are stored in `~/.local/state/herdr-projects`, not in your repo.

## Uninstall

1. In `~/.config/herdr-app`, delete `mods/projects` and `layouts/Projects.json`.
2. In `keys.json`, remove `layout:Projects` and the line with `layout.switch:Projects`.
3. Run `pi remove git:github.com/ingur/herdr-projects`.
4. Restart herdr.

## Development

```sh
dev/try-herdr  # a separate herdr window that runs this checkout
npm run check
npm test
dev/mail       # real pi and hc, scripted model; needs pi-background and pi-subagents alongside this repo
```

[CONTRACT.md](CONTRACT.md) describes the full API.
