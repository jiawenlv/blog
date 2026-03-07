---
title: "NanoClaw Architecture Analysis"
pubDatetime: 2026-03-03T10:00:00Z
description: "Comprehensive architecture analysis of the NanoClaw AI coding agent"
tags: ["nano-claw", "architecture", "source-code-analysis"]
lang: en
translationKey: "nano-claw-arch"
---

# NanoClaw Architecture Analysis

## 1. Project Overview

NanoClaw is a **personal Claude AI assistant system** that interacts through WhatsApp. It serves as a lightweight and secure alternative to OpenClaw, with the core philosophy of being "small enough to fully understand." The AI Agent runs in an isolated Linux container (Apple Container / Docker) and communicates with the host process via filesystem IPC.

**Tech Stack**: TypeScript, Node.js (ESM), SQLite (better-sqlite3), Baileys (WhatsApp Web), Claude Agent SDK, Zod, Pino

**Core Features**:
- The entire host-side core source code is only 8 files (~3500 lines), with 2 files (~665 lines) on the container side
- True OS-level container isolation, not application-level permission checks
- Filesystem-based IPC mechanism where containers communicate with the host by writing JSON files
- Layered memory system: Global -> Group -> Conversation archives
- Skills extension mechanism: Extending functionality through Markdown instructions rather than code

---

## 2. Directory Structure

```
nanoclaw/
├── src/                          # Host process core source (8 files)
│   ├── index.ts                  # Main entry: WhatsApp connection, message routing, IPC listener
│   ├── config.ts                 # Configuration constants
│   ├── types.ts                  # TypeScript type definitions
│   ├── db.ts                     # SQLite database operations layer
│   ├── container-runner.ts       # Container spawning and management
│   ├── group-queue.ts            # Group-level concurrency queue
│   ├── task-scheduler.ts         # Scheduled task scheduler
│   ├── mount-security.ts         # Mount security validation
│   ├── logger.ts                 # Pino logger instance
│   └── whatsapp-auth.ts          # Standalone WhatsApp QR code authentication script
├── container/                    # Code running inside containers
│   ├── Dockerfile                # Agent container image definition
│   ├── build.sh                  # Container build script
│   ├── agent-runner/             # In-container Agent runner
│   │   ├── package.json
│   │   └── src/
│   │       ├── index.ts          # Agent entry (Claude Agent SDK)
│   │       └── ipc-mcp.ts        # IPC-based MCP server
│   └── skills/
│       └── agent-browser.md      # Browser automation skill document
├── groups/                       # Group data (memory + logs)
│   ├── global/CLAUDE.md          # Global shared memory
│   └── main/CLAUDE.md            # Main group memory
├── store/                        # Persistent storage
│   ├── auth/                     # WhatsApp authentication credentials
│   └── messages.db               # SQLite database
├── data/                         # Runtime data
│   ├── ipc/{group}/              # Group-isolated IPC directories
│   ├── sessions/{group}/.claude/ # Group-isolated Claude sessions
│   └── env/                      # Filtered environment variables
├── .claude/skills/               # Claude Code skill files
├── docs/                         # Design documents
├── launchd/                      # macOS launchd service configuration
├── package.json
└── tsconfig.json
```

---

## 3. Overall System Architecture

```text
┌─────────────────────────────────────────────────────────────────────────────────┐
│                                  External World                                 │
│  ┌──────────────────┐  ┌──────────────────┐  ┌──────────────────────┐          │
│  │ WhatsApp Users/   │  │ Claude API       │  │ Internet             │          │
│  │ Groups            │  │ (Anthropic)      │  │ (WebSearch/WebFetch) │          │
│  └────────┬─────────┘  └────────▲─────────┘  └──────────▲───────────┘          │
└───────────┼─────────────────────┼────────────────────────┼──────────────────────┘
            │ Baileys Protocol    │ Claude API             │
            ▼                     │                        │
┌─────────────────────────────────┼────────────────────────┼──────────────────────┐
│  Host Process (macOS Node.js)   │                        │                      │
│                                 │                        │                      │
│  ┌──────────────────┐           │                        │                      │
│  │ WhatsApp Conn.   │           │                        │                      │
│  │ (Baileys)        │◄──────────┼───────┐                │                      │
│  └──┬───────────▲───┘           │       │                │                      │
│     │Store msgs │Send msgs      │       │                │                      │
│     ▼           │               │       │                │                      │
│  ┌──────────────────┐           │  ┌────┴─────────────┐  │                      │
│  │ SQLite Database  │           │  │ IPC Listener     │  │                      │
│  │ (better-sqlite3) │           │  │ (1s interval)    │  │                      │
│  └──┬───────┬───▲───┘           │  └────▲─────────────┘  │                      │
│     │Query  │Query│Manage tasks │       │Poll & read     │                      │
│     │new    │due  │              │       │                │                      │
│     │msgs   │tasks│              │       │                │                      │
│     ▼       ▼   │              │       │                │                      │
│  ┌────────┐ ┌───┴──────────┐   │  ┌────┴─────────────┐  │                      │
│  │Msg Poll│ │Task Scheduler│   │  │data/ipc/{group}/ │  │                      │
│  │(2s int)│ │(60s interval)│   │  │messages/ + tasks/│  │                      │
│  └──┬─────┘ └──┬───────────┘   │  └────▲─────────────┘  │                      │
│     │Enqueue   │Enqueue        │       │Write JSON files │                      │
│     ▼          ▼               │       │                │                      │
│  ┌──────────────────┐          │       │                │                      │
│  │ GroupQueue       │          │       │                │                      │
│  │ (Concurrency     │          │       │                │                      │
│  │  Control)        │          │       │                │                      │
│  └──┬───────────────┘          │       │                │                      │
│     │Dispatch                  │       │                │                      │
│     ▼                          │       │                │                      │
│  ┌──────────────────┐          │       │                │                      │
│  │ Container Runner ├──────────┼───────┼───────┐        │                      │
│  │ (Container       │          │       │       │        │                      │
│  │  Spawning)       │          │       │  ┌────┴──────┐ │                      │
│  └──┬──────┬────────┘          │       │  │Mount      │ │                      │
│     │      │Security check     │       │  │Security   │ │                      │
│     │      └──────────────┐    │       │  │Module     │ │                      │
│     │ spawn container     ▼    │       │  └───────────┘ │                      │
│     │              ┌────────┐  │       │                │                      │
│     │              │MountSec│  │       │                │                      │
│     │              └────────┘  │       │                │                      │
└─────┼──────────────────────────┼───────┼────────────────┼──────────────────────┘
      │ stdin/stdout JSON        │       │                │
      ▼                          │       │                │
┌─────────────────────────────────────────┼────────────────┼──────────────────────┐
│  Linux Container (Isolated Env)        │                │                      │
│                                         │                │                      │
│  ┌──────────────────────┐               │                │                      │
│  │ Agent Runner         ├───────────────┘                │                      │
│  │ (Claude Agent SDK)   │──── Claude API ────────────────┘                      │
│  └──┬──────┬──────┬─────┘                                                      │
│     │      │      │                                                             │
│     ▼      ▼      ▼                                                             │
│  ┌──────┐┌──────────────┐┌──────────────────┐                                   │
│  │Built-││IPC MCP Server││agent-browser     │                                   │
│  │in    ││(nanoclaw     ││(Chromium)        │                                   │
│  │Tools ││ tools)       ││                  │                                   │
│  └──────┘└──────────────┘└──────────────────┘                                   │
│  Bash/Read/Write/Edit                                                           │
│  Glob/Grep/Web                                                                  │
└─────┼──────────────────┼────────────────────────────────────────────────────────┘
      │Read/Write        │Session data
      ▼                  ▼
┌─────────────────────────────────────────────────────────────────────────────────┐
│  Filesystem                                                                     │
│  ┌───────────────────┐  ┌──────────────────────┐  ┌─────────────────────────┐   │
│  │ groups/{name}/    │  │ data/ipc/{group}/    │  │ data/sessions/{group}/ │   │
│  │ CLAUDE.md + logs/ │  │ messages/ + tasks/   │  │ .claude/               │   │
│  └───────────────────┘  └──────────────────────┘  └─────────────────────────┘   │
└─────────────────────────────────────────────────────────────────────────────────┘
```

---

## 4. Core Module Details

### 4.1 Main Entry (`src/index.ts` — 935 lines)

The main entry is the coordination hub of the entire system, responsible for starting and connecting all subsystems.

```text
  ┌─────────┐
  │ main()  │
  └────┬────┘
       ▼
  ┌──────────────────────┐
  │ Ensure container     │
  │ system running       │
  │ + Clean old          │
  │   containers         │
  └────────┬─────────────┘
           ▼
  ┌──────────────────────┐
  │ Initialize SQLite    │
  └────────┬─────────────┘
           ▼
  ┌──────────────────────┐
  │ Load state           │
  │ (lastTimestamp,      │
  │  sessions,           │
  │  registeredGroups)   │
  └────────┬─────────────┘
           ▼
  ┌──────────────────────┐
  │ Register SIGTERM/    │
  │ SIGINT graceful      │
  │ shutdown hooks       │
  └────────┬─────────────┘
           ▼
  ┌──────────────────────┐
  │ connectWhatsApp()    │
  └────────┬─────────────┘
           ▼
     ┌─────────────┐
     │ QR auth     │
     │ needed?     │
     └──┬───────┬──┘
        │Yes    │No
        ▼       ▼
  ┌──────────┐ ┌──────────────┐
  │Send macOS│ │ Connected    │
  │notif.    │ └──┬───────────┘
  │Exit proc.│    │
  └──────────┘    ├──▶ syncGroupMetadata() sync group info
                  ├──▶ startSchedulerLoop() start scheduler
                  ├──▶ startIpcWatcher() start IPC listener
                  ├──▶ recoverPendingMessages() recover unprocessed msgs
                  ├──▶ startMessageLoop() start message polling
                  │
                  ▼
          ┌──────────────────────┐
          │ messages.upsert event│
          └────────┬─────────────┘
                   ▼
          ┌──────────────────────┐
          │ Translate LID →      │
          │ Phone JID            │
          └────────┬─────────────┘
                   ▼
          ┌──────────────────────┐
          │ Store chat metadata  │
          │ (all chats)          │
          └────────┬─────────────┘
                   ▼
             ┌───────────┐
             │Registered │
             │group?     │
             └──┬─────┬──┘
                │Yes   │No
                ▼      ▼
  ┌──────────────┐  ┌────┐
  │Store full    │  │Skip│
  │message       │  └────┘
  │content       │
  └──────────────┘
```

**Global State**:

| Variable | Type | Purpose |
|------|------|------|
| `sock` | `WASocket` | WhatsApp WebSocket connection |
| `lastTimestamp` | `string` | Last processed message timestamp (global cursor) |
| `sessions` | `Record<string, string>` | Group folder -> Claude session ID |
| `registeredGroups` | `Record<string, RegisteredGroup>` | JID -> Group configuration |
| `lastAgentTimestamp` | `Record<string, string>` | JID -> Last Agent interaction timestamp |
| `lidToPhoneMap` | `Record<string, string>` | WhatsApp LID -> Phone number mapping |
| `queue` | `GroupQueue` | Concurrency control queue |

**Key Design Decisions**:
- **Dual timestamp cursors**: `lastTimestamp` is the global "seen" cursor to avoid duplicate reads; `lastAgentTimestamp[jid]` is the per-group "processed" cursor, ensuring the Agent can see all messages since its last interaction
- **Anti-duplicate startup guards**: `messageLoopRunning`, `ipcWatcherRunning`, `groupSyncTimerStarted` prevent duplicate loop starts during WhatsApp reconnections
- **LID Translation**: The new WhatsApp protocol uses LID JIDs for self-sent messages, which need to be translated to phone JIDs for correct routing

### 4.2 Message Processing Flow

```text
  WhatsApp User   Baileys Conn.   SQLite       Msg Poll Loop    GroupQueue   processGroup   ContainerRunner  Agent(in container)
      │               │             │              │              │          Messages           │              │
      │──Send msg─────▶│             │              │              │              │              │              │
      │               │──storeMsg──▶│              │              │              │              │              │
      │               │  +metadata  │              │              │              │              │              │
      │               │             │              │              │              │              │              │
      │               │             │  ┌───Every 2s loop──┐       │              │              │              │
      │               │             │  │           │      │       │              │              │              │
      │               │             │◄─┤getNewMsgs │      │       │              │              │              │
      │               │             │──┤New msg list│      │       │              │              │              │
      │               │             │  └───────────┘      │       │              │              │              │
      │               │             │              │              │              │              │              │
      │               │             │              │──Dedup by────│              │              │              │
      │               │             │              │  group       │              │              │              │
      │               │             │              │──enqueue────▶│              │              │              │
      │               │             │              │  MsgCheck    │              │              │              │
      │               │             │              │              │              │              │              │
      │               │             │              │     ┌────────┴────────┐     │              │              │
      │               │             │              │     │Group idle &     │     │              │              │
      │               │             │              │     │under limit      │     │              │              │
      │               │             │              │     │  ──processGrp──▶│     │              │              │
      │               │             │              │     │Group busy/limit │     │              │              │
      │               │             │              │     │  mark pending   │     │              │              │
      │               │             │              │     └─────────────────┘     │              │              │
      │               │             │              │              │              │              │              │
      │               │             │◄─────────────┼──────────────┤getMsgsSince  │              │              │
      │               │             │              │              │Check trigger │              │              │
      │               │             │              │              │Format as XML │              │              │
      │               │             │              │              │              │              │              │
      │               │             │         ┌────┼──────────────┤              │              │              │
      │               │             │         │ <messages>                       │              │              │
      │               │             │         │   <message sender="Alice" time="...">           │              │
      │               │             │         │     @Andy hello                  │              │              │
      │               │             │         │   </message>                     │              │              │
      │               │             │         │ </messages>                      │              │              │
      │               │             │         └────┼──────────────┤              │              │              │
      │               │             │              │              │              │              │              │
      │  ◄──setTyping(composing)────┼──────────────┼──────────────┤              │              │              │
      │               │             │              │              │──runAgent───▶│              │              │
      │               │             │              │              │              │─buildMounts──│              │
      │               │             │              │              │              │─security─────│              │
      │               │             │              │              │              │  check       │              │
      │               │             │              │              │              │──spawn──────▶│              │
      │               │             │              │              │              │  stdin JSON  │──Claude SDK──│
      │               │             │              │              │              │              │   query()    │
      │               │             │              │              │              │◄─stdout JSON─┤              │
      │               │             │              │              │◄─Container──┤  (sentinel)  │              │
      │               │             │              │              │  Output      │              │              │
      │  ◄──sendMessage("Andy:...")─┼──────────────┼──────────────┤              │              │              │
      │  ◄──setTyping(paused)───────┼──────────────┼──────────────┤              │              │              │
      │               │             │              │              │              │              │              │
```

### 4.3 Database Layer (`src/db.ts` — 590 lines)

SQLite is the persistence core of the system; all state is stored here.

```text
┌─────────────────────────────────────┐     ┌──────────────────────────────────────────────┐
│ chats                               │     │ messages                                     │
├─────────────────────────────────────┤     ├──────────────────────────────────────────────┤
│ PK  jid  TEXT  "WhatsApp JID"       │     │ PK  id        TEXT     "Message ID"          │
│     name TEXT  "Group/chat name"    │     │ PK  chat_jid  TEXT     "Parent chat JID"     │
│     last_message_time TEXT          │     │     sender      TEXT     "Sender JID"         │
│          "Last message time"        │     │     sender_name TEXT     "Sender display name"│
└─────────────┬───────────────────────┘     │     content     TEXT     "Message text"       │
              │                             │     timestamp   TEXT     "ISO timestamp"      │
              │ 1:N (has)                   │     is_from_me  INTEGER  "Sent by self?"      │
              └────────────────────────────▶└──────────────────────────────────────────────┘
                                                               ▲
┌──────────────────────────────────────────┐                    │
│ registered_groups                        │                    │
├──────────────────────────────────────────┤    1:N (routes to) │
│ PK  jid              TEXT  "WhatsApp JID"├────────────────────┘
│     name             TEXT  "Group name"  │
│     folder           TEXT  "Dir name(UNQ)"│
│     trigger_pattern  TEXT  "Trigger mode" │
│     added_at         TEXT  "Registered at"│
│     container_config TEXT  "Container     │
│                            config JSON"  │
│     requires_trigger INTEGER "Needs       │
│                              trigger?"   │
└──────────────────────────────────────────┘

┌──────────────────────────────────────────┐     ┌──────────────────────────────────────────┐
│ scheduled_tasks                          │     │ task_run_logs                             │
├──────────────────────────────────────────┤     ├──────────────────────────────────────────┤
│ PK  id             TEXT "Task ID"        │     │ PK  id          INTEGER "Auto-incr ID"   │
│     group_folder   TEXT "Group dir"      │     │ FK  task_id     TEXT    "Task ID"         │
│     chat_jid       TEXT "Target chat JID"│     │     run_at      TEXT    "Run time"        │
│     prompt         TEXT "Task prompt"    │     │     duration_ms INTEGER "Duration (ms)"   │
│     schedule_type  TEXT "cron/interval/  │     │     status      TEXT    "success/error"   │
│                         once"           │     │     result      TEXT    "Result"           │
│     schedule_value TEXT "Schedule expr"  │     │     error       TEXT    "Error message"    │
│     context_mode   TEXT "group/isolated" │     └──────────────────────────────────────────┘
│     next_run       TEXT "Next run time"  │                        ▲
│     last_run       TEXT "Last run time"  │       1:N (has)        │
│     last_result    TEXT "Last result     │├────────────────────────┘
│                         summary"        │
│     status         TEXT "active/paused/  │
│                         completed"      │
│     created_at     TEXT "Created at"     │
└──────────────────────────────────────────┘

┌──────────────────────────────────────────┐     ┌──────────────────────────────────────────┐
│ router_state                             │     │ sessions                                 │
├──────────────────────────────────────────┤     ├──────────────────────────────────────────┤
│ PK  key   TEXT "State key"               │     │ PK  group_folder TEXT "Group dir name"   │
│     value TEXT "State value (JSON)"      │     │     session_id   TEXT "Claude session ID" │
└──────────────────────────────────────────┘     └──────────────────────────────────────────┘
```

**Key Design Decisions**:
- **Message filtering**: Uses `content NOT LIKE 'Andy:%'` to filter the bot's own messages instead of `is_from_me`, because the user shares the same WhatsApp account
- **JSON migration**: `migrateJsonState()` supports seamless migration from legacy JSON files to SQLite
- **Chat metadata separation**: Metadata for all chats is stored (for group discovery), but only registered groups have full message content stored

### 4.4 Group Queue (`src/group-queue.ts` — 300 lines)

`GroupQueue` is a carefully designed concurrency controller.

```text
  [*] ──Init──▶ Idle

  ┌─── GroupState ─────────────────────────────────────────────────────────────────┐
  │                                                                               │
  │   Idle ──enqueueMessageCheck()/enqueueTask()──▶ Active                        │
  │    ▲                                              │                           │
  │    │                                              │ Container done            │
  │    │ No pending items                             ▼                           │
  │    └─────────────────────────────────────── Draining                           │
  │                                               │                               │
  │                                               │ Has pending items             │
  │                                               └──▶ Active                     │
  │                                                                               │
  │   ┌─── Active ──────────────────────────────────────────────┐                 │
  │   │                                                         │                 │
  │   │   [*] ──▶ Running                                       │                 │
  │   │             │                                           │                 │
  │   │             ├── processMessages returns true ──▶ Success│                 │
  │   │             │                                           │                 │
  │   │             └── processMessages returns false ──▶ Failed│                 │
  │   │                                                 │       │                 │
  │   │                          ┌──────────────────────┤       │                 │
  │   │                          │                      │       │                 │
  │   │                          ▼                      ▼       │                 │
  │   │             retryCount < 5              retryCount >= 5 │                 │
  │   │               ──▶ RetryScheduled           ──▶ Dropped  │                 │
  │   │                     │                                   │                 │
  │   │                     └── Wait exponential ──▶ [*]        │                 │
  │   │                         backoff                         │                 │
  │   └─────────────────────────────────────────────────────────┘                 │
  │                                                                               │
  │   ┌─── Draining ────────────────────────────────────────────┐                 │
  │   │                                                         │                 │
  │   │   [*] ──Prioritize scheduled tasks──▶ CheckTasks        │                 │
  │   │                              │                          │                 │
  │   │                              │ No pending tasks         │                 │
  │   │                              ▼                          │                 │
  │   │                          CheckMessages                  │                 │
  │   │                              │                          │                 │
  │   │                              │ No pending messages      │                 │
  │   │                              ▼                          │                 │
  │   │                          DrainWaiting                   │                 │
  │   │                              │                          │                 │
  │   │                              └── Check wait queue ──▶[*]│                 │
  │   └─────────────────────────────────────────────────────────┘                 │
  └───────────────────────────────────────────────────────────────────────────────┘
```

**Core Constraints**:
- At most one container running per group at any time
- Global maximum of `MAX_CONCURRENT_CONTAINERS` (default 5) concurrent containers
- Scheduled tasks take priority over message processing (since tasks won't be rediscovered by SQLite)
- Exponential backoff retry on failure (5s x 2^n, up to 5 retries)
- Supports graceful shutdown: SIGTERM -> Wait grace period -> SIGKILL

**Internal State Model**:

```typescript
interface GroupState {
  active: boolean;          // Is a container currently running
  pendingMessages: boolean; // Are there pending messages
  pendingTasks: QueuedTask[]; // Queue of pending scheduled tasks
  process: ChildProcess | null; // Current child process reference
  containerName: string | null; // Container name (for container stop)
  retryCount: number;       // Current retry count
}
```

### 4.5 Container Runner (`src/container-runner.ts` — 527 lines)

Responsible for building container mount points, launching containers, and managing stdin/stdout communication.

```text
  ┌───────────────────────┐
  │ runContainerAgent()   │
  └───────────┬───────────┘
              ▼
  ┌───────────────────────┐
  │ buildVolumeMounts()   │
  └───────────┬───────────┘
              ▼
  ┌───────────────────────┐
  │ buildContainerArgs()  │
  └───────────┬───────────┘
              ▼
  ┌───────────────────────┐
  │spawn('container',args)│
  └───┬───────┬───────┬───┘
      │       │       │
      ▼       ▼       ▼
  ┌────────┐┌───────────────────┐┌───────────────────┐
  │Register││stdin.write(JSON)  ││Set timeout         │
  │process ││+ end()            ││(default 5 min)     │
  │to Queue│└───────────────────┘└────────┬──────────┘
  └────────┘                              │Timeout
      │                                   ▼
      ├──▶ Collect stdout (10MB truncation guard)  ┌────────────────┐
      │                                            │container stop  │
      ├──▶ Collect stderr (real-time logging)      └───────┬────────┘
      │                                                    │Fail
      │                                                    ▼
      │                                            ┌────────────────┐
      │                                            │ SIGKILL        │
      │                                            └────────────────┘
      ▼
  ┌───────────────────────┐
  │ container.on('close') │
  └───┬───────────────────┘
      │
      ├──▶ Write container run log
      │
      ▼
  ┌───────────────────────┐
  │ Parse output JSON     │
  └───────────┬───────────┘
              ▼
       ┌──────────────┐
       │Sentinel found?│
       └──┬────────┬──┘
          │Yes     │No
          ▼        ▼
  ┌──────────┐┌──────────────┐
  │Extract   ││Fallback:     │
  │JSON      ││Take last line│
  │between   │└──────┬───────┘
  │sentinels │       │
  └────┬─────┘       │
       └──────┬──────┘
              ▼
  ┌───────────────────────┐
  │ Return ContainerOutput│
  └───────────────────────┘
```

**Mount Strategy**:

| Mount Target | Main Group (main) | Non-main Group | Permission |
|----------|:---:|:---:|:---:|
| `/workspace/project` | Full project root | - | rw |
| `/workspace/group` | `groups/main/` | `groups/{folder}/` | rw |
| `/workspace/global` | - (access via project) | `groups/global/` | ro |
| `/home/node/.claude` | Isolated session dir | Isolated session dir | rw |
| `/workspace/ipc` | `data/ipc/main/` | `data/ipc/{folder}/` | rw |
| `/workspace/env-dir` | Filtered .env | Filtered .env | ro |
| `/workspace/extra/*` | Extra allowlisted mounts | Extra allowlisted mounts | Depends on config |

**Environment Variable Filtering**: Only `CLAUDE_CODE_OAUTH_TOKEN` and `ANTHROPIC_API_KEY` are allowed into the container.

### 4.6 Mount Security Module (`src/mount-security.ts` — 414 lines)

```text
  ┌──────────────┐
  │ Validate     │
  │ mount request│
  └──────┬───────┘
         ▼
  ┌──────────────────────────┐
  │ Load allowlist           │
  │ ~/.config/nanoclaw/      │
  │ mount-allowlist.json     │
  └──┬────────────────────┬──┘
     │Not found           │Found
     ▼                    ▼
  ┌──────────────┐  ┌──────────────────────┐
  │Block all     │  │ Validate             │
  │extra mounts  │  │ containerPath        │
  └──────────────┘  └──┬────────────────┬──┘
                       │Contains '..'   │Pass
                       │Absolute/empty  │
                       ▼                ▼
              ┌─────────────┐  ┌──────────────────┐
              │Reject:      │  │ Expand hostPath  │
              │Invalid path │  │ (~ → HOME)       │
              └─────────────┘  └────────┬─────────┘
                                        ▼
                               ┌──────────────────┐
                               │ Resolve real path│
                               │ (fs.realpathSync)│
                               └──┬────────────┬───┘
                                  │Not found   │Found
                                  ▼            ▼
                         ┌─────────────┐ ┌──────────────────┐
                         │Reject:      │ │ Check blocked    │
                         │Path doesn't │ │ patterns         │
                         │exist        │ └──┬────────────┬───┘
                         └─────────────┘    │Match       │Pass
                                            ▼            ▼
                               ┌─────────────────┐ ┌──────────────────┐
                               │Reject: Matches  │ │ Check allowed    │
                               │sensitive path   │ │ root dirs        │
                               │(.ssh,.gnupg etc)│ └──┬────────────┬───┘
                               └─────────────────┘    │Not allowed │Allowed
                                                      ▼            ▼
                                         ┌─────────────┐  ┌────────────┐
                                         │Reject:      │  │Read-write  │
                                         │Not in       │  │requested?  │
                                         │allowlist    │  └──┬──────┬──┘
                                         └─────────────┘     │RO    │RW
                                                             ▼      ▼
                                                    ┌────────┐ ┌───────────────────┐
                                                    │Allow   │ │Non-main group +   │
                                                    │readonly│ │nonMainReadOnly?   │
                                                    └────────┘ └──┬─────────────┬──┘
                                                                  │Yes          │No
                                                                  ▼             ▼
                                                         ┌──────────┐  ┌──────────────┐
                                                         │Force     │  │Root dir      │
                                                         │read-only │  │allows RW?    │
                                                         └──────────┘  └──┬────────┬──┘
                                                                          │Yes     │No
                                                                          ▼        ▼
                                                                   ┌────────┐┌──────────┐
                                                                   │Allow   ││Force     │
                                                                   │read-   ││read-only │
                                                                   │write   │└──────────┘
                                                                   └────────┘
```

**Security Layers**:
1. **Physical isolation**: The allowlist file is stored in `~/.config/nanoclaw/` — outside the project root, never mounted into containers
2. **Default block**: 16 built-in sensitive path patterns (`.ssh`, `.gnupg`, `.aws`, `.docker`, `credentials`, `.env`, `id_rsa`, etc.)
3. **Symlink resolution**: `fs.realpathSync` prevents path traversal attacks via symlinks
4. **Container path validation**: Rejects `..` and absolute paths, preventing escape from `/workspace/extra/`
5. **Permission tiering**: `nonMainReadOnly` forces non-main groups to mount as read-only

### 4.7 Scheduled Task Scheduler (`src/task-scheduler.ts` — 193 lines)

```text
  ┌──────────────────────┐
  │ startSchedulerLoop() │
  └──────────┬───────────┘
             ▼
       ┌──────────┐
       │ Already  │
       │ running? │
       └──┬────┬──┘
          │Yes │No
          ▼    ▼
     ┌────┐  ┌──────────────┐
     │Skip│  │ Enter sched. │◄──────────────────────┐
     └────┘  │ loop         │                       │
             └──────┬───────┘                       │
                    ▼                               │
        ┌──────────────────────────┐                │
        │ getDueTasks()            │                │
        │ Query next_run <= now    │                │
        │ AND status = 'active'    │                │
        └──────────┬───────────────┘                │
                   ▼                                │
        ┌──────────────────────────┐                │
        │ Iterate due tasks        │                │
        └──────────┬───────────────┘                │
                   ▼                                │
        ┌──────────────────────────┐                │
        │ Re-check task status     │                │
        │ (may have been paused/   │                │
        │  cancelled)              │                │
        └──────────┬───────────────┘                │
                   ▼                                │
        ┌──────────────────────────┐                │
        │ queue.enqueueTask()      │                │
        └──────────┬───────────────┘                │
                   │                                │
                   ├──────────────────────┐         │
                   ▼                      ▼         │
        ┌──────────────────┐   ┌──────────────────┐ │
        │ Wait 60 seconds  │   │ runTask()        │ │
        └────────┬─────────┘   └──┬───────────────┘ │
                 │                │                  │
                 └────────────────┼──────────────────┘
                                  ▼
                   ┌──────────────────────────┐
                   │ Find task's group        │
                   │ Write task snapshot       │
                   └──────────┬───────────────┘
                              ▼
                       ┌──────────────┐
                       │context_mode? │
                       └──┬────────┬──┘
                          │group   │isolated
                          ▼        ▼
               ┌────────────┐ ┌──────────┐
               │Use group   │ │Create new│
               │session ID  │ │session   │
               └─────┬──────┘ └────┬─────┘
                     │             │
                     └──────┬──────┘
                            ▼
                 ┌───────────────────────┐
                 │ runContainerAgent()   │
                 └───────────┬───────────┘
                             ▼
                      ┌────────────┐
                      │Result type?│
                      └──┬──────┬──┘
                         │msg   │log
                         ▼      ▼
              ┌────────────┐ ┌──────────┐
              │WhatsApp    │ │Log only  │
              │send message│ └────┬─────┘
              └─────┬──────┘     │
                    └──────┬─────┘
                           ▼
                ┌───────────────────┐
                │ logTaskRun()      │
                └────────┬──────────┘
                         ▼
                ┌───────────────────────┐
                │ Calculate next run    │
                │ time                  │
                └────────┬──────────────┘
                         ▼
                ┌───────────────────────┐
                │ updateTaskAfterRun()  │
                └───────────────────────┘
```

**Schedule Types**:
- `cron`: Standard cron expressions, using system timezone
- `interval`: Fixed interval (milliseconds), calculated from last run completion
- `once`: One-time tasks, marked as `completed` after execution

---

## 5. Container-Side Architecture

### 5.1 Agent Runner (`container/agent-runner/src/index.ts` — 344 lines)

```text
  ┌──────────┐
  │ Container│
  │ starts   │
  └────┬─────┘
       ▼
  ┌──────────────────────────────┐
  │ Read stdin JSON              │
  │ (ContainerInput)             │
  └────────────┬─────────────────┘
               ▼
  ┌──────────────────────────────┐
  │ Create IPC MCP server        │
  └────────────┬─────────────────┘
               ▼
  ┌──────────────────────────────┐
  │ Load /workspace/global/      │
  │ CLAUDE.md (non-main groups)  │
  └────────────┬─────────────────┘
               ▼
  ┌──────────────────────────────┐
  │ Claude Agent SDK query()     │
  └────┬───────────────────┬─────┘
       │                   │
       ▼                   ▼
  ┌──────────────┐   ┌──────────────────────────────────────┐
  │ Config:      │   │ Process message stream                │
  │              │   └──┬──────────────────────────┬────────┘
  │ - cwd:       │      │                          │
  │   /workspace/│      ▼                          ▼
  │   group      │  ┌────────────┐           ┌──────────┐
  │              │  │system.init?│           │ result?  │
  │ - resume:    │  └──┬─────────┘           └──┬────┬──┘
  │   sessionId  │     │Yes                     │    │
  │   (optional) │     ▼                        │    │
  │              │  ┌──────────────┐             │    │
  │ - allowed    │  │Record        │             │    │
  │   Tools:     │  │newSessionId  │             │    │
  │   Bash,Read, │  └──────────────┘             │    │
  │   Write,Edit,│              structured_output│    │text fallback
  │   Glob,Grep, │                               ▼    ▼
  │   WebSearch, │                    ┌───────────┐┌───────────┐
  │   WebFetch,  │                    │Parse      ││Text       │
  │   mcp__nano  │                    │AgentResp  ││fallback   │
  │   claw__*    │                    └─────┬─────┘└─────┬─────┘
  │              │                          │            │
  │ - permission │                          └──────┬─────┘
  │   Mode:      │                                 ▼
  │   bypass     │                    ┌───────────────────────┐
  │              │                    │ writeOutput()         │
  │ - output     │                    └───────────┬───────────┘
  │   Format:    │                                ▼
  │   AgentResp  │                    ┌───────────────────────────────┐
  │   JSONSchema │                    │ stdout:                       │
  │              │                    │ ---NANOCLAW_OUTPUT_START---    │
  │ - hooks:     │                    │ {JSON}                        │
  │   PreCompact │                    │ ---NANOCLAW_OUTPUT_END---     │
  │              │                    └───────────────────────────────┘
  │ - settings   │
  │   Sources:   │
  │   ['project']│
  │              │
  │ - mcpServers:│
  │   {nanoclaw: │
  │    ipcMcp}   │
  └──────────────┘
```

**PreCompact Hook**: Before the Claude SDK compacts the context, it parses the full conversation into a Markdown archive stored in `/workspace/group/conversations/`. This allows the Agent to look back at historical conversations through the filesystem.

### 5.2 IPC MCP Server (`container/agent-runner/src/ipc-mcp.ts` — 321 lines)

The Agent inside the container communicates with the host process through MCP tools, using a **filesystem IPC** pattern.

```text
┌─── Container (Agent) ───────────────┐   ┌─── Filesystem IPC ───────────────────────┐   ┌─── Host Process ─────────────┐
│                                   │   │                                          │   │                          │
│  ┌──────────────────┐             │   │                                          │   │                          │
│  │ IPC MCP Server   │             │   │                                          │   │                          │
│  └──┬───────────────┘             │   │                                          │   │                          │
│     │                             │   │                                          │   │                          │
│     ├──▶ send_message ────────────┼──▶│  /workspace/ipc/messages/*.json ─────────┼──▶│                          │
│     │   (Send WhatsApp msg)       │   │                                 Read+Del │   │                          │
│     │                  Write JSON │   │                                          │   │  ┌────────────────────┐  │
│     ├──▶ schedule_task ───────────┼──▶│  /workspace/ipc/tasks/*.json ────────────┼──▶│  │ IPC Listener       │  │
│     │   (Create scheduled task)   │   │                                 Read+Del │   │  │ (1s polling)       │  │
│     │                  Write JSON │   │                                          │   │  └────────────────────┘  │
│     ├──▶ pause_task ──────────────┼──▶│  (same tasks/*.json)                     │   │                          │
│     │                  Write JSON │   │                                          │   │                          │
│     ├──▶ resume_task ─────────────┼──▶│  (same tasks/*.json)                     │   │                          │
│     │                  Write JSON │   │                                          │   │                          │
│     ├──▶ cancel_task ─────────────┼──▶│  (same tasks/*.json)                     │   │                          │
│     │                  Write JSON │   │                                          │   │                          │
│     ├──▶ register_group ──────────┼──▶│  (same tasks/*.json)                     │   │                          │
│     │   (Main group only)         │   │                                          │   │                          │
│     │                  Write JSON │   │                                          │   │                          │
│     └──▶ list_tasks ──────────────┼──▶│  /workspace/ipc/current_tasks.json       │   │                          │
│         (List tasks)    Read JSON │   │  (pre-written, container reads directly) │   │                          │
│                                   │   │                                          │   │                          │
└───────────────────────────────────┘   └──────────────────────────────────────────┘   └──────────────────────────┘
```

**Atomic Writes**: First writes to a `.tmp` temporary file, then `rename`s to the final filename, preventing the host from reading incomplete JSON.

**Authorization Check**: Identity is implicitly determined by the IPC directory path (each group has its own `/workspace/ipc`); the host side verifies operation permissions based on the source directory.

### 5.3 Container Image (`container/Dockerfile`)

```text
  ┌──────────────┐
  │ node:22-slim │
  └──────┬───────┘
         ▼
  ┌──────────────────────────────┐
  │ Install system dependencies  │
  │ Chromium + fonts + graphics  │
  │ libs                         │
  └──────────────┬───────────────┘
                 ▼
  ┌──────────────────────────────┐
  │ Global install               │
  │ agent-browser +              │
  │ @anthropic-ai/claude-code    │
  └──────────────┬───────────────┘
                 ▼
  ┌──────────────────────────────┐
  │ npm install                  │
  │ (agent-runner dependencies)  │
  └──────────────┬───────────────┘
                 ▼
  ┌──────────────────────────────┐
  │ Copy agent-runner source     │
  └──────────────┬───────────────┘
                 ▼
  ┌──────────────────────────────┐
  │ TypeScript compilation       │
  └──────────────┬───────────────┘
                 ▼
  ┌──────────────────────────────┐
  │ Create /workspace/ directory │
  └──────────────┬───────────────┘
                 ▼
  ┌──────────────────────────────┐
  │ Entry script:                │
  │ 1. Load env-dir/env          │
  │ 2. Read stdin → /tmp/        │
  │    input.json                │
  │ 3. node dist/index.js        │
  └──────────────┬───────────────┘
                 ▼
  ┌──────────────────────────────┐
  │ Switch to node user          │
  │ (non-root)                   │
  └──────────────────────────────┘
```

---

## 6. IPC Communication Protocol

There is no network communication between the host and container; everything is exchanged through shared filesystem JSON files.

```text
  Container Agent       Shared Filesystem            Host IPC Listener      WhatsApp
      │                /workspace/ipc/                 │                   │
      │                                                │                   │
      │  ═══════════════ Send Message Flow ═══════════ │                   │
      │                                                │                   │
      │──Write messages/  ──▶│                          │                   │
      │  1706xxx.json        │                          │                   │
      │  (.tmp → rename)     │                          │                   │
      │                      │◄── Poll for new files ──│                   │
      │                      │    (1s)                  │                   │
      │                      │                          │──Parse JSON       │
      │                      │                          │  +Auth check      │
      │                      │                          │──sendMessage()───▶│
      │                      │◄── Delete processed  ───│                   │
      │                      │    file                  │                   │
      │                                                │                   │
      │  ═══════════════ Create Scheduled Task Flow ═══│                   │
      │                                                │                   │
      │──Write tasks/     ──▶│                          │                   │
      │  1706xxx.json        │                          │                   │
      │                      │◄── Poll for new files ──│                   │
      │                      │                          │──processTaskIpc() │
      │                      │                          │  +Validate        │
      │                      │                          │──createTask()     │
      │                      │                          │  → SQLite         │
      │                      │◄── Delete processed  ───│                   │
      │                      │    file                  │                   │
      │                                                │                   │
      │  ═══════════════ Read Task List ═══════════════│                   │
      │                                                │                   │
      │                      │◄── Pre-write current ───│                   │
      │                      │    _tasks.json           │                   │
      │                      │    (before container     │                   │
      │                      │     starts)              │                   │
      │──Read current_   ───▶│                          │                   │
      │  tasks.json          │                          │                   │
      │                      │                          │                   │
```

**Error Handling**: IPC files that fail to parse are moved to the `data/ipc/errors/` directory and do not block normal processing.

---

## 7. Security Isolation Model

```text
┌─── Security Boundary ────────────────────────────────────────────────────────────┐
│                                                                                     │
│  ┌─── Host (macOS) ─────────────────────────────────────────────────────────────┐   │
│  │                                                                               │   │
│  │  ┌──────────────┐   ┌──────────────────────┐   ┌────────────┐  ┌──────────┐  │   │
│  │  │ Host Process │   │ **Mount Allowlist**   │   │ WhatsApp   │  │ SQLite   │  │   │
│  │  │              │···│ ~/.config/nanoclaw/  │   │ Connection │  │ Database │  │   │
│  │  │              │   │ (unreachable from    │   │            │  │          │  │   │
│  │  │              │   │  container)          │   │            │  │          │  │   │
│  │  └──────────────┘   └──────────────────────┘   └────────────┘  └──────────┘  │   │
│  └───────────────────────────────────────────────────────────────────────────────┘   │
│                                                                                     │
│  ┌─── Container Boundary (Apple Container / Docker) ──────────────────────────┐   │
│  │                                                                               │   │
│  │  ┌─── Main Group Container ──────────────┐  ┌─── Regular Group Container ──┐  │   │
│  │  │                                    │  │                                 │  │   │
│  │  │  ┌────────────────────┐            │  │  ┌────────────────────┐         │  │   │
│  │  │  │ Agent              │            │  │  │ Agent              │         │  │   │
│  │  │  └────────────────────┘            │  │  └────────────────────┘         │  │   │
│  │  │                                    │  │                                 │  │   │
│  │  │  /workspace/project (rw)           │  │  /workspace/group (rw)          │  │   │
│  │  │  [Full project access]             │  │  [Own directory only]           │  │   │
│  │  │                                    │  │                                 │  │   │
│  │  │  /workspace/group (rw)             │  │  /workspace/global (ro)         │  │   │
│  │  │                                    │  │  [Read-only, cannot modify]     │  │   │
│  │  │  /workspace/ipc (rw)               │  │                                 │  │   │
│  │  │                                    │  │  /workspace/ipc (rw)            │  │   │
│  │  │  /home/node/.claude (rw)           │  │                                 │  │   │
│  │  │                                    │  │  /home/node/.claude (rw)        │  │   │
│  │  └────────────────────────────────────┘  └─────────────────────────────────┘  │   │
│  │                                                                               │   │
│  │  Main Agent ──X──Cannot cross groups──X── Regular group /workspace/ipc        │   │
│  │  Regular Agent ──X──Cannot access────X── Main /workspace/project              │   │
│  │  Regular Agent ──X──Cannot modify────X── /workspace/global                    │   │
│  └───────────────────────────────────────────────────────────────────────────────┘   │
│                                                                                     │
└─────────────────────────────────────────────────────────────────────────────────────┘
```

**Security Layers Summary**:

| Layer | Mechanism | Description |
|------|------|------|
| OS-level isolation | Apple Container / Docker | Linux VM-level process and filesystem isolation |
| Mount security | External allowlist + default block list | Allowlist cannot be tampered with by containers |
| IPC authorization | Directory path-based identity verification | Group identity is implicitly determined by filesystem path |
| Session isolation | Per-group independent `.claude/` directory | Different groups cannot access each other's session data |
| Credential filtering | Only 2 auth env vars exposed | Other variables in `.env` don't enter the container |
| Permission tiering | main vs non-main | Main group = admin, non-main groups = restricted users |
| Non-root | `USER node` | Container runs as unprivileged user |
| Symlink resolution | `fs.realpathSync` | Prevents path traversal via symlinks |

---

## 8. Memory System

NanoClaw uses a layered filesystem memory system. The Claude Agent SDK's `settingSources: ['project']` automatically loads `CLAUDE.md` files from the working directory and parent directories.

```text
┌─── Memory Hierarchy ─────────────────────────────────────────────────────────┐
│                                                                             │
│                  ┌──────────────────────────────┐                           │
│                  │ Global Memory                │                           │
│                  │ groups/global/CLAUDE.md      │                           │
│                  │ (read-only for all groups)   │                           │
│                  └──┬──────────┬──────────┬─────┘                           │
│                     │          │          │                                  │
│                     ▼          ▼          ▼                                  │
│  ┌─────────────────────┐ ┌──────────────────┐ ┌──────────────────────┐      │
│  │ Group A Memory      │ │ Group B Memory   │ │ Main Group Memory   │      │
│  │ groups/a/CLAUDE.md  │ │ groups/b/        │ │ groups/main/        │      │
│  │ (Group A read-write)│ │ CLAUDE.md        │ │ CLAUDE.md           │      │
│  └──────────┬──────────┘ │ (Group B r/w)    │ │ (Admin read-write)  │      │
│             │            └──────────────────┘ └──────────┬───────────┘      │
│             ▼                                            ▼                  │
│  ┌─────────────────────┐               ┌───────────────────────────┐       │
│  │ Conversation Archive│               │ Conversation Archive      │       │
│  │ groups/a/           │               │ groups/main/              │       │
│  │ conversations/      │               │ conversations/            │       │
│  │ 2026-02-08-topic.md │               │                           │       │
│  └─────────────────────┘               └───────────────────────────┘       │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘

┌─── Writers ──────────────────────────────────────────────────────────────────┐
│                                                                             │
│  Main Group Agent ──can write──▶ Global Memory (groups/global/CLAUDE.md)    │
│                   ──can write──▶ Main Group Memory (groups/main/CLAUDE.md)  │
│                                                                             │
│  Group A Agent ──can write──▶ Group A Memory (groups/a/CLAUDE.md)          │
│                ──read-only──▶ Global Memory (groups/global/CLAUDE.md)       │
│                                                                             │
│  PreCompact Hook ──auto archive──▶ groups/a/conversations/                 │
│                   ──auto archive──▶ groups/main/conversations/              │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
```

**Conversation Archive Mechanism**: When the Claude SDK context approaches its limit and needs compaction, the `PreCompact` hook transcribes the full conversation into Markdown and stores it in the `conversations/` directory. The Agent can later look back at these historical conversations through the `Read`/`Glob` tools.

---

## 9. Skills Extension System

NanoClaw's extension philosophy is not about adding code, but adding **skill files** — Markdown documents containing instructions that teach Claude Code how to transform the user's codebase.

| Skill | Path | Function |
|------|------|------|
| `/setup` | `.claude/skills/setup/SKILL.md` | First-time installation walkthrough |
| `/customize` | `.claude/skills/customize/SKILL.md` | General customization |
| `/debug` | `.claude/skills/debug/SKILL.md` | Container debugging guide |
| `/add-gmail` | `.claude/skills/add-gmail/SKILL.md` | Gmail integration |
| `/add-parallel` | `.claude/skills/add-parallel/SKILL.md` | Parallel AI integration |
| `/add-voice-transcription` | `.claude/skills/add-voice-transcription/SKILL.md` | Voice-to-text |
| `/convert-to-docker` | `.claude/skills/convert-to-docker/SKILL.md` | Migration to Docker |
| `/x-integration` | `.claude/skills/x-integration/` | X (Twitter) automation |

GitHub CI (`skills-only.yml`) enforces that PRs adding skills cannot modify core source code files, keeping the core codebase lean.

---

## 10. Configuration Constants

| Constant | Default | Description |
|------|--------|------|
| `ASSISTANT_NAME` | `'Andy'` | Assistant name / trigger word |
| `TRIGGER_PATTERN` | `^@Andy\b` (case-insensitive) | Message trigger regex |
| `POLL_INTERVAL` | 2000ms | Message polling interval |
| `SCHEDULER_POLL_INTERVAL` | 60000ms | Task scheduling check interval |
| `IPC_POLL_INTERVAL` | 1000ms | IPC file polling interval |
| `CONTAINER_IMAGE` | `'nanoclaw-agent:latest'` | Container image name |
| `CONTAINER_TIMEOUT` | 300000ms (5 minutes) | Container execution timeout |
| `CONTAINER_MAX_OUTPUT_SIZE` | 10MB | Container output size limit |
| `MAX_CONCURRENT_CONTAINERS` | 5 | Maximum parallel containers |
| `GROUP_SYNC_INTERVAL_MS` | 24 hours | WhatsApp group info sync interval |
| `TIMEZONE` | System timezone | Used for cron expression calculation |
| `MOUNT_ALLOWLIST_PATH` | `~/.config/nanoclaw/mount-allowlist.json` | Mount allowlist path |

---

## 11. Dependencies

### Host Process Dependencies

```text
                         ┌───────────────────────────────────────┐
                         │ @whiskeysockets/baileys               │
                         │ (WhatsApp Web Protocol)               │
                         └───────────────────────────────────────┘
                                          ▲
                         ┌───────────────────────────────────────┐
                         │ better-sqlite3                        │
                         │ (SQLite Database)                     │
                         └───────────────────────────────────────┘
                                          ▲
                         ┌───────────────────────────────────────┐
                         │ cron-parser                           │
  ┌──────────────┐       │ (Cron Expression Parsing)             │
  │ nanoclaw     │       └───────────────────────────────────────┘
  │ (Host        │───────────────────▶▲
  │  Process)    │       ┌───────────────────────────────────────┐
  └──────────────┘       │ pino + pino-pretty                    │
                         │ (Structured Logging)                  │
                         └───────────────────────────────────────┘
                                          ▲
                         ┌───────────────────────────────────────┐
                         │ qrcode-terminal                       │
                         │ (Terminal QR Code)                     │
                         └───────────────────────────────────────┘
                                          ▲
                         ┌───────────────────────────────────────┐
                         │ zod                                   │
                         │ (Runtime Type Validation)             │
                         └───────────────────────────────────────┘
```

### Container Dependencies

```text
  ┌──────────────┐       ┌───────────────────────────────────────┐
  │ agent-runner  │──────▶│ @anthropic-ai/claude-agent-sdk       │
  │ (In-container)│       │ (Claude Agent SDK)                   │
  └──────┬───────┘       └───────────────────────────────────────┘
         │
         ├──────────────▶ cron-parser
         │
         └──────────────▶ zod

  ┌─── Global Installs ────────────────────────────────────────────┐
  │                                                               │
  │  ┌─────────────────────────┐  ┌────────────────────────────┐  │
  │  │ agent-browser           │  │ @anthropic-ai/claude-code  │  │
  │  │ (Chromium Automation)   │  │ (Claude Code CLI)          │  │
  │  └─────────────────────────┘  └────────────────────────────┘  │
  │                                                               │
  └───────────────────────────────────────────────────────────────┘
```

---

## 12. Module Dependency Graph

```text
                          ┌────────────────────────┐
                          │ index.ts               │
                          │ (Main Entry)           │
                          └──┬──┬──┬──┬──┬──┬──┬───┘
                             │  │  │  │  │  │  │
             ┌───────────────┘  │  │  │  │  │  └────────────────────┐
             │  ┌───────────────┘  │  │  │  └──────────────┐       │
             │  │  ┌───────────────┘  │  └──────────┐      │       │
             │  │  │  ┌───────────────┘             │      │       │
             ▼  ▼  ▼  ▼                             ▼      ▼       ▼
  ┌────────┐┌────┐┌────────┐┌──────────────┐ ┌──────────┐┌──────┐┌──────┐
  │config  ││db  ││runner  ││scheduler     │ │queue     ││types ││logger│
  │(Config ││(DB ││(Cont.  ││(Task         │ │(Concurr. ││(Type ││(Log- │
  │ Consts)││Lyr)││ Mgmt)  ││ Scheduling)  │ │ Queue)   ││ Defs)││ ging)│
  └──▲──▲──┘└─▲──┘└┬──┬───┘└┬──┬──┬──┬────┘ └──┬──┬───┘└──▲───┘└──▲───┘
     │  │     │    │  │      │  │  │  │          │  │       │       │
     │  │     │    │  │      │  │  │  │          │  │       │       │
     │  │     │    │  └──┐   │  │  │  └──────────┘  │       │       │
     │  │     │    │     │   │  │  └─────────────────┼───────┘       │
     │  │     │    │     ▼   │  │                    │               │
     │  │     │    │  ┌──────┴──┴───┐                │               │
     │  │     │    │  │ mount       │                │               │
     │  │     │    │  │ (Mount      │                │               │
     │  │     │    │  │  Security)  │                │               │
     │  │     │    │  └──┬──┬───────┘                │               │
     │  │     │    │     │  │                         │               │
     │  └─────┼────┼─────┘  │                         │               │
     │        │    │        │                         │               │
     │        │    └────────┼─────────────────────────┼───────────────┘
     │        │             │                         │
     └────────┼─────────────┘                         │
              │                                       │
              └───────────────────────────────────────┘

  Dependency Summary:
  index.ts    ──▶ config, db, runner, queue, scheduler, types, logger
  runner      ──▶ config, mount, types, logger
  scheduler   ──▶ config, runner, db, queue, types, logger
  queue       ──▶ config, logger
  db          ──▶ config, types
  mount       ──▶ config, types
```

---

## 13. Architecture Design Highlights

1. **Minimalism**: The entire core is ~4000 lines of TypeScript with clear module responsibilities, truly achieving "small enough to fully understand"
2. **Security-first**: True OS-level container isolation + externally untamperable allowlists, not application-level permission checks
3. **Group isolation**: Each group has its own filesystem, sessions, and IPC namespace, completely independent from each other
4. **Filesystem IPC**: Avoids complex inter-process communication protocols; atomic writes ensure consistency
5. **Dual timestamp cursors**: Elegantly solves the separation of "seen" vs "processed," supporting message aggregation and crash recovery
6. **AI-native extensions**: The skills system extends functionality through Markdown instructions rather than code, keeping the core lean
7. **Layered memory**: Global -> Group -> Conversation archives; Claude SDK automatically loads CLAUDE.md for transparent memory
8. **Graceful concurrency**: GroupQueue implements fine-grained concurrency control, priority scheduling, exponential backoff, and graceful shutdown
