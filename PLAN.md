# AION plan

One local control panel for every AI coding agent on this Mac.
Runs inside `AION.app` (Tauri 2), which serves `http://localhost:9999`. A launchd user service is optional.

## Stack
- Node 26, no npm packages
- Vanilla JS single page app, one folder per app in `apps/`
- Data lives in `~/.aion` (cache, backups, logs)

## Structure
| Path | Role |
|---|---|
| `server.js` | Boot: data folders, apps, routes, sockets |
| `core/` | Kernel, knows no app: `apps.js` loader, `http.js`, `data.js` folders, `instructions.js`, `jobs.js`, files, trash, settings |
| `apps/<id>/` | One app each: shell, ai-agents, projects, git, files, terminal, painter, notepad, circuit, enclosure, firmware, devices, emulator, kaggle, business, system, gateway (internal, no page), engineering, factory, data, documents, research, medical, teaching, memory, network, security, safety, schedule, video, voice, sounds, studio (optional), myvoice (with studio), money, papers, building, audit, parts, bench, images, vault, deploy, iot, api, bytes, radio, workshop, places, control, desktop, personal |
| `bin/` | `aion.js` (every tool of every app), `design.js`, `case.js`, `sketch.js`, `check.js` |
| `tests/` | `node --test tests/`, `OFFLINE=1` skips the web lookups |

Inside an app:

| Path | Role |
|---|---|
| `app.json` | Name, `does` (one line, told to every agent), order, server, ui, styles, nav, uses |
| `server/` | Node code. `index.js` exports `routes(route)` and, if needed, `init`, `start`, `stop`, `sockets`, `hello` |
| `ui/` | Browser code and styles. Registers with `pages`, `on`, `pageOptions`, `openers` from `apps/shell/ui/shared.js` |
| `shared/` | Runs in both |
| `agents/` | Instructions for AI, Markdown. `abilities.md` says how an agent uses the app: command, API or files |
| `library/` | Shipped `symbols`, `footprints`, `models` (circuit), `lessons`, `knowledge` (memory) |

New app: add `apps/<id>/` with `app.json` and `agents/abilities.md`, restart, done. Agents know it from the next message. An app that fails to load is skipped with a toast. The browser only gets `ui`, `shared`, `library` and `vendor`. After a change run `node bin/check.js`: imports, core rules, declared `uses`.

Old paths `public/` and `lib/` are local links for scripts in other projects, ignored by git. New scripts import from `apps/`.

## Rules in git, the same on every computer
| Path | Role |
|---|---|
| `apps/<id>/agents/*.md` | Instructions of AION and of each app |
| `apps/memory/library/lessons/` `knowledge/` | Lessons and facts that come with AION. No names, projects or paths of a user, `tests/shipped.test.js` checks it |

What a user learns or sets stays in `~/.aion` and wins over the shipped line. `memory.read` joins both.

## Data, never in git
| Path | Role |
|---|---|
| `~/.aion/knowledge/` | Facts the AI learned, one file per topic |
| `~/.aion/lessons/` | Short lessons, one file per app |
| `~/Public/AION/` | Output folder, changed in Settings, General: `Studio/<name>/` one folder per video, `Files/<name>/`, `Chats` where chats without a project run, `Notes`, `Presenter`, `Drafts`, `Cache`, `Temp` |
| `~/.aion/agents/<app>/<name>.md` | Own instructions, added after the shipped `apps/<app>/agents/<name>.md` |
| `~/.aion/libraries/symbols` `footprints` `models` | Own SCH, PCB and 3D parts |
| `~/.aion/libraries/kicad` | KiCad libraries |

## Modules
| Path | Role |
|---|---|
| `server.js` | HTTP server, routing, security checks |
| `apps/ai-agents/server/registry.js` | Every agent: config files, context files, MCP location, skill dirs |
| `apps/ai-agents/server/identity.js` | AION name, persona and the live app list, built for every message from `app.json` and `abilities.md`. Tool order (built in, installed, offer install) is in `agents/projects.md` |
| `apps/ai-agents/server/projectrules.js` | Rules of the project for every chat, whichever agent: AION first (`agents/order.md`), then the project. Gives each agent only what it does not read itself: `CLAUDE.md` or `AGENTS.md`, Claude's project memory, skills in `.claude/skills` and `.agents/skills`. An open chat gets them again when they change |
| `core/wav.js` | Read and write WAV files |
| `core/browser.js` | Drives the page drawer in `native/render`: `withPage` for one page, `openBrowser` for pages drawn frame by frame |
| `apps/studio/` | Optional app, `when: studioEnabled` in `app.json` hides it and its tools while off. `acting.js` speaks (`script.js` tags, `sound.js` exact pauses, `engine/` models), `make.js` and `scene.js` draw the video, `engines.js` pins versions and fingerprints, `health.js` checks and repairs each part |
| `apps/system/server/turnon.js` | Switching the Studio on: check, repair, check again, then on. Bangla is extra, it does not block English |
| `apps/studio/server/board.js` `board.html` | Live window of a video in Presenter, by voice file name. Studio runs in its own process and talks to Presenter over HTTP with `AION_HOST_PORT`. No window never stops a video. Only video work opens it: a voice without `[scene]` and a failed call do not. `drop` in `send` takes old media away, `notes` in the data keeps what the user wrote and if it was read. `AION_RUN` in the agent's environment says which chat gets the notes. `finishBoard` deletes the window when the full video is ready, `waitUntil` in the data is the countdown of `studio.feedback` |
| `apps/myvoice/` | The user's own voice. `shared/lines.js` is the script with tones, `ui/recorder.js` takes raw sound from the microphone, `server/judge.js` checks a take, `server/store.js` keeps the voice Me in `~/.aion/myvoice` and every other profile in `more/<id>`, names in `voices.json` (only for the user, `isSecret` hides it from every tool). The window is a Presenter show with `view`, own AION code instead of a sandboxed page, which can never use the microphone |
| `apps/studio/engine/me.py` | Speaks `[voice Me]` with ZONOS3-Mini. The voice is half the recorded tone, half the neutral lines. whisper reads each try back (`best` or `small` for Bangla), without it only the likeness counts |
| `apps/dictation/` | Speaking in every chat box, optional and off by default. `server/parts.js` installs `whisper-cli`, two whisper models and TinyASR for Bangla, `makeSwitch` in `apps/system/server/turnon.js` runs the check for it and the Studio. `ui/session.js` one recording at a time, `ui/wave.js` the bars, `micButton()` sits in `attachButton()`. `shared/note.js` adds one line to a prompt dictated in Bangla, the chat shows the clean words. `shared/english.js` writes English words inside Bangla speech in English letters, new words go in its list. `internal`, so agents get no text about it. `ui/hold.js` keeps the microphone open from the button on Home, recordings borrow it |
| Live words | While somebody speaks: `dictation/ui/live.js` sends the new sound about three times a second to `/api/dictation/live/<id>` and waits for each answer, `voice/server/live.js` finds the language at 1.5 s and again at 4 s. Bangla keeps one TinyASR session open in its worker, English reads the open part again with whisper `base`. Only a preview: `.dict-live` under the typed text or `.ch-live` at the bubble, the final text still comes from `/write`. One recording at a time, ends on mute, off, 15 s of quiet or 310 s of sound |
| Hey AION | `native/desktop/ear.swift` waits for speech without AI and sends the first 2 s to `apps/dictation/server/wake.js`: whisper `base` with the name as hint, on a hit once more without the hint against music and other names. The rest of the sentence is asked for only after a hit, nothing else is kept. `server/owner.js` and `engine/voice.py`: voiceprint from 5 lines, sherpa-onnx in its own Python, `~/.aion/voiceprint.json`, fails closed. While Teach my voice is open the page renews `wake/rest`, so the lines read there are no orders. The page takes an order once (`wake/take`), then `runCall` in `chathead.js`: page or chat command, the open side chat, else a new chat. `npm run ear:check` plays made voices through the real parts |
| `apps/gateway/ui` | Questions of tools in `#asklayer`, above everything, so an open chat in `#layer` stays |
| `apps/desktop/` | Other apps and websites in any browser, over the macOS accessibility tree. `server/index.js` judges every call: closed apps (`shared/risk.js`), one grant for all apps and sites (`grants.js`, until Stop or `desktop.forget`), only sensitive acts ask every time, for keys by the focused element. The app shows as AION Bot, its id and tools stay `desktop`. A yes counts only for the exact text the user saw. `"ask": "sometimes"` in `tools.json` runs the function in `asks` first, its text is the question |
| `native/desktop/` | Swift helper `AION Bot.app`, bundle id `local.aion.control`, own signature and permission, so a rebuild keeps it and other child processes of AION do not get it. `server/helper.js` opens a private socket and starts it, it ends with the socket. `desk.swift` ids and the web switches of Chromium apps, `tree.swift` reading, `work.swift` acting and what changed, `main.swift` menu bar with Stop |
| `apps/voice/server/speech.js` | `hear(wav)`: is there speech, Bangla or English (base model, English from 0.6), cut at pauses up to 15 s, write, clean. Bangla uses TinyASR, also for `voice.write language=bn`: `tiny.js` starts `tiny-worker.js`, a WebAssembly engine without files or network. English and Hey AION stay on whisper, TinyASR drops short English commands. The guard looks at 250 to 1000 Hz, so room noise does not hide a voice. Bangla under 5 s gets half a second of silence on both sides. The old Bangla model is deleted when the new one is there, without it Bangla asks for Repair |
| `apps/ai-agents/ui/headgrip.js` `headvoice.js` | AION bubble: drag, throw, snap home, place in `aion.head` of the browser. Hold sends after a short countdown, double tap fills the box. `shared/command.js` opens a page by words without an AI |
| `apps/studio/ui/` | Studio page: plays the works of `/api/media/works` through the media routes of Files. One folder in `Studio` = one work, the file named like the folder is the main one. The Uploaded mark is set by hand with one press, taking it off asks first, `~/.aion/uploaded.json`, a newer video file of the same name loses it |
| `apps/studio/shared/world/` | 3D engine in own WebGL2: `spec.js` (JSON language, checks, guide), `kit.js` (person, robot, city...), `looks.js` (materials, lights), `camera.js`, `timeline.js`, `effects.js`, `render.js` (many jittered passes per frame give soft shadows, area lights, blur and clean edges), `stage.js` joins them. Runs in the page and in Node |
| `apps/studio/shared/flat/` | 2D layers, cuts and picture effects as pure functions of time |
| `apps/studio/server/film.js` `music.js` `world.js` | `studio.film`: one JSON to a full video. Music and hits made in code per film name, sound brought to -14 LUFS, risks for YouTube as `notes`. `world.js` bundles the engine into the page. Models and AION designs come through `models.js` `designs.js` |
| `apps/sounds/` | Free music and effects with license check, own effects |
| `core/files.js` | Safe read, atomic write, backups, secret file blocklist |
| `apps/ai-agents/server/toml.js` | Small TOML reader for Codex MCP |
| `apps/ai-agents/server/mcp.js` | List, add, remove, copy MCP servers across agents |
| `apps/ai-agents/server/skills.js` | Find, copy, delete skills |
| `apps/ai-agents/server/skillshare.js` | Share: one copy in `~/.agents/skills`, links in every installed agent. A link, not a copy, because Codex reads both folders and shows a copy twice |
| `apps/ai-agents/server/plugins.js` | Claude plugins and marketplaces, other agents' extensions |
| `apps/ai-agents/server/sessions.js` | Claude and Codex history, transcripts, token usage with cache |
| `apps/ai-agents/server/savers.js` | rtk and caveman status |
| `apps/ai-agents/server/models.js` | Daily Claude model scan from the Models API (OAuth token or `ANTHROPIC_API_KEY`), newest per family in `~/.aion/models.json`, toast on new models |
| `apps/ai-agents/server/pricing.js` | Model prices ($/1M tokens), user overrides in `~/.aion/prices.json` |
| `apps/ai-agents/server/insights.js` | Cost, streaks, heatmap, tools, budgets, live sessions |
| `apps/ai-agents/server/tracker.js` | Projects (TASKS.md, branch), conversation logs and follow-ups from `~/.agents/conversations` |
| `apps/ai-agents/server/manager.js` | Detect installs, install, uninstall, reset or clear config, leftovers, job runner |
| `apps/system/ui/backups.js` | Backups and Trash tabs: card grid, search, pages |
| `apps/system/ui/settingspage.js` | Settings: General, Appearance, AI, Runs (with cache engine), Notifications (with toasts) |
| `core/trash.js` | Restorable trash in `~/.aion/trash` with a manifest per entry |
| `core/output.js` | Output folder: `placeOf(name)`, `tempDir`, `currentPlace` turns an old path into the one of now, `prepareOutput` brings old files over at start, `moveOutput` moves all or nothing. Never keep a path from it in a constant, it can change |
| `core/settings.js` | Budgets and live window in `~/.aion/settings.json` |
| `apps/projects/server/layouts.js` | Named Home canvas layouts in `~/.aion/layouts.json` |
| `apps/firmware/server/embedded.js` | Embedded tool lookup, firmware build and flash commands, serial ports |
| `apps/firmware/server/serial.js` `apps/firmware/ui/uart.js` | Native serial sessions (stty plus tty streams, PowerShell bridge on Windows) and the UART tab |
| `apps/devices/server/adb.js` `apps/devices/ui/devices.js` `apps/devices/ui/qr.js` | Find ADB (saved path, PATH, SDK folders, login shell), devices, pair by QR or code, connect by IP, USB to Wi-Fi. Devices tab in Flutter and Android projects. ADB is never bundled |
| `apps/devices/server/mirror.js` `apps/devices/ui/mirror.js` | Phone screen in an in app floating window, mouse and keyboard control: `screenrecord` H.264 over `/ws/mirror`, WebCodecs in the browser, touch and keys through `adb shell input`, screenshots as fallback |
| `apps/emulator/server/screen.js` `sessions.js` `steps.js` | One `Screen` for all three kinds: short text lines with ids, press by text, write, scroll, wait, says what changed. Sessions start and stop devices, steps run a whole test in one call |
| `apps/emulator/server/ios.js` `apps/emulator/ios/` | iPhone simulator: a small XCTest helper, built once into the cache, answers over a local port with a token |
| `apps/emulator/server/android.js` `pages.js` | Android emulator over ADB, web pages in Chrome and web views through their debug port |
| `apps/emulator/server/web.js` `injected.js` | Web test page in WebKit, the page reader is shared with Android |
| `apps/emulator/server/viewer.js` `apps/emulator/ui/` | Live window for iPhone and web over `/ws/emulator`, Android opens in the mirror window |
| `apps/emulator/check.mjs` | Real device check, `npm run emulator:check ios` or `android` |
| `native/app/` | Tauri 2 window for macOS. `server.rs` joins or starts AION and takes over when the other one is gone, `notices.rs` system notifications, `page.js` the Notification bridge. Outside links open in the browser, popups are real windows, downloads go to Downloads. Page code may call only `notify` |
| `native/render/` `core/browser.js` | Page drawer in place of headless Chrome: hidden WebKit windows, JSON lines over stdin. Used by `network.read`, `network.shot`, PDF, Studio video and the page tests |
| `apps/terminal/server/terminal.js` `apps/terminal/ui/terminal.js` `apps/terminal/ui/` | System terminal under the taskbar. Terminal tabs, each a shell on the server shared by all browser tabs over `/ws/terminal?id=`, PTY from the system `script` tool, size through `stty`, history replayed on reload. The act `termOpen` with `data-path` opens a tab in that folder. `screen.js` is the VT parser, `view.js` draws and reads keys. macOS and Linux |
| `apps/ai-agents/ui/runtray.js` | Chats in the taskbar: every running one stays, a finished one leaves when it is closed |
| `apps/ai-agents/ui/chathead.js` `companion.js` `apps/ai-agents/shared/companion.js` | AION bubble on Home. `shared/companion.js` holds the words, news order, moods and small talk without DOM, `shared/face.js` the face, `ui/companion.js` the face, bubble and timing. `shared/place.js` finds where the user is (window in front, docked chat or file, project page, page) and gives the chats and ideas for it, a hand picked project stays until the panel closes. All from live page data, no AI call. Memory in the browser under `aion.companion` |
| `apps/phone/` | Phone access, off by default. `server/lan.js` is a second server on port 80 (else 9998) with its own short route list, it tells `aion.local` with `dns-sd` or avahi. `server/access.js` pairing code and device tokens (hash in `~/.aion/phone.json`), `server/chats.js` what a phone may do, `ui/mobile/` the page with Chat and Projects, `ui/index.js` the card in Settings |
| `apps/shell/ui/notices.js` | Notification center in the taskbar, newest 50 in the browser, fed by `notify.js`, catches what ended while the page was closed. Only what the user did not see: pointer on the toast, opened run or pointer on the row drops it, `kind: 'ask'` (approvals, questions) stays until answered |
| `apps/system/server/quickclean.js` `apps/system/ui/quickclean.js` | Quick cleanup on the My PC card: safe caches, leftover dev processes without a parent (never launchd jobs or apps), memory purge when `sudo` needs no password |
| `apps/firmware/server/vendorfw.js` | Vendor IDE firmware projects, pk2cmd and STM32CubeProgrammer flash, shared scan markers |
| `apps/circuit/server/eda.js` | Schematic and PCB tool detection, open and kicad-cli export commands |
| `apps/kaggle/server/kaggle.js` `apps/kaggle/ui/kaggle.js` | Kaggle setup, projects, inputs, remote runs, quota |
| `apps/kaggle/server/kaggle-mcp-headers.js` | Auth header helper for the Kaggle MCP server |
| `apps/circuit/shared/` | Shared design model, nets, checks, built in parts (browser and Node) |
| `apps/circuit/ui/view3d.js` | 3D board view: camera, input, picking, parts list to show and hide each part (`visibleParts()`). `gl3d.js` WebGL2 renderer and shaders, `board3d.js` board faces, holes and edges, `parts3d.js` part shapes by footprint (`RECIPES`), `mesh3d.js` shape builder, `models.js` real meshes and how they fit a footprint |
| `apps/circuit/server/` `bin/design.js` | Libraries, KiCad import, design files, agent CLI |
| `apps/circuit/server/versions.js` `apps/circuit/ui/versions.js` | SCH and PCB versions. Files in the project folder are always the current version, the others are copies in `versions/V1.0.0/`, list in `versions/versions.json`. Duplicate saves the current one and moves on, switch saves then swaps the files |
| `apps/circuit/shared/zones.js` | Copper zones: a pour with `points`, its settings and outline checks. `pour.js` fills it |
| `apps/circuit/shared/diff.js` | Board diff by real geometry: parts, tracks, vias, texts, outline, pours, pad nets. Split or renumbered tracks are not a change |
| `apps/circuit/ui/exportdialog.js` `apps/circuit/shared/exportpath.js` | Export dialog: pick KiCad, Gerber, BOM, choose the folder, open it after. Project folder saves to `export/<format>`, any other folder to `<board>-<format>` |
| `apps/circuit/ui/design.js` | Schematic and PCB canvas, page `#/design/<project>` |
| `native/sim/` | Simulator engine in Rust: `engine/crates` (solver, digital, KHDL, MCU cores), `library/models` one `.vams` per part, `library/presets` real parts. `build.mjs` makes `apps/circuit/vendor/sim` and `apps/circuit/library/sim/presets.json`, never edit those by hand |
| `apps/circuit/shared/sim/` | `models.js` symbol to model, pins and values, `guess.js` model of any other part by name and pins, `resolve.js` the `sim` choice of a part and its checks, `measure.js` a run with numbers, `mcu.js` chips and their pin names, `firmware.js` HEX, ELF and BIN, `displays.js` what LCDs, LEDs and screens show, `sheet.js` where controls and displays sit on the sheet, `formula.js` the text of a `BSource` to a model, `netlist.js` schematic to netlist with notes, `runner.js` runs in step with the clock, `value.js` units |
| `apps/circuit/server/simulate.js` | `circuit.simulate`: checks the input, one run at a time in `sim-run.js`, stopped after 20 s. `firmware.js` lists and loads firmware of the project, only from inside its git folder or home |
| `apps/circuit/ui/sim.js` | Simulation bar of the schematic. `simwindow.js` holds the Scope, Analyzer, Serial and Screen windows, `simlog.js` the log in the side bar, `partpanel.js` the properties of the selected part there, it saves by itself. `sim-worker.js` holds the engine, `scope.js` and `logic.js` draw, `monitor.js` is the serial monitor, `screens.js` the displays, `simsheet.js` the buttons, knobs and displays on the sheet, `simpart.js` the model fields in the properties. Symbols of displays, gates and logic chips: `library/symbols/blocks.js` |
| `apps/circuit/shared/physics/` | Live board: `copper.js` tracks, vias and areas as a resistor network with a direct solver, `magnet.js` field of the currents, `board.js` current, drop, loss, heat and problems, `sample.js` thins the rows, `measure.js` the same without a window. `shared/sim/probe.js` says which column is the current of which pin, `flow.js` the current in each wire, `harmonics.js` the spectrum |
| `apps/circuit/ui/boardsim.js` | Simulation on the 3D board: bar, layers, scale, problems. `physics-worker.js` does the work, `livemesh.js` the colors, `gl3d.js` draws them. `simrun.js` is the run that sheet and board share, `simflow.js` the pin states and dots on the sheet |
| `apps/ai-agents/server/askai.js` | One shot AI call using the global AI setting (Claude or Codex, provider, model, think level) |
| `apps/shell/ui/icons.js` `apps/shell/ui/brands.js` `apps/shell/ui/types.js` | UI icons from Lucide (ISC), logos from Simple Icons (CC0) and LobeHub Icons and Devicon (MIT), stored locally. `types.js` maps project types and file names to icons |
| `apps/files/server/media.js` `apps/files/ui/media.js` | Media folders: type detect, list, Range streaming, streamed upload, copy, move, rename, mkdir, delete to trash; Media panel tab and full page `#/media/<project>` |
| `apps/files/server/thumbs.js` | Cached JPEG thumbnails (240, 480, 1600) in `~/.aion/thumbs`: sips for photos, Quick Look for RAW, ffmpeg for video; parallel queue, cancel on abort, 1.5 GB cap pruned at boot |
| `apps/painter/ui/sketch.js` `apps/painter/ui/` | Sketch window: tools, history, export, attach. `model.js` shapes, hit test and SVG, `symbols.js` symbol sets |
| `apps/notepad/ui/notepad.js` `apps/notepad/server/notes.js` | Notepad: notes library with autosave, and project Markdown files, one window each with Save. `format.js` is the text editing without DOM, rendering is `apps/shell/ui/md.js` (`headingShift`, `highlight`, `image` options) |
| `apps/shell/ui/popmenu.js` | Small right click menu used by Sketch and by pages without their own menu. Apps add items with `pageMenu` |
| `apps/shell/ui/shared.js` | Shared UI state, helpers, page registry |
| `apps/ai-agents/ui/insights.js` `tracker.js` `manage.js` | Insights page, Tracker page, agent Manage tab |
| `service/` | launchd install and uninstall scripts |

## Pages
Home (canvas), Overview (with usage, token savers, agents), AI (tabs: Agents, Extensions, Skills, History, Insights), Agents (Manage tab), Extensions (MCP servers, Plugins, Browse MCP, Browse plugins), Skills, Context, History, Projects, Insights, Backups (with Trash). Runs open in a docked side panel, no Runs page

## Rules
- Binds to 127.0.0.1 only, checks Host and Origin headers
- Only `apps/phone` listens on the local network, when the user turns it on: paired phones, private addresses, listed routes. Never open the main server to the network
- Never serves auth or token files
- Every write makes a backup first
- Removals go to the restorable trash, never straight to delete
- Never touch `~/.agents`, `~/.aion` or other shared roots from the manager

## Phase 2: run agents from the web
Start, watch and continue Claude Code and Codex runs from the browser, several at once.

- `core/ws.js`: small WebSocket server (no packages), Host and Origin checked, heartbeat
- `apps/ai-agents/server/runs.js`: run queue with max parallel, spawns `claude -p --output-format stream-json` or `codex exec --json`, normalizes events, resumes by session id for replies, stop kills the process group. Runs saved in `~/.aion/runs/<id>.json` plus `<id>.jsonl` events
- `apps/ai-agents/server/providers.js`: providers per agent (Anthropic login, OpenAI login, Ollama, LM Studio, custom base URL). Keys in `~/.aion/credentials.json` (600, never sent to the UI)
- `apps/ai-agents/server/watch.js`: fs.watch on session and log folders, pushes `changed` events so pages refresh live
- `apps/shell/ui/live.js`: WebSocket client with reconnect and topic subscribe
- `apps/ai-agents/ui/runs.js`: Runs page (list, live stream, reply, stop, split view), New run modal (project, agents rows with provider, model, permission, worktree, resume)
- Entry points: Tracker task and follow-up play buttons, project drawer, History session Continue
- Permission modes: Claude auto, acceptEdits, plan, bypassPermissions. Codex auto review, read-only, workspace-write, full access
- Worktree option uses each CLI's own `--worktree` so parallel runs on one repo stay apart
- Claude runs use `--input-format stream-json --permission-prompt-tool stdio` with stdin kept open until the turn result: AskUserQuestion and permission prompts come as `control_request` (`can_use_tool`), shown as `run.asks`, answered by `POST /api/runs/:id/answer`. Replies while working go straight to stdin
- `apps/ai-agents/server/codexapp.js`: Codex runs use `codex app-server` with `experimentalApi` and `features.default_mode_request_user_input`; `initialize`, `thread/start` or `thread/resume`, `turn/start` with `collaborationMode` default (needed for a blocking question). Permissions map to sandbox, approvalPolicy and approvalsReviewer (`auto` uses `auto_review`). Server requests become `run.asks`; replies use `turn/steer`, and fall back to `run.inbox` for the next turn when the turn already ended

## Phase 3: Home canvas
Home is a pan and zoom mindmap: the laptop in the center, projects around it, running servers and agent runs as small satellites.

- `apps/projects/server/workspace.js`: project list (tracker projects plus pinned, minus hidden), type detection (Next, React, Vite, Expo, Flutter, Python, Django, FastAPI, Streamlit, Flask, Go, Rust, Docker Compose, Make, Node), commands per type, custom commands, git status, system stats, open in Finder, VS Code, Terminal
- `apps/projects/server/procs.js`: dev process manager. Runs commands in a login shell, own process group, live log over WebSocket, URL detection, stdin input (Flutter hot reload), stop escalation, orphan cleanup on restart, kill all on service stop
- `apps/files/server/fsbrowse.js`: browse, read, edit, raw image files inside known projects only, secret files blocked, realpath checked
- `apps/shell/shared/badges.js`: badge rules, what counts and its color. `apps/shell/ui/navbadge.js` draws them: an app with loaded UI calls `addNavBadge`, a demand app gives a `badge` route in its `nav`
- `apps/shell/ui/canvas.js`: pan, zoom, pinch, node drag, fit
- `apps/projects/ui/home.js`: nodes, edges, satellites, search, layout saved per browser
- `apps/projects/ui/projectpanel.js`: side panel tabs: Run, Files, Logs, AI, Tasks. The open tab is in `data-tab` of each panel, a tab window has `data-solo`

## Phase 4: polish
- `apps/ai-agents/server/catalog.js`: popular MCP servers, live MCP Registry search (registry.modelcontextprotocol.io), plugin marketplaces with install and uninstall through `claude plugin`
- `apps/ai-agents/ui/extensions.js`: merged Extensions page with tabs, catalog install modal with env and header fields
- Docked side editor with wrap toggle (prose wraps by default), memory delete to trash plus MEMORY.md line removal
- Wheel zooms the Home canvas, page titles per page, favicon

## Phase 5: disk and portability
- `core/platform.js`: shell per OS, kill process tree, open with app, sizes (du or walk), statfs disk, folder picker
- `apps/projects/server/projclean.js`: per project caches (Node, Next, Vite, Python, Flutter, iOS, Android, Rust, .NET), git safety checks
- `apps/system/server/cleaner.js`: machine wide cleanup targets per OS, official clean commands when installed, otherwise delete contents inside home or temp only

## Phase 6: git and live status
- `apps/git/server/git.js`: non interactive git (GIT_TERMINAL_PROMPT=0), one queue per repo, porcelain v2 status, branches, log, stash, actions, AI commit message via claude -p haiku
- `apps/projects/server/ports.js`: listening processes mapped to projects by working folder

## Phase 7: diff viewer and merge resolver
- `apps/git/ui/diffview.js`: full screen diff viewer. Commit list, file list, split or unified diff with syntax and inline change marks, wrap, lazy file render, j/k between files
- Compare any two points: base (parent, branch, tag, any commit) and target (uncommitted, branch, any commit). Shift click or the target button on a commit sets the base
- Merge from the Git tab with a Preview (diff from merge base), conflict banner with Abort and Continue
- Visual resolver: ours and theirs side by side per conflict, pick ours, theirs, both, base, or edit the result, then save and stage
- `apps/git/server/git.js`: `history`, `compare`, `compareFile`, `mergeBase`, `opState`, `conflict`, `resolveFile`, `mergeAction`

## Phase 8: full screen editor and local cache engine
- Full screen file editor: project file tree on the left, Wrap, Ask AI, Save and Minimize sit in the panel header before Close, no Back button (crumbs navigate)
- `apps/ai-agents/server/cacheengine.js`: local cache engine. Keeps idle Claude chats warm past the API's 1h TTL limit by sending a forked, non persisted `claude -p --resume` ping just before the cache expires (every 4 min on 5 min TTL, 55 min on 1h TTL). Settings: on/off, TTL, keep warm 1/4/12/24h, daily cap, stop at break even. Stats in `~/.aion/cache-engine.json`
- `GET /api/cache-engine`: config, today's spend, per chat cost per ping, per hour, rest of window, break even hours, cold restore cost

## Phase 11: Kaggle

| Area | How |
|---|---|
| 🔧 CLI | Official `kaggle` in `~/.aion/tools/kaggle` venv |
| 🔑 Auth | `kaggle auth login` or token in `~/.kaggle/access_token` (600) |
| 🔌 MCP | Project `.mcp.json` → `https://www.kaggle.com/mcp`, no secret stored |
| 📁 Layout | `notebook.ipynb`, `kernel-metadata.json`, `input/<slug>`, `output/` |
| 🔁 Paths | First notebook cell maps `input/` `output/` to Kaggle paths |
| ⚡ GPU | Batch: push → poll status → download output |
| 🧭 Detect | `kernel-metadata.json` → type `kaggle` |

## Phase 12: circuit design

| Area | How |
|---|---|
| 📄 Files | `*.ahsch` `*.ahpcb` JSON, mm units, used parts embedded in `defs` |
| 🧩 Parts | `basic:` in repo, `kicad:` installed app or cloned once, `custom:` in `~/.aion/libraries` |
| 🔁 Sync | File is the truth, save carries a stamp, canvas polls for agent edits |
| 🤖 Agent | `node bin/design.js`, project `AGENTS.md` |
| 🖍️ Guide | `highlights` in the file, selection goes into the AI prompt |
| 🔌 Sch → PCB | Footprints and nets synced, ratsnest shows what is left |
| ✅ Checks | Open pins, missing footprint, unrouted, short, clearance |
| 🛒 BOM | LCSC part per row, live stock and price, saved as `lcsc` on parts. `apps/circuit/server/lcsc.js`, `apps/circuit/ui/bom.js` |
| 📏 Rules | `apps/circuit/server/rules.js`, printed by `design rules`. Net classes in `classes` of the design file |
| 🧭 Router | `router.js` on exact gaps from `obstacles.js`, rip up and retry |
| ✨ Copper quality | `quality.js` finds odd angles, width steps, jogs, off center ends. `align.js` lines parts up, `polish.js` redraws bad runs chain by chain. `trackGap` on the board and class `isolation` are kept by router, check and clean |
| 🪭 Fanout | `fanout.js` holds the box around fine pitch parts, `design.fanout` has reach, width and gap. Check, router, quality and KiCad export relax there, isolation never |
| 〰️ Track style | `trackstyle.js` sets `trackStyle` (curved, straight, mixed), `netStyles` and `trackRadius` on the board, then fits each corner with clearance and joints kept. `netStyle` and `cornerRadius` in `netclass.js` are read by router, clean, polish and drawing |
| 📐 Units | `units.js`: files stay in mm, the canvas shows mm or th. Width and grid lists per unit, `parseLength` reads typed sizes |
| ↔️ Track drag | `slide.js` slides one segment parallel: neighbours keep their angle, pads and vias hold, joined tracks follow, it stops at other nets and where a connection would break. Moved parts and vias pull their tracks with `rebend`, which picks the shortest clear 45 degree path |
| 🧹 Clean, review | `clean.js` fixes copper and wires, `review.js` lists layout problems |
| 📥 Import | `kicad_sym`, `kicad_mod`, Eagle and Fusion `.lbr`, JSON, saved as `custom:` parts |
| 📤 Export | KiCad project, sch, pcb, netlist. Gerber, mask, silk, outline, drill. BOM, pick and place. Written to `export/` |
| 📄 Sheets | `sheets.js`: all sheets sit side by side in one space, `sheets` in the `.ahsch` holds name, paper and origin. An item belongs to the sheet it lies on. Same label name joins nets over sheets. KiCad export writes one file per sheet |
| 🖨️ PDF | `print.js` turns a design into layer art and page layout, `pdf.js` writes vector PDF and the SVG preview, `pdfexport.js` is the dialog |
| 🎯 KiCad match | `apps/circuit/shared/labels.js` holds text and junction layout for canvas and export. Pour holes joined by `solidPolygons`, round tracks by `trackPieces` in `geometry.js` |
| ⏭️ Later | Altium and EasyEDA import, old KiCad `.lib`, SVG export, 4 layers |


## Phase 13: multilayer boards

| Area | How |
|---|---|
| 🧱 Stack | `layers` on the board (2, 4, 6, 8). `copperLayers()` in `core.js`: F.Cu, In1.Cu…, B.Cu |
| 📏 Fab rules | `fabRules()`: JLCPCB 2 layer values, finer ones above 2 layers, `fab` on the board overrides |
| 🧭 Router, check, pour | N planes, through vias only. `PLANE_COST` in `router.js` keeps signals off poured inner layers, pour gap stays 0.2mm or more since the pour grid is coarse |
| 📤 Export | Inner Gerbers, KiCad inner layers |
| ⏭️ Later | Blind and buried vias, length matching, impedance, inner layers in PDF |

## Phase 14: wired schematics

| Area | How |
|---|---|
| 〰️ Wires | `wirePins()` in `apps/circuit/shared/wire.js`: grid search around parts, keeps the netlist or falls back to labels |
| 🔎 Review | `localNets()` counts near pins joined only by labels |

## Phase 15: speed

| Area | How |
|---|---|
| 🧵 Browser | `apps/circuit/ui/background.js` starts `task-worker.js` for route and clean. The result is dropped if the board changed |
| 🖥️ Server | `apps/circuit/server/checker.js` keeps one `check-worker.js` alive and caches issues by file stamp |
| 📄 Files | Stay JSON. Parse is 1 to 2 ms, the time was in `check` |

## Phase 16: layout, design rules, export

| Area | How |
|---|---|
| 🖥️ Layout | `.cv-bar` on top, `.cv-rail` left and right in `apps/circuit/ui/design.js`. `PANES`, `splitPanes()`, `paneTag()` drive the split view |
| 📏 Profiles | `apps/circuit/shared/profiles.js`: `PROFILES`, `fabRules()` is profile plus `fab` on the board, `trackLayers()` is B.Cu only for 1 layer |
| 📤 Export | `apps/circuit/server/export.js`: `pageFor`, `movedBoard` center the board, `drawingSheet` writes `aion.kicad_wks` |
| ⚡ Isolated supplies | `apps/circuit/shared/supply.js`: `supplyNets`, `groundGroups`, `supplyHints`. `createIsolation()` in `netclass.js` reads `isolation` and `side`. `suppliedNets`, `flagSpots`, `clearanceRules` in `export.js` |
| 🗑️ Versions | `removeVersion()` in `apps/circuit/server/versions.js`, `askDelete()` in `apps/circuit/ui/versions.js` |

## Phase 17: open tasks closed

| Area | How |
|---|---|
| 💲 Prices | `apps/ai-agents/shared/pricematch.js` picks a price for server and dialog, `DEFAULT_PRICES` in `apps/ai-agents/server/pricing.js` |
| 🧹 Touch up | `apps/circuit/shared/touchup.js`: align, polish and route plus polish run on a copy, kept only if errors do not rise. All in `task-worker.js` |
| 🛑 Drop guard | `landsOn()` in `apps/circuit/shared/overlap.js`, only new overlaps count |
| 🔍 Compare | `diffSheets()` in `apps/circuit/shared/diffsheet.js`, `compareAll()` covers both split panes |
| 🔌 Labels to wires | `wireLabels()` in `apps/circuit/shared/wire.js`, the netlist must stay the same |
| 📐 Net classes | `apps/circuit/ui/classeditor.js` in the rules dialog, `lengths.js` for `match` |
| 📥 Imports | `apps/circuit/server/oldkicad.js`, `easyeda.js`, `wrl.js`. Models live in `~/.aion/libraries/models`, `part.model` picks one |
| 🔤 Silkscreen | `apps/circuit/shared/strokefont.js` draws refs and notes in Gerber |
| 🌊 Pour | `computePour` in `pour.js` refills the changed box only, exports always fill fully |

## Phase 18: Sketch

| Area | How |
|---|---|
| 🖌️ Open | `openSketch()` in `apps/painter/ui/sketch.js`, or any button with `data-act="sketchOpen"`. One window, drawing kept in `localStorage` until attached |
| 📎 Attach | `latestAttachTarget()` in `apps/ai-agents/ui/attach.js`: the chat it was opened from, else the last used chat, else a new run |
| 🖼️ Export | PNG at 2x, or SVG with the shapes in `<metadata>` so it opens again as an editable sketch |
| 📁 Files | Files and Media menus open a picture or start a new sketch. Save never overwrites |

## Phase 19: Enclosure

| Area | How |
|---|---|
| 📄 File | `*.ahcase`, JSON. Schema in `apps/enclosure/shared/model.js`, units mm, origin is the board center |
| 🧊 Engine | Manifold 4.0.0 in `apps/enclosure/vendor/manifold`. `build.js` runs in `worker.js` for the browser and in Node for the CLI |
| 🔌 Board | `board.js` reads the PCB and its 3D parts. An item with `ref: J1` follows that part |
| ✋ Edit | Case pane in `apps/circuit/ui/design.js`, `view.js` for handles, undo and saves, `panel.js` for fields |
| 🤖 Agents | `bin/case.js`: `rules`, `show`, `board`, `shell`, `add`, `set`, `render`, `check`, `export`. Rules in `apps/enclosure/server/rules.js` |
| 🔍 Checks | `checks.js`: hits, closed connectors, loose pieces, bed size, overhang, thin walls |
| 🖨️ Print | 3MF with colors and STL, `apps/enclosure/server/export.js`. Lid is flipped for the bed |

## Phase 20: checks, own edits, agent eyes

| Area | How |
|---|---|
| ✋ Own edits | `apps/circuit/shared/hand.js`: tracks and vias changed in the canvas get `hand`. `isKept()` (hand or locked) is respected by clean, polish and reroute, `--all` or "Clean my edits too" lets go |
| 🚨 Warnings | `newProblems()` compares the checks before and after a save, the toast has a Show button |
| 🔍 ERC, DRC | Check button or K. `check` task in `task-worker.js`, side panel `renderChecks()` in `apps/circuit/ui/design.js`, `erc.js` finds joined supplies, joined outputs, loose wires and labels |
| 🎯 Focus | `locate.js` turns an issue into items and spots, `focusIssue()` zooms and dims the rest. Colors are `--cv-sel`, `--cv-net`, `--cv-focus` in `app.css` |
| 🖍️ Highlight | Only recolors, never wider than the track. `trackPart()` in `geometry.js` cuts one segment out of a rounded track |
| 🧵 Follow width | Double tap a track runs `startFrom()`, the Follow box uses `followWidth()` (track, then pad, then net class) |
| 👀 Render | `design render` in `apps/circuit/server/render.js` (PDF, PNG through `qlmanage`), `--3d` uses `renderBoard()` |
| 🧊 3D shapes | `design models` lists shapes from `partShapes()`, new heatsink and wire link shapes |

## Phase 21: enclosure upgrade

| Area | How |
|---|---|
| ⚡ Speed | `createCache()` and `kit.memo()` in `solids.js`. `build.js` keeps the finished base and lid, each item is one step on top. A step key is the key before it plus the tool id, so old results are never mixed |
| 📨 Worker | Sends `parts` first, then `done` with the checks. Parts that did not change come as `same`. `codes` maps an item id to its pick code |
| 🔩 Screws | `planClosing()` in `fasten.js` picks the screw, spots and extra room together |
| 🎨 Render | Edge lines, floor and fill light in `apps/circuit/ui/gl3d.js`, colors in `palette.js` |
| 🔌 Ports | `ports.js` holds the cutout sizes, item type `port` |
| 🧩 Extras | `extras.js`: rubber feet, `fitControl()` puts the matching control over a board part |

## Phase 22: controls, axes, dimensions

| Area | How |
|---|---|
| 🎛️ Controls | `controls.js`: button, knob, slider, joystick, led, display, hatch, post, handle. One item gives `solid` (cut), `add` (mounts) and `loose` (cap). `build.js` turns each cap into its own part with `loose: <item id>` and `home` |
| 📚 Library | `ui/library.js` presets, `I` key. A new entry is one line, a new kind needs `SHAPES` and a maker |
| 🧭 Axes | `ui/gizmo.js`: colored arrows and rings, kinds `axis0..2` and `ring0..2` in `startItemDrag()`. `ui/triad.js` is the axis ball |
| 📏 Dimensions | `ui/dims.js`: case, item and part sizes, distance to the edges. Click writes through `editDim()`. Measure hover shows wall thickness |
| 🖐️ Size | Handles on the case walls and top, `resizeShell()`. Panel labels scrub the number |

## Phase 23: apps on demand, senses and hands

| Area | How |
|---|---|
| 💤 Load on use | `"load": "demand"` in `app.json`. Server code loads on the first call under `api` or `sockets`, browser code on the first of `pages`, `acts` or `opens`. For large apps with routes and pages |
| 🧱 Own process | `"host": "process"`. `core/host.js` starts `host-worker.js` on the first call, stops it after 2 idle minutes, at 512 MB or when a call hangs. The default for new apps. A code change is live on the next start, no service restart |
| 🧰 Tools | `apps/<id>/tools.json`: `kind` (`sense` reads, `act` changes), `does`, `input`, `example`, `ask`, `words` for search. Current apps point to a route with `api`, `take`, `keep` and `find` shorten the answer. Own process apps export `tools` from `server/index.js` |
| 🎛️ Gateway | `core/tools.js` checks the input, runs the tool, writes `~/.aion/logs/tools.jsonl`. Agents use `bin/aion.js`. Internal, no page: `apps/gateway` only has the routes and the approval popup |
| 🔐 Approval | `"ask": true` waits for the user. It stops mistakes, it is not a wall: a program on this computer can still call the API directly |
| 🗃️ Store | `createStore()` in `core/store.js` for app data in one JSON file: writes in turn, a broken file is never overwritten |
| 🌐 Web | `core/web.js` for public sources, no key and no personal data in the request |

New tool app: `app.json` with `host`, `tools.json`, `server/index.js`, a test, then `node bin/check.js`.

## Phase 24: drop anything

| Area | How |
|---|---|
| 🎯 Zones | `apps/ai-agents/ui/drop.js` listens on the window. `zoneAt()` picks chat, project or new chat. A part that handles its own drop calls `preventDefault()` in `dragover`, like Media and Painter |
| 📁 Folders | Copied to `~/.aion/attachments/<id>-<name>/`, up to 300 files and 100 MB for a chat, 2000 files and 2 GB for a project. Protected files, `node_modules` and `.git` stay out |
| 🪟 Own windows | A chat in its own browser window takes files on the text box only |

## Phase 25: safe work, part one

| Area | How |
|---|---|
| 🛟 Points | `apps/safety/server/points.js`: one hidden git store per project in `~/.aion/points`, the git repo of the user is never touched. Keeps 30 points. Private files, files above 25 MB, ignored files and inner git repos are left out and named in the answer |
| ↩️ Undo | `safety.undo` asks the user, saves the state of now first, then brings files back. A file that was ignored or too large at one of the two points stays |
| ✅ Check | `safety.check` runs what the project has: `test`, `typecheck`, `check`, `lint` scripts, node, pytest, cargo, go, dart, PlatformIO, design rules, secrets. `passed` needs at least one real test or design rule. 250 s in total |
| 📐 Design | `safety.design` runs the `check` of `bin/design.js` or `bin/case.js` on one file |
| 🔎 Reach | `files.search`, `network.read`, `network.shot`, `engineering.calc`, `engineering.solve`. `core/browser.js` draws pages and PDF with WebKit |
| 🧭 Tool search | `findTools()` drops common words, weighs rare words more, and also shows apps without tools, like Painter |

## Phase 26: undo per run, time, video

| Area | How |
|---|---|
| ↩️ Run point | `apps/ai-agents/server/runpoint.js` calls `safety.save` in `start()`, waits 5 s at most, a failure never blocks the run. Not for plan, read only and worktree runs. Event kind `point` draws a small undo icon button, the undo still asks |
| ⏰ Schedule | `when.js` reads times and finds the next slot, `schedule.js` holds the items with injected clock, tools and notices, `index.js` ticks every 15 s. The next time is saved before the run, so a crash never repeats it. Missed slots run once. Tools with `ask` still ask |
| 📈 Watch | `expect` compares values in the result, also `>14`. The user hears only a change from good to bad and back. 50 results per item |
| 🎬 Video | `apps/video`: ffmpeg from this computer, file protocol only, known file types only, result goes to a new file |
| 📄 PDF | `documents.join` and `documents.pages` with poppler |

## Phase 27: keep the last work

| Area | How |
|---|---|
| 💾 Keep | `apps/shell/ui/keep.js`: `createKeep(key)` writes to `localStorage` at once, above 500 kB or when it is full to IndexedDB. `read()` is direct, `readBig()` comes later |
| 🖌️ Painter | Drawing, paper and name stay after close, reload and Attach. Only Clear empties it |
| 📓 Notepad | Text not saved yet is kept per note and saved at the next start. A note changed elsewhere meanwhile becomes a second note. Project notes are kept per file until Save or Discard |
| 🧪 Test | `tests/keep.test.js` drives a real WebKit page with `tests/browser.js` |

## Phase 28: work people pay for

| App | How |
|---|---|
| 💰 Money | `book.js` keeps the ledger in cents in `~/.aion/money/book.json`. Loan, price, investment and tax are plain formulas, tax slabs come from the caller |
| 📄 Papers | Quote, invoice, receipt, CV and five contracts from `contracts.js`. Missing details become a blank line and are named in the answer |
| 🏠 Building | Rules of thumb and IEC cable table, every answer says who must check it |
| 🔍 Site audit | Walks one site, 4 pages at once, follows robots.txt, up to 100 pages. `page.js` reads one page |
| 🎙️ Voice | `whisper-cli` and `say`, all on this computer. Models by fixed checksum into `~/.aion/libraries/speech`, only after a yes. Test the writing part with `AION_TEST_MODEL=<ggml file>` |

## Phase 29: work beyond what is known

| App | How |
|---|---|
| 🧪 Lab | `law.js` fits up to 4 inputs with sums of terms, free powers and growth curves, ranks by fit against size and names the next point to measure. `next.js` is Gaussian process search. `proof.js` has effects, sample size, joined studies and the verdict. Experiments in `~/.aion/lab/experiments.json`, the check is fixed at the start |
| 🌀 Simulation | Dormand Prince for equations, random tries for tolerances, PID with margins, heat in a plate, frames |
| 📡 Signals | FFT, measure and Butterworth filter on recorded files |
| ⚗️ Chemistry | Own weights table and exact balancing, facts from PubChem, crystals from Alexandria |
| 🌍 Sources | Zenodo, GitHub, Stack Exchange, Wikipedia, NIST, NASA POWER, World Bank, patents by number. Google does not allow automatic patent search |
| 🐍 Science | Kits with `uv` in `~/.aion/libraries/science`, wheels only, setup asks. Code runs in `sandbox-exec`: no network, no other programs, reads only the kit and one folder |
| 🔎 Research | `related`, `trend`, `check` for papers that were taken back or do not exist |
| 🔁 Web client | `core/web.js` waits and asks a busy server again, two times at most |

## Phase 30: show it live

| Area | How |
|---|---|
| 🖼️ Presenter | For video work, other pages only when the user asks. `presenter.show` opens a floating window inside AION, `send` changes values without a reload, `read` brings back clicks and script errors. Last 30 pages in `~/.aion/presenter` |
| 🔒 Page | `page.js` adds theme colors and the `aion` bridge. The frame is sandboxed with its own rules: no network, no access to AION |
| 🪟 Window | Same window system as Painter and Notepad. Shown while AION is closed: opens at the next start, up to 10 minutes later |

## Phase 31: Share

| Area | How |
|---|---|
| 📺 App | `apps/share`: YouTube, Facebook and LinkedIn through the Chrome of the user, no API and no keys. The user presses Publish |
| 🧭 Pages | `sites.js` has the steps of each site. `chrome.js` finds, presses, ticks and checks with the `desktop` tools, only on the hosts of that site |
| 📎 File | `desktop.file`, `native/desktop/chooser.swift`: picks a file in the macOS file window. Long texts are pasted, the clipboard comes back |
| 📝 Text | `shared/meta.js` reads `TITLE DESCRIPTION TAGS FACEBOOK LINKEDIN` from the `.txt`, `text.js` checks the limits |
| ✋ Asking | One Allow opens the whole chat (`sessions` in `core/tools.js`, 12 h, gone after a restart). Tools with `always` and dangerous presses (`isDangerous`) ask every time |

## Phase 32: fresh chats and more news

| Area | How |
|---|---|
| 🍃 Fresh start | `handoff.js`: `shortHandoff` takes the first request, files changed and latest messages from the run log, `fullHandoff` serves a change of AI and edited messages. `/fresh` drops the session, the summary goes with the next message |
| 🔋 AI limits | `shared/limits.js` finds the tightest limit per AI used in the last 7 days, told at 10% and at 0 |
| ⏰ Plans | `GET /api/schedule/brief` gives title, time and state to the bubble. Quotas and plans are read every 5 minutes at most, only while the user is there |
| 📱 Project page | `apps/phone/server/projects.js` with a short action list, `ui/mobile/project.js` for the page. No discard, delete or new commands from the phone, secret files stay on the computer |
| 📱 Phone | Files the phone page imports must stand in `FILES` of `apps/phone/server/lan.js` |

## Phase 33: board in the real world

| Area | How |
|---|---|
| 📡 Impedance | `fieldsolver.js` solves the cross section of a track in 2D, `crosssection.js` reads it from the board: planes, pours beside, pair partner. Checked against textbook formulas and published JLCPCB widths |
| ⏱️ Timing | `paths.js` follows copper from pad to pad, `signals.js` checks delay, skew and clock budget. `tune.js` adds length |
| 🌡️ Heat | `heat.js` solves every copper layer with vias, air, height and a closed box. `power.js` adds chips, track current and voltage drop |
| 🔀 Crosstalk | `crosstalk.js` solves both modes of neighbour tracks with `coupling`, checked against Cohn's exact formula. Unknown edges count as 1 ns and are never a pass |
| 📶 EMC | `emc.js`: loop field of every clock against class B at 3 m, ground under fast tracks, board edge, ground vias |
| 📳 Vibration | `vibration.js`: first plate frequency from outline, holes and weights, movement against Steinberg's limit |
| 💧 Humidity | `humidity.js`: dew point, spacing by voltage from IPC-2221, wet boards from IEC 60664-1 |
| 🎛️ Choice | Hold DRC or Shift+K: `ui/checkdialog.js`. The choice stays in the browser, `safety.design` always runs all |
| 🧊 Setups | `environment.temps` on the board, every check runs at each temperature |
| ✅ Verdict | `validate.js`: `passed`, `failed` or `not checked`. A missing number is never a pass. Used by the DRC button, `design.js validate`, `circuit.validate` and `safety.design` |
| 👁️ Layers | `ui/layermenu.js`, the active layer is always visible |

## Phase 34: more hands

| App | How |
|---|---|
| 🔐 Vault | `keychain.js` stores through `security -i`, so a value is never in a command line. `vault.js` binds a secret to its hosts, needs TLS outside the local network and hides it in every output. Other apps call `secretFor()` |
| 🧪 API tester | `[[NAME]]` is a vault secret, `[[name]]` a value kept by an earlier step. No redirects are followed, so a key stays with its host |
| 🚀 Deploy | rsync over SSH and the Vercel CLI. `clean` counts the files to delete first. Both ask |
| 📡 IoT | Own MQTT 3.1.1 client, Modbus TCP and mDNS search, one socket per network address |
| 🧮 Bytes, Radio, Workshop | Plain formulas, tested against published values |
| 🌦️ Places | Open-Meteo, exchangerate-api and OSRM, no key. Rates are kept until the next daily update |
| 🧩 OS apps | `"os": ["darwin"]` in `app.json` hides an app on other systems |
| 🛸 Antigravity | Own agent `antigravity`: runs `agy`, config, MCP and skills in `~/.gemini/config`, sessions in `~/.gemini/antigravity-cli`. `~/.gemini` is protected, so Gemini CLI cleanup only touches its own files |
| ✨ Skill install | `skillinstall.js`: a shallow clone to `~/.aion/cache/skill-repos/<id>`, pick skills and agents, copy without links or `.git`, clone removed after install or 1 h. `.md` files get a frontmatter when it is missing |
| 🪟 Control | Server asks all windows, the last used one answers. `shared/risk.js` sorts every press: free, ask, always ask. Unknown buttons ask. The question takes only real clicks, and approvals, passwords and chats are invisible to the agent |
| 🧹 Studio clean | `clean.js`: every film writes its cached parts to `cache/video/<name>.json`, `studio.clean` drops the ones no other video uses, voice and times go to the trash |
| 📺 Studio page | `library.js` reads the works, `cards.js` draws cards, lengths and previews, `watch.js` the player and script, `index.js` the page and menu |
| ✅ Checks | `core/expect.js`: `dig` and `fits`, used by Schedule and API tester |


## Phase 35: open any file

| Part | How |
|---|---|
| 🚪 One door | `openFile(path)` in `apps/shell/ui/shared.js`. The Files app picks the view by `apps/files/shared/kinds.js`: note to Notepad, circuit to the designer, picture, video, sound, PDF, document and table to `apps/files/ui/viewer.js`, the rest to the code editor. `as: 'text'` skips the view |
| 🔗 Chat | `md.js` makes every full path a link, `linkPaths` does it for user text and tool steps, attachments open too |
| 🔒 Server | `apps/files/server/open.js`, `/api/open`: agent folders, projects, attachments, the output folder and the normal folders of the user. Hidden folders, secrets and links that lead outside stay closed |
| 📄 Documents | `apps/documents/server/show.js` runs in its own process, up to 1000 rows a sheet |
| 🔔 Notices | `noticeKind` and `noticeIcon` in `core.js`: ok, bad, warn, info, ask. One size, icon and color by type, for toasts and the center |

## Phase 36: closed by default

| Rule | Where |
|---|---|
| 🌐 Other sites and other local ports cannot load `/api` | `core/http.js`, by `sec-fetch-site`. Only a route with `landing: true` takes a visit from outside |
| 🙋 Only the window answers approvals and questions of agents | Route option `person: true`, needs an `origin`. It stops a plain call, not a program that fakes the header |
| 🔗 Paths are checked after links, also for new files | `realPlace` in `core/files.js`, use it for every path from outside |
| 📝 A rewrite keeps rights and links | `atomicWrite` in `core/files.js` |
| 🧬 A foreign repo cannot start programs | `SAFE_GIT` in `core/platform.js`, `PLAIN_DIFF` in `git.js`. Filters in a copied `.git/config` still run |
| 🔌 Sockets need masked frames, a stuck window is dropped | `core/ws.js` |
| 🛡️ Rule for every agent | `apps/ai-agents/agents/security.md` |
| ✅ Proof | `tests/guard.test.js`. A new guard gets its attack there |

## Phase 37: Personal page

| Part | How |
|---|---|
| 🧩 Fields | `apps/personal/shared/fields.js` is the one list of kinds and fields. Forms, checks and tools follow it |
| 💾 Data | `~/.aion/personal/personal.json`, PDFs and files in `Files/Personal` of the output folder |
| 📄 PDF | A CV by `papers.cv`, a letter by `documents.write` |
| 🔘 Switch | `personalEnabled` in Settings, General. Off hides the page, its tools and the Home menu item and stops the automatic updates. Data stays |
| 🎯 Jobs | `server/jobs.js`: status with its days, Prepare starts one agent that checks the company and calls `personal.pack`. The CV and letter of a job are its own and freeze when it is applied. The interview guide is `Interview <company>.md` in `Files/Personal` |
| 🔄 Portfolio | `server/portfolio.js`: own public GitHub repos on Home go into projects, CVs, draft letters and websites. Edits of the user win, a deleted one stays away, a repo that turns private is hidden. A private project only by the Home menu |
| 🔎 Repos | `server/repo.js`: git, README and GitHub without a key. When its limit is reached, a git request tells public or not |
| 🖼️ Thumbnails | `server/pictures.js`: drawn here from name, about and stack, with the live site when there is a link. AI picture by `images.generate` on click |
| 👤 Photo | Cropped to 640 px in the browser, stays in `~/.aion/personal/pictures` |
| 🌐 Websites | `server/site.js`: writes only `aion-portfolio/` in the source folder, live preview as a picture that follows every change, publish by `deploy.vercel` or `deploy.server` |
| 🔒 Guards | Prepare only from the AION window, the pasted job text is marked as data, picks must exist. Publish and private add only from the AION window or after a yes. An open `.env` stops a publish |
| 🤖 Agents | `personal.look`, `save`, `remove`, `pdf`, `pack`, `check`, `sync`, `add`, `paint`, `publish` |

## Next phases

| Phase | What |
|---|---|
| 38 Small models | Step runner, score per model on own test tasks, model pick by task |
| 39 More apps | Schedule page |

## AI pages, bubble and sidebar
| Part | How |
|---|---|
| 🧩 Layout | `apps/ai-agents/ui/layout.js` and `pages.css`, only under `.main.ai-page`: one bar, one number strip, a 12 column grid of panels. A new AI page calls `aiPage(name)` |
| 💡 Ideas | `apps/ai-agents/shared/suggest.js`: failed chat, git state, project type, page, hour, disk and repeated asks, narrowed while typing |
| 🫧 Auto close | `openRunDrawer` sends `aion:chat`, the bubble closes and keeps the typed text |
| 📐 Sidebar | `sideLook` in the browser storage, `full` or `float`, Settings, Appearance. Floating is as high as its content. The logo glows green when live, red when offline |
| ⌨️ Prompt box | `apps/shell/ui/promptbox.js`: one box for the bubble, chats, edit, New run, project AI and business chat. The phone page has the same look in `mobile.css` |
| 📌 Sticky head | `top(title, { isSticky: true })`, always on for AI pages. `--head-h` is its height |
| 🪟 Floating canvas | Home and Business canvas go on behind the glass sidebar, `openArea` in `canvas.js` centers in the free part |
