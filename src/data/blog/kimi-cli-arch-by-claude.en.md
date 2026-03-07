---
title: "Kimi Code CLI Architecture Analysis"
pubDatetime: 2026-03-02T10:00:00Z
description: "In-depth architecture analysis based on kimi-cli v1.9.0 source code"
tags: ["kimi-cli", "architecture", "source-code-analysis"]
lang: en
translationKey: "kimi-cli-arch"
---

# Kimi Code CLI Architecture Analysis

> In-depth architecture analysis based on kimi-cli v1.9.0 source code

## 1. Project Overview

Kimi Code CLI is a terminal AI agent developed by MoonshotAI for assisting software development and terminal operations. It can read and write code, execute shell commands, search and scrape web pages, and autonomously plan and adjust its behavior during execution.

**Tech Stack:**
- Language: Python 3.12+ (targeting 3.14)
- Package Management: uv workspace (monorepo)
- CLI Framework: Typer
- Async Framework: asyncio
- LLM Abstraction Layer: Kosong (in-house)
- File System Abstraction: Kaos (in-house)
- Web UI: FastAPI + React (TypeScript)

**Monorepo Structure:**

```
kimi-cli/
├── src/kimi_cli/          # Main package - CLI agent
├── packages/
│   ├── kosong/            # LLM abstraction layer framework
│   ├── kaos/              # File system abstraction (local/SSH/ACP)
│   └── kimi-code/         # VS Code extension support
├── sdks/kimi-sdk/         # Kimi SDK
├── web/                   # Web UI (React + TypeScript)
├── docs/                  # VitePress documentation site
└── tests/ tests_e2e/      # Tests
```

---

## 2. High-Level Architecture

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                          User Interface Layer                            │
│  ┌──────────────┐ ┌──────────────┐ ┌──────────────┐ ┌──────────────┐ ┌──────────────┐ │
│  │  Shell UI    │ │  Print UI    │ │  ACP Server  │ │ Wire Server  │ │   Web UI     │ │
│  │  Interactive │ │  Batch Mode  │ │  IDE Protocol│ │ stdio JSON-RPC│ │ FastAPI+React│ │
│  │  Terminal    │ │              │ │              │ │              │ │              │ │
│  └──────┬───────┘ └──────┬───────┘ └──────┬───────┘ └──────┬───────┘ └──────┬───────┘ │
└─────────┼────────────────┼────────────────┼────────────────┼────────────────┼─────────┘
          │                │                │                │                │
          │                │                │                │                │
          ▼                ▼                │                ▼                │
┌─────────────────────────────┐             │  ┌─────────────────┐           │
│       Communication Layer    │             │  │                 │           │
│  ┌───────────┐ ┌──────────┐ │             │  │                 │           │
│  │   Wire    │ │ WireFile │ │             │  │                 │           │
│  │ SPMC Chan │◀┤ Msg      │ │             │  │                 │           │
│  │           │ │ Persist  │ │             │  │                 │           │
│  └─────┬─────┘ └──────────┘ │             │  │                 │           │
└────────┼────────────────────┘             │  │                 │           │
         │                                  │  │                 │           │
         ▼                                  ▼  │                 │           ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│                           Core Engine Layer                                  │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐    │
│  │   KimiCLI   │  │  KimiSoul   │  │  Agent Loop  │  │   Context    │    │
│  │  App Entry   │──▶│  Agent Soul  │──▶│  Agent Loop  │──▶│  Context     │    │
│  │              │  │              │  │              │  │  Management  │    │
│  └──────┬───────┘  └──────┬───────┘  └──────┬───────┘  └──────────────┘    │
│         │                 │                 │           ┌──────────────┐    │
│         │                 │                 └──────────▶│  Approval    │    │
│         │                 │                             │  Approval    │    │
│         │                 │                             │  System      │    │
│         │                 │                             └──────────────┘    │
└─────────┼─────────────────┼────────────────────────────────────────────────┘
          │                 │
          │                 │         ┌──────────────────────────────────────┐
          │                 │         │              LLM Layer               │
          │                 │         │  ┌──────────────┐ ┌──────────────┐  │
          │                 │         │  │   Kosong    │ │ ChatProvider │  │
          │                 └────────▶│  │ LLM Abstract │──▶│ Multi-       │  │
          │                           │  │ Framework    │  │ Provider     │  │
          │                           │  │              │  │ Adapter      │  │
          │                           │  └──────┬───────┘ └──────────────┘  │
          │                           └─────────┼──────────────────────────┘
          │                                     │
          │                                     ▼
          │                 ┌──────────────────────────────────────────────────┐
          │                 │                  Tool Layer                       │
          │                 │  ┌──────────────┐                               │
          │                 │  │ KimiToolset  │                               │
          │                 │  │  Tool Set    │                               │
          │                 │  │  Management  │                               │
          │                 │  └──────┬───────┘                               │
          │                 │         ├──▶ File Tool Group                     │
          │                 │         ├──▶ Shell Tool                          │
          │                 │         ├──▶ Web Tool Group                      │
          │                 │         ├──▶ Multi-Agent Tools                   │
          │                 │         └──▶ MCP Tools                           │
          │                 └──────────────────────────────────────────────────┘
          │
          │                 ┌──────────────────────────────────────────────────┐
          │                 │                  Extension Layer                  │
          └────────────────▶│  ┌──────────────┐ ┌──────────────┐ ┌──────────┐│
                            │  │ Skill System │ │  AgentSpec   │ │Slash Cmds││
                            │  │ Skill Disc.  │ │  Agent Spec  │ │          ││
                            │  │ & Execution  │ │              │ │          ││
                            │  └──────────────┘ └──────────────┘ └──────────┘│
                            └──────────────────────────────────────────────────┘
```

---

## 3. Startup Flow

### 3.1 CLI Entry

The entry point is defined in `pyproject.toml`:

```toml
[project.scripts]
kimi = "kimi_cli.cli:cli"
```

The CLI uses the Typer framework and supports the following subcommands and modes:

| Command/Option | Description |
|-----------|------|
| `kimi` | Default interactive Shell mode |
| `kimi --print` | Batch Print mode |
| `kimi --wire` | Wire stdio server mode |
| `kimi acp` | ACP multi-session server |
| `kimi web` | Web UI server |
| `kimi login/logout` | OAuth authentication management |
| `kimi mcp` | MCP server management |
| `kimi info` | System information |
| `kimi term` | Toad TUI interface |

### 3.2 Initialization Flow

```text
User          CLI             Config    Session    KimiCLI      LLM Factory    Runtime       Agent Loader   KimiSoul     UI
 │             │                │         │          │              │             │              │             │           │
 │──kimi [options]──▶│          │         │          │              │             │              │             │           │
 │             │ Parse args     │         │          │              │             │              │             │           │
 │             │ Validate       │         │          │              │             │              │             │           │
 │             │ conflicts      │         │          │              │             │              │             │           │
 │             │                │         │          │              │             │              │             │           │
 │             │──load_config──▶│         │          │              │             │              │             │           │
 │             │◀──Config obj───┤         │          │              │             │              │             │           │
 │             │                │         │          │              │             │              │             │           │
 │             │──Session.create/continue──▶│        │              │             │              │             │           │
 │             │◀──Session obj──────────┤          │              │             │              │             │           │
 │             │                │         │          │              │             │              │             │           │
 │             │──KimiCLI.create(session, config)──▶│              │             │              │             │           │
 │             │                │         │          │              │             │              │             │           │
 │             │                │         │          │──create_llm──▶│             │              │             │           │
 │             │                │         │          │◀──LLM inst───┤             │              │             │           │
 │             │                │         │          │              │             │              │             │           │
 │             │                │         │          │──Runtime.create───────────▶│              │             │           │
 │             │                │         │          │              │  ┌──────────┴──────────┐   │             │           │
 │             │                │         │          │              │  │ 1. List work dir     │   │             │           │
 │             │                │         │          │              │  │ 2. Load AGENTS.md   │   │             │           │
 │             │                │         │          │              │  │ 3. Detect env        │   │             │           │
 │             │                │         │          │              │  │ 4. Discover Skills   │   │             │           │
 │             │                │         │          │              │  └──────────┬──────────┘   │             │           │
 │             │                │         │          │◀──Runtime inst────────────┤              │             │           │
 │             │                │         │          │              │             │              │             │           │
 │             │                │         │          │──load_agent──────────────────────────────▶│             │           │
 │             │                │         │          │              │             │  ┌───────────┴───────────┐ │           │
 │             │                │         │          │              │             │  │ 1. Parse agent.yaml    │ │           │
 │             │                │         │          │              │             │  │ 2. Render sys prompt   │ │           │
 │             │                │         │          │              │             │  │ 3. Load sub-agents     │ │           │
 │             │                │         │          │              │             │  │ 4. Load toolset        │ │           │
 │             │                │         │          │              │             │  │ 5. Connect MCP servers │ │           │
 │             │                │         │          │              │             │  └───────────┬───────────┘ │           │
 │             │                │         │          │◀──Agent inst─────────────────────────────┤             │           │
 │             │                │         │          │              │             │              │             │           │
 │             │                │         │          │ Context.restore() restore context         │             │           │
 │             │                │         │          │──KimiSoul(agent, context)──────────────────────────────▶│           │
 │             │                │         │          │◀──KimiSoul inst──────────────────────────────────────┤           │
 │             │                │         │          │              │             │              │             │           │
 │             │◀──KimiCLI inst────────────────────┤              │             │              │             │           │
 │             │                │         │          │              │             │              │             │           │
 │             │──run_shell/run_print──────────────────────────────────────────────────────────────────────────────────▶│
 │             │                │         │          │              │             │              │             │     │     │
 │             │                │         │          │              │             │              │             │◀────┤     │
 │             │                │         │          │              │             │              │   soul.run(user_input)  │
```

### 3.3 Reload Mechanism

The CLI contains a `_reload_loop` that can trigger recreation of the entire instance by raising a `Reload` exception when configuration changes (e.g., after login), enabling hot reloading. It also supports a `SwitchToWeb` exception to switch interaction to the Web UI.

---

## 4. Core Module Details

### 4.1 KimiSoul -- The Agent Soul

`KimiSoul` (`soul/kimisoul.py`) is the core engine of the entire system, implementing the `Soul` protocol interface and responsible for:

1. **User Input Processing** -- Distinguishing between Slash commands and natural language input
2. **Agent Loop** -- Multi-step LLM calls and tool execution
3. **Context Management** -- Checkpoint, Compaction, and D-Mail
4. **Error Retry** -- Exponential backoff retry based on tenacity

```text
                        ┌──────────┐
                        │User Input │
                        └────┬─────┘
                             ▼
                    ┌─────────────────┐
                    │ Is Slash Command?│
                    └───┬─────────┬───┘
                   Yes  │         │ No
                        ▼         ▼
              ┌──────────────┐  ┌─────────────────┐
              │Execute Slash  │  │  Ralph Mode?     │
              │Command        │  └───┬─────────┬───┘
              └──────────────┘  Yes  │         │ No
                                    ▼         ▼
                     ┌────────────────────┐  ┌──────────────┐
                     │ FlowRunner         │  │Execute Single│
                     │ ralph_loop         │  │Turn          │
                     │ Loop until complete │  └──────┬───────┘
                     └────────────────────┘         │
                                            ┌──────────────┐
                                            │Create        │
                                            │Checkpoint    │
                                            └──────┬───────┘
                                                   ▼
                                     ┌──────────────────────────┐
                                     │ Append user message to    │
                                     │ context                   │
                                     └────────────┬─────────────┘
                                                  ▼
                              ┌──────────────────────────────────┐
                     ┌───────▶│          Agent Loop              │◀──────────────┐
                     │        └──────────────┬───────────────────┘               │
                     │                       ▼                                   │
                     │            ┌────────────────────┐                         │
                     │            │ Exceeds max_steps? │                         │
                     │            └───┬────────────┬───┘                         │
                     │           Yes  │            │ No                          │
                     │                ▼            ▼                              │
                     │     ┌──────────────┐ ┌────────────────────┐               │
                     │     │MaxStepsReached│ │ Context near limit?│               │
                     │     └──────────────┘ └───┬────────────┬───┘               │
                     │                     Yes  │            │ No                │
                     │                          ▼            │                    │
                     │              ┌──────────────────┐     │                   │
                     │              │ Compaction        │     │                   │
                     │              │ Compression       │     │                   │
                     │              └────────┬─────────┘     │                   │
                     │                       │               │                   │
                     │                       ▼               ▼                   │
                     │                 ┌──────────────────────┐                  │
                     │                 │  Execute Single Step  │                  │
                     │                 └──────────┬───────────┘                  │
                     │                            ▼                              │
                     │              ┌──────────────────────────┐                 │
                     │              │ kosong.step               │                 │
                     │              │ LLM Generation + Tool     │                 │
                     │              │ Scheduling                │                 │
                     │              └──────────┬───────────────┘                 │
                     │                         ▼                                 │
                     │                ┌──────────────────┐                       │
                     │                │  Wait for tool   │                       │
                     │                │  results         │                       │
                     │                └────────┬─────────┘                       │
                     │                         ▼                                 │
                     │                ┌──────────────────┐                       │
                     │                │  Extend context  │                       │
                     │                └────────┬─────────┘                       │
                     │                         ▼                                 │
                     │                ┌──────────────────┐                       │
                     │                │  Has D-Mail?     │                       │
                     │                └───┬──────────┬───┘                       │
                     │               Yes  │          │ No                        │
                     │                    ▼          ▼                            │
                     │     ┌────────────────────┐ ┌──────────────────┐           │
                     │     │ BackToTheFuture    │ │  Has tool calls? │           │
                     │     │ Revert to          │ └───┬──────────┬───┘           │
                     │     │ Checkpoint         │ Yes │          │ No            │
                     │     └─────────┬──────────┘     │          ▼               │
                     │               │                │   ┌────────────┐         │
                     └───────────────┘                │   │ Turn End   │         │
                                                      │   └────────────┘         │
                                                      └─────────────────────────┘
```

**Key Design Decisions:**

- **Step vs Turn**: A Turn contains multiple Steps. Each Step is one LLM call + tool execution. A Turn ends when there are no tool calls or when a tool is rejected.
- **Ralph Mode**: Implements loop execution via `FlowRunner`. The LLM decides CONTINUE or STOP at the end of each round, used for automated tasks.
- **BackToTheFuture**: The D-Mail mechanism allows the agent to "go back in time" -- reverting the context to a specified Checkpoint and injecting new information, inspired by the anime *Steins;Gate*.

### 4.2 Wire -- Communication Channel

Wire (`wire/__init__.py`) is an **SPMC (Single Producer Multiple Consumer) communication channel** between Soul and UI.

```text
┌──────────────┐      ┌────────────────────────────────────────────┐      ┌──────────────────────┐
│   Soul Side   │      │              Wire Internal                 │      │       UI Side         │
│              │      │                                            │      │                      │
│ ┌──────────┐ │ send │ ┌──────────────────┐   subscribe           │      │ ┌──────────────────┐ │
│ │WireSoul  │─┼─────▶│ │ Raw Message      │ ·····(merge=false)···┼·····▶│ │ WireUISide #1    │ │
│ │Side      │ │      │ │ Queue            │                      │      │ │ Shell UI         │ │
│ │          │ │      │ │ BroadcastQueue   │                      │      │ └──────────────────┘ │
│ │          │ │merge │ ┌──────────────────┐                      │      │                      │
│ │          │─┼─────▶│ │ Merge Buffer     │                      │      │ ┌──────────────────┐ │
│ └──────────┘ │buffer│ └────────┬─────────┘   subscribe           │      │ │ WireUISide #2    │ │
│              │      │    flush │              (merge=true)        │ ····▶│ │ Wire Server      │ │
│              │      │          ▼                                  │      │ └──────────────────┘ │
│              │      │ ┌──────────────────┐                      │      └──────────────────────┘
│              │      │ │ Merged Message   │───────┐               │
│              │      │ │ Queue            │       │               │      ┌──────────────────────┐
│              │      │ │ BroadcastQueue   │       │ subscribe     │      │      Persistence      │
│              │      │ └──────────────────┘       │               │      │                      │
│              │      │                            │               │      │ ┌──────────────────┐ │
│              │      └────────────────────────────┼───────────────┘      │ │  WireRecorder    │ │
│              │                                   └·····················▶│ └────────┬─────────┘ │
└──────────────┘                                                          │    append│           │
                                                                          │          ▼           │
                                                                          │ ┌──────────────────┐ │
                                                                          │ │  wire.jsonl      │ │
                                                                          │ └──────────────────┘ │
                                                                          └──────────────────────┘
```

**Message Type System (`wire/types.py`):**

| Category | Message Type | Description |
|------|---------|------|
| Lifecycle | `TurnBegin`, `TurnEnd` | Turn start/end |
| Lifecycle | `StepBegin`, `StepInterrupted` | Step start/interrupted |
| Lifecycle | `CompactionBegin`, `CompactionEnd` | Context compression |
| Content | `TextPart`, `ThinkPart`, `ImagePart`, ... | LLM output content (mergeable) |
| Tool | `ToolCallPart` | Tool call (mergeable) |
| Tool | `ToolResult` | Tool execution result |
| Approval | `ApprovalRequest`, `ApprovalResponse` | User approval interaction |
| Status | `StatusUpdate` | Token usage, context ratio |
| Sub-agent | `SubagentEvent` | Sub-agent events |
| External Tool | `ToolCallRequest` | Wire external tool call |

**Message Merge Optimization:** Consecutive `ContentPart` (e.g., `TextPart`) and `ToolCallPart` messages are merged into single messages in the merge queue, reducing UI rendering and network transmission overhead.

### 4.3 Context -- Context Management

Context (`soul/context.py`) manages LLM conversation history, providing file-based persistent storage.

**Storage Format:** JSONL file (`context.jsonl`), one JSON object per line:

```jsonl
{"role": "user", "content": "..."}           // User message
{"role": "assistant", "content": "..."}      // Assistant message
{"role": "_checkpoint", "id": 0}             // Checkpoint marker
{"role": "_usage", "token_count": 12345}     // Token count
```

**Core Capabilities:**

| Operation | Description |
|------|------|
| `restore()` | Restore context from file (supports session recovery) |
| `checkpoint()` | Create a Checkpoint snapshot point |
| `revert_to(id)` | Revert to a specified Checkpoint (D-Mail mechanism) |
| `clear()` | Clear context (after Compaction) |
| `append_message()` | Append message and persist |
| `update_token_count()` | Update token statistics |

**File Rotation:** `revert_to` and `clear` operations rotate the original file to `.1`, `.2`, etc. backups, preserving history.

### 4.4 Approval -- Approval System

Approval (`soul/approval.py`) implements the security approval flow:

```text
Tool              Approval          KimiSoul           Wire              UI
 │                  │                  │                 │                │
 │──request(action, description)──▶│                  │                 │
 │                  │                  │                 │                │
 │   ┌──────────────┴──────────────────┴─────────────────┴────────────┐  │
 │   │ Case 1: YOLO Mode                                              │  │
 │   │                                                                │  │
 │◀──┤── True (auto-approve)                                          │  │
 │   ├────────────────────────────────────────────────────────────────┤  │
 │   │ Case 2: Already auto-approved action                           │  │
 │   │                                                                │  │
 │◀──┤── True                                                         │  │
 │   ├────────────────────────────────────────────────────────────────┤  │
 │   │ Case 3: Requires user approval                                 │  │
 │   │              │                  │                 │             │  │
 │   │              │──fetch_request──▶│                 │             │  │
 │   │              │                  │──ApprovalRequest─▶│            │  │
 │   │              │                  │                 │──Show       │  │
 │   │              │                  │                 │  approval──▶│  │
 │   │              │                  │                 │◀─User resp──┤  │
 │   │              │                  │◀─ApprovalResponse┤            │  │
 │   │              │◀─resolve_request─┤                 │             │  │
 │   │              │                  │                 │             │  │
 │   │   ┌──────────┴──────────┐       │                 │             │  │
 │   │   │ approve:            │       │                 │             │  │
 │◀──┤───┤   True              │       │                 │             │  │
 │   │   ├─────────────────────┤       │                 │             │  │
 │   │   │ approve_for_session:│       │                 │             │  │
 │   │   │   Remember action   │       │                 │             │  │
 │◀──┤───┤   Auto-approve True │       │                 │             │  │
 │   │   │   subsequently      │       │                 │             │  │
 │   │   ├─────────────────────┤       │                 │             │  │
 │   │   │ reject:             │       │                 │             │  │
 │◀──┤───┤   False             │       │                 │             │  │
 │   │   │   ToolRejectedError │       │                 │             │  │
 │   │   └─────────────────────┘       │                 │             │  │
 │   └─────────────────────────────────┴─────────────────┴─────────────┘  │
```

**Shared State:** Sub-agents share YOLO state and auto-approve lists via the `share()` method, but maintain independent request queues.

### 4.5 Compaction -- Context Compression

Automatic compression is triggered when `context_tokens + reserved_context_size >= max_context_size`:

```text
                                          ┌──────────────┐     ┌──────────────┐     ┌──────────┐
                               Old msgs   │  To-compress │────▶│ LLM Compress │────▶│ Compress │──┐
                            ┌────────────▶│  Section     │     │ Call -       │     │ Summary  │  │
                            │             │              │     │ Generate     │     └──────────┘  │
┌──────────────┐    ┌───────┴──┐          └──────────────┘     │ Summary      │                    │
│ Full History │───▶│  Split   │                               └──────────────┘                    ▼
│ Messages     │    └───────┬──┘                                                           ┌──────────┐
└──────────────┘            │  Recent 2    ┌──────────────┐                                 │ New      │
                            └────────────▶│  Retained    │────────────────────────────────▶│ Context  │
                           user/assistant │  Section     │                                 └──────────┘
                                          └──────────────┘
```

`SimpleCompaction` retains the most recent 2 user/assistant messages, while the rest is summarized by the LLM.

---

## 5. LLM Abstraction Layer -- Kosong

Kosong (`packages/kosong/`) is an independent LLM abstraction framework whose core responsibility is abstracting away differences between LLM providers.

### 5.1 Architecture

```text
┌───────────────────────────────────────────────────────────────────────────────────────┐
│                              Kosong Public API                                        │
│   ┌──────────────────┐     ┌──────────────────┐                                      │
│   │  kosong.step     │────▶│  kosong.generate  │                                      │
│   │  Single-step     │     │  Streaming Gen    │                                      │
│   │  Execution       │     │                   │                                      │
│   └────────┬─────────┘     └────────┬─────────┘                                      │
└────────────┼────────────────────────┼────────────────────────────────────────────────┘
             │                        │
             │                        ├──────────────────────────────────┐
             │                        │                                  │
             ▼                        ▼                                  ▼
┌────────────────────────┐  ┌──────────────────────────┐  ┌──────────────────────────────┐
│      Tool Framework     │  │   ChatProvider Adapters   │  │        Message Model          │
│                        │  │                          │  │                              │
│ ┌────────────────────┐ │  │ ┌──────────────────────┐ │  │ ┌──────────┐                │
│ │  Toolset Protocol  │ │  │ │ ChatProvider Protocol│ │  │ │ Message  │                │
│ └────────┬───────────┘ │  │ └──────────┬───────────┘ │  │ └──────────┘                │
│          │             │  │            │             │  │ ┌──────────────────────────┐ │
│ ┌────────▼───────────┐ │  │  ┌─────────┼──────────┐  │  │ │ ContentPart             │ │
│ │  SimpleToolset     │ │  │  │         │          │  │  │ │ TextPart/ThinkPart/     │ │
│ └────────────────────┘ │  │  │  ┌──────▼───────┐  │  │  │ │ ImageURLPart/...        │ │
│ ┌────────────────────┐ │  │  │  ├─ Kimi API    │  │  │  │ └──────────────────────────┘ │
│ │  CallableTool2     │ │  │  │  ├─ OpenAI Legacy│ │  │  │ ┌──────────┐                │
│ │  Generic Base      │ │  │  │  ├─ OpenAI Resp. │ │  │  │ │ ToolCall │                │
│ └────────┬───────────┘ │  │  │  ├─ Anthropic   │  │  │  │ └──────────┘                │
│          ▼             │  │  │  ├─ Google GenAI │  │  │  └──────────────────────────────┘
│ ┌────────────────────┐ │  │  │  ├─ Echo Test    │  │  │
│ │  ToolResult        │ │  │  │  └─ Chaos        │  │  │
│ └────────────────────┘ │  │  └──────────────────┘  │  │
└────────────────────────┘  └──────────────────────────┘
```

### 5.2 Core Flow

The execution flow of `kosong.step()`:

1. Call `kosong.generate()` to initiate a streaming request to the LLM
2. Stream-receive message parts (text, thinking, tool calls), notifying in real-time via `on_message_part` callback
3. When tool calls are encountered, dispatch them asynchronously via `toolset.handle()`
4. Return `StepResult` containing the complete message, token usage, and tool result Future

### 5.3 Supported LLM Providers

| Type ID | Provider | Description |
|---------|--------|------|
| `kimi` | Kimi API | Default provider, supports prompt cache |
| `openai_legacy` | OpenAI Chat Completions | Legacy OpenAI interface |
| `openai_responses` | OpenAI Responses API | New OpenAI Responses interface |
| `anthropic` | Anthropic Claude | Claude model family |
| `google_genai` / `gemini` | Google Gemini | Gemini models |
| `vertexai` | Google Vertex AI | Enterprise Gemini |
| `_echo` | Echo Test | Echoes input back |
| `_scripted_echo` | Scripted Test | Responds with preset scripts |
| `_chaos` | Chaos Test | Randomly injects errors |

---

## 6. Tool System

### 6.1 Tool Set Management

`KimiToolset` (`soul/toolset.py`) handles tool loading, registration, and scheduling:

```text
┌──────────────────────────┐      ┌──────────────────────────────────┐      ┌──────────────────────┐
│       Tool Loading        │      │           KimiToolset            │      │      Tool Invocation  │
│                          │      │                                  │      │                      │
│ ┌──────────────────────┐ │      │ ┌──────────────────┐             │      │ ┌──────────────────┐ │
│ │ agent.yaml           │ │ tool │ │ Tool Dictionary   │             │      │ │ ToolCall         │ │
│ │ Tool path list       │─┼─paths▶│ name → ToolType   │◀──Connected─┼──┐   │ │ From LLM         │ │
│ └──────────┬───────────┘ │      │ └──────────────────┘             │  │   │ └────────┬─────────┘ │
│            ▼             │      │ ┌──────────────────┐             │  │   │          │           │
│ ┌──────────────────────┐ │      │ │ MCP Servers      │─────────────┘  │   │          ▼           │
│ │ Dynamic Import       │─┼─DI──▶│ │ name → MCPServer │             │      │ ┌──────────────────┐ │
│ │ importlib            │ │ Build│ └──────────────────┘             │      │ │ handle dispatch  │ │
│ └──────────────────────┘ │      │ ┌──────────────────┐             │      │ └────────┬─────────┘ │
│ ┌──────────────────────┐ │      │ │ handle dispatch  │◀────────────┼──────│──────────┘           │
│ │ Dependency Injection │ │      │ └──────────────────┘             │      │          │           │
│ │ Runtime/Config/...   │ │      └──────────────────────────────────┘      │          ▼           │
│ └──────────────────────┘ │                                                │ ┌──────────────────┐ │
└──────────────────────────┘                                                │ │ Parse arg JSON   │ │
                                                                            │ └────────┬─────────┘ │
                                                                            │          ▼           │
                                                                            │ ┌──────────────────┐ │
                                                                            │ │ Call tool.call   │ │
                                                                            │ └────────┬─────────┘ │
                                                                            │          ▼           │
                                                                            │ ┌──────────────────┐ │
                                                                            │ │ ToolResult       │ │
                                                                            │ └──────────────────┘ │
                                                                            └──────────────────────┘
```

**Dependency Injection:** Tool class `__init__` parameters are automatically injected via type annotations. Supported dependencies include `Runtime`, `Config`, `Session`, `Approval`, `DenwaRenji`, `LaborMarket`, `Environment`, etc.

### 6.2 Built-in Tool List

```text
┌──────────────────────────────────┐  ┌──────────────────┐  ┌──────────────────────┐
│         File Operations           │  │  System Ops      │  │      Web Operations   │
│                                  │  │                  │  │                      │
│  ReadFile       ── Read file     │  │  Shell ── Execute│  │  SearchWeb ── Search  │
│  WriteFile      ── Write file    │  │          command │  │  FetchURL  ── Scrape  │
│  StrReplaceFile ── String replace│  └──────────────────┘  └──────────────────────┘
│  Glob           ── File pattern  │
│                    matching      │  ┌──────────────────────┐  ┌──────────────────────────┐
│  Grep           ── Content search│  │   Agent Collaboration │  │     Auxiliary Features    │
│  ReadMediaFile  ── Read media    │  │                      │  │                          │
│                                  │  │  Task         ── Assign│  │  Think       ── Thought  │
└──────────────────────────────────┘  │    sub-agent task     │  │                 recording│
                                      │  CreateSubagent ── Dy-│  │  SetTodoList ── Todo mgmt│
                                      │    namically create   │  │  SendDMail   ── D-Mail   │
                                      │    sub-agents         │  │    time travel             │
                                      └──────────────────────┘  └──────────────────────────┘
```

**Tool Details:**

| Tool | Requires Approval | Description |
|------|--------|------|
| `ReadFile` | No | Read file, supports line offset/limit (max 1000 lines / 100KB) |
| `WriteFile` | Yes | Write file (overwrite/append), shows diff |
| `StrReplaceFile` | Yes | Exact string replacement, shows diff |
| `Glob` | No | File pattern matching (prohibits `**` prefix to prevent full disk scan) |
| `Grep` | No | ripgrep-based content search |
| `ReadMediaFile` | No | Read image/PDF and other media files |
| `Shell` | Yes | Execute Bash/PowerShell commands, supports timeout |
| `SearchWeb` | No | Calls Moonshot Search API |
| `FetchURL` | No | Scrape web content (Moonshot Fetch or trafilatura) |
| `Task` | No | Assign task to sub-agent for execution |
| `CreateSubagent` | No | Dynamically create custom sub-agents (not enabled by default) |
| `SetTodoList` | No | Manage todo list |
| `Think` | No | Record thinking process (no side effects, not enabled by default) |
| `SendDMail` | Full Approval | Send D-Mail, triggers time travel (not enabled by default) |

### 6.3 MCP Tool Integration

MCP (Model Context Protocol) tools are integrated via the `fastmcp` library:

```text
MCP Config        KimiToolset          fastmcp.Client       MCP Server
    │                  │                     │                   │
    │──load_mcp_tools──▶│                     │                   │
    │   (mcp_configs)  │                     │                   │
    │                  │                     │                   │
    │                  │  ┌─── Loop: each MCP server ─────────────────┐
    │                  │  │                  │                   │   │
    │                  │──┼──Create client──▶│                   │   │
    │                  │  │ (async bg conn)  │                   │   │
    │                  │  │                  │──────Connect──────▶│   │
    │                  │  │                  │◀─────Tool list─────┤   │
    │                  │  │                  │                   │   │
    │                  │  │  ┌─ Loop: each tool ──┐                │   │
    │                  │  │  │                 │                │   │
    │                  │◀─┼──┼──Register MCPTool│                │   │
    │                  │  │  └─────────────────┘                │   │
    │                  │  └─────────────────────────────────────────┘
    │                  │                     │                   │
    │                  │  On first agent loop │                   │
    │                  │  await wait_for_mcp_tools()              │
```

Supports both stdio and HTTP transport modes. HTTP mode additionally supports OAuth authentication.

---

## 7. Multi-Agent System

### 7.1 Agent Hierarchy

```text
┌──────────────────────────────────┐
│          Main Agent               │
│                                  │
│  ┌──────────────────┐            │
│  │KimiSoul (Main Soul)│          │
│  └────────┬────┬────┘            │
│           │    │                 │
│  ┌────────┴──┐ │  ┌────────────┐│
│  │ Runtime   │ │  │  Context   ││
│  │ Shared    │ │  │  Independent│
│  │ Config    │ │  │  Context   ││
│  └───────────┘ │  └────────────┘│
│  ┌─────────────┴──┐             │
│  │   Approval     │             │
│  │   Instance     │             │
│  └────┬───────────┘             │
└───────┼──────┬──────────────────┘
        │      │
        │      │  Task Tool                   CreateSubagent
        │      │                               │
        │      ▼                               ▼
┌───────┼──────────────────────────┐  ┌──────────────────────────────┐
│       │    Fixed Sub-agents      │  │      Dynamic Sub-agents       │
│       │                         │  │                              │
│  ┌────▼───────────────┐         │  │  ┌────────────────────────┐  │
│  │Approval (Shared     │         │  │  │ Dynamically created    │  │
│  │ State)              │         │  │  │ sub-agent              │  │
│  └────────────────────┘         │  │  └──────────┬─────────────┘  │
│  ┌────────────────────┐         │  │  ┌──────────┴─────────────┐  │
│  │ coder sub-agent    │─────────┼──┼─▶│ Runtime copy           │  │
│  └────────────────────┘  Subagent│  │  │ Shared LaborMarket    │  │
│  ┌────────────────────┐  Event  │  │  └────────────────────────┘  │
│  │ Runtime copy       │    │    │  │             │                │
│  │ Independent        │    │    │  │        SubagentEvent         │
│  │ DenwaRenji         │    │    │  │             │                │
│  └────────────────────┘    │    │  └─────────────┼────────────────┘
│  ┌────────────────────┐    │    │               │
│  │Context (Temp ctx)  │    │    │               │
│  └────────────────────┘    │    │               │
└────────────────────────────┼────┘               │
           share()           │                    │
        ·················    ▼                    ▼
                         Return to main       Return to main
                         agent                agent
```

### 7.2 Fixed Sub-agents vs Dynamic Sub-agents

| Feature | Fixed Sub-agents | Dynamic Sub-agents |
|------|-------------|-------------|
| Definition | `subagents` in `agent.yaml` | Created at runtime via `CreateSubagent` tool |
| Runtime Sharing | Independent DenwaRenji + Independent LaborMarket | Independent DenwaRenji + Shared LaborMarket |
| Tool Restrictions | Excludes Task / CreateSubagent / SendDMail / SetTodoList | Specified by creator |
| Typical Use | Predefined coding assistants | On-demand specialized assistants |

### 7.3 AgentSpec -- Agent Specification

Agents are defined via YAML files (`agents/default/agent.yaml`):

```yaml
version: 1
agent:
  name: ""
  system_prompt_path: ./system.md      # Jinja2 template
  system_prompt_args:
    ROLE_ADDITIONAL: ""
  tools:                                # Tool list (Python import paths)
    - "kimi_cli.tools.shell:Shell"
    - "kimi_cli.tools.file:ReadFile"
    # ...
  subagents:
    coder:
      path: ./sub.yaml
      description: "Good at general software engineering tasks."
```

Supports `extend` inheritance -- sub-agents can inherit the main agent's configuration and override specific fields. The Okabe agent additionally enables `SendDMail`, unlocking D-Mail time travel capability.

**System Prompt Template Variables:**

| Variable | Source | Description |
|------|------|------|
| `${KIMI_NOW}` | Built-in | Current time in ISO format |
| `${KIMI_WORK_DIR}` | Built-in | Working directory path |
| `${KIMI_WORK_DIR_LS}` | Built-in | Working directory file listing |
| `${KIMI_AGENTS_MD}` | Built-in | AGENTS.md content |
| `${KIMI_SKILLS}` | Built-in | Available skills list |
| `${ROLE_ADDITIONAL}` | Spec definition | Additional role description |

---

## 8. User Interface Layer

### 8.1 UI Mode Overview

```text
┌───────────────────────────────────────────────────────────────────────────────────┐
│                                  UI Modes                                          │
│                                                                                   │
│ ┌────────────────┐ ┌────────────────┐ ┌────────────────┐ ┌──────────────────────┐ │
│ │ Shell (Default) │ │ Print (--print)│ │ Wire (--wire)  │ │ ACP (kimi acp)       │ │
│ │ Interactive     │ │ Batch output   │ │ stdio JSON-RPC │ │ IDE Protocol         │ │
│ │ Terminal        │ │                │ │ Experimental   │ │ Agent Client Protocol│ │
│ │ prompt-toolkit │ │ stdin/stdout   │ │                │ │                      │ │
│ └───────┬────────┘ └───────┬────────┘ └───────┬────────┘ └──────────┬───────────┘ │
│         │                  │                  │                     │             │
│ ┌────────────────────────┐ │                  │                     │             │
│ │ Web (kimi web)         │ │                  │                     │             │
│ │ Browser GUI            │ │                  │                     │             │
│ │ FastAPI + React        │ │                  │                     │             │
│ └──────────┬─────────────┘ │                  │                     │             │
└────────────┼───────────────┼──────────────────┼─────────────────────┼─────────────┘
             │               │                  │                     │
             │               ▼                  │                     │
             │        ┌──────────────┐          │              ┌─────▼──────────┐
             │        │  run_soul    │          │  Independent │ KimiCLI.run    │
             │        └──────┬───────┘          │  protocol    │                │
             │               │                  │ ·············▶│                │
             │               ▼                  ▼  Subprocess  │                │
             │        ┌──────────────┐◀─────────┘  Worker      │                │
             │        │  Wire Channel│ ·············▶          └────────────────┘
             └·······▶└──────────────┘
```

### 8.2 Shell UI

Shell UI (`ui/shell/__init__.py`) is the default interactive interface:

- Based on `prompt-toolkit` for rich prompt line experience
- Supports Slash commands (shell-level + soul-level)
- Session replay functionality (restore recent interactions from `wire.jsonl`)
- Background auto-update detection task
- Keyboard interrupt handling (Ctrl+C to cancel, double-press to exit)
- Shell command mode (Ctrl+X to toggle)

**Shell-level Slash Commands (not Soul-level):**

| Command | Description |
|------|------|
| `/login`, `/logout` | Authentication management |
| `/sessions` | Session management |
| `/model` | Switch model |
| `/web` | Switch to Web UI |
| `/debug` | Debug information |

**Soul-level Slash Commands:**

| Command | Description |
|------|------|
| `/init` | Analyze codebase and generate AGENTS.md |
| `/compact` | Manually trigger context compression |
| `/clear` (`/reset`) | Clear context |
| `/yolo` | Toggle auto-approve mode |

### 8.3 Print UI

Print mode (`ui/print/__init__.py`) is for scripting and pipeline operations:

- Input format: `text` or `stream-json`
- Output format: `text` or `stream-json`
- `--final-message-only`: Output only the final assistant message
- `--quiet`: Shorthand for `--print --output-format text --final-message-only`

### 8.4 ACP Server

The ACP (Agent Client Protocol) server (`acp/server.py`) implements the multi-session agent protocol:

```text
IDE/Editor          ACPServer           ACPSession          KimiCLI
    │                  │                    │                  │
    │──initialize─────▶│                    │                  │
    │◀──capabilities───┤                    │                  │
    │                  │                    │                  │
    │──new_session────▶│                    │                  │
    │                  │──Create session───▶│                  │
    │                  │──KimiCLI.create(session)─────────────▶│
    │◀──session_id─────┤                    │                  │
    │                  │                    │                  │
    │──prompt(session_id, message)─────────▶│                  │
    │                  │                    │                  │
    │                  │──Forward──────────▶│                  │
    │                  │                    │──cli.run(input)──▶│
    │                  │                    │                  │
    │                  │     ┌─── Loop: message stream ────────┐  │
    │                  │     │              │                │  │
    │                  │     │              │◀──WireMessage──┤  │
    │                  │◀────┼──ACP Event───┤                │  │
    │◀──SSE event stream────┤     │              │                │  │
    │                  │     └──────────────────────────────┘  │
```

**Declared Capabilities:**
- Session management (create, load, list)
- Text and image input
- MCP server configuration
- OAuth authentication

### 8.5 Web UI

Web UI (`web/app.py`) provides a browser interface:

- **Backend:** FastAPI application providing REST API and WebSocket
- **Frontend:** React + TypeScript SPA (embedded into Python package at build time)
- **Process Model:** Each session runs an independent `kimi __web-worker` via subprocess
- **Authentication:** Session token + Origin validation

---

## 9. Session and Data Persistence

### 9.1 Data Directory Structure

```
~/.kimi/                           # get_share_dir()
├── config.toml                    # Global configuration
├── logs/kimi.log                  # Logs (daily rotation, 10-day retention)
├── metadata.json                  # Global metadata
├── mcp.json                       # MCP server configuration
└── workspaces/
    └── <hash>/                    # One hash directory per working directory
        └── sessions/
            └── <uuid>/            # One UUID directory per session
                ├── context.jsonl  # Conversation context
                └── wire.jsonl     # Wire message log
```

### 9.2 Session Lifecycle

```text
                    Session.create()
        ●──────────────────────────────▶┌─────────┐
                                        │ Created │
                                        └────┬────┘
                                             │ User input
                                             ▼
                   ┌────────────────────┌─────────┐
                   │    Multi-turn      │ Active  │──────────────────▶ ●
                   │    Dialog          │         │     Exit
                   └───────────────────▶└─┬─────┬─┘
                                          │     │
                  Session.continue_()    │     │ No content
                  Session.find()          │     │
                                          ▼     ▼
                                    ┌─────────┐ ┌─────────┐
                                    │ Resumed │ │  Empty  │
                                    └────┬────┘ └────┬────┘
                                         │ Continue   │ Auto cleanup
                                         │ dialog     ▼
                                         │     ┌─────────┐
                                         │     │ Deleted │──────────▶ ●
                                         │     └─────────┘
                                         │
                                         └──────▶ Active (Continue dialog)
```

**Session Class (`session.py`) Core Operations:**

| Method | Description |
|------|------|
| `Session.create(work_dir)` | Create new session (UUID) |
| `Session.find(work_dir, id)` | Find session by ID |
| `Session.continue_(work_dir)` | Resume most recent session |
| `Session.list(work_dir)` | List all sessions |
| `session.refresh()` | Refresh title and timestamp |
| `session.delete()` | Delete session directory |

---

## 10. Configuration System

### 10.1 Configuration Hierarchy

```text
  Priority

    High ┌──────────────────────────────────────┐
    ▲    │ Environment Variables                 │
    │    │ KIMI_BASE_URL / KIMI_API_KEY / ...   │──────┐
    │    └──────────────────────────────────────┘      │
    │    ┌──────────────────────────────────────┐      │
    │    │ CLI Options                           │      │
    │    │ --model / --thinking / ...           │──────┤
    │    └──────────────────────────────────────┘      ├──▶ ┌──────────┐
    │    ┌──────────────────────────────────────┐      │    │ Final    │
    │    │ Config File                           │      │    │ Config   │
    │    │ ~/.kimi/config.toml                  │──────┤    └──────────┘
    │    └──────────────────────────────────────┘      │
    │    ┌──────────────────────────────────────┐      │
    ▼    │ Default Values                        │      │
    Low  └──────────────────────────────────────┘──────┘
```

### 10.2 Config Structure

```python
class Config(BaseModel):
    default_model: str              # Default model name
    default_thinking: bool          # Default thinking mode
    default_yolo: bool              # Default auto-approve
    models: dict[str, LLMModel]     # Model definitions
    providers: dict[str, LLMProvider] # Provider definitions
    loop_control: LoopControl       # Loop control parameters
    services: Services              # External service configuration
    mcp: MCPConfig                  # MCP configuration
```

**LoopControl Parameters:**

| Parameter | Default | Description |
|------|--------|------|
| `max_steps_per_turn` | 100 | Maximum steps per Turn |
| `max_retries_per_step` | 3 | Maximum retries per step |
| `max_ralph_iterations` | 0 | Ralph mode extra iterations (-1 = unlimited) |
| `reserved_context_size` | 50,000 | Tokens reserved for LLM response |

---

## 11. Skill System

### 11.1 Skill Discovery

Skills are discovered from multiple directories by priority (later discoveries override earlier same-named skills):

```text
  Priority

    High ┌──────────────────────────────────┐
    ▲    │ Project Skills                    │
    │    │ .agents/skills/                  │──────┐
    │    │ .kimi/skills/                    │      │
    │    └──────────────────────────────────┘      │
    │    ┌──────────────────────────────────┐      ├──▶ ┌──────────┐
    │    │ User Skills                       │      │    │ Skill    │
    │    │ ~/.config/agents/skills/         │──────┤    │ Index    │
    │    │ ~/.agents/skills/               │      │    └──────────┘
    │    │ ~/.kimi/skills/                 │      │
    │    └──────────────────────────────────┘      │
    │    ┌──────────────────────────────────┐      │
    ▼    │ Built-in Skills                   │      │
    Low  │ kimi_cli/skills/                 │──────┘
         └──────────────────────────────────┘
```

### 11.2 Skill Types

Each skill is a directory containing a `SKILL.md` file:

```markdown
---
name: my-skill
description: A skill for doing something
type: standard  # or "flow"
---

Skill prompt content...
```

- **standard skill:** Pure text prompt, sent as a user message to the LLM
- **flow skill:** Contains Mermaid or D2 flowchart definitions, executed by `FlowRunner` according to the graph

**Flow Execution Model:**

```text
                  ┌─────────┐
                  │  BEGIN  │
                  └────┬────┘
                       ▼
              ┌──────────────────┐
              │    Task Node      │
              │   Execute LLM Turn│
              └────────┬─────────┘
                       ▼
              ┌──────────────────┐
              │   Decision Node   │
              │  LLM Chooses      │
              │  Branch           │
              └───┬──────────┬───┘
           Option A│          │ Option B
                  ▼          ▼
          ┌──────────┐  ┌──────────┐
          │  Task A   │  │  Task B   │
          └─────┬────┘  └────┬─────┘
                │            │
                ▼            ▼
              ┌──────────────────┐
              │      END         │
              └──────────────────┘
```

`FlowRunner` traverses the flowchart, triggering LLM Turns at task nodes and having the LLM choose branches via `<choice>...</choice>` tags at decision nodes.

---

## 12. Authentication System

```text
User           kimi login      OAuthManager       Browser          Kimi Auth Service
 │                │                │                │                │
 │──kimi login───▶│                │                │                │
 │                │──login_kimi_code()──▶│           │                │
 │                │                │──Initiate OAuth flow───────────▶│
 │                │                │◀──Auth URL────────────────────────┤
 │                │                │──Open auth page──▶│                │
 │                │                │                │──User authorize──▶│
 │                │                │◀──Token──────────────────────────┤
 │                │                │                │                │
 │                │                │ Store token    │                │
 │                │                │ (keyring/file) │                │
 │                │                │                │                │
 │                │◀──Login success─┤                │                │
 │                │                │                │                │
 │                │                │  Runtime auto-refresh token      │
 │                │                │  oauth.refreshing(runtime)      │
```

Authentication supports two storage backends:
- **keyring**: System keychain (macOS Keychain / Windows Credential Vault)
- **file**: File storage

---

## 13. D-Mail Time Travel Mechanism

D-Mail is a unique design in kimi-cli, inspired by the D-Mail from *Steins;Gate* (a "future mail" sent via the Phone Microwave (Tentative)).

```text
KimiSoul           Context            DenwaRenji          LLM
    │                  │               (Phone Microwave)    │
    │                  │                   │                │
    │  ═══════════ Normal Execution Flow ═══════════        │
    │                  │                   │                │
    │──Checkpoint 0───▶│                   │                │
    │◀──Step 1 (tool call)─────────────────────────────────┤
    │──Checkpoint 1───▶│                   │                │
    │◀──Step 2 (tool call)─────────────────────────────────┤
    │──Checkpoint 2───▶│                   │                │
    │◀──Step 3: Call SendDMail─────────────────────────────┤
    │                  │                   │    ┌───────────┴──────────────┐
    │                  │                   │    │ "Go back to Checkpoint 0,│
    │                  │                   │    │ tell my past self not to │
    │                  │                   │    │ delete that file"        │
    │                  │                   │    └───────────┬──────────────┘
    │                  │                   │                │
    │──send_dmail(message, checkpoint_id=0)─▶│              │
    │◀──pending D-Mail─────────────────────┤              │
    │                  │                   │                │
    │  ═══════════ Time Travel ═══════════════              │
    │                  │                   │                │
    │──revert_to(checkpoint_id=0)──▶│      │                │
    │                  │                   │                │
    │           ┌──────┴──────────────┐    │                │
    │           │ Discard everything  │    │                │
    │           │ after Checkpoint 0  │    │                │
    │           │ File rotation       │    │                │
    │           │ preserves backups   │    │                │
    │           └──────┬──────────────┘    │                │
    │                  │                   │                │
    │──Inject D-Mail message──▶│                │                │
    │  "You received a D-Mail │                │                │
    │   from your future      │                │                │
    │   self..."              │                │                │
    │                  │                   │                │
    │  ═══ Restart from Checkpoint 0 with "future memory" ═══  │
    │                  │                   │                │
    │◀──Make different decisions based on new info────────────┤
```

**Key Components:**

- **DenwaRenji** (Phone Microwave): Manages the sending and receiving of D-Mail
- **BackToTheFuture** exception: Triggers context reversion in the agent loop
- **Checkpoint mechanism**: Snapshot points in Context, supporting revert by ID

Only the `okabe` agent specification enables the `SendDMail` tool.

---

## 14. File System Abstraction -- Kaos

Kaos (`packages/kaos/`) provides cross-backend file system abstraction:

```text
                ┌──────────────────┐
                │    KaosPath      │
                │ Unified Path     │
                │ Interface        │
                └────────┬─────────┘
                         │
           ┌─────────────┼─────────────┐
           │             │             │
           ▼             ▼             ▼
    ┌────────────┐ ┌────────────┐ ┌────────────┐
    │ local_kaos │ │  SSHKaos   │ │    ACP     │
    │ Local FS   │ │  SSH Remote│ │ ACP Protocol│
    └────────────┘ └────────────┘ └────────────┘
```

`KaosPath` provides an async API similar to `pathlib.Path` (`read_text`, `write_text`, `is_file`, `is_dir`, `iterdir`, etc.), with switchable backends for local, SSH, or ACP.

---

## 15. Key Design Patterns Summary

### 15.1 Protocol-Driven

The system extensively uses Python Protocol (structural subtyping) to define interfaces:

- `Soul` -- Agent soul interface
- `Compaction` -- Context compression interface
- `ChatProvider` -- LLM provider interface
- `Toolset` -- Tool set interface

### 15.2 ContextVar Isolation

Uses `ContextVar` to pass context between async tasks:

- `_current_wire` -- Current Wire channel
- `current_tool_call` -- Current tool call context

### 15.3 Dependency Injection

Tool classes implement automatic dependency injection through constructor parameter type annotations, without needing a DI framework.

### 15.4 Message-Driven Architecture

All Soul-UI interaction occurs through Wire messages, achieving complete decoupling of Soul logic and UI presentation.

### 15.5 Error Boundaries

- LLM API errors: tenacity exponential backoff retry (429/500/502/503)
- Tool errors: `ToolRuntimeError` caught and returned to LLM
- Tool rejection: `ToolRejectedError` terminates the current Turn
- Context overflow: Automatic Compaction compression

---

## 16. Data Flow Panorama

```text
┌──────────┐     ┌─────────────────────────┐
│User Input │────▶│ UI Layer                 │
└──────────┘     │ Shell / Print / ACP / Web│
                 └────────────┬────────────┘
                              ▼
                     ┌──────────────────┐
                     │  KimiSoul.run    │
                     └──┬──────┬─────┬──┘
                        │      │     │
           ┌────────────┘      │     └──────────────────────────┐
           ▼                   ▼                                ▼
  ┌──────────────────┐  ┌──────────────────┐           ┌──────────────────┐
  │   wire_send      │  │Context.append    │           │  kosong.step     │
  └────────┬─────────┘  │  _message        │           └────┬─────────┬──┘
           │            └────────┬─────────┘                │         │
           ▼                     ▼                          │         │
  ┌──────────────┐      ┌──────────────┐                    │         │
  │  Wire Channel│      │ context.jsonl│                    ▼         ▼
  └───┬──────┬───┘      └──────────────┘          ┌────────────┐ ┌────────────┐
      │      │                ▲                   │  LLM API   │ │  Tool      │
      ▼      ▼                │                   │Kimi/OpenAI │ │  Scheduling│
┌──────┐ ┌──────────┐         │                   └─────┬──────┘ └─────┬──────┘
│wire  │ │UI Receive│         │                         │              │
│.jsonl│ │& Render  │         │                         ▼              ▼
└──────┘ └──────────┘         │                   ┌──────────┐  ┌───────────┐
      ▲                       │                   │Streaming │  │Requires   │
      │                       │                   │Message   │  │Approval?  │
      │                       │                   │Parts     │  └──┬─────┬──┘
      │                       │                   └────┬─────┘  Yes│     │ No
      │                       │                        │    ┌──────────┐ │
      │                       │                        │    │Approval  │ │
      │                       │                        │    │Request   │ │
      │                       │                        │    │→ Wire    │ │
      │                       │                        │    └────┬─────┘ │
      │                       │                        │         ▼       │
      │                       │                        │    ┌──────────┐ │
      │                       │                        │    │UI Show   │ │
      │                       │                        │    │Approval  │ │
      │                       │                        │    └────┬─────┘ │
      │                       │                        │         ▼       │
      │                       │                        │    ┌──────────┐ │
      │                       │                        │    │User Resp │ │
      │                       │                        │    └──┬────┬──┘ │
      │                       │                        │Approve│    │Reject│
      │                       │                        │       ▼    ▼    │
      │                       │                        │  ┌────┐ ┌─────┐│
      │                       │                        │  │Exec│ │Tool ││
      │                       │                        │  │Tool│ │Rej. ││
      │                       │                        │  └──┬─┘ └─────┘│
      │                       │                        │     │◀─────────┘
      │                       │                        │     ▼
      │                       │                        │  ┌──────────┐
      │◀───────────────────────┼────────────────────────┼──┤ToolResult│
      │                       │◀───────────────────────────┤          │
      │   wire_send ◀─────────┼────────────────────────┘  └──────────┘
      │                       │
      │                       │
      │   ┌──────────────────────────────────────────────┐
      │   │              Automatic Mechanisms              │
      │   │                                              │
      │   │  ┌──────────────┐ ┌──────────┐ ┌──────────┐ │
      │   │  │ Compaction   │ │ D-Mail   │ │ Retry    │ │
      │   │  │ Context      │ │ Time     │ │ Mechanism│ │
      │   │  │ Compression  │ │ Travel   │ │ Exp.     │ │
      │   │  │              │ │          │ │ Backoff  │ │
      │   │  └──────────────┘ └──────────┘ └──────────┘ │
      │   │       ▲                ▲             ▲      │
      │   └───────┼────────────────┼─────────────┼──────┘
      │           │                │             │
      │     Context.append    ToolResult    kosong.step
      │     _message (trigger)(trigger)     (trigger)
```

---

## 17. Architecture Comparison with Claude Code

Kimi Code CLI's architecture echoes Claude Code's design in many aspects while having its own distinctive features:

| Aspect | Kimi Code CLI | Reference |
|------|--------------|---------|
| Agent Loop | KimiSoul -> kosong.step loop | Standard ReAct pattern |
| Tool System | CallableTool2 + Dependency Injection | Similar but uses auto DI |
| Approval System | Approval + YOLO mode | Similar to permission mode |
| Context Management | Context + Checkpoint + Compaction | Similar but adds Checkpoint |
| Communication Architecture | Wire SPMC channel | Unique design |
| Extension System | Skill + Flow + MCP | Skill compatible with multi-framework directories |
| Special Mechanism | D-Mail time travel | Original design |
| Multi-LLM Support | Kosong abstraction layer (6+ providers) | Broader provider support |
| IDE Integration | ACP protocol + VS Code extension | Similar but based on ACP |

---

*Document generated: 2026-02-08*
*Source code version: kimi-cli v1.9.0*
