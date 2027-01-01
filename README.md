<p align="center"><img src="apps/shell/ui/favicon.svg" width="96" alt="AION"></p>

<h1 align="center">AION</h1>

<p align="center"><b>Autonomous Intelligence Operating Network</b><br>One local control panel for every AI coding agent on your computer.</p>

![Home canvas with projects around your computer](docs/home.png)

| | |
| --- | --- |
| ![Circuit designer](docs/board.png) | ![The board in 3D](docs/board-3d.png) |
| Draw schematics and boards, or let AION do it | See the board with its real parts |
| ![Case designer](docs/case.png) | ![Personal page](docs/personal.png) |
| A printable case around the board | CVs, letters, skills, projects and websites |
| ![Agents](docs/agents.png) | ![Business canvas](docs/business.png) |
| Every agent on your computer in one place | Orders, products, channels and goals |

## Quick start

1. [Install one agent](#install-an-agent) and sign in
2. [Install AION](#install-aion)
3. Press the AION bubble and say what you want

## Features

**Chat and agents**
- **AION chat**: ask or give a task, AION picks the project and starts. Claude Code, Codex or Antigravity runs behind it, switch in the middle of a chat
- **AI runs**: many at once in any project. Reply, stop, attach files and images
- **Undo for AI**: a point is saved before a message that can change files, with an Undo button in the chat
- **Checked work**: tests and design rules run by themselves after a run that changed files
- **Agents and extensions**: install or remove agents, MCP servers, plugins and skills
- **Insights**: cost, tokens, streaks, budgets and a token burn check
- **Memory**: comes with lessons, and learns yours on your computer

**Your computer**
- **Home canvas**: projects around your computer. Pan, zoom, drag cards, save layouts, drop files, folders and links anywhere
- **Project panel**: dev commands, files, Git, logs, tasks and disk cleanup
- **AION Bot**: works in your other Mac apps and in websites through short text, no screenshots and no moving mouse. Run `npm run desktop` once and allow "AION Bot" in System Settings, Privacy & Security
- **AION works in its own window**: say "dark theme" or "show backups". A change shows a question first
- **Speak to AION**: hold the bubble, or say "Hey AION". Your words show while you speak. Bangla and English, heard on your Mac. Turn it on in Settings, General
- **Phone**: chats and projects on a paired phone in the same network
- **Notepad and Painter**: notes with live preview, diagrams that stay editable
- **Schedule**: reminders, any tool again and again, a note when a watched site goes down

**Build things**
- **Circuit designer**: schematic with live simulation, also with your firmware in the chip, the same run live on the 3D board (voltage, current, heat, magnetic field, harmonics), PCB, routing, checks, Gerber, BOM and KiCad export
- **Enclosure designer**: a 3D printable case around the board, 3MF and STL
- **Firmware**: PlatformIO, ESP-IDF, Zephyr and Arduino. Build, flash and a serial monitor
- **Templates**: React, Next.js, Expo, Flutter, FastAPI, Python, Swift and Android
- **Emulator**: tests your apps and websites on Android, iPhone and any web size
- **Deploy**: Vercel or your own server over SSH, then a check that it works

**Create and manage**
- **Studio**: films from one short JSON with 3D worlds, music, captions and voices, also your own voice. Watch and steer it in a live window
- **Personal**: job applications with company check, CV, letter and interview guide, CVs, cover letters, experience, skills, projects and websites, with PDF export. Public repos come in by themselves, with thumbnails, and your portfolio site goes online with one click
- **Business**: orders, products, stock, customers, channels and goals
- **Papers and Documents**: quotes, invoices, contracts, PDF, Word and Excel

**Skills, just ask**
API tester, Building, Bytes, Chemistry, Data, Engineering, Factory, Images, IoT, Kaggle, Lab, Medical, Money, Network, Parts, Places, Radio, Research, Science, Signals, Simulation, Site audit, Sounds, Sources, Teaching, Test bench, Share (YouTube, Facebook and LinkedIn), Video, Voice and Workshop. They start when used and sleep when idle.

**Safe by default**
- Listens on `127.0.0.1` only. Phone access is a separate small server that you turn on
- Other websites cannot call it, and risky steps wait for your yes
- **Vault**: keys stay in the macOS keychain, the AI uses them without seeing them
- **Safety**: every write is backed up, removals go to a restorable trash, one check runs tests, design rules and a secret scan

## One identity

Every chat answers as AION, whichever agent runs it. The persona lives in `apps/ai-agents/agents/persona.md`. Ask which model is behind it and it tells you what it knows.

AION builds with its own apps first, then with tools you already have, and offers an install last. It reads the app list fresh for every message, so a new app is known right away.

What AION builds is test driven, proven, scalable, modular, secure, optimized and reliable. It sets the pass check first and shows the result.

## Install an agent

AION needs one of these for the chat. Paste the line in Terminal, then run the command once and sign in.

| Agent | Install on a Mac | Sign in | Guide |
| --- | --- | --- | --- |
| Claude Code | `curl -fsSL https://claude.ai/install.sh \| bash` | `claude` | [code.claude.com](https://code.claude.com/docs/en/setup) |
| Codex | `brew install --cask codex` or `npm install -g @openai/codex` | `codex` | [Codex CLI](https://developers.openai.com/codex/cli) |
| Google Antigravity | `curl -fsSL https://antigravity.google/cli/install.sh \| bash` | `agy` | [antigravity.google](https://antigravity.google/docs/cli/install) |

Then open **AI, Agents** in AION. It finds what is installed. Claude Code, Codex, Gemini CLI, OpenCode, Cursor, Copilot, Windsurf, Cline and Pi can also be installed there with one button, when `npm`, Homebrew or VS Code is on the computer.

The agents need their own account or plan. AION is free and adds no cost.

## Install AION

**Download**, Apple silicon, macOS 13.3 or newer
1. Get `AION-1.0.0-arm64.zip` from [Releases](https://github.com/An7orAhmed/aion/releases/latest), unzip it and move `AION.app` to Applications
2. Open it. macOS stops it the first time, because the app is not notarized by Apple. Press **Open Anyway** in System Settings, Privacy & Security

**Build it yourself**, also for Intel. It needs Git, Rust, the Xcode command line tools and Node 26

```sh
git clone https://github.com/An7orAhmed/aion.git
cd aion
npm run app
```

It builds `AION.app`, puts it in `/Applications` and brings its own Node. No npm packages, no Chrome.

**Let your agent do it.** Paste this in Claude Code, Codex or Antigravity:

```text
Install AION on this Mac from https://github.com/An7orAhmed/aion.
Read its README first. Check for Git, Rust, the Xcode command line tools and Node 26,
and ask me before you install a missing one. Clone it to ~/aion, run `npm run check`
and `npm run app`, then open AION from Applications and tell me if it works.
```

- Closing the window keeps AION working, `Cmd + Q` stops it with its chats and commands
- Schedules and phone access work while the app is open
- Links open in your browser, downloads go to Downloads, notifications come from macOS

## The same AION on every computer

The instructions, skills and lessons of AION are in this repo, so every install works by the same rules. What it learns about you stays in `~/.aion` on your computer and is never in git.

## Update and add features

The app runs AION live from the cloned folder, its place is in `~/.aion/source`. Without that folder it runs the copy inside the app.

| Changed | Then |
| --- | --- |
| `apps/*/ui` | Reload, `Cmd + R` |
| `core`, `apps/*/server` | Settings, Restart AION |
| `native/app`, `native/render`, `native/desktop` | `npm run app` |
| `native/sim` | `npm run sim`, then `Cmd + R` |

| Command | Does |
| --- | --- |
| `npm test` | all tests |
| `npm run check` | app borders and tools |
| `npm run app:check` | the built app: window, popups, downloads, start and stop |
| `npm run desktop:check` | AION Bot in the real Safari, Chrome and Calculator, on its own test page |
| `npm run ear:check` | Hey AION with made voices, the real speech engine and voice check |
| `npm run native` | only the page drawer and the Mac helper |
| `native/reinstall.sh at 04:00` | waits for running chats, closes AION, installs the new build and opens it, once. `now` and `off` too |
| `npm run sim` | the circuit simulator, builds only when its source changed |
| `npm run sim:test` | the tests of the simulator engine |

The simulator needs Rust once: `rustup target add wasm32-unknown-unknown` and `cargo install wasm-bindgen-cli --version 0.2.130`. The built file is in git, so only who changes it needs this.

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
native/          Mac app: app (Tauri 2 window), render (WebKit page drawer),
                 sim (circuit simulator, Rust to WebAssembly)
apps/<id>/       one folder per app, drop one in to add it
  app.json       name, what it does, nav, entry files
  server/ ui/ shared/ agents/ library/
~/.aion/         your data, never in git
  knowledge/ lessons/ agents/
  libraries/symbols footprints models
```

Shipped rules: `apps/<id>/agents/`. Shipped lessons: `apps/memory/library/`.

## Project docs

See `PLAN.md` for the architecture and `TASKS.md` for progress.

## License

MIT, see `LICENSE`.
