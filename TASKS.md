# Tasks

- [x] Server with security checks and static files
- [x] Agent registry (14 agents)
- [x] File read, write, backups, restore
- [x] MCP list, add, remove, copy (JSON, TOML, OpenCode formats)
- [x] Plugins list and toggle
- [x] Skills list, create, copy, delete to trash
- [x] Sessions list and transcript
- [x] Token usage by day, model, project, agent
- [x] Token savers: rtk and caveman
- [x] UI: responsive layout, dark and light theme
- [x] launchd service on port 9999
- [x] End to end check
- [x] Cost per model, day, project, session; editable prices
- [x] Insights: heatmap, streaks, cache hit, tool use and errors, averages, top sessions, month projection
- [x] Budgets (daily, weekly, monthly in USD or tokens) and live session card
- [x] Tracker: projects with TASKS.md progress and branch, follow-ups toggle, conversation logs
- [x] History sort by cost or tokens, usage CSV export
- [x] Agent manage tab: detect installs, install, uninstall, reset config, clear config, leftovers, job log
- [x] Trash with restore and empty
- [x] Browser check of all pages, fake home test of manage actions

## Phase 2: web runs
- [x] WebSocket server and client with reconnect
- [x] Providers and models per agent, keys stored safely
- [x] Run manager: spawn, parse stream, queue, stop, resume, persist, interrupted on restart
- [x] Runs page with live stream, reply, stop, split view
- [x] New run modal with multi agent rows
- [x] Start runs from tasks, follow-ups, projects, sessions
- [x] Live refresh from file watchers
- [x] Browser check with a real cheap run

## Phase 3: Home canvas
- [x] Project detection and commands per type
- [x] Process manager with live logs, stop, input, orphan cleanup
- [x] Project file browser and editor
- [x] System stats for the laptop node
- [x] Canvas engine: pan, zoom, pinch, drag, fit
- [x] Home page nodes, edges, satellites, search
- [x] Project panel: Run, Files, Logs, AI, Tasks
- [x] Browser check and real dev server run

## Phase 4: polish
- [x] Mouse wheel zoom on Home
- [x] Merge MCP and Plugins into Extensions with catalogs and one click install
- [x] Docked side editor with text wrap
- [x] Delete memory with confirmation
- [x] Remove Runs page, runs open in a docked panel
- [x] Rename Tracker to Projects, fix tab icon and label alignment, page title and favicon

## Phase 5: disk and portability
- [x] Find tasks and plan in root, docs/, doc/, .github (TASKS, TODO, checklist, PLAN, ROADMAP, any case)
- [x] Package manager detection: lockfiles up to the repo root, packageManager field, pnpm workspace, deno; Python uv, poetry, pdm, pipenv, pixi, venv; Flutter fvm
- [x] Project size and build cache cleaner (git tracked never removed, ambiguous folders only when git ignored)
- [x] My PC free up space: temp, trash, app caches, npm, pnpm, yarn, bun, pip, uv, poetry, pub, Gradle, Android, Xcode, CocoaPods, Cargo, Go, Homebrew, VS Code, Docker, AION trash (macOS, Linux, Windows paths)
- [x] Native folder picker for Add project (macOS osascript, Linux zenity or kdialog, Windows FolderBrowserDialog)
- [x] Portable shell, kill tree, open with, disk, memory, battery (core/platform.js)

## Phase 6: git and live status
- [x] Detect servers started outside AION (lsof, ss, netstat) and show them on cards
- [x] Status bubbles avoid cards, other bubbles and lines
- [x] Merge Usage into Overview
- [x] Git tab: branch switch (local and remote), new and delete branch, stage, unstage, discard, diff, commit, commit and push, fetch, pull ff only, rebase pull, push with upstream, stash, history, git init, AI commit message

## Phase 7: templates
- [x] New project from template: React (Vite), Next.js, React Native (Expo), Flutter, FastAPI (uv), Python (venv), Swift (Xcode), Android (native Java, Gradle wrapper from Flutter SDK)
- [x] Detect Swift packages, Xcode projects, native Android projects
- [x] Cards never overlap (new projects get the nearest free spot, saved clumps are untangled on load)
- [x] Context only lists files that exist or belong to installed agents

## Ideas
- Linux systemd and Windows service install scripts (service/ is launchd only)
- Port conflict warning before starting a dev server
- Syntax highlighting in the file editor
- Answer permission prompts from the web (claude --permission-prompts host)
- Show Codex worktree path and offer merge or cleanup when a worktree run ends
- Custom provider test button
- Prices for GPT and other non Claude models (set in Usage → Prices)
- Budget alerts as macOS notifications
- Installers for Factory Droid, Trae, Vibe, Oh My Pi, Hermes
- Gemini and OpenCode session history when they write any
- Edit MCP server in place (now remove and add)
- [x] Home canvas folder groups (Flutter, Web, Python) with collapse
- [x] Speed: session scan in worker thread, git status in background (4 at a time), batched token stream, throttled refresh
- [x] Git fetch and pull pick the GitHub account that owns the repo

## Fixes
- [x] Side panel run status updates live on done, failed, stopped
- [x] Left sidebar collapse toggle, saved across reloads
- [x] Project side panel stays open until closed with X
- [x] Background refresh keeps panel scroll and typed text (only header chips update while editing)
- [x] Collapsed sidebar shows run count as a corner badge on the icon
- [x] Run chat: reply box stays typeable while the agent works, only Send is disabled
- [x] Run chat renders markdown in agent replies (apps/shell/ui/md.js)
- [x] Finished run and process bubbles clear from the canvas 3s after you open them (read state kept in localStorage)
- [x] Text inputs keep their value across page switch, tab switch and reload (apps/shell/ui/drafts.js), cleared after a successful send or save
- [x] File editor and viewer: line numbers, light syntax highlighter with auto detect (apps/shell/ui/editor.js), select lines or click line numbers then Ask AI
- [x] Done and failed runs and tasks play a tung sound, show a system notification when the tab is in background, toast when in front (apps/shell/ui/notify.js)
- [x] Files tab search bar (fuzzy, skips heavy folders, ⌘P to focus)
- [x] Projects page uses the same project list as Home (/api/projects/known)
- [x] Token burn card on Insights: startup context per agent, context files, skills, duplicate skills, plugins, MCP servers, hooks, heavy tool outputs, with one click disable or open (apps/ai-agents/server/burn.js)
- [x] Skills list skips hidden folders like .trash
- [x] Toasts bottom center with deeper shadow
- [x] Attach files or images to chat (button, paste, drag and drop) in run reply, project AI tab and New run; Claude gets --add-dir, Codex gets --image (apps/ai-agents/server/attachments.js, apps/ai-agents/ui/attach.js)
- [x] Settings page: sound on or off, volume, test, system popup with permission, notify on done failed stopped, from runs or tasks, toast stack, auto dismiss and delay, max shown (apps/shell/ui/prefs.js, apps/system/ui/settingspage.js)
- [x] Toasts stack into a deck, expand on hover, close button, pause dismiss while hovered
- [x] Saved Home layouts: save current by name, apply, overwrite, delete, reset asks first (apps/projects/server/layouts.js, `~/.aion/layouts.json`)
- [x] Research & Study template: inbox, sources, notes by topic, flashcards, questions, glossary, INDEX.md, AGENTS.md rules for agents, study.json marker
- [x] Study tab for research projects: progress ring, counts, one click AI actions (organize, find sources, summarize, flashcards, gaps, quiz), map, notes by topic, reader (lib/study.js)
- [x] Fill screen button for the file editor drawer, Files tab editor and Study reader, Esc to exit
- [x] Disk tab danger zone: delete project folder with typed name, trash by default or forever, refuses home level, AION data, running commands or runs

## Phase 7: diff viewer and merge resolver
- [x] Full screen diff viewer with split and unified modes
- [x] Commit compare with base and target pickers
- [x] Merge a branch with preview, abort, continue
- [x] Visual conflict resolver with save and stage
- [x] Browser check on a demo repo with real conflicts
- [x] Follow-ups from project docs: open items in plan files, FOLLOWUPS.md or NEXT.md, and Follow-ups or Next steps sections in root, docs/ and doc/ markdown, shown in Tasks tab and project page with a file chip, tick writes back
- [x] Prompt cache indicator in run chat: warm countdown chip, expired chip with restore token burn and cost, warning above reply, resume warning in New run (apps/ai-agents/server/promptcache.js), cache minutes in Settings
- [x] Add project dialog opens instantly, tool lookup in one shell with background refresh and startup warmup

## Phase 8: editor and cache engine
- [x] Full screen editor: left file tree, actions in header, no Back
- [x] Local cache engine with settings card and live cost table
- [x] Browser check of full screen editor and settings card
- [ ] Confirm a real ping reports a cache hit (read > write) on a warm chat
- [x] Canvas keeps its place when leaving home with the side dock open
- [x] Chat panel opens when an AI chat starts from the project panel
- [x] Think level picker for Claude and Codex runs
- [x] Appearance settings: Dark, Light and JARVIS themes, JARVIS HUD color swatches plus custom, default cyan, top bar button cycles themes (apps/system/ui/appearance.js)
- [x] Token burn fixes: run cost uses the change in Claude's running total (logs as fallback), old run costs repaired from session logs, cache engine prices pings from usage and follows each chat's real cache TTL (1h), Compact button for chats over 200K, compact shown in chat
- [x] Overview and Insights price 1 hour cache writes at 2x input (cacheWrite1h token field, sessions cache v6)
- [x] AI options remembered per project: agent, provider, model, permission and think level, saved on change in the project AI tab and on Start in New run, used by study actions too (apps/ai-agents/ui/aiprefs.js, localStorage `hub.aiprefs`)
- [x] Embedded projects: PlatformIO, ESP-IDF, Zephyr and Arduino detected, tools looked up (pio in ~/.platformio, arduino-cli in Arduino IDE app, ESP-IDF export.sh, west); Run tab Firmware group with build, flash, serial monitor and a serial port picker; missing tool shows a red chip (apps/firmware/server/embedded.js)
- [x] UART tab for firmware projects: port, baud, frame, connect, line mode with endings, history and hex send, keys mode (type into device), hex view, timestamps, follow, save log, clear, DTR/RTS reset via pyserial; port auto pauses during flash and reopens after (apps/firmware/server/serial.js, apps/firmware/ui/uart.js)
- [x] Schematic and PCB projects: KiCad, Proteus, Altium, EasyEDA, Fusion, EAGLE, LTspice, Fritzing detected in root and hardware subfolders; Design group opens in the installed app; kicad-cli ERC, DRC, gerbers with drill, BOM, schematic PDF, STEP, 3D render into fab/ (apps/circuit/server/eda.js)
- [x] Auto scan and Add project suggestions share one marker check: firmware (PlatformIO, ESP-IDF, Zephyr, Arduino, MPLAB X, STM32Cube, Keil, IAR, Microchip Studio, mikroC, CCS, Proton/Positron Basic, bare .hex) and all EDA files; hardware/pcb subfolders map to the parent project; Project Backups and KiCad version templates skipped; suggestions also look in KiCad, Arduino, PlatformIO, MPLAB X and STM32CubeIDE default folders
- [x] Vendor firmware: open in MPLAB X or STM32CubeIDE when installed, PICkit 2 flash with pk2cmd (part read from .bas Device line or MPLAB X config), STM32CubeProgrammer SWD flash and probe (apps/firmware/server/vendorfw.js)
- [ ] Flash and UART check on a real board; Windows serial bridge untested

## Phase 9: Learn page
- [x] Learn sidebar page: course list, 6 beginner tracks (AI, ML, DL, LLM, DSA, System Design), any topic with AI built syllabus, suggested order diagram
- [x] Course view: syllabus sidebar with search, filters (to do, saved, important), module progress, fold
- [x] Lesson reader: done, bookmark, important, prev and next, edit, AI actions (write, write module, simpler, examples, diagram, quiz, cards, rewrite), ask box, select text to save highlight, explain or make a card
- [x] Rich markdown: mermaid flowchart subset, bar line pie charts, interactive quiz blocks with score saved, TeX lite math, callouts
- [x] Runnable Python and JS blocks (editable, reset, Cmd+Enter), matplotlib plots shown, one click pip install into .venv; Playground tab
- [x] Roadmap with progress chart, flashcards flip deck, module and final tests from lesson quizzes, Saved and Library tabs
- [x] Template renamed to Learn with track; project panel tab renamed Learn with Open in Learn page
- [x] Browser check on an isolated instance (port 9998, fake HOME)
- [x] Learn hub: AI coach (topic, level, goal, time, size, already know) with Suggest paths and Build syllabus; editable plan preview, then Create course; built-in path cards and order diagram removed
- [x] Settings, AI: global agent, provider, model, think level with Test; used by Learn coach, commit messages and as the default for runs (projects still override)
- [x] Settings, AI: separate commit message model (blank uses the main model, think level off for it)
- [x] Settings, General: service info (uptime, pid, Node) and Restart AION with confirm, waits for the new pid then reloads

## Phase 10: media and AI page
- [x] Media folders on Home: `media` type (mostly photos, videos, audio, or a media style folder name), quick picks for Pictures, Movies, Music, Downloads, Desktop, Documents in Add project
- [x] Media tab: breadcrumbs, filters, sort, tile size, folder covers, multi select (Cmd, Shift, Cmd+A), copy, cut, paste, rename (F2), new folder, delete to trash, drag to move (Option copies), drop or paste files to upload with progress, drag a file out to download
- [x] Previewer: image zoom, video, audio, PDF, text, arrows and Esc; full page mode
- [x] AI page: Agents, Extensions, Skills, History, Insights as tabs, sidebar remembers the last tab, old links still work
- [x] Auto scan and Free up space open as centered dialogs; clean asks inside the dialog (Confirm clean)
- [x] Media speed: server thumbnails (RAW and video too), lazy load by viewport with cancel, content-visibility tiles, fast 1600 preview with full res on zoom, neighbor prefetch
- [x] Media previewer: opens fitted, zoom by wheel, pinch, +/- buttons and keys, 0 to fit, double click, drag to pan; full res loads on zoom. Toolbar controls all 32px
- [x] Diagrams: back edges route below (LR) or right (TD) in lanes, viewBox fits every node, edge and label, stadium ([..]) and {{..}} shapes, gap fits labels; charts also accept JSON
- [x] Lesson selection bar: compact icon bar (Important, Explain, Flashcard | Table, Diagram, Chart); visual actions insert the block after the quoted paragraph
- [x] Diagrams: long LR flows (6+ steps) turn vertical, edges that would cross a box route around it, full screen view with zoom and pan for diagrams and charts
- [x] Sidebar: Projects removed; Overview is the first AI tab (default)
- [x] Wheel only zooms in full screen diagrams and the media viewer; drag pans
- [x] Hide from canvas moved to the panel header (eye icon), so media folders and projects without run commands have it too
- [x] Canvas right click menu: project (open, run or stop, tabs, VS Code, Finder, Terminal, copy path, hide), group (collapse, focus, new project here, clone here, copy path), empty canvas (add project, fit, layouts, reset)
- [x] Panel header stays on one line: chips scroll sideways with a fade, app buttons pinned right
- [x] Runs: Claude asks questions in a card (options, multi select, Other, Skip), permission prompts and plan approval show Allow or Deny, Needs you chip and notification
- [x] Runs: send while working; Claude gets it mid turn over stream-json stdin, Codex and queued runs hold it for the next turn
- [x] Codex runs on `codex app-server` (JSON-RPC): questions via `item/tool/requestUserInput`, shell, edit and permission approvals, steer with `turn/steer`, live text deltas, worktrees in `~/.aion/worktrees`
- [x] Home card right click: Mark as media / Unmark media on folder and repo cards, saved in `workspace.json` `media`
- [x] Media: copy, cut, paste, rename, download, delete as icon buttons with `data-tip` tooltips (`apps/shell/ui/tips.js`); drag a box on empty grid space to select (Cmd/Shift adds), auto scroll at edges
- [x] Media panel: refresh next to breadcrumbs, new file and new folder as small icons at row end, open in page in panel header
- [x] Browser context menu off site wide (kept in inputs and editors); media grid right click menu for tiles and empty space
- [x] Home: open run chat goes to a minimized dock (canvas bottom left) when another card opens; click a chip to restore, x to drop
- [x] Prices for gpt-6 models (Codex cost shows $0 while the model has no price entry): official OpenAI prices in `apps/ai-agents/server/pricing.js`, `codex-auto-review` has no public price
- [x] Project file explorer opens and edits .env files (.env, .env.local, ...)
- [x] Learn AI setting (Settings › AI): own agent, provider, model and think level for course ideas, syllabus and lessons; defaults to the main AI
- [x] Google Antigravity agent (`agy`): runs over stream-json stdin (`{"event":"user","message":...}`) so follow ups reach it mid run, resume with `--conversation`, modes Auto, Edits, Plan only, Full access (`--dangerously-skip-permissions`), tool steps and final text in chat, blocked tools note, models from `agy models` cached 10 min, Ask AI via `--output-format json`
- [x] Prices for Gemini models (Antigravity cost shows $0): official Gemini 4 and Helium prices
- [x] Minimized run chips glow when the run finishes (green), fails (red) or needs you (amber); stops once you open it
- [x] Project Files tab: drag to box select, Cmd/Shift click, right click menu (open, copy, cut, paste, paste into folder, copy path, copy relative path, rename, delete, new file, new folder, select all, refresh), keys Cmd+A/C/X/V, F2, Delete, Enter, Esc; new file and folder icons by the breadcrumbs (`apps/files/ui/fileops.js`, uses `/api/media/op`)
- [x] Files tab right click on a folder: Add to canvas
- [x] Files tab handles 100k file folders: virtual list (only visible rows render, 34px rows), selection and drag hit test work on data not DOM, server folder listing stats in sync chunks and sorts with Intl.Collator (2.2s to 0.65s)
- [x] Files and Media copy and cut use the macOS system clipboard (`apps/files/server/clipboard.js` via osascript JXA, file URLs): paste in Finder works, files copied in Finder paste into the app, cut then paste in the app moves (only while the clipboard is unchanged), shared client `apps/files/ui/fileclip.js`; other OSes keep an in app clipboard
- [x] Chat header: switch agent, model and think level. Model and think apply next turn; agent switch starts a fresh session and sends the chat log (user, replies, tool steps, last 60k chars) as a handoff with the next message (`POST /api/runs/:id/config`)
- [x] AI tab Start button locks with a spinner while the run starts
- [x] Chat history pages: opens with the last 15 turns (max 600 events), older turns load when you scroll near the top (`GET /api/runs/:id?before=<index>`), scroll position stays put
- [x] AI tab load: `agy models` results (also failures) cached 10 min, stale list served while it refreshes, first fetch waits max 1.5s (was 6s on every load when agy failed)
- [x] Chat drawer: agent, model, think level and 5h/Wk limits share one row (wraps only when narrow)
- [x] Clone from git (`POST /api/git/clone`, `apps/git/ui/clone.js`): canvas right click, Add project Git tab, card menu Clone here, Files tab (Clone here, Clone into folder), Media panel; https or ssh URLs, gh token or credentials dialog, new repo pinned to the canvas. Credentials prompt moved to `apps/git/ui/gitauth.js`

## Phase 11: Kaggle
- [x] CLI install and sign in (browser, token)
- [x] Add project: Kaggle tab (new, notebook, dataset, competition)
- [x] Kaggle project tab: inputs, download, run, output, quota
- [x] Kaggle MCP for agents
- [x] Test with a stub CLI in a fake HOME
- [ ] Test sign in and one GPU run with a real account

## Phase 12: circuit design
- [x] Design model, nets and checks
- [x] Part libraries: basic, KiCad, custom
- [x] Agent CLI and project rules
- [x] Canvas: schematic, PCB, split, highlight
- [x] Add project: Circuit tab (schematic, PCB, both)
- [x] Test CLI, KiCad import and browser flow
- [x] Test with real KiCad libraries and a real agent run: NE555 board from KiCad parts routes and checks clean
- [x] Import parts: KiCad, Eagle, Fusion, JSON
- [x] Export: KiCad, Gerber, drill, BOM, pick and place
- [x] Open exports in real KiCad and a Gerber viewer: KiCad DRC 0, Gerbers read and drawn by gerbonara
- [x] Import EasyEDA JSON, old KiCad .lib and .mod
- [ ] Import Altium libraries


## Fixes: chat usage and git tab
- [x] Claude limits meter: handle missing utilization, expire past windows, extra usage bucket
- [x] Chat turn cost from session log with hub price table
- [x] Git tab: discard all button, Changes and History cards
- [x] Claude limits from OAuth usage endpoint
- [x] Diff viewer keeps sidebar and taskbar visible
- [x] Canvas AI chat head: auto pick project, ask when unsure, PC chats on My PC card
- [x] Test chat head routing in the browser with real projects: two named projects now ask which one

## Themes
- [x] Remove theme toggle from page headers, theme only in Settings
- [x] Revise Dark and Light palettes
- [x] New light themes: Paper, Frost, Mint, Sakura
- [x] New dark themes: Midnight, Forest, Mocha
- [x] Settings picker grouped by Light and Dark
- [x] Browser check every theme on Home, Usage, Settings: 16 themes, Mint accent made darker

## Home process ring
- [x] Claude 5h and weekly limits from the Claude usage endpoint (keychain token), stream events as fallback
- [x] One ring counter per project instead of process pills
- [x] Hover popover: process list with port, pid, uptime, logs, terminate
- [x] Popover tile opens the task or logs on click, terminate asks first
- [x] Fix Home crash when a nested project is placed before its parent

## Model refresh
- [x] Claude list: Opus 5.6, Sonnet 5.6, Haiku 5.5, Fable 5.2
- [x] Prices for Opus 5.6 and Sonnet 5.6
- [x] Daily scan of the Models API, hourly check, `GET /api/models`, `POST /api/models/scan`
- [x] Toast when a scan finds new models
- [x] Add prices by hand when a scan finds a model with no price: models without a price come first in the price dialog

## Circuit board shape and 3D
- [x] Outline corner radius and edge notches in canvas, 3D, pour, DRC, router, Gerber, KiCad
- [x] Footprint `model` field shows real 3D meshes
- [x] 3D viewer rewrite: soft shadows, metal and mask shine, real drilled holes and vias, raised copper
- [x] Realistic parts drawn from the footprint name (chips, SOT, SOIC, QFP, QFN, DIP, headers, terminals, capacitors, axial, TO-220, modules, switches), values printed on top
- [x] USB-C and HDMI footprints get their mesh without a `model` field
- [x] Smooth camera, fit, zoom at the pointer, pinch, spin, keys, hover and pick a part, save image
- [x] Show or hide each part in 3D: list with search, H key, `tests/parts-3d.test.js`
- [x] Silkscreen labels in 3D sit where the canvas puts them, back side text reads right
- [x] Load WRL models from the part dialog
- [ ] Load STEP models

## Circuit BOM and LCSC
- [x] Search LCSC from a BOM row, filled from value and package
- [x] Stock, unit price and total by number of boards, min order and price breaks
- [x] Pick saved as `lcsc` on parts, kept in sync to PCB, cleared when value or footprint changes
- [x] LCSC code in BOM CSV and export
- [x] Auto pick: cheapest in stock part for every empty row, only when value and package match (`apps/circuit/shared/partmatch.js`)
- [x] Retry when the part search is busy (500, 503, empty reply), part numbers go to LCSC first
- [x] Sort BOM and search columns up or down
- [x] KiCad export has `.kicad_pro`, linked symbols and footprints, format for KiCad 7 and newer
- [x] KiCad export checked in KiCad 10: same netlist, pads, labels, vias, pour and silkscreen as the canvas
- [x] KiCad export brings its own `aion` symbol and footprint library, so nothing is missing or mismatched
- [x] KiCad export: net names, text width, label place, back side parts and pour clearance match KiCad 10, zero parity issues
- [x] Slot holes kept from KiCad footprints in canvas, 3D, KiCad and drill file
- [x] One mouse pointer in the canvas, part preview only in the pane under the pointer
- [x] Refs and notes on the Gerber silkscreen

## Circuit: large designs
- [x] Rules in one place (`apps/circuit/server/rules.js`), agents read them with `design rules [large|sch|pcb|finish]`
- [x] Router rewrite: exact clearance, moves its own tracks when stuck, keeps user tracks, ground vias for pours, time limit
- [x] Net classes: `design class`, used by router, check and pour, copied on `sync`
- [x] `design clean`: duplicates, loose ends, loops, joined and straighter runs, wider supplies, undo per step when a check gets worse; broom button in the canvas
- [x] `design review`: text and part overlaps, missing or far capacitors, pull ups, net names, thin supplies
- [x] Check sees ground pads joined through a pour
- [x] More than 2 copper layers

## Android devices and mirroring
- [x] Find ADB on the system, install guide and custom path when missing
- [x] Devices tab: USB, Wi-Fi, emulator, run target for Flutter and Gradle install
- [x] Pair by QR code or 6 digit code, connect by IP, switch USB to Wi-Fi
- [x] Mirror in an in app floating window (move, resize, snap, minimize), keys stay inside it: live video, drag, scroll, typing, nav keys, quality, rotation, screenshot
- [x] Checked on an Android 14 emulator and a real tablet (view only)
- [ ] Pair a real phone by QR and by code
- [ ] USB to Wi-Fi switch on a real phone
- [ ] Windows and Linux check

## Taskbar and quick cleanup
- [x] Notification center: unread count, mark as read, clear, one or all
- [x] System terminal under the taskbar, height by drag or arrow keys, Ctrl + ` toggles
- [x] Terminal tabs, taskbar and terminal span under the sidebar, toasts in the left bottom corner
- [x] Terminal in the project menu and details opens a built in tab in that folder, also from a separate window (Windows keeps its own terminal)
- [x] Scroll position kept when a side dock turns into a window and back
- [x] Quick cleanup button on the My PC card, orphans listed before they are stopped
- [ ] Linux check of terminal and orphan search
- [ ] Windows terminal
- [x] Running chats always sit in the taskbar, finished ones leave when closed

## Learn removed, web icons
- [x] Learn page, project tab, template, AI setting and API removed. Old study folders stay on disk as normal projects
- [x] UI icons from Lucide, technology and agent logos from Simple Icons and LobeHub
- [x] Logos on project cards, templates, agents, channels and file lists

## Tasks tab stats
- [x] Total, Done, Left and Follow-ups cards in the project Tasks tab, click to filter

## AI dock in circuit design
- [x] Open AI dock stays open across SCH, PCB, Split and 3D

## PDF export
- [x] SCH and PCB vector PDF from the export menu, live preview, paper and orientation
- [x] PCB actual size or fit, mirror top, bottom or all, tile with gap, fill page
- [x] Single page, side by side, page per layer, top silk over copper, black only
- [x] Preview button and page click open the real PDF in a new tab
- [x] Wide dialog, presets (Review, Toner, UV film, Assembly, All layers), preview zoom, Print button, Reset
- [x] Negative, center dot holes, cut marks, 50 mm ruler, custom scale, margin, caption, pick sheets
- [ ] Print at 1:1 on a real printer and measure

## Schematic sheets
- [x] Many sheets with paper boundary, frame and title block, tabs to add, rename, resize, order and delete
- [x] Old schematics get one sheet that fits their content
- [x] Checks for items outside the paper and wires that cross sheets
- [x] CLI `sheet`, `--sheet` for `add` and `set`, rules for agents
- [x] PDF page per sheet, KiCad project with one file per sheet, checked with kicad-cli
- [x] Delete button on the sheet bar, always asks first

## Versions and compare
- [x] Version menu before the title: list, switch, duplicate to patch, minor or major with a note
- [x] Live PCB compare with any version: overlay, filters, change list with jump
- [x] Compare for the schematic
- [x] Delete or rename a version

## Copper zones
- [x] Zone tool (Z) on the board: click corners, Enter or first corner closes, any net and layer
- [x] Drag corners, edges or the whole zone, right click for settings and corner delete
- [x] Clearance, minimum copper width, thermal or solid pads, dead copper removed, smaller zone wins an overlap
- [x] Same fill in check, Gerber, KiCad, PDF and 3D, CLI `zone`
- [x] Copy and rotate a zone

## Copper quality
- [x] `check` warns on odd angles, width steps, jogs, sharp turns, off center ends
- [x] CLI `align`, `polish`, `gap`, class `--isolation`
- [x] Router stubs stay on 45 degrees
- [x] Align and Polish buttons on the board canvas: menu on the broom button
- [x] Autorouter polishes its new tracks, `--rough` skips it

## Track style
- [x] Curved, 45° and Mixed toggle on the board bar (C), selected tracks switch their whole net
- [x] CLI `style`, `--nets`, `--radius`, `--dry`, rules for agents
- [x] Router, clean, polish, drawing and exports keep the style

## Widths and units
- [x] Track width dropdown with the other unit, widths used on the board and the class of the selected net
- [x] Hold width or grid to type a size with unit
- [x] mm or thou toggle (Q) for grid, widths and readouts

## Track dragging
- [x] Segment slides on 45 and 90 degrees, pad ends stay on the pad, branches follow
- [x] Tracks stay on 45 and 90 degrees when a footprint or via is moved, and stay connected
- [x] Segment stops at the clearance of other nets, Alt moves it free
- [x] A track under a part body can be clicked and dragged alone, a click on one of many selected items keeps only that item
- [x] Copper pour is refilled once on drop, not on every move
- [x] A footprint dropped on other copper goes back, Alt forces it

## Multilayer boards
- [x] Core, router, check, clean, polish, slide, pour on N layers
- [x] CLI `layers`, `fab`, rules text
- [x] Gerber and KiCad inner layers, KiCad DRC clean on 4 and 6 layers
- [x] Canvas layer switch and colors, checked in a browser
- [x] Pour button keeps the inner planes, router stays off poured inner layers when it can
- [x] Router clearance matches `check` to 0.1 um, pour hole gap 0.35mm above 2 layers
- [x] Set the layer count from the canvas, in the design rules dialog
- [x] PDF print of inner layers
- [x] Length matching: `match` on a net class, lengths in the Nets list
- [ ] Blind and buried vias

## Schematic wiring
- [x] `connect` draws a real wire when both pins are close on one sheet, labels only for supplies and far pins
- [x] `review` flags sheets made of labels without wires
- [x] Rules and AI prompt ask for wired blocks in signal order
- [x] Turn a label only sheet into a wired one: broom menu or `wire <sch>`

## Speed
- [x] Auto route and clean up run in a web worker, click again to stop, an edit stops them
- [x] Board check runs in a server worker, other requests keep working
- [x] Faster net class lookup, outline distance and router obstacle search, same results as before
- [x] Refill only the changed part of the copper pour: 506 ms to 93 ms on the 196 part board

## Design page layout and rules
- [x] KiCad like layout: bar on top, rails left and right, full screen canvas, opens on SCH
- [x] One left rail: tools, separator, view controls. Position and check chips of SCH and PCB sit in the taskbar
- [x] Split view: pick each pane from its header tag, choice is saved
- [x] Design rules dialog with profiles: JLCPCB, JLCPCB multilayer, standard, single layer, hand made, plus own values
- [x] Single layer boards: route, check, pour and Gerber on B.Cu only
- [x] Pour edge gap follows the board edge rule

## KiCad export
- [x] Board centered on the page, own drawing sheet so the title block covers nothing
- [x] Parts without pins (mounting holes) no longer break the schematic file
- [x] 555 timer test project from empty to PDF, KiCad, Gerber, BOM: KiCad DRC 0, parity 0, same nets
- [x] Export adds PWR_FLAG to every supply fed by a connector, diode, transformer or chip output. A supply with no source gets none, so KiCad and `review` still report it
- [x] Zone spokes are never thinner than the zone min width
- [x] KiCad removed from this Mac, the hub uses `~/.aion/libraries/kicad`

## Isolated supplies
- [x] `side` on a class: sides keep their gap from each other (`class --isolation 3 --side iso1`)
- [x] Pour, via and pad checks keep the isolation gap, KiCad export writes it to `.kicad_dru`
- [x] `review` lists supplies without a source and grounds without a gap
- [x] Isolation, side and length match in the design rules dialog, saved to the schematic too

## Versions
- [x] Delete a version from the version menu, files go to the trash, the open version is protected

## Settings, Backups and export dialog
- [x] Settings in 5 sections, old `toasts` and `cache` links still work
- [x] Backups and Trash as a card grid with search, pages and cards per page, all backups listed
- [x] Export dialog: several formats at once, Browse for the folder, project folder by default, open folder after

## Status bar
- [x] X, Y position sits first, before the schematic and board status

## Sketch
- [x] Popup window with select, pencil, brush, highlighter, eraser, line, arrow, shapes, text and symbols
- [x] Colors, thickness, fill, paper, grid, snap, zoom, undo and redo
- [x] Open from the taskbar, chat, Files, Media, Home and the right click menu
- [x] Attach as PNG or SVG, copy, download, save to the folder
- [x] Edit a picture or an old sketch SVG
- [x] Dot grid background, dots sit on the snap points

## Fine pitch fanout
- [x] `fanout` command, check, router and quality use it
- [x] KiCad export with a fanout area and rule

## Enclosure
- [x] Case from the board: walls, screws, standoffs, connector openings
- [x] Case without a board, own parts, STL import
- [x] Drag, resize, text, vents, logo path, undo and redo
- [x] `bin/case.js` for agents with PNG renders and checks
- [x] 3MF and STL export, versions keep the case
- [x] Cached builds, only the changed shape is computed again
- [x] Edge lines, floor grid, soft shadow, hatched section on X, Y or Z with flip
- [x] 29 ready cutouts: USB, HDMI, RJ45, fans, switches, displays
- [x] Measure, copy and paste, snap to center and neighbours, live size while dragging, Esc cancels a drag
- [x] Rubber feet, button caps, pry slot for snap cases
- [x] Screws find a size and place that fits, failed saves retry
- [ ] Open the 3MF in a slicer and print a real case
- [ ] STEP export
- [ ] Own fonts for text
- [x] Controls: button, keypad, D pad, knob, slider, joystick, light pipe, display, hatch, standoff, handle
- [x] Parts library, pocket and groove depth by dragging
- [x] Axis arrows, turn rings, axis ball, resize the case by its walls
- [x] Dimensions on the model, click to type, wall thickness on hover
- [ ] Test print of the caps, tune the gaps

## Checks, own edits, agent rules
- [x] Clean, polish and reroute keep tracks and vias drawn by hand or locked
- [x] Toast when an edit makes a short, breaks a rule or opens a net
- [x] ERC and DRC button with an issue panel, next and previous, zoom to the spot
- [x] New selection, net and issue colors for dark and light themes
- [x] Agent rules for look, own edits, parts and 3D, enclosure. `render` and `models` commands
- [x] Highlight has the exact track shape and width
- [x] Double tap a track to start tracking with its width and layer, Follow box picks the width
- [x] Folders known only from the conversation log open in Files, Git and Run
- [x] 3D shapes for box film capacitors and current transformers

## AION
- [x] New name, icon, data folder `~/.aion`, service `local.aion`
- [x] Claude, Codex, Antigravity and business chat answer as AION
- [x] `service/install.sh` moves the old service and data

## Hide folders
- [x] Hiding a folder or group also hides every project inside, adding it back restores them

## Files tab
- [x] Preview and edit toggle for Markdown files

## App structure
- [x] One folder per app in `apps/`, kernel in `core/`, loaded from `app.json`
- [x] Styles, routes and pages split per app
- [x] Agent instructions as Markdown in `apps/<id>/agents/`, own additions in `~/.aion/agents/`
- [x] Knowledge and lessons folders, AI runs read and write them
- [x] Symbols, footprints and 3D models in their own folders
- [x] User data, agent files and memory ignored by git
- [ ] Split the large files: `design.js`, `business.js`, `dockwin.js`
- [x] Knowledge and lessons view in the AI page, on Agents

## AION knows its apps
- [x] Built in apps first, then installed tools, then offer an install, for every agent
- [x] App list for agents is read live from `app.json` and `abilities.md`
- [x] `bin/sketch.js` so agents can draw diagrams for Painter

## Smooth pour edges
- [x] Pour edges, necks and thermal gaps are true arcs and lines, same shape on canvas, print and Gerber
- [ ] Faster refill after a move, edge fitting runs on the whole pour

## Home theme toggle
- [x] Light and dark toggle in the Home header, goes back to the last used theme of each mode

## Board outline and pads
- [x] Grid dots show inside the board outline
- [x] Drag the board outline to move it, corners resize, edge dots add a corner, `shared/outline.js`
- [x] Pad tool with presets, hold for a custom size, `shared/pads.js`. A pad is a part with a `pad:` footprint, kept out of BOM and silkscreen
- [x] `outline` with corners and `pad` in the CLI
- [x] Select all and box select take the board outline too, a mixed selection moves and rotates with it

## Notepad
- [x] Notes library in `~/.aion/notes`: search, autosave, delete with undo, picks up notes written by an agent
- [x] Write, split and read views, format bar, list continue, clickable checklists
- [x] Markdown: nested lists, table alignment, code colors, local images, bare links, escapes
- [x] New note and Open in Notepad in the canvas, Files and Media menus, taskbar button

## Apps on demand, senses and hands
- [x] Business, Circuit, Enclosure, Kaggle, Devices, Firmware and Notepad load on first use
- [x] New apps run in their own process and stop when idle
- [x] Tool gateway with `sense` and `act` tools, input checks, search, activity log
- [x] Approval before push, publish, Kaggle runs and new AI runs
- [x] Tools stay internal: no Apps page, only the approval popup
- [x] New apps: Engineering, Factory, Data, Documents, Research, Medical, Teaching
- [x] Memory: search, project brief, save a lesson
- [x] Network, Security, Parts stock with BOM check, Test bench with yield, Images
- [x] First test suite, `bin/check.js` checks tools and wake paths
- [ ] Try the serial, phone, Daraz and Kaggle tools with real hardware and accounts
- [ ] Remove idle Circuit, Business and Kaggle code from memory, they stay until a restart

## Drop anything
- [x] Drop files, folders, links and Media tiles on a chat, a project or empty space
- [x] Ask AION or Copy here on a project
- [x] Attach files in the AION chat bubble
- [x] Drop on the whole chat in its own browser window

## UI consistency
- [x] One thin scrollbar style in every theme
- [x] Tabs, search, filters and buttons in one row share a height
- [x] Small button icons 16px, taskbar font size, undefined border colors

## Build standard
- [x] Persona sets the pass check first and shows proof, covered by `tests/identity.test.js`

## Keep the last work
- [x] Sketch stays after close, reload and Attach until Clear, also with large pictures
- [x] Notes keep text while AION is down, project notes until Save or Discard
- [x] Browser test with a real Chrome

## Work people pay for
- [x] Money, Papers, Building, Site audit, Voice
- [ ] Pages in the UI for Money and Schedule
- [ ] Bangla contracts and bills
- [x] Try voice.model and Bangla speech with another model

## Work beyond what is known
- [x] Lab, Simulation, Signals, Chemistry, Sources, Science, three tools in Research
- [x] Compared with SciPy, statsmodels and python-control
- [ ] Try the big kits fem, battery and molecules on real problems
- [ ] Science sandbox on Linux and Windows

## Show it live
- [x] Presenter: live window inside AION, new values, answers, errors, list
- [x] Lock in test and window test in a real Chrome
- [x] App center in the taskbar: `addApp` in `apps/shell/ui/appcenter.js`, bell at the right
- [x] App center groups (`group`: Create, Test, System) and a dot on open or running apps (`isOn`, `check` asks the server when it opens)
- [x] Presenter list opens as a window, each page can be deleted
- [x] AION bubble closes when its chat starts
- [x] Small undo icon button next to Point saved

## Next: safe work
- [x] Safety app: save a point, see changes, undo with approval
- [x] Check gate: tests, types, lint, firmware build, design rules, secrets
- [x] Search inside files, read and picture a web page, calculator and equation solver
- [x] Better tool search, `npm test` and `npm run check`
- [x] Save a point before every AI run, Undo button in the chat
- [x] Check after every AI run that changed files, without the agent, switch in Settings. Only for runs that may start commands by themselves
- [ ] Try the check on real Flutter, Rust, Go, Python and PlatformIO projects
- [x] Budget stop: no new messages above the limit, switch in Budgets
- [x] Chat limits with a short handoff: Fresh start button and `/fresh`, 8000 characters at most, no AI cost

## Voice with emotion and video maker
- [x] `studio.voice`: tones, exact pauses, voices, Bangla and English lines, times of every line
- [x] `studio.voice`: Bangla lines checked for pitch and pace, natural gaps, even loudness
- [x] `studio.video`: scenes start with their line, captions, points, pictures, clips, own animation
- [x] Optional app Studio: switch in Settings, health check, own repair, tested with a broken copy
- [ ] English voice heard and approved
- [x] Rule: only the user's own voice may be cloned, other people in a video keep the built in voices
- [x] Own voice: ZONOS3-Mini, Apache 2.0, Bangla and English, about 1 s of work for 4 s of speech per try
- [x] Voice profiles: Studio has a Voices tab with own and AI voices and samples, `studio.cast` lets the user pick a voice for each speaker, `tests/studio-cast.test.js`
- [x] The page drawer is muted and never takes the focus while tests run
- [x] Own voice: `apps/myvoice` records 28 lines in 11 tones in a Presenter window, checks level, length and noise, `tests/myvoice.test.js`, `tests/myvoice-page.test.js`
- [x] `[voice Me]` next to the built in voices, every line is heard back and the clearest try is kept
- [ ] Own voice: `studio.repair part=own-model`, new Mac app installed for the microphone
- [ ] Own voice: recorded by the user, listened to and approved
- [x] Bangla voice runs: six voices, memory 18 GB down to 3 GB, load 33 s down to 1 s
- [ ] Bangla accent and tones heard and approved
- [ ] Bangla faster than 4 s of work for 1 s of speech
- [x] Studio page: every video and voice in `~/Movies/AION` with player, download, delete
- [ ] Studio page: script box and tone buttons
- [x] Sounds app: free music and effects with credit, own effects, music goes quiet under the voice
- [x] Bad takes are noticed and spoken again
- [x] Word by word captions: `words` in `studio.video`, times worked out from the word length
- [ ] Word times measured from the voice
- [x] Share: YouTube, Facebook and LinkedIn buttons on the Studio page fill the upload page in Chrome with video, text, thumbnail and AI label. Replaced the YouTube API
- [x] One Allow per chat, only delete, pay, live deploy, machines and saved keys ask every time
- [x] Live window for every video: steps, lines to hear, scenes as they are drawn, notes per scene, `tests/studio-board.test.js`
- [x] `studio.preview`: one picture of every scene before the full video, `studio.tell`, `studio.feedback`
- [x] 3D engine: soft shadows, area lights, reflections, glass, depth and motion blur, 16 camera moves, 7 effects, kits with poses and moods, real AION designs, `tests/studio-world.test.js`
- [x] `studio.film`: 3D, 2D, cuts, effects, own music and sound in one JSON, draft in seconds, `tests/studio-film.test.js`
- [ ] Studio 3D: characters with elbows and knees, moods for the person kit
- [ ] Studio 3D: faster big cities, 12 towers take about twice as long
- [x] A note reaches the chat that makes the video, also when its turn is over
- [x] Live window plays the draft with its voice, one player for draft and film, quick notes, read marks, time left, old films leave
- [x] Presenter only for video: no window for a plain voice, a failed call or a test
- [ ] Live window on the phone page

## Board in the real world
- [x] `validate`: impedance, pairs, delay, skew, clock budget, heat, track current, voltage drop, at every temperature setup
- [x] `env`, `heat`, `stackup`, `impedance`, `tune`, no KiCad needed
- [x] Layer dropdown: active layer, show and hide, silkscreen, `tests/pcb-page.test.js`
- [ ] Compare with a measured board: thermal camera and TDR
- [x] Crosstalk, hold time, EMC, vibration, humidity, `tests/pcb-surroundings.test.js`
- [x] AI runs `validate` by itself and fixes what fails, `agents/validate.md`
- [x] Hold DRC: choose the checks and set the surroundings
- [x] Layer menu in one row per layer, an app opens with its newest styles after an update
- [ ] Dialog for chip heat and class limits, today the CLI or the AI sets them

## Light and dark
- [x] A switch reaches every open window, popped out windows and presenter pages at once, `tests/theme.test.js`

## PC usage
- [x] Real CPU and RAM use, never over 100%, numbers on the Home card, live details window, `tests/usage.test.js`

## Badges
- [x] Sidebar: Home commands, AI chats, Business orders and tickets, Studio uploads
- [x] Project tabs: Run, Git, Logs, AI, Tasks, `tests/badges.test.js`
- [ ] Phone width: taskbar covers the top of the bottom menu

## Tab windows
- [x] Right click or ⌘ click a project tab: opens in its own window inside AION, `tests/tab-window.test.js`
- [x] Project tabs: gap between the tab bar and scrolled content
- [ ] Same for the tabs of the AI page

## Living AION bubble
- [x] Face with moods, eyes follow the mouse, sleeps when nobody is there
- [x] Greeting after a break, news of chats, git, battery, disk and rest, each at most once in 4 hours
- [x] Small talk answered in the page, switch for updates
- [x] News from Schedule and AI limits: limit at 10% or less, planned check with a problem, reminder within the hour
- [x] Bubble follows the open project or page: picks the project, shows its chats and ideas, `tests/place.test.js`

## Phone
- [x] `http://aion.local` in the same Wi-Fi, pairing with QR or code, remove a phone in Settings
- [x] Phone page with two tabs, Chat and Projects, answers questions and permissions
- [x] Reply box sits on the keyboard, tabs hide while typing
- [x] Project page: Chat, Run with log, Git, Files to read, Tasks, `tests/phone-project.test.js`
- [ ] Tried on a real iPhone and Android phone
- [ ] HTTPS, files and voice from the phone

## Mac app (Tauri 2)
- [x] Window that joins the running AION or starts its own with the Node inside the app
- [x] Runs live from the source folder, a Tauri build only for changes in `native`
- [x] Headless Chrome dropped: tools, PDF, video and page tests draw with WebKit
- [x] Service runs at normal priority, `Background` made AION and all it starts about 4 times slower
- [ ] Move layouts and drafts from the browser into the app
- [ ] Core in Rust, app by app
- [ ] Signed and notarized build for other Macs
- [ ] Page drawer for Linux and Windows

## Next: small models
- [ ] Step runner, model scores, model pick by task

## Next: memory and time
- [x] Search in run logs: `ai-agents.search`
- [x] Schedule: reminders, tools at a time or repeated, watch a site with uptime
- [x] Video: info, cut, shrink, convert, picture sheet
- [x] PDF join and pages
- [ ] Schedule page in the UI

## More apps
- [x] Vault, Deploy, IoT, API tester, Bytes, Radio, Workshop, Places
- [x] Mac page and tools (removed later)
- [x] AION works in its own window, `tests/control.test.js`
- [ ] Mouse part with a real mouse, after Accessibility is allowed
- [ ] Brightness, contrast and volume of a real external monitor
- [ ] One real deploy with Vercel and to a server
- [ ] Modbus with a real device
- [ ] Vault on Linux and Windows
- [x] Mac page removed with its Swift helper and data
- [x] Skills: add from a git repo or .md files, pick skills and agents (all by default), `tests/skill-install.test.js`
- [x] Google Antigravity as its own agent: Agents, Skills, MCP, cleanup never deletes `~/.gemini`, `tests/antigravity.test.js`
- [x] Circuit PDF, Gerber, KiCad and BOM open a save dialog in the project folder, `tests/save-as.test.js`
- [x] `tests/skill-install.test.js` brings its own agents, it needed Claude in the home folder
- [x] Skills page: Share puts every skill once in `~/.agents/skills` and links it into every installed agent, New skill button removed, `tests/skill-share.test.js`
- [x] Studio card menu: open, Finder, copy, clear resources, `tests/studio-menu.test.js`
- [x] Studio page like YouTube: thumbnail grid with length, search, filter and silent preview, watch page with more videos and a script to jump in, `tests/studio-page.test.js`
- [x] Studio page with tabs for Videos, Shorts & Reels and Audio, 24 cards at a time while scrolling, by the real shape of the video, tall cards with the 9x16 thumbnail, `core/videoshape.js`, `tests/studio-page.test.js`
- [x] Every finished video gets a title, description and tags in the chat and as `<name>.txt`, `apps/studio/agents/abilities.md`
- [x] Home brings its side dock back after another page: project tab, My PC, chat and file, `tests/home-dock.test.js`
- [x] One output folder `~/Public/AION` for videos, voices, notes, presenter and temp, changed in Settings, one folder per video, old files move at start, `tests/output.test.js`
- [x] Chats without a project run in `Chats` of the output folder and show on the My PC card, calling AION by name no longer picks the project aion, `tests/chats-folder.test.js`
- [x] Studio window: deleted when the full video is ready, spoken lines as `3 / 12`, countdown while it waits for feedback, `tests/studio-board.test.js`
- [x] Notification center keeps only what was missed and what waits for an answer, `tests/notices.test.js`
- [x] Uploaded mark on every video of the Studio page, set by hand, taking it off asks first, `tests/studio-page.test.js`
- [x] Run AI picks the project by the words of the prompt and asks when unsure, an empty project is refused, `tests/chathead.test.js`
- [x] Films with a big board: data kept once on disk, explode works on `.ahpcb`, draft names far, slow and text only shots, `tests/studio-world.test.js`, `tests/studio-film.test.js`
- [x] Every chat follows AION first, then the project: rules, memory and skills reach Claude, Codex and Antigravity, `tests/projectrules.test.js`, `tests/codex-rules.test.js`
- [x] Speak to AION: optional in Settings, mic in every chat box, bubble goes anywhere, hold to order, double tap for a long message, `tests/dictation.test.js`, `tests/dictation-page.test.js`
- [x] Microphone choice for Speak to AION in Settings, kept in this browser or app, `tests/dictation-page.test.js`
- [ ] Speak to AION with the real microphone in the Mac app
- [ ] Microphone on the phone page, needs https there
- [x] Desktop: works in other Mac apps and in websites in Safari and Chrome without screenshots or the mouse, `tests/desktop.test.js`, `npm run desktop:check`
- [x] English words inside Bangla speech stay in English letters, `tests/dictation.test.js`
- [x] Bangla speech runs on TinyASR: fewer errors, 37 MB and not 514 MB, English and Hey AION stay on whisper, `tests/dictation.test.js`
- [x] The speech guard `hasSpeech` hears speech in noise, short Bangla commands keep their words, Settings shows a muted microphone, `tests/dictation.test.js`, `tests/wake.test.js`
- [x] Words show while you speak, Bangla and English, in every chat box and at the bubble, `tests/dictation.test.js`, `tests/dictation-page.test.js`
- [ ] `ear.swift` starts on the loudness of high tones, test Hey AION in a loud room
- [ ] Desktop in Firefox, Edge and Brave, they are not on this Mac
- [ ] Desktop on Windows and Linux
- [x] AION Bot: one permission for all apps and sites, asks again only for sensitive acts, `tests/desktop.test.js`
- [x] Permission questions no longer close the side chat, `tests/notices.test.js`
- [x] Hey AION: background listening, only my voice, order goes to the open side chat, chat commands, `tests/wake.test.js`, `npm run ear:check`
- [x] Microphone button on Home keeps it connected, `tests/wake.test.js`
- [x] Mute on the Home microphone button, stops Hey AION and talking until unmuted, `tests/wake.test.js`
- [x] Teach my voice: the lines read there no longer open chats, `tests/wake.test.js`
- [x] Mute on Home fully releases the microphone stream and splits hold and mute into separate clear buttons, `tests/wake.test.js`
- [ ] Hey AION with the real microphone and real people in the room

## Emulator
- [x] Android emulator, iPhone simulator and web test page with the same tools, icons in the app starter, `tests/emulator.test.js`
- [x] Real iPhone 17 on iOS 27 and Android 11: all steps pass, `npm run emulator:check ios`, `npm run emulator:check android`
- [x] No list windows: each icon opens its one live window, one device per platform, web address and device size in the title bar
- [x] Android and iPhone icons check the setup first and show a guide for what is missing (`server/setup.js`, `ui/guide.js`), iPhone only on a Mac
- [x] Uses the newest `aion-render`, so an older installed app no longer says `Unknown op`
- [x] AION is closed for test phones, `core/http.js`
- [ ] An iPad looks like a Mac to AION, so the phone rule does not catch it
- [ ] Android apps take only English letters, web pages take all
- [ ] Android on Windows and Linux

## Open any file
- [x] Text, Markdown, pictures, video, sound, PDF, Word, Excel, PowerPoint, CSV and circuits open in AION from every page and the chat, `tests/open-files.test.js`
- [x] Notifications: one size, icon and background by type, `tests/notices.test.js`
- [ ] Open a file from Finder with AION
- [ ] View STL and 3MF

## Security
- [x] Other sites, other local ports, links that lead outside, foreign repos and broken requests are stopped, `tests/guard.test.js`
- [x] Rule for every agent: a feature never weakens security, `apps/ai-agents/agents/security.md`
- [ ] Phone page uses plain http in the home network, needs https
- [ ] Git filters in a copied `.git/config` still run

## Personal page
- [x] Profile, CVs, cover letters, experience, skills, projects, websites and posts under Business, `tests/personal.test.js`
- [x] Public repos of Home in projects, CVs, draft letters and websites, private ones by the Home menu, `tests/portfolio.test.js`
- [x] Thumbnails, profile photo, live preview and publish of a website from its source
- [x] One row of tabs in the head. Jobs with apply day, status, company check, own CV, letter and interview guide
- [x] Page on and off in Settings, its tools and automatic updates follow
- [ ] Prepare one real job with a real agent and read the result
- [ ] Publish once to a real Vercel project and a real server
- [ ] Publish a post from the page

## Release 1.0.0
- [x] Rules and lessons ship with the repo, `memory.read` joins them with the own ones, `tests/shipped.test.js`
- [x] README with features, pictures and install guides
- [ ] Signed and notarized app, Intel download

## AI pages, bubble and sidebar
- [x] All AI pages share one compact layout, skills are grouped, history by day
- [x] Bubble with ideas that fit the place, closes when a chat opens, `tests/suggest.test.js`, `tests/chathead.test.js`
- [x] Floating or full height sidebar, `tests/sidebar.test.js`
- [x] One prompt box for every chat, `tests/promptbox.test.js`
- [x] Canvas behind the glass sidebar, `tests/sidebar.test.js`
- [x] Sticky head on AI, Backups and Settings, `tests/sticky-head.test.js`
- [x] A click on a task selects it, several go to one AI chat, done has its own button with Undo, `tests/task-pick.test.js`
- [x] Pin the side dock from its window menu, it stays on every page, `tests/dock-pin.test.js`
- [x] Every export asks where to save and starts in the project folder, `tests/save-as.test.js`, `tests/print.test.js`
- [x] Print in Notepad, Sketch and invoices through `printPage` in `print.js`, in the Mac app too, `tests/print.test.js`

## Circuit simulation
The engine comes from KitSim. Its source lives in `native/sim` now, change and build it here
- [x] Source, build and check that the shipped file fits the source, `npm run sim`, `npm run sim:test`
- [x] Netlist from the schematic, values, presets, clear notes for what is left out, `tests/sim.test.js`
- [x] Run, pause, scope, voltages on the nets, switches and knobs, `tests/sim-page.test.js`
- [x] Solver settles regulators at every load, damped fallback in `newton.rs`
- [x] Model and pins found by name for KiCad and own parts, `guess.js`, double and quad chips too
- [x] Own choice per part in Properties or `design.js set <sch> <ref> --sim`, saved as `sim` in the schematic
- [x] `circuit.simulate` tool, runs in its own worker with a time limit, `tests/sim-tool.test.js`
- [x] Solver takes two Euler steps after a jump, a source on an empty capacitor does not ring
- [ ] Models for boost and charger chips, they are left out and named
- [x] Firmware in the chips (HEX, ELF, BIN), serial monitor, logic view, LEDs, LCD, TFT and digits, `tests/sim-chip.test.js`, `tests/sim-chip-page.test.js`
- [x] Short pulses stay in an endless run, its time tolerance follows the step and not the far end
- [x] Scope, Analyzer, Serial and Screen as windows, log and properties in the right side bar, `tests/sim-page.test.js`
- [x] Buttons, switches, knobs and displays work on the sheet itself, `tests/sim-sheet.test.js`, `tests/sim-sheet-page.test.js`
- [x] Every model of the engine has a part in the library, `BSource` runs its formula, `tests/sim-blocks.test.js`
- [x] LED matrix up to 80x40 and 1 to 8 digits; graphic LCD, MAX7219 and HUB75 tested with firmware, `tests/sim-blocks.test.js`, `tests/sim-display-page.test.js`
- [x] Pin states, wire colors, moving current, step, speed up to the limit of the computer, hold and zoom, `tests/sim-flow.test.js`, `tests/sim-flow-page.test.js`
- [x] Live 3D board: voltage, current, drop, resistance, heat, magnetic field, harmonics, air, problems, controls on the parts, `tests/board-physics.test.js`, `tests/sim-board-page.test.js`
- [x] Live values stand at the right end with a fixed width, the bars do not move, `tests/still-bar.js`
- [x] `board` and `air` in `circuit.simulate`, `tests/sim-tool.test.js`
- [x] Rules for new parts in `agents/new-parts.md`, held by `tests/sim-rules.test.js`
- [ ] Resistance inside capacitors and coils, field of coils and cores, warm up over time
- [ ] ESP32 and ESP8266 with Arduino or ESP-IDF firmware, they need the chip ROM. Only bare firmware runs now
- [ ] Models for ATtiny, RP2040, ESP32-S3 and SSD1306, they are left out and named
