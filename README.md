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
- **Presenter**: the live window of a video while Studio makes it: play the draft, pick a scene, say what to change.
- **Film engine**: 3D worlds, 2D motion, cuts, effects and own music from one short JSON. Shows your real boards and cases, drafts in seconds.
- **Speak to AION**: turn it on in Settings, General. Hold the AION bubble and say what to do, double tap it for a long message, or press the microphone in any chat box. Bangla and English, on your Mac, so listening costs no AI tokens. Drag the bubble anywhere. Switch on "Hey AION" in Settings to call it from any app, only for your voice if you teach it. It goes on in the open side chat, and "fresh start", "compact" and "clear chat" work there. The microphone buttons on Home let you keep a slow microphone like an iPhone connected, or mute AION everywhere and release the microphone completely.
- **AION Bot**: AION works in your other Mac apps and in websites in Safari, Chrome and other browsers. It reads short text about buttons and fields, so no screenshots and no moving mouse. Run `npm run desktop` once and allow "AION Bot" in System Settings, Privacy & Security. You allow it once, it asks again only before something sensitive like send, delete or pay, and Stop is in the menu bar.
- **Emulator**: AION tests your apps and websites on an Android emulator, an iPhone simulator and a web page in any size. It works with short text to save tokens and takes a small picture when it needs to see. Check it with `npm run emulator:check ios` or `android`
- **Voices**: read 28 short lines in 11 tones, then your videos speak with your own voice. Make several profiles, listen to them and the AI voices, and pick one for each speaker of a video. It stays on your Mac.
- **Live video window**: watch each scene and line while a video is made, and send notes that reach the AI at once.
- **AION works in its own window**: say "dark theme", "open my shop project" or "show backups" in the chat bubble. Anything that can change something shows a question first.
- **Vault**: keys in the macOS keychain. The AI uses them only for the hosts you allow and never sees them.
- **Built in skills**: Deploy, IoT, API tester, Bytes, Radio, Workshop, Places, Engineering, Simulation, Lab, Signals, Chemistry, Science, Sources, Factory, Data, Documents, Research, Medical, Teaching, Memory, Network, Security, Safety, Schedule, Video, Voice, Money, Papers, Building, Site audit, Parts, Test bench and Images. All work inside AION, just ask. They start when used and sleep when idle.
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

- macOS 13.3 or newer for the app
- Any of Claude Code, Codex or Antigravity for AI chats
- Rust, Xcode tools and Node 26, only to build the app

## Install

```sh
git clone https://github.com/An7orAhmed/aion.git
cd aion
npm run app
```

It builds `AION.app`, puts it in `/Applications` and brings its own Node. No npm packages, no Chrome.

- Closing the window keeps AION working, `Cmd + Q` stops it with its chats and commands
- Schedules and phone access work while the app is open
- Links open in your browser, downloads go to Downloads, notifications come from macOS

## Update and add features

The app runs AION live from the cloned folder, its place is in `~/.aion/source`. Without that folder it runs the copy inside the app.

| Changed | Then |
| --- | --- |
| `apps/*/ui` | Reload, `Cmd + R` |
| `core`, `apps/*/server` | Settings, Restart AION |
| `native` | `npm run app` |

| Command | Does |
| --- | --- |
| `npm test` | all tests |
| `npm run check` | app borders and tools |
| `npm run app:check` | the built app: window, popups, downloads, start and stop |
| `npm run desktop:check` | AION Bot in the real Safari, Chrome and Calculator, on its own test page |
| `npm run ear:check` | Hey AION with made voices, the real speech engine and voice check |
| `npm run native` | only the page drawer and the Mac helper |

## Without the app

```sh
node server.js               # then open http://localhost:9999
./service/install.sh         # or as a macOS service, starts at login
./service/uninstall.sh       # remove the service
```

Linux and Windows are partly supported this way, without screenshots, PDF and video.

Data lives in `~/.aion`: chats, logs, backups, trash, layouts and settings. Chats without a project, videos, voices, notes, presenter pages and temp files are in `~/Public/AION`, Settings, General changes the place.

## Structure

```
core/            kernel: loader, http, files, jobs
native/          Mac app: app (Tauri 2 window), render (WebKit page drawer)
apps/<id>/       one folder per app, drop one in to add it
  app.json       name, what it does, nav, entry files
  server/ ui/ shared/ agents/ library/
~/.aion/         your data, never in git
  knowledge/ lessons/ agents/
  libraries/symbols footprints models
```

## Project docs

See `PLAN.md` for the architecture and `TASKS.md` for progress.
