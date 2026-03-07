---
title: "OpenCode Architecture Analysis"
pubDatetime: 2026-03-04T10:00:00Z
description: "Comprehensive architecture analysis of the OpenCode TUI AI coding assistant"
tags: ["open-code", "architecture", "source-code-analysis"]
lang: en
translationKey: "open-code-arch"
---

# OpenCode Architecture Analysis

## 1. Project Overview

OpenCode is an **open-source AI coding assistant**, similar to Claude Code, but with the following key differentiators:

- **100% open source**
- **Not tied to any specific LLM vendor** (supports Anthropic, OpenAI, Google, Bedrock, local models, and 20+ providers)
- **Built-in LSP support**
- **TUI-first**, built with SolidJS + [opentui](https://github.com/sst/opentui) for the terminal UI
- **Client/server separated architecture**, supporting TUI, Web, and Desktop frontends

**Tech Stack**: TypeScript, Bun, SolidJS, Hono, Tauri, SST (Cloudflare), Zod, Vercel AI SDK

---

## 2. Monorepo Overall Structure

```
opencode/
├── packages/
│   ├── opencode/       # Core package: business logic + API server + TUI
│   ├── app/            # Web UI (SolidJS SPA)
│   ├── desktop/        # Desktop app (Tauri wrapping app)
│   ├── web/            # Marketing website (opencode.ai)
│   ├── ui/             # Shared UI component library
│   ├── sdk/            # JavaScript SDK (@opencode-ai/sdk)
│   ├── plugin/         # Plugin SDK (@opencode-ai/plugin)
│   ├── console/        # Cloud console (SaaS management interface)
│   ├── enterprise/     # Enterprise features
│   ├── identity/       # Auth service (OpenAuth)
│   ├── function/       # Serverless functions
│   ├── slack/          # Slack integration
│   ├── util/           # Shared utilities
│   └── script/         # Build scripts
├── infra/              # SST infrastructure definitions (Cloudflare)
├── specs/              # Test specs
├── themes/             # Theme definitions
└── sst.config.ts       # SST config entry
```

```text
┌─────────────────────────────────────────────────────────────┐
│                       UI Layer                               │
│  ┌──────────────┐ ┌──────────────┐ ┌────────────┐ ┌───────┐ │
│  │ TUI (Terminal │ │  Web App     │ │Desktop App │ │  CLI  │ │
│  │  UI)          │ │  SolidJS SPA │ │  Tauri     │ │opencode│ │
│  │ opentui +    │ │              │ │            │ │  run  │ │
│  │ SolidJS      │ │              │ │            │ │       │ │
│  └──────┬───────┘ └──────┬───────┘ └─────┬──────┘ └───┬───┘ │
└─────────┼────────────────┼───────────────┼─────────────┼─────┘
          │                │               │             │
          │         ┌──────▼───────────────▼──────┐      │
          │         │      SDK Layer              │      │
          │         │  @opencode-ai/sdk            │      │
          │         │  TypeScript Client           │      │
          │         └──────────────┬───────────────┘      │
          │                       │                       │
┌─────────▼───────────────────────▼───────────────────────▼─────┐
│                 Core Service Layer (packages/opencode)         │
│              Hono HTTP Server (REST API + SSE)                │
└───────────────────────────┬───────────────────────────────────┘
                            │
               ┌────────────▲────────────┐
               │                         │
┌──────────────┴──────────────────────────┴──────┐
│                 Cloud Services (Optional)       │
│  ┌────────┐   ┌────────┐   ┌──────────┐       │
│  │Console │   │  Auth   │   │Enterprise│       │
│  └────────┘   └────────┘   └──────────┘       │
└────────────────────────────────────────────────┘
```

---

## 3. Core Package Architecture (`packages/opencode`)

This is the core of the entire project, containing all business logic. It serves as both the API server and includes the TUI client.

### 3.1 Directory Structure

```
packages/opencode/src/
├── index.ts            # CLI entry (yargs)
├── cli/                # CLI commands & TUI
│   ├── cmd/            # Command implementations
│   │   ├── run.ts      # opencode run (non-interactive mode)
│   │   ├── serve.ts    # opencode serve (headless server)
│   │   ├── web.ts      # opencode web (launch Web UI)
│   │   ├── tui/        # TUI interactive interface (SolidJS)
│   │   └── ...
│   ├── bootstrap.ts    # Startup bootstrap
│   └── ui.ts           # CLI output utilities
├── server/             # HTTP API server (Hono)
│   ├── server.ts       # Server core
│   └── routes/         # Route definitions
├── session/            # Session management (core business)
│   ├── index.ts        # Session CRUD
│   ├── prompt.ts       # Prompt handling (SessionPrompt)
│   ├── llm.ts          # LLM call wrapper
│   ├── processor.ts    # Stream response processor
│   ├── compaction.ts   # Context compaction
│   ├── message-v2.ts   # Message model
│   ├── system.ts       # System prompts
│   ├── instruction.ts  # Instruction loading
│   └── ...
├── agent/              # Agent definitions & management
│   ├── agent.ts        # Agent configuration
│   └── prompt/         # System prompts for each Agent
├── provider/           # LLM provider adapters
│   ├── provider.ts     # Multi-provider management
│   ├── models.ts       # models.dev model database
│   ├── transform.ts    # Provider-specific parameter transforms
│   └── sdk/            # Special SDKs (e.g., Copilot)
├── tool/               # Tool system
│   ├── tool.ts         # Tool abstract definition
│   ├── registry.ts     # Tool registry
│   ├── bash.ts         # Bash execution
│   ├── edit.ts         # File editing
│   ├── read.ts         # File reading
│   ├── write.ts        # File writing
│   ├── glob.ts         # File search
│   ├── grep.ts         # Content search
│   ├── task.ts         # Sub-tasks (sub-agents)
│   ├── webfetch.ts     # Web fetching
│   ├── websearch.ts    # Web search
│   └── ...
├── permission/         # Permission system
│   └── next.ts         # Ruleset matching engine
├── bus/                # Event bus
│   ├── index.ts        # Instance-level events
│   ├── bus-event.ts    # Event definitions
│   └── global.ts       # Global events
├── storage/            # Persistent storage (JSON files)
│   └── storage.ts      # Filesystem KV store
├── config/             # Configuration management
│   └── config.ts       # Multi-level config merging
├── project/            # Project management
│   ├── project.ts      # Project discovery (git root)
│   ├── instance.ts     # Instance context
│   └── state.ts        # Instance state management
├── mcp/                # MCP protocol integration
├── lsp/                # LSP protocol integration
├── plugin/             # Plugin system
├── skill/              # Skills (slash commands)
├── command/            # Command system
├── snapshot/           # Snapshots (file change tracking)
├── shell/              # Shell execution
├── worktree/           # Git Worktree management
├── auth/               # Auth management
├── ide/                # IDE integration
└── util/               # Utility functions
```

### 3.2 Core Module Relationship Diagram

```text
                    ┌──────────────────────┐
                    │     CLI Entry        │
                    │  index.ts + yargs    │
                    └──┬───────┬────────┬──┘
                       │       │        │
              ┌────────▼┐  ┌──▼─────┐ ┌▼────┐
              │RunCommand│  │ServeCmd│ │ TUI │
              └────┬─────┘  └──┬─────┘ └─────┘
                   │           │
           ┌───────▼──────┐    │
           │SDK (internal  │    │
           │ call)         │    │
           └───────┬──────┘    │
                   │           │
              ┌────▼───────────▼────┐
              │   Server (Hono)     │
              └──┬──────────────┬───┘
                 │ REST API     │ SSE /event
          ┌──────▼──────┐  ┌───▼──────┐
          │   Route      │  │ Event    │
          │   Layer      │  │ Bus      │
          └──┬──────────┘  └───▲──────┘
             │                 │
  ┌──────────┼──────────┐      │
  │SessionRoutes        │      │
  │ProjectRoutes        │      │
  │ConfigRoutes         │      │
  │ProviderRoutes       │      │
  │PermissionRoutes     │      │
  │McpRoutes            │      │
  │FileRoutes           │      │
  └──────────┬──────────┘      │
             │                 │
     ┌───────▼──────────┐      │
     │  SessionPrompt   │      │
     │  Prompt Handling │      │
     └┬──┬──┬──┬──┬─────┘      │
      │  │  │  │  │            │
      │  │  │  │  └──────────────────────┐
      │  │  │  │               │         │
      │  │  │  │  ┌────────────▼──┐  ┌───▼──────────┐
      │  │  │  │  │  Session      │  │  Agent        │
      │  │  │  │  │  Session Mgmt │  │  Agent Config │
      │  │  │  │  └──┬────────────┘  └───────────────┘
      │  │  │  │     │
      │  │  │  │  ┌──▼────────────┐
      │  │  │  │  │  Storage      │
      │  │  │  │  │  JSON File    │
      │  │  │  │  │  Store        │
      │  │  │  │  └───────────────┘
      │  │  │  │
      │  │  │  └──┐
      │  │  │     │
      │  │  │  ┌──▼──────────────┐   ┌────────────────┐
      │  │  │  │ Compaction      │   │ Instruction    │
      │  │  │  │ Context         │   │ Instruction    │
      │  │  │  │ Compaction      │   │ Loading        │
      │  │  │  └─────────────────┘   └────────────────┘
      │  │  │
      │  │  └──────────────┐
      │  │                 │
  ┌───▼──▼───┐    ┌────────▼─────────┐
  │   LLM    │    │ SessionProcessor │
  │  Model   │    │  Stream          │
  │  Calls   │    │  Processing      │
  └───┬──────┘    └────────┬─────────┘
      │                    │
  ┌───▼──────────┐   ┌────▼──────────┐
  │  Provider    │   │  Tool         │
  │ Multi-       │   │  Execution    │
  │ Provider     │   └──┬─────────┬──┘
  │ Adapter      │      │         │
  └───┬──────────┘ ┌────▼────┐ ┌──▼──────────┐
      │            │ToolReg. │ │PermissionNext│
  ┌───▼──────────┐ └──┬──┬──┬┘ │ Permission  │
  │Vercel AI SDK │    │  │  │  │ Check       │
  └──────────────┘    │  │  │  └──────────────┘
                      │  │  │
         ┌────────────▼┐ │ ┌▼────────────┐
         │Built-in     │ │ │ Plugin      │
         │Tools        │ │ │ Tools       │
         │bash,read,   │ │ └─────────────┘
         │edit...      │ │
         └─────────────┘ │
                   ┌─────▼──────┐
                   │ MCP Tools  │
                   └────────────┘
```

---

## 4. Core Subsystem Details

### 4.1 CLI Entry & Startup Flow

**Entry File**: `src/index.ts`

Uses `yargs` to define the CLI command system:

```text
                    ┌──── (default) TUI interactive
                    ├──── run    - Non-interactive execution
                    ├──── serve  - Headless server
                    ├──── web    - Launch Web UI
 ┌──────────┐       ├──── auth   - Auth management
 │ opencode ├───────┼──── agent  - Agent management
 └──────────┘       ├──── mcp    - MCP management
                    ├──── models - Model list
                    ├──── pr     - PR management
                    ├──── export - Export
                    └──── import - Import
```

**Startup Flow**:

1. `yargs` parses arguments, initializes logging
2. For `serve` / TUI: calls `bootstrap()` to initialize instance
3. `bootstrap()` -> `Instance.provide()` -> `Project.fromDirectory()` (determines project ID via `.git`)
4. Instantiate Server, register routes
5. TUI mode: start opentui rendering engine; Serve mode: `Bun.serve()` listens on port

### 4.2 Client/Server Architecture

OpenCode adopts a unique **in-process C/S architecture**:

```text
 User        TUI/CLI      SDK Client    Hono Server    Session     LLM Provider
  │             │              │              │            │             │
  │ Input msg   │              │              │            │             │
  ├────────────▶│              │              │            │             │
  │             │ sdk.session  │              │            │             │
  │             │  .prompt()   │              │            │             │
  │             ├─────────────▶│              │            │             │
  │             │              │ POST /session│            │             │
  │             │              │  /:id/prompt │            │             │
  │             │              ├─────────────▶│            │             │
  │             │              │              │ Session    │             │
  │             │              │              │ Prompt     │             │
  │             │              │              │ .chat()    │             │
  │             │              │              ├───────────▶│             │
  │             │              │              │            │ streamText()│
  │             │              │              │            ├────────────▶│
  │             │              │              │            │             │
  │             │              │              │            │◀─ ─ ─ ─ ─ ─┤
  │             │              │              │            │ Stream resp │
  │             │              │              │◀─ ─ ─ ─ ─ ┤ (tokens)    │
  │             │              │              │ Bus.publish│             │
  │             │              │◀─ ─ ─ ─ ─ ─ ┤ (events)   │             │
  │             │              │ SSE /event   │            │             │
  │             │◀─ ─ ─ ─ ─ ─ ┤              │            │             │
  │             │ Real-time    │              │            │             │
  │             │ updates      │              │            │             │
  │◀─ ─ ─ ─ ─ ─┤              │              │            │             │
  │  Display    │              │              │            │             │
  │  response   │              │              │            │             │
  │             │              │              │            │             │
```

Key characteristics:
- **TUI mode**: Server runs in an in-process Worker thread; SDK communicates via direct function calls (`Server.App().fetch()`), no network needed
- **Serve mode**: Server exposes an HTTP port via `Bun.serve()`; external clients connect through the SDK
- **Web/Desktop mode**: Server exposes a port; Web App / Desktop App connect via the SDK
- **Event stream**: All state changes are pushed through the `SSE /event` endpoint; clients subscribe in real-time

### 4.3 Session (Session System)

Sessions are the core business entity of the entire system.

```text
                  Session.create()
        [*] ──────────────────────▶ ┌─────────┐
                                    │ Created │
                                    └────┬────┘
                              Init done  │
                                    ┌────▼────┐   Session.remove()
                          ┌────────▶│  Idle   ├──────────────────▶ [*]
                          │         └────┬────┘
                          │  LLM        │ Received user message
                          │  done       │
                          │  replying   │
                          │         ┌────▼────┐
                          ├─────────┤  Busy   │◀──────────────┐
                          │         └──┬───┬──┘               │
                          │            │   │                   │
                          │  LLM req   │   │ Context overflow  │ Compaction done
                          │  Tool call │   │                   │
                          │    ┌───────▼┐  │    ┌─────────────┴──┐
                          │    │ToolExec│◀─┼────┤  Compaction    │
                          │    └───┬──▲─┘  │    │  Context       │
                          │        │  │    │    │  Compaction     │
                          │  Perm  │  │ Allow   └────────────────┘
                          │  check │  │ exec
                          │   ┌────▼──┴──┐
                          │   │PermCheck │
                          │   └────┬─────┘
                          │        │ Needs confirmation
                          │   ┌────▼─────┐
                          │   │ AskUser  │
                          │   └──┬───┬───┘
                          │      │   │
                  User    │      │   │ User approves
                  rejects │      │   │
                          └──────┘   └──────▶ ToolExec
```

**Core Components**:

| Component | File | Responsibility |
|---|---|---|
| `Session` | `session/index.ts` | Session CRUD, message management, sharing, Fork |
| `SessionPrompt` | `session/prompt.ts` | Receives user input, orchestrates LLM calls, handles tool loops |
| `LLM` | `session/llm.ts` | Wraps Vercel AI SDK's `streamText()`, assembles system prompts and parameters |
| `SessionProcessor` | `session/processor.ts` | Processes LLM streaming output: text, reasoning, tool calls, errors |
| `SessionCompaction` | `session/compaction.ts` | Compaction strategy when context window overflows (pruning + summarization) |
| `MessageV2` | `session/message-v2.ts` | Message and message part Zod type definitions |
| `SystemPrompt` | `session/system.ts` | Selects different system prompt templates based on model |
| `InstructionPrompt` | `session/instruction.ts` | Loads AGENTS.md, opencode.md, and other instruction files |

**Message Model** (MessageV2):
- `User`: User messages (text + file attachments)
- `Assistant`: AI replies (includes token usage, model/agent info)
- Message Parts: `TextPart`, `ReasoningPart`, `ToolPart`, `FilePart`, `StepStartPart`, `StepFinishPart`

**Context Compaction Strategy**:
1. **Pruning**: Retains tool output from the most recent 40K tokens; earlier tool call results are trimmed
2. **Compaction**: When total tokens exceed the model's context limit, uses a smaller model to generate a conversation summary

### 4.4 Agent (Agent System)

Agents define the behavior modes and permission rules for LLMs.

```text
┌──────────────────────────────────────────────────────────────┐
│                        Built-in Agents                       │
│                                                              │
│  ┌─────────────────┐  ┌─────────────────┐                   │
│  │ build            │  │ plan             │   Primary        │
│  │ Default Agent    │  │ Read-only mode   │                   │
│  │ Full dev perms   │  │ No editing       │                   │
│  └────────┬────────┘  └────────┬────────┘                   │
│           │                    │                             │
│  ┌────────┴────────┐  ┌───────┴─────────┐                   │
│  │ general          │  │ explore          │   Subagent       │
│  │ General          │  │ Explore          │                   │
│  │ sub-agent        │  │ sub-agent        │                   │
│  │ Multi-step tasks │  │ Code search      │                   │
│  └────────┬────────┘  └────────┬────────┘                   │
│           │                    │                             │
│  ┌────────┴────────┐  ┌───────┴─────────┐  ┌──────────────┐ │
│  │ compaction       │  │ title            │  │ summary      │ │
│  │ Compaction Agent │  │ Title generation │  │ Summary      │ │
│  │ (hidden)         │  │ (hidden)         │  │ generation   │ │
│  │                  │  │                  │  │ (hidden)     │ │
│  └─────────────────┘  └─────────────────┘  └──────────────┘ │
└──────────────────────────┬───────────────────────────────────┘
                           │
                           ▼
            ┌──────────────────────────────┐
            │         Agent Properties     │
            │  name: Name                  │
            │  mode: primary | subagent    │
            │  permission: Permission rules│
            │  prompt: System prompt       │
            │  model: Can specify model    │
            │  temperature / topP          │
            └──────────────────────────────┘
```

- **Primary Agent** (`build`, `plan`): Main interactive Agents; users can switch between them with the Tab key
- **Subagent** (`general`, `explore`): Sub-agents invoked by primary Agents through the `task` tool
- **Hidden Agent** (`compaction`, `title`, `summary`): Internal auxiliary Agents
- Agents can be customized or added via the `opencode.json` configuration file

### 4.5 Provider (LLM Providers)

The provider system is responsible for adapting to different LLM APIs.

```text
  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  ┌──────────────────┐
  │ models.dev   │  │opencode.json │  │   Auth       │  │  Env             │
  │ Model        │  │provider      │  │API Key/OAuth │  │ANTHROPIC_API_KEY │
  │ Database     │  │config        │  │              │  │                  │
  └──────┬───────┘  └──────┬───────┘  └──────┬───────┘  └────────┬─────────┘
         │  Model discovery│ Config         │ Auth              │ Env vars
         └────────┬────────┴────────┬────────┘                   │
                  │                 │                             │
             ┌────▼─────────────────▼─────────────────────────────▼──┐
             │                  Provider Manager                     │
             └──────────────────────┬────────────────────────────────┘
                                    │
                          ┌─────────▼──────────┐
                          │  Vercel AI SDK v5   │
                          └─┬──┬──┬──┬──┬──┬──┬┘
                            │  │  │  │  │  │  │
         ┌──────────────────┘  │  │  │  │  │  └──────────────────┐
         │         ┌───────────┘  │  │  │  └──────────┐          │
         │         │      ┌───────┘  │  └─────┐       │          │
         ▼         ▼      ▼          ▼        ▼       ▼          ▼
  ┌──────────┐┌────────┐┌──────┐┌────────┐┌──────┐┌────────┐┌─────────────┐
  │@ai-sdk/  ││@ai-sdk/││@ai-  ││@ai-sdk/││@ai-  ││Open   ││GitHub       │
  │anthropic ││openai  ││sdk/  ││amazon- ││sdk/  ││Router  ││Copilot      │
  │          ││        ││google││bedrock ││azure ││        ││             │
  └──────────┘└────────┘└──────┘└────────┘└──────┘└────────┘└─────────────┘
  ┌──────────────────┐  ┌──────────────────────────────────────────────────┐
  │@ai-sdk/openai-   │  │ xAI, Mistral, Groq, DeepInfra, Cerebras,       │
  │compatible        │  │ Cohere, Perplexity, TogetherAI, GitLab...      │
  │(generic)         │  │                                                 │
  └──────────────────┘  └──────────────────────────────────────────────────┘
```

**Provider Loading Priority**:
1. Environment variables (e.g., `ANTHROPIC_API_KEY`)
2. Credentials stored via `opencode auth`
3. Plugin authentication (e.g., GitHub Copilot)
4. Custom loaders (`CUSTOM_LOADERS`)
5. Configuration file (`opencode.json`'s `provider` field)

**Model Selection**: Uses `models.dev` as the model information database, providing metadata on cost, capabilities, context limits, and more.

### 4.6 Tool (Tool System)

```text
                ┌──────────────────────────┐
                │     ToolRegistry         │
                │     Tool Registry        │
                │     Center              │
                └──┬─────┬─────┬───────┬───┘
                   │     │     │       │
        ┌──────────▼┐ ┌──▼───┐│  ┌────▼─────┐
        │ Custom     │ │Plugin││  │ MCP Tools │
        │ Tools      │ │Tools ││  └──────────┘
        │.opencode/  │ └──────┘│
        │ tools/     │         │
        └───────────┘         │
                   ┌──────────▼─────────────────────────────────┐
                   │                Built-in Tools               │
                   │                                             │
                   │  bash ─────── Shell command execution       │
                   │  read ─────── File reading                  │
                   │  edit ─────── File editing (search/replace) │
                   │  write ────── File writing                  │
                   │  glob ─────── File pattern search           │
                   │  grep ─────── Content search (ripgrep)      │
                   │  task ─────── Sub-agent tasks               │
                   │  webfetch ─── Web page fetching             │
                   │  websearch ── Web search                    │
                   │  codesearch ─ Code search                   │
                   │  todowrite ── TODO management               │
                   │  skill ────── Skill invocation              │
                   │  question ─── Ask user a question           │
                   │  apply_patch ─ Apply patch (GPT-5)          │
                   │  plan_enter ── Enter plan mode              │
                   │  plan_exit ─── Exit plan mode               │
                   │  lsp ──────── LSP diagnostics (experimental)│
                   │                                             │
                   └─────────────────────────────────────────────┘
```

**Tool Definition** (`Tool.define()`):
- `id`: Tool identifier
- `init()`: Initialization function returning description, parameters (Zod schema), and execute function
- Automatic output truncation (`Truncate.output()`)
- Automatic parameter validation (Zod parse)

**Conditional Tool Loading**:
- `apply_patch` vs `edit`/`write`: GPT-5 series uses apply_patch; others use edit/write
- `websearch`/`codesearch`: Only available with the opencode provider or when the flag is enabled
- `question`: Only available for app/cli/desktop clients
- `lsp`: Experimental feature, requires flag to enable

### 4.7 Permission (Permission System)

```text
  ┌──────────────┐
  │ Tool exec    │
  │ request      │
  └──────┬───────┘
         │
  ┌──────▼───────────────┐
  │PermissionNext.check()│
  └──────┬───────────────┘
         │
  ┌──────▼───────────────┐
  │ Rule matching        │
  │(permission+glob pat) │
  └──┬──────┬─────────┬──┘
     │      │         │
     │allow │deny     │ask
     │      │         │
     │  ┌───▼────┐  ┌─▼──────────────┐
     │  │Reject  │  │ Prompt user    │
     │  │exec    │  │ for confirm    │
     │  └────▲───┘  └─┬──────┬───────┘
     │       │         │      │
     │       │ Reject  │Allow │Always allow
     │       │         │      │
     │       └─────────┤   ┌──▼────────┐
     │                 │   │ Remember  │
     │                 │   │ rule      │
     │                 │   └──┬────────┘
     │                 │      │
  ┌──▼─────────────────▼──────▼──┐
  │          Execute directly    │
  └──────────────────────────────┘

  ┌──────────────────────────────┐
  │     Rule Sources (by prio)   │
  │  1. Default rules            │
  │  2. Agent rules              │
  │  3. User config              │
  │     (opencode.json)          │
  │  4. Session-level rules      │
  └──────────────────────────────┘
```

**Permission Rules** (`PermissionNext.Rule`):
```typescript
{
  permission: string  // Tool ID, e.g., "bash", "edit", "read"
  pattern: string     // Glob pattern, e.g., "*.env", "src/**"
  action: "allow" | "deny" | "ask"
}
```

Rule merging strategy: **Later-defined rules take precedence** (implemented through array concatenation `merge()`); each Agent has its own permission ruleset.

### 4.8 Event Bus

```text
┌───────────────────────────────────────────────────┐
│                   Event Publishers                  │
│                                                   │
│  ┌─────────┐ ┌──────────┐ ┌──────────┐           │
│  │ Session  │ │ MessageV2│ │Permission│           │
│  └────┬────┘ └────┬─────┘ └────┬─────┘           │
│       │           │            │                  │
│  session.created  │  message.  │ permission.      │
│  session.updated  │  updated   │ asked            │
│  session.deleted  │  message.  │ permission.      │
│  session.error    │  part.     │ replied          │
│       │           │  updated   │                  │
│  ┌────┘    ┌──────┘  message.  │                  │
│  │         │         removed   │                  │
│  │  ┌──────┘    ┌──────┘       │                  │
│  │  │           │              │                  │
│  │  │  ┌────────┐ ┌────────┐  │                  │
│  │  │  │ Config │ │Project │  │                  │
│  │  │  └───┬────┘ └───┬────┘  │                  │
│  │  │config│  project. │       │                  │
│  │  │.upd. │  updated  │       │                  │
└──┼──┼──┼───┼──────┼────┼───────┘
   │  │  │   │      │    │
   ▼  ▼  ▼   ▼      ▼    ▼
┌──────────────────────────────┐      ┌────────────┐
│          Bus                 │      │            │
│     Instance-level event     ├─────▶│   Client   │
│     bus                      │      │            │
└──────────▲───────────────────┘      └────────────┘
           │                      SSE /event
┌──────────┴───────────┐
│      GlobalBus       │
│    Cross-instance    │
│    events            │
└──────────────────────┘
```

- **Bus** (instance-level): Pub/sub pattern based on `Map<eventType, callback[]>`
- **GlobalBus** (global): Uses Node.js EventEmitter for cross-instance communication
- **SSE Endpoint** (`/event`): Server subscribes to all Bus events and pushes them to clients via SSE

### 4.9 Storage (Storage Layer)

```text
  ┌───────────────────────┐        ┌────────────┐
  │      Storage          │        │            │
  │  JSON File KV Store   ├───────▶│ Filesystem │
  └───┬───────────────────┘        └────────────┘
      │
      │  Storage structure
      │
      ├──▶ session/{projectID}/{sessionID}.json
      ├──▶ message/{sessionID}/{messageID}.json
      ├──▶ part/{messageID}/{partID}.json
      ├──▶ project/{projectID}.json
      ├──▶ auth.json
      └──▶ share/{sessionID}.json
```

- **Pure JSON file storage**, no database dependency
- Path format: `~/.local/share/opencode/storage/{key1}/{key2}/.../{keyN}.json`
- Supports read/write locks (`Lock.read()`, `Lock.write()`)
- Built-in migration system (`MIGRATIONS[]`)
- Operations: `read<T>()`, `write<T>()`, `update<T>()`, `remove()`, `list()`

### 4.10 Config (Configuration System)

```text
  Config Sources (low ──▶ high priority)

  1. .well-known/opencode (org defaults)            ──┐
  2. ~/.config/opencode/opencode.json (user)         ──┤
  3. OPENCODE_CONFIG env var (custom path)            ──┤
  4. ./opencode.json (project-level)                 ──┼──▶ mergeDeep() ──▶ Final Config
  5. .opencode/ directory (agents, commands, ...)    ──┤
  6. OPENCODE_CONFIG_CONTENT (inline config)          ──┤
  7. /etc/opencode (enterprise managed, highest prio) ──┘
```

Supported configuration items include: model selection, provider configuration, Agent definitions, permission rules, plugin lists, LSP servers, Formatter, MCP servers, themes, and more.

### 4.11 Project & Instance (Project and Instance Management)

```text
  ┌──────────┐  Find .git    ┌─────────────────────────────┐
  │ Working  ├───────────────▶│ Project                     │
  │ Dir      │                │ Project ID (git root commit)│
  └──────────┘                └──────────────┬──────────────┘
                                           │
                                   ┌───────▼────────┐
                                   │   Instance     │
                                   │   Runtime      │
                                   │   Instance     │
                                   └───┬────────┬───┘
                                       │        │
                          Context      │        │
                          injection    │        │
                     ┌─────────────────┘        │
                     │                          │
          ┌──────────▼──────────┐    ┌──────────▼──────────────┐
          │ AsyncLocalStorage   │    │ Instance.state()        │
          │ Context.create()    │    │ Instance-level state    │
          │                     │    │ factory                 │
          └─────────────────────┘    └──┬──┬──┬──┬──┬──────────┘
                                        │  │  │  │  │
                              ┌─────────┘  │  │  │  └─────────┐
                              │      ┌─────┘  │  └─────┐      │
                              ▼      ▼        ▼        ▼      ▼
                        ┌───────┐┌──────┐┌────────┐┌──────┐┌──────┐
                        │Session││ Bus  ││Provider││Config││ Tool │
                        │ State ││ Subs ││  Cache ││ Cache││ Reg  │
                        └───────┘└──────┘└────────┘└──────┘└──────┘
```

- **Project**: Uniquely identifies a project via the git root commit hash
- **Instance**: Uses `AsyncLocalStorage` for request-level context injection
- **Instance.state()**: Factory function that creates lazily-initialized state bound to the instance lifecycle; automatically cleaned up when the instance is destroyed

### 4.12 MCP (Model Context Protocol)

Integrates the MCP SDK (`@modelcontextprotocol/sdk`), supporting:
- Configuring MCP servers via `opencode.json`
- Both stdio and SSE transport modes
- MCP tools automatically registered into the ToolRegistry
- OAuth authentication support

### 4.13 LSP (Language Server Protocol)

Built-in LSP client that can automatically start language servers and retrieve:
- Code diagnostics (errors/warnings)
- Code completion
- Symbol definitions/references

LSP servers are configured via the `lsp` field in `opencode.json`.

### 4.14 Plugin (Plugin System)

```text
                  ┌──────────────────┐
                  │   Plugin System  │
                  └──┬──┬──┬──┬──┬───┘
                     │  │  │  │  │
          ┌──────────┘  │  │  │  └──────────────┐
          │             │  │  │                  │
          ▼             │  │  │                  ▼
  ┌───────────────┐     │  │  │        ┌────────────────┐
  │ npm Package   │     │  │  │        │ Local Plugins  │
  │ Plugins       │     │  │  │        │.opencode/      │
  │ opencode.json │     │  │  │        │ plugins/       │
  │ plugins       │     │  │  │        └────────────────┘
  └───────────────┘     │  │  │
                        │  │  │
       Provides         │  │  │ Hooks
  ┌─────────────────────┘  │  └─────────────────────┐
  │              Provides  │              Hooks      │
  ▼                        ▼                        ▼
┌──────────┐  ┌────────────────┐  ┌──────────────────────┐
│ Custom   │  │ Auth Loaders   │  │ System prompt        │
│ Tools    │  │                │  │ transforms           │
└──────────┘  └────────────────┘  │ Chat param           │
                                  │ modifications        │
                                  └──────────────────────┘
```

---

## 5. Frontend Architecture

### 5.1 TUI (Terminal UI)

- Located in `packages/opencode/src/cli/cmd/tui/`
- Uses **opentui** (a terminal UI framework by the SST team) + **SolidJS**
- Includes: routing system, component library, theme system, context management
- Starts Server in a Worker thread via `Bun.serve()`; the TUI process makes direct function calls

### 5.2 Web App (`packages/app`)

- **SolidJS** single-page application
- Uses `@solidjs/start` (SSR framework)
- Communicates with the Server via `@opencode-ai/sdk`
- Shares components from `packages/ui`
- Tailwind CSS styling

### 5.3 Desktop App (`packages/desktop`)

- **Tauri v2** (Rust) wrapping the Web App
- Frontend reuses `packages/app` code
- Supports macOS (Intel/ARM), Windows, Linux

### 5.4 Frontend Communication Flow

```text
 UI (TUI/Web/        @opencode-ai/       SSE /event        REST API
  Desktop)               sdk
     │                    │                   │                 │
     │createOpencodeClient│                   │                 │
     ├───────────────────▶│                   │                 │
     │                    │ GET /event        │                 │
     │                    │  (establish conn) │                 │
     │                    ├──────────────────▶│                 │
     │                    │◀─ ─ ─ ─ ─ ─ ─ ─ ─┤                 │
     │                    │ server.connected  │                 │
     │                    │                   │                 │
     │session.prompt({})  │                   │                 │
     ├───────────────────▶│                   │                 │
     │                    │ POST /session/:id/prompt            │
     │                    ├────────────────────────────────────▶│
     │                    │◀─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─┤
     │                    │ 202 Accepted      │                 │
     │                    │                   │                 │
     │                    │   ┌───── Stream response loop ─┐    │
     │                    │   │                       │    │    │
     │                    │◀──┼─ message.part.updated  │    │    │
     │◀─ ─ ─ ─ ─ ─ ─ ─ ─ ┤   │   (text delta)        │    │    │
     │   Real-time render │   │                       │    │    │
     │                    │◀──┼─ message.part.updated  │    │    │
     │◀─ ─ ─ ─ ─ ─ ─ ─ ─ ┤   │   (tool call)         │    │    │
     │   Show tool exec   │   │                       │    │    │
     │                    │   └───────────────────────┘    │    │
     │                    │                   │                 │
     │                    │◀─ ─ ─ ─ ─ ─ ─ ─ ─┤                 │
     │                    │ session.status    │                 │
     │◀─ ─ ─ ─ ─ ─ ─ ─ ─ ┤ (idle)           │                 │
     │   Done             │                   │                 │
     │                    │                   │                 │
```

---

## 6. Data Flow & Core Processes

### 6.1 Complete Flow of User Sending a Message

```text
  ┌──────────────────┐
  │  User input msg  │
  └────────┬─────────┘
           ▼
  ┌──────────────────────────────┐
  │ SDK call                     │
  │ POST /session/:id/prompt     │
  └────────┬─────────────────────┘
           ▼
  ┌──────────────────┐
  │SessionPrompt     │
  │  .chat()         │
  └────────┬─────────┘
           ▼
  ┌──────────────────┐
  │Create User       │
  │Message           │
  └────────┬─────────┘
           ▼
  ┌──────────────────────────┐
  │Load system prompts       │
  │(SystemPrompt+Instruction)│
  └────────┬─────────────────┘
           ▼
  ┌──────────────────────────┐
  │Build tool set            │
  │(ToolRegistry.tools())    │
  └────────┬─────────────────┘
           ▼
  ┌──────────────────────────┐
  │Create SessionProcessor   │
  └────────┬─────────────────┘
           ▼
  ┌──────────────────────────┐◀───────────────────────────┐
  │ LLM.stream()             │                            │
  │(Vercel AI SDK streamText)│                            │
  └────────┬─────────────────┘                            │
           ▼                                              │
    ┌──────────────┐                                      │
    │LLM output    │                                      │
    │type?         │                                      │
    └──┬─────┬───┬─┘                                      │
       │     │   │                                        │
  text-│     │   │tool-call                               │
  delta│     │   │                                        │
       │     │   ▼                                        │
       │     │ ┌──────────────┐                           │
       │     │ │  Permission  │                           │
       │     │ │  check       │                           │
       │     │ └──┬─────┬───┬─┘                           │
       │     │    │     │   │                              │
       │     │ allow  ask  deny                           │
       │     │    │     │   │                              │
       │     │    │     ▼   │                              │
       │     │    │  ┌──────────────────┐                  │
       │     │    │  │Publish permission│                  │
       │     │    │  │.asked, wait for  │                  │
       │     │    │  │reply             │                  │
       │     │    │  └──┬──────────┬───┘                  │
       │     │    │  approve    reject                    │
       │     │    │     │         │                        │
       │     │    ▼     ▼         ▼                        │
       │     │  ┌─────────┐  ┌──────────┐                 │
       │     │  │ Execute  │  │Return    │                 │
       │     │  │ tool     │  │reject    │                 │
       │     │  └────┬────┘  │message   │                 │
       │     │       │       └──────────┘                 │
       │     │       ▼                                    │
       │     │  ┌──────────────┐                          │
       │     │  │ Save tool    │                          │
       │     │  │ result       │                          │
       │     │  └────┬─────────┘                          │
       │     │       ▼                                    │
       │     │  ┌──────────────────┐                      │
       │     │  │More tool calls?  │                      │
       │     │  └──┬───────────┬──┘                      │
       │     │     │ Yes       │ No                       │
       │     │     │           ▼                          │
       │     │     │     ┌─────────────┐                  │
       │     │     │     │ Context     │                  │
       │     │     │     │ overflow?   │                  │
       │     │     │     └──┬───────┬──┘                  │
       │     │     │        │ Yes   │ No                   │
       │     │     │        ▼       │                      │
       │     │     │  ┌───────────┐ │                      │
       │     │     │  │Compaction │ │                      │
       │     │     │  │Context    │ │                      │
       │     │     │  │compaction │ │                      │
       │     │     │  └─────┬─────┘ │                      │
       │     │     │        │       │                      │
       │     │     └────────┼───────┼──────────────────────┘
       │     │              │       │
       │     │ reasoning-   │       │
       │     │ delta        │       │
       │     │              │       │
       ▼     ▼              │       ▼
  ┌────────────────────┐    │  ┌──────────┐
  │Accumulate text/    │    │  │  Done     │
  │reasoning           │    │  └────┬─────┘
  │Publish Part events │    │       ▼
  └─────────┬──────────┘    │  ┌──────────────────────────┐
            │               │  │ Generate title (if new   │
            └───────────────┼─▶│ session)                 │
                            │  └────────┬─────────────────┘
                            │          ▼
                            │  ┌──────────────────────────┐
                            │  │ Generate summary (diff)  │
                            │  └────────┬─────────────────┘
                            │          ▼
                            │  ┌──────────────────────────┐
                            │  │Publish session.status    │
                            │  │= idle                    │
                            │  └──────────────────────────┘
                            │
```

### 6.2 Sub-Agent (Task) Execution Flow

```text
  Main Agent       TaskTool        Sub Session          LLM
     │                │                │                │
     │ task({         │                │                │
     │  subagent_type,│                │                │
     │  prompt })     │                │                │
     ├───────────────▶│                │                │
     │                │ Session.create │                │
     │                │ ({ parentID }) │                │
     │                ├───────────────▶│                │
     │                │                │ SessionPrompt  │
     │                │                │  .chat()       │
     │                │                ├───────────────▶│
     │                │                │◀─ ─ ─ ─ ─ ─ ─ ┤
     │                │                │   Stream resp  │
     │                │                │                │
     │                │                ├──┐             │
     │                │                │  │ Tool call   │
     │                │                │  │ loop        │
     │                │                │◀─┘             │
     │                │                │                │
     │                │◀─ ─ ─ ─ ─ ─ ─ ┤                │
     │                │  Final text    │                │
     │                │  result        │                │
     │◀─ ─ ─ ─ ─ ─ ─ ┤                │                │
     │  Return tool   │                │                │
     │  output        │                │                │
     │                │                │                │
```

---

## 7. Cloud Service Architecture (Optional)

```text
┌──────────────────────────────────────────────────────┐
│                  SST on Cloudflare                    │
│                                                      │
│  ┌──────────────────┐    ┌────────────────────────┐  │
│  │ app.opencode.ai  │    │ console.opencode.ai    │  │
│  │  (Web App CDN)   │    │   (Management Console) │  │
│  └──────────────────┘    └────┬───────────┬───────┘  │
│                               │           │          │
│                               ▼           ▼          │
│  ┌────────────────────────┐  ┌────────────────────┐  │
│  │ identity.opencode.ai   │  │ Cloudflare Workers │  │
│  │   (OpenAuth)           │  │   (API Functions)  │  │
│  └────────────────────────┘  └──┬──────┬──────┬───┘  │
│                                 │      │      │      │
└─────────────────────────────────┼──────┼──────┼──────┘
                                  │      │      │
                    ┌─────────────┘      │      └────────────┐
                    │                    │                    │
                    ▼                    ▼                    ▼
         ┌──────────────────┐ ┌──────────────────┐ ┌─────────────────┐
         │  PlanetScale     │ │   Stripe         │ │   AWS S3        │
         │   (Database)     │ │    (Payments)    │ │    (Storage)    │
         └──────────────────┘ └──────────────────┘ └─────────────────┘

                          External Services
```

---

## 8. Design Patterns & Architecture Characteristics

### 8.1 TypeScript Namespace Pattern

The entire project extensively uses TypeScript `namespace` instead of `class` to organize code:

```typescript
export namespace Session {
  export const Info = z.object({...})  // Zod schema as type
  export type Info = z.output<typeof Info>

  export const Event = {
    Created: BusEvent.define("session.created", ...),
  }

  export async function create(...) { ... }
  export async function get(...) { ... }
}
```

Advantages: Avoids class instantiation overhead, functional organization, unified type definition and runtime validation through Zod schemas.

### 8.2 `fn()` Function Wrapper

```typescript
export const create = fn(
  z.object({ title: z.string().optional() }),
  async (input) => { ... }
)
```

All externally exposed functions are wrapped with `fn()`, providing automatic Zod parameter validation.

### 8.3 `Instance.state()` State Factory

```typescript
const state = Instance.state(async () => {
  // Lazy initialization, bound to instance lifecycle
  return { providers, models }
})
```

Each module creates instance-level cached state via `Instance.state()`, which is automatically cleaned up when the instance is destroyed.

### 8.4 Event-Driven Decoupling

All state changes are published via `Bus.publish()` events; clients subscribe via SSE, achieving complete frontend-backend decoupling.

### 8.5 Zod Throughout the Stack

- **Type definitions**: `z.object()` serves as both TypeScript types and runtime schemas
- **API validation**: Hono routes use `validator("json", schema)` for automatic request validation
- **OpenAPI generation**: Automatic API documentation generation via `hono-openapi`
- **SDK generation**: Automatic client SDK generation based on the OpenAPI spec

---

## 9. Key Dependencies

| Dependency | Purpose |
|---|---|
| `ai` (Vercel AI SDK v5) | Core LLM call abstraction layer |
| `hono` | HTTP server framework |
| `solid-js` + `@opentui/solid` | TUI rendering engine |
| `zod` v4 | Full-stack type validation |
| `yargs` | CLI argument parsing |
| `bun` | Runtime (replaces Node.js) |
| `@modelcontextprotocol/sdk` | MCP protocol integration |
| `@parcel/watcher` | File change monitoring |
| `web-tree-sitter` | Code parsing (AST) |
| `tauri` | Desktop application framework |
| `sst` | Cloud infrastructure (Cloudflare) |

---

## 10. Summary

OpenCode's architecture design revolves around the following core principles:

1. **Frontend-backend separation**: Unified TUI/Web/Desktop multi-client support through HTTP API + SSE event streams
2. **Provider agnostic**: Supports 20+ LLM providers through Vercel AI SDK + custom adapters
3. **Extensibility**: Plugin system + custom tools + custom Agents + MCP protocol
4. **Security**: Fine-grained permission system (permission per tool per glob pattern)
5. **Lightweight storage**: Pure JSON file storage, no database required
6. **Bun-native**: Fully leverages Bun's performance advantages and APIs (Bun.serve, Bun.file, Bun.Glob, $`` shell)
7. **Type safety**: Zod schemas throughout the stack, from API definitions to SDK generation
