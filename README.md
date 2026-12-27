<p align="center"><img src="apps/shell/ui/favicon.svg" width="96" alt="AION"></p>

<h1 align="center">AION</h1>

<p align="center"><b>Autonomous Intelligence Operating Network</b><br>One local control panel for every AI coding agent on your computer.</p>

![Home canvas with the AION chat](docs/home.png)

## What it does

- **AION chat**: ask or give a task, AION picks the project and starts working. Claude Code, Codex or Antigravity runs behind it, and you can switch in the middle of a chat.
- **Drop anything**: files, folders and links on a chat, a project or empty space.
- **Home canvas**: your computer in the middle, projects around it. Pan, zoom, drag cards, and save named layouts.
- **Notepad**: quick notes and project Markdown files with live preview.
- **Project panel**: run dev commands, browse and edit files, Git, logs, AI runs, tasks and disk cleanup.
- **Circuit and enclosure**: draw the board, then build a 3D printable case around it. Guide the AI or edit by hand, export 3MF and STL.
- **Firmware**: PlatformIO, ESP-IDF, Zephyr, Arduino and vendor projects. Build, flash and a serial monitor.
- **Presenter**: any agent shows you live pages in a window inside AION: charts, animations, mockups, choices to click.
- **Built in skills**: Engineering, Simulation, Lab, Signals, Chemistry, Science, Sources, Factory, Data, Documents, Research, Medical, Teaching, Memory, Network, Security, Safety, Schedule, Video, Voice, Money, Papers, Building, Site audit, Parts, Test bench and Images. All work inside AION, just ask. They start when used and sleep when idle.
- **Safety**: save a point before a change, undo it with one yes, and one check that runs tests, types, lint, design rules and a secret scan.
- **Undo for AI**: every message that can change files saves a point first, with an Undo button in the chat.
- **Schedule**: reminders, any tool later or again and again, and a note when a watched site goes down or comes back.
- **Senses and hands**: agents read and change things through one command, `node bin/aion.js`. Risky steps ask you first.
- **AI runs**: many at once in any project. Reply, stop, attach files and images.
- **Business**: orders, products, channels and goals, with AION as the advisor.
- **Templates**: React, Next.js, Expo, Flutter, FastAPI, Python, Swift, and Android.
- **Agents and extensions**: install or remove agents, MCP servers, plugins and skills across tools.
- **Insights**: cost, tokens, streaks, budgets and a token burn check.
- **Checked work**: tests and design rules run by themselves after an AI run that changed files.
- **Safe by default**: binds to `127.0.0.1` only (phone access is a separate small server you turn on, for paired phones), backs up every write, sends removals to a restorable trash.

## One identity

Every chat answers as AION, whichever agent runs it. The persona lives in `apps/ai-agents/agents/persona.md`. Ask which model is behind it and it tells you what it knows.

AION builds with its own apps first, then with tools you already have, and offers an install last. It reads the app list fresh for every message, so a new app is known right away.

What AION builds is test driven, proven, scalable, modular, secure, optimized and reliable. It sets the pass check first and shows the result.

## Requirements

- macOS (Linux and Windows partly supported)
- Node 26 or newer, no npm packages needed. The Mac app brings its own
- Rust and Xcode tools, only to build the Mac app
- Any of Claude Code, Codex or Antigravity for AI chats

## Run

```sh
git clone https://github.com/An7orAhmed/aion.git
cd aion
node server.js
```

Then open `http://localhost:9999`.

## Mac app

```sh
npm run app      # build AION.app and put it in /Applications
npm run native   # only the small page drawer, for screenshots, PDF and video
npm run app:check
```

A Tauri 2 window with the WebKit of macOS. It joins AION when the service runs, else it starts its own.

Updates stay easy. The app runs AION live from this folder (`~/.aion/source`):

| Changed | Then |
| --- | --- |
| `apps/*/ui` | Reload, `Cmd + R` |
| `core`, `apps/*/server` | Settings, Restart AION |
| `native` | `npm run app` |

Without this folder it runs the copy inside the app.

## Run as a service (macOS)

```sh
./service/install.sh     # install and start, runs at login
./service/uninstall.sh   # remove
launchctl kickstart -k gui/$(id -u)/local.aion   # restart after code changes
```

Data lives in `~/.aion`: chats, logs, backups, trash, layouts and settings.

Coming from Agent Hub, the old name? Run `./service/install.sh` once. It replaces the old service and moves `~/.agent-hub` to `~/.aion`.

## Structure

```
core/            kernel: loader, http, files, jobs
apps/<id>/       one folder per app, drop one in to add it
  app.json       name, what it does, nav, entry files
  server/ ui/ shared/ agents/ library/
~/.aion/         your data, never in git
  knowledge/ lessons/ agents/
  libraries/symbols footprints models
```

## Project docs

See `PLAN.md` for the architecture and `TASKS.md` for progress.
