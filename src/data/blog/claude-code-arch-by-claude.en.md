---
title: "Claude Code CLI Architecture Analysis"
pubDatetime: 2026-02-16T10:00:00Z
description: "Comprehensive architecture analysis of Claude Code v0.2.8 source code, covering core modules and key design patterns"
tags: ["claude-code", "architecture", "source-code-analysis"]
lang: en
translationKey: "claude-code-arch"
---

# Claude Code CLI Architecture Analysis

> Based on Claude Code v0.2.8 source code analysis
> Analysis date: 2026-02-16

## Table of Contents

- [1. Project Overview](#1-project-overview)
- [2. Top-Level Architecture](#2-top-level-architecture)
- [3. Entry Point & Startup Flow](#3-entry-point--startup-flow)
- [4. REPL Interaction Core](#4-repl-interaction-core)
- [5. Query Engine](#5-query-engine)
- [6. Tool System](#6-tool-system)
- [7. Command System](#7-command-system)
- [8. Permission System](#8-permission-system)
- [9. Service Layer](#9-service-layer)
- [10. MCP Integration](#10-mcp-integration)
- [11. UI Component System](#11-ui-component-system)
- [12. Configuration & State Management](#12-configuration--state-management)
- [13. Context Building](#13-context-building)
- [14. Cost Tracking](#14-cost-tracking)
- [15. Key Design Patterns](#15-key-design-patterns)
- [16. Technology Stack Summary](#16-technology-stack-summary)

---

## 1. Project Overview

Claude Code is Anthropic's official CLI AI programming assistant. Users interact with Claude through natural language in the terminal to complete software engineering tasks such as code editing, bug fixing, file operations, and git workflows.

### Project File Structure

```
claude-code/
├── cli.mjs                  # Bundled main executable
├── yoga.wasm                # Yoga layout engine (for terminal UI layout)
├── CLAUDE.md                # Project's own Claude instruction file
├── vendor/
│   ├── ripgrep/             # Built-in ripgrep binary (multi-platform)
│   └── sdk/                 # Anthropic TypeScript SDK v0.36.3
└── src/                     # Source directory (extracted from source map)
    ├── entrypoints/         # Entry points
    │   ├── cli.tsx          # CLI main entry
    │   └── mcp.ts           # MCP Server entry
    ├── screens/             # Top-level page components
    │   ├── REPL.tsx         # Core interactive interface
    │   ├── LogList.tsx      # Log browsing
    │   ├── Doctor.tsx       # Diagnostics page
    │   └── ResumeConversation.tsx
    ├── components/          # UI components
    │   ├── PromptInput.tsx  # Input box
    │   ├── Message.tsx      # Message rendering
    │   ├── permissions/     # Permission request components
    │   ├── messages/        # Various message rendering components
    │   └── binary-feedback/ # A/B feedback components
    ├── tools/               # Tool implementations
    │   ├── AgentTool/       # Sub-agent tool
    │   ├── BashTool/        # Shell command execution
    │   ├── FileEditTool/    # File editing
    │   ├── FileReadTool/    # File reading
    │   ├── FileWriteTool/   # File writing
    │   ├── GlobTool/        # File search
    │   ├── GrepTool/        # Content search
    │   ├── MCPTool/         # MCP external tools
    │   ├── ArchitectTool/   # Architect tool
    │   ├── ThinkTool/       # Think tool
    │   └── ...
    ├── commands/            # Slash command implementations
    ├── services/            # Service layer
    │   ├── claude.ts        # Anthropic API client
    │   ├── mcpClient.ts     # MCP client
    │   ├── oauth.ts         # OAuth authentication
    │   ├── sentry.ts        # Error tracking
    │   ├── statsig.ts       # Feature flags & event analytics
    │   └── vcr.ts           # API recording/playback
    ├── hooks/               # React Hooks
    ├── utils/               # Utility functions
    ├── constants/           # Constant definitions
    ├── query.ts             # Query engine core
    ├── tools.ts             # Tool registry
    ├── commands.ts          # Command registry
    ├── permissions.ts       # Permission checking core
    ├── context.ts           # Context building
    ├── messages.ts          # Message state global store
    ├── cost-tracker.ts      # Cost tracking
    └── history.ts           # Command history
```

---

## 2. Top-Level Architecture

```text
┌─────────────────────────────────────────────────────────────────────────────────┐
│                                  User Layer                                     │
│                            ┌──────────────┐                                     │
│                            │ Terminal User │                                     │
│                            └──────┬───┬────┘                                    │
└───────────────────────────────────┼───┼──────────────────────────────────────────┘
                                    │   │
                  ┌─────────────────┘   └─────────────────┐
                  ▼                                       ▼
┌─────────────────────────────────────────────────────────────────────────────────┐
│                                  Entry Layer                                    │
│         ┌─────────────────┐                  ┌────────────────────────┐         │
│         │    cli.tsx       │                  │       mcp.ts           │         │
│         │    CLI Entry     │                  │   MCP Server Entry     │         │
│         └────┬────┬───────┘                  └───────────┬────────────┘         │
└──────────────┼────┼──────────────────────────────────────┼──────────────────────┘
               │    │                                      │
         ┌─────┘    └──────┐                               │
         ▼                 ▼                               │
┌─────────────────────────────────────────────┐            │
│             Interaction Layer               │            │
│  ┌──────────────┐  ┌──────────────────────┐ │            │
│  │  REPL.tsx    │  │     ask.tsx          │ │            │
│  │Interactive   │  │  Non-interactive     │ │            │
│  │  Session     │  │   Invocation         │ │            │
│  └──┬───┬───────┘  └──────────┬───────────┘ │            │
│     │   │                     │             │            │
│     │   ▼                     │             │            │
│     │ ┌──────────────────┐    │             │            │
│     │ │PromptInput.tsx   │    │             │            │
│     │ │  Input Handling   │    │             │            │
│     │ └────────┬─────────┘    │             │            │
└─────┼──────────┼──────────────┼─────────────┘            │
      │          │              │                          │
      │          ▼              │                          │
┌─────┼────────────────────────────────────────────────────┼──────────────────────┐
│     │        Core Engine                                 │                      │
│     │  ┌──────────────┐  ┌──────────────┐                │                      │
│     │  │ messages.tsx  │  │permissions.ts│──────────┐     │                      │
│     │  │  Message      │  │  Permission  │          │     │                      │
│     │  │  Processing   │  │  System      │          │     │                      │
│     │  └──────────────┘  └──────────────┘          │     │                      │
│     │                                              │     │                      │
│     ▼                                              │     │                      │
│  ┌──────────────┐                                  │     │                      │
│  │  query.ts    │──────────────────────┐           │     │                      │
│  │  Query Engine│                      │           │     │                      │
│  └──┬───┬───────┘                      │           │     │                      │
└─────┼───┼──────────────────────────────┼───────────┼─────┼──────────────────────┘
      │   │                              │           │     │
      │   │                              ▼           │     ▼
      │   │  ┌───────────────────────────────────────┼─────────────────────────┐
      │   │  │               Tool Layer              │                         │
      │   │  │  ┌────────────────────┐               │                         │
      │   └──┼─▶│ tools.ts           │◀──────────────┼─────────────────────────┤
      │      │  │  Tool Registry     │               │                         │
      │      │  └──┬──┬──┬──┬──┬─────┘               │                         │
      │      │     │  │  │  │  │                     │                         │
      │      │     ▼  │  ▼  │  ▼                     │                         │
      │      │ ┌──────┐│┌──────┐│┌──────────┐        │                         │
      │      │ │Agent ││ │File* ││ │MCPTool   │        │                         │
      │      │ │Tool  ││ │Tool  ││ │External  │        │                         │
      │      │ └──┬───┘│└──────┘│└────┬─────┘        │                         │
      │      │    │    ▼        ▼     │              │                         │
      │      │    │ ┌──────┐┌──────┐  │              │                         │
      │      │    │ │Bash  ││Glob/ │  │              │                         │
      │      │    │ │Tool  ││Grep  │  │              │                         │
      │      │    │ └──┬───┘└──────┘  │              │                         │
      │      │  ┌─┼────┼──────────────┼──────────────┘                         │
      │      └──┼─┼────┼──────────────┼────────────────────────────────────────┘
      │         │ │    │              │
      │  ·······│·│····│··············│···(recursive call)
      │  :      │ │    │              │
      ▼  ▼      │ │    │              │
┌───────────────┼─┼────┼──────────────┼────────────────────────────────────────┐
│  Service Layer│ │    │              │                                        │
│  ┌────────────┴─┤    │              │                                        │
│  │ claude.ts    │    │              ▼                                        │
│  │ Anthropic API│    │    ┌────────────────┐  ┌──────────┐  ┌──────────┐    │
│  └──┬───┬───────┘    │    │ mcpClient.ts   │  │statsig.ts│  │sentry.ts │    │
│     │   │            │    │  MCP Client    │  │Analytics │  │Error     │    │
│     │   │            │    │               │  │& Flags   │  │Tracking  │    │
│     │   │            │    └────────────────┘  └──────────┘  └──────────┘    │
└─────┼───┼────────────┼─────────────────────────────────────────────────────┘
      │   │            │
      ▼   ▼            ▼
┌────────────────────────────────────────────────────────────────────────────┐
│                          Infrastructure                                    │
│  ┌──────────┐ ┌──────────────┐ ┌──────────────┐ ┌──────────────────────┐  │
│  │config.ts │ │ context.ts   │ │cost-tracker.ts│ │PersistentShell.ts   │  │
│  │Config    │ │ Context      │ │  Cost         │ │   Shell Process     │  │
│  │Management│ │ Building     │ │  Tracking     │ │                     │  │
│  └──────────┘ └──────────────┘ └──────────────┘ └──────────────────────┘  │
│  ┌──────────┐                                                             │
│  │history.ts│                                                             │
│  │Command   │                                                             │
│  │History   │                                                             │
│  └──────────┘                                                             │
└───────────────────────────────────────────────────────────────────────────┘
```

---

## 3. Entry Point & Startup Flow

### 3.1 CLI Entry (`src/entrypoints/cli.tsx`)

The CLI uses [Commander.js](https://github.com/tj/commander.js) to parse command-line arguments and supports the following subcommands:

| Command | Description |
|---------|-------------|
| `claude [prompt]` | Start interactive session (default) |
| `claude -p <prompt>` | Non-interactive mode, output result and exit |
| `claude config` | Configuration management (get/set/remove/list) |
| `claude mcp` | MCP server management (add/remove/list/serve) |
| `claude approved-tools` | Approved tools management |
| `claude resume` | Resume historical conversation |
| `claude doctor` | Check installation health |
| `claude log` | View conversation logs |
| `claude update` | Check and install updates |

# 3.2 Startup Flow

```text
  User            main()           setup()       showSetupScreens()    REPL Component
   │                │                 │                 │                  │
   │ claude [prompt] │                 │                 │                  │
   │───────────────▶│                 │                 │                  │
   │                │                 │                 │                  │
   │                │ enableConfigs() │                 │                  │
   │                │ Validate config │                 │                  │
   │                │────┐            │                 │                  │
   │                │    │            │                 │                  │
   │                │◀───┘            │                 │                  │
   │                │                 │                 │                  │
   │                │ Read stdin      │                 │                  │
   │                │ (if piped input)│                 │                  │
   │                │────┐            │                 │                  │
   │                │◀───┘            │                 │                  │
   │                │                 │                 │                  │
   │                │ parseArgs()     │                 │                  │
   │                │ Parse arguments │                 │                  │
   │                │────┐            │                 │                  │
   │                │◀───┘            │                 │                  │
   │                │                 │                 │                  │
   │                │    ┌─ First Use ──────────────────────────────┐    │
   │                │    │            │                 │             │    │
   │                │    │ showSetupScreens()           │             │    │
   │                │────┼────────────┼────────────────▶│             │    │
   │                │    │            │   Onboarding Guide            │    │
   │                │    │            │                 │────┐        │    │
   │                │    │            │                 │◀───┘        │    │
   │                │    │            │   ApproveApiKey (if needed)   │    │
   │                │    │            │                 │────┐        │    │
   │                │    │            │                 │◀───┘        │    │
   │                │    │            │   TrustDialog Confirmation    │    │
   │                │    │            │                 │────┐        │    │
   │                │    │            │                 │◀───┘        │    │
   │                │    └────────────────────────────────────────────┘    │
   │                │                 │                 │                  │
   │                │ setup(cwd)      │                 │                  │
   │                │────────────────▶│                 │                  │
   │                │                 │ setCwd()        │                  │
   │                │                 │────┐            │                  │
   │                │                 │◀───┘            │                  │
   │                │                 │ grantReadPermissionForOriginalDir()│
   │                │                 │────┐            │                  │
   │                │                 │◀───┘            │                  │
   │                │                 │ cleanupOldMessageFilesInBackground()
   │                │                 │────┐            │                  │
   │                │                 │◀───┘            │                  │
   │                │                 │ getExampleCommands() preload       │
   │                │                 │────┐            │                  │
   │                │                 │◀───┘            │                  │
   │                │                 │ getContext() preload context       │
   │                │                 │────┐            │                  │
   │                │                 │◀───┘            │                  │
   │                │                 │ initializeStatsig() init analytics │
   │                │                 │────┐            │                  │
   │                │◀────────────────│◀───┘            │                  │
   │                │                 │                 │                  │
   │                │ getTools()      │                 │                  │
   │                │ Load tools      │                 │                  │
   │                │────┐            │                 │                  │
   │                │◀───┘            │                 │                  │
   │                │ getClients()    │                 │                  │
   │                │ Connect MCP     │                 │                  │
   │                │ servers         │                 │                  │
   │                │────┐            │                 │                  │
   │                │◀───┘            │                 │                  │
   │                │                 │                 │                  │
   │                │    ┌─ --print mode ────────────────────────────┐    │
   │                │    │ ask() non-interactive execution           │    │
   │                │    │            │                 │             │    │
   │ Output result   │    │            │                 │             │    │
   │ and exit        │    │            │                 │             │    │
   │◀───────────────│    │            │                 │             │    │
   │                │    ├─ Interactive mode ────────────────────────┤    │
   │                │    │ render(<REPL />)             │             │    │
   │                │────┼────────────┼─────────────────┼────────────▶│    │
   │                │    │            │                 │             │    │
   │ Display         │    │            │                 │             │    │
   │ interactive UI  │    │            │                 │             │    │
   │◀───────────────┼────┼────────────┼─────────────────┼─────────────│    │
   │                │    └────────────────────────────────────────────┘    │
   │                │                 │                 │                  │
```

### 3.3 Key Security Checks

Security validation in `--dangerously-skip-permissions` mode:

```typescript
// 1. Root user is prohibited
if (process.getuid() === 0) process.exit(1)

// 2. Must be inside a Docker container
const isDocker = await env.getIsDocker()

// 3. Must have no internet access
const hasInternet = await env.hasInternetAccess()

if (!isDocker || hasInternet) process.exit(1)
```

---

## 4. REPL Interaction Core

### 4.1 REPL Component (`src/screens/REPL.tsx`)

The REPL is the core interactive interface of Claude Code, built using React + [Ink](https://github.com/vadimdemedes/ink) for terminal UI.

```text
┌──────────────────────────────────────────────────────────────┐
│                        REPL Component                         │
│                                                              │
│  ┌────────────────────────────────────────┐                  │
│  │ React State                            │                  │
│  │ messages, isLoading,                   │                  │
│  │ toolJSX, toolUseConfirm               │                  │
│  └────────┬──────────┬──────────┬─────────┘                  │
│           │          │          │                             │
│           ▼          ▼          ▼                             │
│  ┌────────────┐ ┌─────────┐ ┌──────────────────────────────┐ │
│  │Static Area │ │Dynamic  │ │       Control Area            │ │
│  │Completed   │ │Area     │ │                              │ │
│  │Messages    │ │In-prog  │ │ ┌──────────┐ ┌────────────┐  │ │
│  │            │ │Messages │ │ │ Spinner   │ │  toolJSX   │  │ │
│  │            │ │         │ │ │ Loading   │ │  Command   │  │ │
│  │            │ │         │ │ │ Indicator │ │  UI        │  │ │
│  │            │ │         │ │ └──────────┘ └────────────┘  │ │
│  │            │ │         │ │ ┌────────────────┐           │ │
│  │            │ │         │ │ │BinaryFeedback  │           │ │
│  │            │ │         │ │ │  A/B Selection  │           │ │
│  │            │ │         │ │ └────────────────┘           │ │
│  │            │ │         │ │ ┌────────────────┐           │ │
│  │            │ │         │ │ │PermissionRequest│          │ │
│  │            │ │         │ │ │  Permission     │          │ │
│  │            │ │         │ │ │  Confirmation   │          │ │
│  │            │ │         │ │ └────────────────┘           │ │
│  │            │ │         │ │ ┌──────────────────────┐     │ │
│  │            │ │         │ │ │CostThresholdDialog   │     │ │
│  │            │ │         │ │ │  Cost Alert           │     │ │
│  │            │ │         │ │ └──────────────────────┘     │ │
│  │            │ │         │ │ ┌────────────────┐           │ │
│  │            │ │         │ │ │PromptInput     │           │ │
│  │            │ │         │ │ │  User Input     │           │ │
│  │            │ │         │ │ └────────────────┘           │ │
│  └────────────┘ └─────────┘ └──────────────────────────────┘ │
└──────────────────────────────────────────────────────────────┘
```

### 4.2 Core State Management

```typescript
// Message list — the core data structure of the entire conversation
const [messages, setMessages] = useState<MessageType[]>([])

// Loading state
const [isLoading, setIsLoading] = useState(false)

// Abort controller — supports user request cancellation
const [abortController, setAbortController] = useState<AbortController | null>(null)

// Tool UI — some commands/tools require exclusive UI
const [toolJSX, setToolJSX] = useState<{ jsx: ReactNode; shouldHidePromptInput: boolean } | null>(null)

// Permission confirmation dialog
const [toolUseConfirm, setToolUseConfirm] = useState<ToolUseConfirm | null>(null)

// File read timestamps — used for detecting file changes
const readFileTimestamps = useRef<Record<string, number>>({})
```

### 4.3 Message Flow Process

```text
 User Input   PromptInput  processUserInput()  REPL.onQuery()  query()     Claude API   Tool.call()
   │            │              │                  │              │            │            │
   │ Input text │              │                  │              │            │            │
   │───────────▶│              │                  │              │            │            │
   │            │ onSubmit     │                  │              │            │            │
   │            │─────────────▶│                  │              │            │            │
   │            │              │                  │              │            │            │
   │            │              │ ┌─ Bash mode (! prefix) ───────────────────────────┐     │
   │            │              │ │ BashTool.call() │              │            │     │     │
   │            │              │─┼────────────────────────────────┼────────────┼────▶│     │
   │            │              │ │         Result  │              │            │     │     │
   │            │              │◀┼────────────────────────────────┼────────────┼─────│     │
   │            │              │ │                │              │            │     │     │
   │            │              │ │ [userMsg, assistantMsg]        │            │     │     │
   │            │              │─┼───────────────▶│              │            │     │     │
   │            │              │ ├─ Slash command (/ prefix) ────────────────────────┤     │
   │            │              │ │ getCommand()   │              │            │     │     │
   │            │              │─┼──┐             │              │            │     │     │
   │            │              │◀┼──┘             │              │            │     │     │
   │            │              │ │ Command result messages        │            │     │     │
   │            │              │─┼───────────────▶│              │            │     │     │
   │            │              │ ├─ Normal prompt ──────────────────────────────────┤     │
   │            │              │ │ [userMessage]  │              │            │     │     │
   │            │              │─┼───────────────▶│              │            │     │     │
   │            │              │ └────────────────────────────────────────────────────┘     │
   │            │              │                  │              │            │            │
   │            │              │                  │ setMessages   │            │            │
   │            │              │                  │ ([...old,     │            │            │
   │            │              │                  │  ...new])     │            │            │
   │            │              │                  │──┐           │            │            │
   │            │              │                  │◀─┘           │            │            │
   │            │              │                  │              │            │            │
   │            │              │                  │ query(messages, systemPrompt, ...)      │
   │            │              │                  │─────────────▶│            │            │
   │            │              │                  │              │            │            │
   │            │              │                  │   ┌── Agentic Loop ──────────────┐    │
   │            │              │                  │   │          │            │       │    │
   │            │              │                  │   │ querySonnet(messages, tools)  │    │
   │            │              │                  │   │          │───────────▶│       │    │
   │            │              │                  │   │          │ Assistant  │       │    │
   │            │              │                  │   │          │  Message   │       │    │
   │            │              │                  │   │          │◀───────────│       │    │
   │            │              │                  │   │          │            │       │    │
   │            │              │                  │   │ yield assistantMessage│       │    │
   │            │              │                  │◀──┼──────────│            │       │    │
   │            │              │                  │   │          │            │       │    │
   │            │              │                  │   │ ┌─ Contains tool_use ────┐   │    │
   │            │              │                  │   │ │ Check   │            │  │   │    │
   │            │              │                  │   │ │ perms   │──┐         │  │   │    │
   │            │              │                  │   │ │        │◀─┘         │  │   │    │
   │            │              │                  │   │ │ tool.call(input)    │  │   │    │
   │            │              │                  │   │ │        │────────────┼─▶│   │    │
   │            │              │                  │   │ │        │ result/    │  │   │    │
   │            │              │                  │   │ │        │  progress  │  │   │    │
   │            │              │                  │   │ │        │◀───────────┼──│   │    │
   │            │              │                  │   │ │ yield toolResultMsg │  │   │    │
   │            │              │                  │◀──┼─┼────────│            │  │   │    │
   │            │              │                  │   │ │ Recursive query     │  │   │    │
   │            │              │                  │   │ │        │──┐         │  │   │    │
   │            │              │                  │   │ │        │◀─┘         │  │   │    │
   │            │              │                  │   │ ├─ Plain text response ──┤  │   │    │
   │            │              │                  │   │ │ End    │            │  │   │    │
   │            │              │                  │◀──┼─┼────────│            │  │   │    │
   │            │              │                  │   │ └────────────────────────┘   │    │
   │            │              │                  │   └──────────────────────────────┘    │
   │            │              │                  │              │            │            │
   │            │              │                  │ setIsLoading  │            │            │
   │            │              │                  │  (false)     │            │            │
   │            │              │                  │──┐           │            │            │
   │            │              │                  │◀─┘           │            │            │
```

---

## 5. Query Engine

The query engine (`src/query.ts`) is the core driving force of Claude Code, implementing the **Agentic Loop**.

### 5.1 Core Function Signature

```typescript
export async function* query(
  messages: Message[],           // Message history
  systemPrompt: string[],       // System prompt
  context: Record<string, string>, // Environment context
  canUseTool: CanUseToolFn,     // Permission check function
  toolUseContext: ToolUseContext, // Tool execution context
  getBinaryFeedbackResponse?,   // A/B feedback callback
): AsyncGenerator<Message, void>
```

### 5.2 Agentic Loop Flow

```text
                  ┌──────────┐
                  │   Start   │
                  └────┬─────┘
                       ▼
         ┌───────────────────────────┐
         │ Build complete system     │
         │ prompt                    │
         │ formatSystemPromptWithContext│
         └─────────────┬─────────────┘
                       ▼
   ┌──▶┌───────────────────────────┐
   │   │ Call Claude API           │
   │   │ querySonnet               │
   │   └─────────────┬─────────────┘
   │                 ▼
   │          ┌─────────────┐        ┌────────────────────────┐
   │          │ User abort? │──Yes──▶│ yield INTERRUPT_MESSAGE │
   │          └──────┬──────┘        │        End              │
   │                 │ No            └────────────────────────┘
   │                 ▼
   │   ┌───────────────────────────┐
   │   │ yield assistantMessage    │
   │   └─────────────┬─────────────┘
   │                 ▼
   │          ┌─────────────┐
   │          │Has tool_use?│──No──▶ ┌──────┐
   │          └──────┬──────┘        │ End   │
   │                 │ Yes           └──────┘
   │                 ▼
   │          ┌──────────────┐
   │          │All read-only?│
   │          └───┬──────┬───┘
   │              │      │
   │           Yes▼      ▼ No
   │   ┌────────────┐ ┌────────────┐
   │   │Run tools   │ │Run tools   │
   │   │concurrently│ │serially    │
   │   │runTools     │ │runTools    │
   │   │Concurrently│ │Serially    │
   │   │Max conc: 10│ │            │
   │   └──────┬─────┘ └──────┬─────┘
   │          │              │
   │          └──────┬───────┘
   │                 ▼
   │   ┌───────────────────────────┐
   │   │ Collect tool results      │
   │   └─────────────┬─────────────┘
   │                 ▼
   │          ┌─────────────┐     ┌──────────────────────────────┐
   │          │ User abort? │─Yes▶│yield INTERRUPT_MESSAGE_FOR   │
   │          └──────┬──────┘     │    _TOOL_USE  End             │
   │                 │ No         └──────────────────────────────┘
   │                 ▼
   │   ┌───────────────────────────┐
   │   │ Sort results by original  │
   │   │ order                     │
   │   └─────────────┬─────────────┘
   │                 ▼
   │   ┌───────────────────────────┐
   │   │ Recursive call query      │
   │   │ messages + assistant      │
   │   │   + toolResults           │
   └───┤                           │
       └───────────────────────────┘
```

### 5.3 Single Tool Execution Flow (`runToolUse`)

```text
              ┌─────────────┐
              │ runToolUse   │
              └──────┬──────┘
                     ▼
              ┌─────────────┐     ┌───────────────────────┐
              │ Tool found? │─Not──▶│Return error:          │
              └──────┬──────┘found │No such tool available │
                     │ Found       └───────────────────────┘
                     ▼
              ┌─────────────┐     ┌───────────────────────┐
              │  Aborted?   │──Yes─▶│Return CANCEL_MESSAGE  │
              └──────┬──────┘     └───────────────────────┘
                     │ No
                     ▼
         ┌──────────────────────┐    ┌──────────────────────┐
         │Zod Schema validate   │─Fail─▶│Return InputValidation│
         │input                 │    │Error                 │
         └──────────┬───────────┘    └──────────────────────┘
                    │ Pass
                    ▼
         ┌──────────────────────┐
         │ Normalize input      │
         │ normalizeToolInput   │
         └──────────┬───────────┘
                    ▼
         ┌──────────────────────┐    ┌──────────────────────┐
         │ Tool custom          │─Fail─▶│Return validation     │
         │ validation           │    │error                 │
         │ tool.validateInput   │    └──────────────────────┘
         └──────────┬───────────┘
                    │ Pass
                    ▼
              ┌─────────────┐     ┌───────────────────────┐
              │ Check perms  │─Deny─▶│Return permission      │
              │ canUseTool   │     │denied message         │
              └──────┬──────┘     └───────────────────────┘
                     │ Allow
                     ▼
         ┌──────────────────────┐
         │ Execute tool.call    │──Error──┐
         └──────────┬───────────┘        │
                    │                    ▼
                    ▼           ┌──────────────────┐
         ┌──────────────────┐  │ Format error      │
         │ Iterate           │  │ Truncate to 10000 │
         │ AsyncGenerator    │  │ characters        │
         └──────────┬───────┘  └────────┬─────────┘
                    ▼                   ▼
            ┌──────────────┐   ┌──────────────────┐
            │ Result type? │   │yield error        │
            └───┬──────┬───┘   │ tool_result       │
                │      │       └──────────────────┘
         result ▼      ▼ progress
   ┌────────────────┐ ┌─────────────────┐
   │yield UserMessage│ │yield Progress   │
   │with tool_result │ │Message realtime │──┐
   └────────────────┘ │progress         │  │
                      └─────────────────┘  │
                              ▲             │
                              └─────────────┘
                           (continue iterating AsyncGenerator)
```

### 5.4 Message Type Definitions

```typescript
// User message
type UserMessage = {
  type: 'user'
  message: MessageParam       // Anthropic API message format
  uuid: UUID
  toolUseResult?: FullToolUseResult  // Complete tool execution result
}

// Assistant message
type AssistantMessage = {
  type: 'assistant'
  message: APIAssistantMessage // Raw message from API
  costUSD: number              // Cost of this request
  durationMs: number           // Response duration
  uuid: UUID
  isApiErrorMessage?: boolean  // Whether it's an error message
}

// Progress message (not sent to API, only for UI display)
type ProgressMessage = {
  type: 'progress'
  content: AssistantMessage          // Sub-agent's current response
  normalizedMessages: NormalizedMessage[]  // Sub-agent's message history
  siblingToolUseIDs: Set<string>     // Sibling tool call IDs
  tools: Tool[]
  toolUseID: string
  uuid: UUID
}
```

---

## 6. Tool System

### 6.1 Tool Interface

Each tool implements the following interface (defined in `src/Tool.ts`):

```typescript
type Tool<Input = any, Output = any> = {
  // ---- Identity ----
  name: string                    // Tool name in API
  userFacingName(input?: Input): string  // User-visible name

  // ---- Description ----
  description(input?: any): Promise<string>  // Dynamic description
  prompt(options?: any): Promise<string>     // Description in system prompt

  // ---- Schema Definition ----
  inputSchema: ZodSchema          // Zod input validation schema
  inputJSONSchema?: object        // Optional: provide JSON Schema directly

  // ---- State Checks ----
  isReadOnly(): boolean           // Read-only? (affects concurrency strategy)
  isEnabled(): Promise<boolean>   // Enabled?
  needsPermissions(input: Input): boolean  // Requires permission confirmation?

  // ---- Validation ----
  validateInput?(input: Input, context: ToolUseContext): Promise<ValidationResult>

  // ---- Execution ----
  call(
    input: Input,
    context: ToolUseContext,
    canUseTool?: CanUseToolFn
  ): AsyncGenerator<
    | { type: 'result'; data: Output; resultForAssistant: string }
    | { type: 'progress'; content: AssistantMessage; normalizedMessages: NormalizedMessage[]; tools: Tool[] }
  >

  // ---- UI Rendering ----
  renderToolUseMessage(input: Input, options?: any): string | JSX.Element
  renderToolResultMessage(output: Output, options?: any): JSX.Element
  renderToolUseRejectedMessage?(): JSX.Element
}
```

### 6.2 Tool Registration (`src/tools.ts`)

```typescript
// Built-in tool list
const ALL_TOOLS: Tool[] = [
  AgentTool,        // Sub-agent — recursively calls query engine
  BashTool,         // Shell command execution
  GlobTool,         // Filename search (fast)
  GrepTool,         // File content search (based on ripgrep)
  LSTool,           // Directory listing
  FileReadTool,     // File reading
  FileEditTool,     // File editing (string replacement)
  FileWriteTool,    // File writing (full overwrite)
  NotebookReadTool, // Jupyter Notebook reading
  NotebookEditTool, // Jupyter Notebook editing
  StickerRequestTool, // Sticker request (internal)
  ThinkTool,        // Think tool (no-op, aids reasoning only)
]

// Optional tools
const OPTIONAL_TOOLS = [
  ArchitectTool,    // Architect (requires --enable-architect or config)
  MemoryReadTool,   // Memory read (internal users only)
  MemoryWriteTool,  // Memory write (internal users only)
]

// Dynamic loading: merge MCP external tools
export const getTools = memoize(async (enableArchitect?: boolean): Promise<Tool[]> => {
  const tools = [...getAllTools(), ...(await getMCPTools())]
  if (enableArchitect) tools.push(ArchitectTool)
  const isEnabled = await Promise.all(tools.map(t => t.isEnabled()))
  return tools.filter((_, i) => isEnabled[i])
})
```

### 6.3 Tool Categories & Characteristics

```text
┌─────────────────────────────┐  ┌─────────────────────────┐  ┌─────────────────────────┐
│  Read-only isReadOnly=true  │  │ Write isReadOnly=false   │  │      Special Tools       │
│                             │  │                         │  │                         │
│  ┌────────────────────┐     │  │  ┌──────────────────┐   │  │  ┌───────────────────┐  │
│  │ FileReadTool       │     │  │  │ BashTool         │   │  │  │ AgentTool         │  │
│  ├────────────────────┤     │  │  ├──────────────────┤   │  │  │ Recursive         │  │
│  │ GlobTool           │     │  │  │ FileEditTool     │   │  │  │ sub-agent         │  │
│  ├────────────────────┤     │  │  ├──────────────────┤   │  │  ├───────────────────┤  │
│  │ GrepTool           │     │  │  │ FileWriteTool    │   │  │  │ ArchitectTool     │  │
│  ├────────────────────┤     │  │  ├──────────────────┤   │  │  │ Read-only         │  │
│  │ LSTool             │     │  │  │ NotebookEditTool │   │  │  │ sub-agent         │  │
│  ├────────────────────┤     │  │  └──────────────────┘   │  │  ├───────────────────┤  │
│  │ NotebookReadTool   │     │  │                         │  │  │ MCPTool           │  │
│  ├────────────────────┤     │  │                         │  │  │ External tool     │  │
│  │ ThinkTool          │     │  │                         │  │  │ proxy             │  │
│  └────────────────────┘     │  │                         │  │  └───────────────────┘  │
└─────────────────────────────┘  └─────────────────────────┘  └─────────────────────────┘
```

### 6.4 Core Tool Details

#### AgentTool — Sub-Agent

AgentTool is the key tool for implementing **recursive agents**. It creates an independent Claude sub-session to handle sub-tasks.

```typescript
// Input: { prompt: string }
// Output: Sub-agent's final text response

async *call({ prompt }, context) {
  // 1. Get dedicated sub-agent system prompt
  const systemPrompt = await getAgentPrompt()

  // 2. Get read-only tool set (sub-agent cannot use AgentTool itself, preventing infinite recursion)
  const tools = await getReadOnlyTools()

  // 3. Recursively call query engine
  for await (const message of query(
    [createUserMessage(prompt)],
    systemPrompt,
    context,
    hasPermissionsToUseTool,
    { tools, ... }
  )) {
    // 4. Report each sub-agent message as progress
    yield { type: 'progress', content: message, ... }
  }

  // 5. Extract final result
  yield { type: 'result', data: finalTextBlocks, ... }
}
```

**Design Highlights**:
- Sub-agent uses a **read-only tool set**, requiring no additional permission confirmation
- Real-time progress display via `progress` messages
- Sub-agent has its own system prompt (more concise, focused on search)

#### BashTool — Shell Command Execution

```typescript
// Input: { command: string, timeout?: number }
// Output: { stdout, stderr, stdoutLines, stderrLines, interrupted }

async *call({ command, timeout = 120000 }, { abortController }) {
  // 1. Execute command via PersistentShell
  const result = await PersistentShell.getInstance().exec(
    command, abortController.signal, timeout
  )

  // 2. Check if directory escaped restricted scope
  if (!isInDirectory(getCwd(), getOriginalCwd())) {
    await PersistentShell.getInstance().setCwd(getOriginalCwd())
  }

  // 3. Truncate long output (keep first and last halves)
  const truncated = formatOutput(result.stdout)

  yield { type: 'result', data: { stdout, stderr, interrupted }, ... }
}
```

#### PersistentShell — Persistent Shell Process

```text
 BashTool      PersistentShell           Temp Files           Bash Process
    │                │                      │                │
    │ exec(command,  │                      │                │
    │  signal,       │                      │                │
    │  timeout)      │                      │                │
    │───────────────▶│                      │                │
    │                │ Add to command queue  │                │
    │                │ (serial execution)    │                │
    │                │──┐                   │                │
    │                │◀─┘                   │                │
    │                │                      │                │
    │                │ Syntax check: bash -n -c "command"    │
    │                │──────────────────────────────────────▶│
    │                │                      │                │
    │                │    ┌─ Syntax error ────────────┐     │
    │                │    │                 │           │     │
    │                │    │ Error message  │           │     │
    │                │◀───┼────────────────────────────│─────│
    │ Return syntax  │    │                 │           │     │
    │ error          │    │                 │           │     │
    │◀───────────────│    │                 │           │     │
    │                │    │                 │           │     │
    │                │    ├─ Syntax OK ────────────────┤     │
    │                │    │                 │           │     │
    │                │    │ Write compound  │           │     │
    │                │    │ command         │           │     │
    │                │────┼────────────────────────────┼────▶│
    │                │    │                 │           │     │
    │                │    │    ┌─────────────────────────────────────────┐
    │                │    │    │ eval "command" > stdout_file 2> stderr  │
    │                │    │    │ echo $? > status_file                   │
    │                │    │    │ pwd > cwd_file                          │
    │                │    │    └─────────────────────────────────────────┘
    │                │    │                 │           │     │
    │                │    │ Poll every 10ms │           │     │
    │                │    │  status_file    │           │     │
    │                │────┼───────────────▶│           │     │
    │                │    │                 │           │     │
    │                │    │  ┌─ Command complete ─────┐│     │
    │                │    │  │              │       │  │     │
    │                │    │  │ Read stdout/ │       │  │     │
    │                │    │  │ stderr/      │       │  │     │
    │                │    │  │ status/cwd   │       │  │     │
    │                │◀───┼──┼──────────────│       │  │     │
    │                │    │  │ Update CWD   │       │  │     │
    │                │──┐ │  │              │       │  │     │
    │                │◀─┘ │  │              │       │  │     │
    │ Return result  │    │  │              │       │  │     │
    │◀───────────────│    │  │              │       │  │     │
    │                │    │  │              │       │  │     │
    │                │    │  ├─ Timeout/Abort ────────┤│     │
    │                │    │  │              │       │  │     │
    │                │    │  │ Kill process │       │  │     │
    │                │    │  │ tree         │       │  │     │
    │                │────┼──┼──────────────┼───────┼──▶│     │
    │                │    │  │              │       │  │     │
    │ Return         │    │  │              │       │  │     │
    │ interrupted    │    │  │              │       │  │     │
    │  =true         │    │  │              │       │  │     │
    │◀───────────────│    │  └──────────────────────┘  │     │
    │                │    └────────────────────────────-─┘     │
    │                │                      │                  │
```

**Key Design Decisions**:
- **Singleton pattern**: Globally unique Shell process instance
- **File IPC**: Passes stdout/stderr/exitcode/cwd via temporary files
- **Command queue**: Ensures serial execution, avoiding state races
- **Process tree cleanup**: Kills the entire child process tree on timeout, not just a single process

---

## 7. Command System

### 7.1 Command Types

```typescript
// Three command types
type Command = {
  name: string
  description: string
  isEnabled: boolean
  isHidden: boolean
  aliases?: string[]
  userFacingName(): string
} & (
  | PromptCommand     // Generates prompt messages, handled by Claude
  | LocalCommand      // Executes locally, returns text result
  | LocalJSXCommand   // Executes locally, renders React component
)

// PromptCommand: Converts command into user messages sent to Claude
type PromptCommand = {
  type: 'prompt'
  progressMessage: string
  getPromptForCommand(args: string): Promise<MessageParam[]>
}

// LocalCommand: Executes locally and returns text
type LocalCommand = {
  type: 'local'
  call(args: string, context: CommandContext): Promise<string>
}

// LocalJSXCommand: Renders React component (e.g., config interface)
type LocalJSXCommand = {
  type: 'local-jsx'
  call(onDone: (result?: string) => void, context: ToolUseContext): Promise<React.ReactNode>
}
```

### 7.2 Built-in Command List

| Command | Type | Description |
|---------|------|-------------|
| `/help` | local-jsx | Display help information |
| `/compact` | local | Compact conversation context |
| `/clear` | local | Clear screen |
| `/config` | local-jsx | Configuration management interface |
| `/cost` | local | Display current cost |
| `/init` | prompt | Initialize CLAUDE.md |
| `/review` | prompt | Code review |
| `/pr_comments` | prompt | PR comment review |
| `/bug` | local-jsx | Submit bug report |
| `/login` | local-jsx | OAuth login |
| `/logout` | local-jsx | Logout |
| `/doctor` | local | Health check |
| `/terminal-setup` | local | Terminal shortcut configuration |
| `/onboarding` | local-jsx | Re-run onboarding guide |
| `/release-notes` | local | Version release notes |

### 7.3 Command Registration & Loading

```typescript
// Command registration (src/commands.ts)
export const getCommands = memoize(async (): Promise<Command[]> => {
  return [
    ...(await getMCPCommands()),  // MCP external commands (dynamic)
    ...COMMANDS(),               // Built-in commands
  ].filter(_ => _.isEnabled)
})
```

Commands can also be dynamically registered through the MCP Prompts protocol, with naming convention `mcp__<serverName>__<commandName>`.

---

## 8. Permission System

The permission system is the security core of Claude Code, ensuring all operations that may modify system state require explicit user confirmation.

### 8.1 Permission Check Flow

```text
              ┌────────────────┐
              │ Tool call       │
              │ request         │
              └───────┬────────┘
                      ▼
             ┌────────────────┐
             │ Skip perms?     │──Yes──────────────────────────────────┐
             │ dangerously    │                                     │
             │ SkipPermissions│                                     │
             └───────┬────────┘                                     │
                     │ No                                           │
                     ▼                                              │
             ┌────────────────┐                                     │
             │ Tool needs     │──No───────────────────────────────────┤
             │ permissions?   │                                     │
             │ tool.needs     │                                     │
             │ Permissions    │                                     │
             └───────┬────────┘                                     │
                     │ Yes                                          │
                     ▼                                              │
             ┌────────────────┐                                     │
             │ Check config   │──Has permission────────────────────┤
             │ allowedTools   │                                     │
             └───────┬────────┘                                     │
                     │ Not authorized                               │
                     ▼                                              │
             ┌────────────────┐                                     │
             │  BashTool?     │                                     │
             └───┬────────┬───┘                                     │
                 │ Yes    │ No                                      │
                 ▼        ▼                                         │
  ┌──────────────────┐ ┌──────────────┐                             │
  │ Check Bash perms │ │FileEdit/Write?│                            │
  │ Exact/prefix     │ └──┬────────┬──┘                             │
  │ match            │    │ Yes    │ No                             │
  └──┬──────────┬────┘    ▼        │                               │
     │ Match    │ No   ┌──────────────┐ │                           │
     │          │ match│Check session │ │                           │
     │          │      │level write   │ │                           │
     │          │      │permissions   │ │                           │
     │          │      └─┬─────────┬─┘ │                           │
     │          │        │Granted  │Not granted                     │
     │          │        │         │    │                           │
     ├──────────┼────────┘         │    │                           │
     │          │                  ▼    ▼                           │
     │          │        ┌───────────────────────┐                  │
     │          └───────▶│ Show permission        │                  │
     │                   │ confirmation dialog    │                  │
     │                   │ PermissionRequest      │                  │
     │                   └──────────┬────────────┘                  │
     │                              ▼                               │
     │                   ┌───────────────────┐                      │
     │                   │   User choice?    │                      │
     │                   └──┬──────┬──────┬──┘                      │
     │        Allow once  │      │      │ Deny                    │
     │                    ▼      │      ▼                          │
     │         ┌──────────────┐  │  ┌──────────────┐               │
     │         │ Temporary    │  │  │ Deny          │               │
     │         │ grant        │  │  │ execution     │               │
     │         │ This time    │  │  │ Abort request │               │
     │         │ only         │  │  └──────────────┘               │
     │         └──────┬───────┘  │                                 │
     │                │  Always  │                                  │
     │                │  allow   │                                  │
     │                │          ▼                                  │
     │                │  ┌──────────────┐                           │
     │                │  │ Permanent    │                           │
     │                │  │ grant        │                           │
     │                │  │ Save to      │                           │
     │                │  │ config       │                           │
     │                │  └──────┬───────┘                           │
     │                │         │                                   │
     ▼                ▼         ▼                                   ▼
  ┌──────────────────────────────────────────────────────────────────────┐
  │                          Allow Execution                            │
  └──────────────────────────────────────────────────────────────────────┘
```

### 8.2 Bash Command Permission Strategy

BashTool has the most complex permission checking, supporting multi-level matching:

```typescript
// 1. Safe command whitelist (no permission needed)
const SAFE_COMMANDS = new Set([
  'git status', 'git diff', 'git log', 'git branch',
  'pwd', 'tree', 'date', 'which'
])

// 2. Exact match
// Permission key: "Bash(git commit -m "fix typo")"

// 3. Prefix match (wildcard)
// Permission key: "Bash(npm:*)" — matches all npm subcommands

// 4. Compound command decomposition
// "cd src && npm test" → separately check "cd src" and "npm test"

// 5. Command injection detection
// Uses Haiku model to analyze whether command contains injection risk
```

### 8.3 Permission Storage

```typescript
// Persistent permissions — saved to project config file
// ~/.claude/projects/<path-hash>/.claude/config.json
{
  "allowedTools": [
    "Bash(npm test:*)",        // npm test series commands
    "Bash(git commit -m:*)",   // git commit series
    "Bash(python:*)",          // python commands
    "FileEdit",                // File editing (session-level)
    "FileWrite",               // File writing (session-level)
    "Agent"                    // Sub-agent
  ]
}

// Session-level permissions — stored in memory only
// FileEditTool, FileWriteTool, NotebookEditTool
// Granted via grantWritePermissionForOriginalDir()
```

---

## 9. Service Layer

### 9.1 Claude API Client (`src/services/claude.ts`)

#### Client Initialization

```typescript
function getAnthropicClient(model?: string): Anthropic {
  // Supports three backends:
  if (USE_BEDROCK) return new AnthropicBedrock(args)    // AWS Bedrock
  if (USE_VERTEX) return new AnthropicVertex(args)      // Google Vertex AI
  return new Anthropic({ apiKey, ...args })              // Direct Anthropic API
}
```

#### API Call Flow

```text
 query.ts        claude.ts              Anthropic API       CostTracker
    │                │                       │                   │
    │ querySonnet    │                       │                   │
    │ (messages,     │                       │                   │
    │  systemPrompt, │                       │                   │
    │  tools, ...)   │                       │                   │
    │───────────────▶│                       │                   │
    │                │ withVCR() wrapper      │                   │
    │                │ (record/playback)     │                   │
    │                │──┐                    │                   │
    │                │◀─┘                    │                   │
    │                │ addCacheBreakpoints() │                   │
    │                │ Add cache breakpoints │                   │
    │                │──┐                    │                   │
    │                │◀─┘                    │                   │
    │                │ Build system prompt    │                   │
    │                │ (cache_control)       │                   │
    │                │──┐                    │                   │
    │                │◀─┘                    │                   │
    │                │ Build tool schemas     │                   │
    │                │ (zodToJsonSchema)     │                   │
    │                │──┐                    │                   │
    │                │◀─┘                    │                   │
    │                │                       │                   │
    │                │ anthropic.beta.messages.stream({           │
    │                │   model, max_tokens, messages,             │
    │                │   system, tools, temperature: 1,           │
    │                │   metadata, thinking?, betas?              │
    │                │ })                    │                   │
    │                │──────────────────────▶│                   │
    │                │                       │                   │
    │                │   ┌── Streaming response ────────┐        │
    │                │   │                  │        │           │
    │                │   │   stream events  │        │           │
    │                │◀──┼──────────────────│        │           │
    │                │   │ handleMessage    │        │           │
    │                │   │ Stream() record  │        │           │
    │                │   │ TTFT             │        │           │
    │                │──┐│                  │        │           │
    │                │◀─┘│                  │        │           │
    │                │   └──────────────────────────-┘           │
    │                │                       │                   │
    │                │   finalMessage()      │                   │
    │                │◀──────────────────────│                   │
    │                │                       │                   │
    │                │  ┌─ Success ─────────────────────────┐    │
    │                │  │                    │                │   │
    │                │  │ Calculate cost     │                │   │
    │                │  │ (input + output    │                │   │
    │                │  │  + cache tokens)   │                │   │
    │                │  │                    │                │   │
    │                │  │ addToTotalCost(costUSD, duration)   │   │
    │                │──┼────────────────────┼───────────────▶│   │
    │                │  │                    │                │   │
    │ AssistantMessage│  │                    │                │   │
    │◀───────────────│  │                    │                │   │
    │                │  │                    │                │   │
    │                │  ├─ Failure ─────────────────────────┤    │
    │                │  │                    │                │   │
    │                │  │ ┌─ Retriable error ───────────┐    │   │
    │                │  │ │ withRetry()      │           │    │   │
    │                │  │ │ Exponential      │           │    │   │
    │                │  │ │ backoff retry    │           │    │   │
    │                │  │ │ (max 10 times,   │           │    │   │
    │                │  │ │  500ms ~ 32s)   │           │    │   │
    │                │──┼─┼──┐              │           │    │   │
    │                │◀─┼─┼──┘              │           │    │   │
    │                │  │ ├─ Non-retriable ─────────────┤    │   │
    │                │  │ │                  │          │    │   │
    │                │  │ │ getAssistant     │          │    │   │
    │                │  │ │ MessageFromError │          │    │   │
    │                │──┼─┼──┐              │          │    │   │
    │                │◀─┼─┼──┘              │          │    │   │
    │ Error          │  │ │                 │          │    │   │
    │ AssistantMessage│  │ │                 │          │    │   │
    │◀───────────────│  │ └─────────────────────────────┘    │   │
    │                │  └────────────────────────────────────┘   │
    │                │                       │                   │
```

#### Prompt Caching Strategy

```typescript
// System prompt: always add cache_control
system: [
  { text: "...", cache_control: { type: 'ephemeral' } },
  { text: "...", cache_control: { type: 'ephemeral' } },
]

// Messages: only add cache_control to the last 2 messages (keep cache fresh)
function addCacheBreakpoints(messages) {
  return messages.map((msg, i) =>
    i > messages.length - 3  // Last 2
      ? addCacheControl(msg)
      : msg
  )
}
```

#### Cost Calculation

```typescript
// Sonnet pricing
SONNET_INPUT  = $3.00/M tokens
SONNET_OUTPUT = $15.00/M tokens
SONNET_CACHE_WRITE = $3.75/M tokens
SONNET_CACHE_READ  = $0.30/M tokens

// Haiku pricing
HAIKU_INPUT  = $0.80/M tokens
HAIKU_OUTPUT = $4.00/M tokens
HAIKU_CACHE_WRITE = $1.00/M tokens
HAIKU_CACHE_READ  = $0.08/M tokens
```

### 9.2 Retry Strategy

```typescript
// Retriable error codes
408 → Request Timeout
409 → Lock Timeout (Conflict)
429 → Rate Limited
5xx → Internal Server Error
APIConnectionError → Network connection failure

// Retry strategy
delay = min(500ms * 2^(attempt-1), 32000ms)  // Exponential backoff
maxRetries = 10 (100 in SWE_BENCH mode)

// Special: overloaded_error only retried in SWE_BENCH mode
```

---

## 10. MCP Integration

Claude Code operates simultaneously as both an MCP client and MCP server.

### 10.1 Dual Role

```text
┌─ As MCP Client ────────────────────────────────────────────────────────┐
│                                                                         │
│  ┌──────────────┐   tools/list    ┌──────────────────────┐              │
│  │              │────────────────▶│                      │              │
│  │  Claude Code │   tools/call    │ External MCP Server 1│              │
│  │              │────────────────▶│                      │              │
│  │              │                 └──────────────────────┘              │
│  │              │                                                       │
│  │              │   prompts/list  ┌──────────────────────┐              │
│  │              │────────────────▶│                      │              │
│  │              │   prompts/get   │ External MCP Server 2│              │
│  │              │────────────────▶│                      │              │
│  └──────────────┘                 └──────────────────────┘              │
│                                                                         │
└─────────────────────────────────────────────────────────────────────────┘

┌─ As MCP Server ────────────────────────────────────────────────────────┐
│                                                                         │
│  ┌──────────────────┐   tools/list   ┌────────────────────────────┐     │
│  │ External MCP      │──────────────▶│                            │     │
│  │ Client            │   tools/call   │ Claude Code MCP Server    │     │
│  │ (e.g. VS Code     │──────────────▶│                            │     │
│  │  extension)       │               └────────────────────────────┘     │
│  └──────────────────┘                                                   │
│                                                                         │
└─────────────────────────────────────────────────────────────────────────┘
```

### 10.2 MCP Client (`src/services/mcpClient.ts`)

#### Server Configuration Hierarchy

```
Priority (high → low):
1. Project config  (mcpServers in project .claude/config.json)
2. .mcprc file (project root .mcprc, requires user approval)
3. Global config  (mcpServers in ~/.claude/config.json)
```

#### Connection Flow

```typescript
// Two transport protocols supported
type McpServerConfig =
  | { type: 'stdio'; command: string; args: string[]; env?: Record<string, string> }
  | { type: 'sse'; url: string }

// Connect to all configured servers
const clients = await Promise.all(
  servers.map(async ([name, config]) => {
    const transport = config.type === 'sse'
      ? new SSEClientTransport(new URL(config.url))
      : new StdioClientTransport({ command: config.command, args: config.args })

    const client = new Client({ name: 'claude', version: '0.1.0' })
    await client.connect(transport)  // 5 second timeout
    return { name, client, type: 'connected' }
  })
)
```

#### MCP Tool Integration

```typescript
// Convert MCP server tools to internal Tool interface
export const getMCPTools = memoize(async (): Promise<Tool[]> => {
  const toolsList = await requestAll('tools/list', ListToolsResultSchema, 'tools')

  return toolsList.flatMap(({ client, result: { tools } }) =>
    tools.map(tool => ({
      ...MCPTool,                                        // Base template
      name: `mcp__${client.name}__${tool.name}`,        // Naming: mcp__server__tool
      description: async () => tool.description ?? '',
      inputJSONSchema: tool.inputSchema,                 // Use JSON Schema directly
      async *call(args) {
        const data = await callMCPTool({ client, tool: tool.name, args })
        yield { type: 'result', data, resultForAssistant: data }
      },
    }))
  )
})
```

### 10.3 MCP Server (`src/entrypoints/mcp.ts`)

Claude Code can also run as an MCP server, exposing built-in tools to other clients:

```typescript
const MCP_TOOLS: Tool[] = [
  AgentTool, BashTool, FileEditTool, FileReadTool,
  GlobTool, GrepTool, FileWriteTool, LSTool
]

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: await Promise.all(MCP_TOOLS.map(async tool => ({
    name: tool.name,
    description: await tool.description(),
    inputSchema: zodToJsonSchema(tool.inputSchema),
  })))
}))

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const tool = MCP_TOOLS.find(t => t.name === request.params.name)
  const result = tool.call(request.params.arguments, context)
  const finalResult = await lastX(result)
  return { content: [{ type: 'text', text: JSON.stringify(finalResult.data) }] }
})
```

---

## 11. UI Component System

### 11.1 Technology Stack

Claude Code uses **React + Ink** to build the terminal UI:
- **React**: Declarative component model
- **Ink**: Renders React components to the terminal
- **Yoga (WASM)**: CSS Flexbox layout engine

### 11.2 Component Hierarchy

```text
REPL.tsx
├── Logo.tsx (Brand logo)
├── ProjectOnboarding.tsx (Project onboarding)
│
├── Message List
│   └── Message.tsx
│       ├── AssistantTextMessage
│       ├── AssistantThinkingMessage
│       ├── AssistantToolUseMessage
│       ├── AssistantBashOutputMessage
│       ├── UserPromptMessage
│       ├── UserBashInputMessage
│       ├── UserCommandMessage
│       └── UserToolResultMessage
│           ├── UserToolSuccessMessage
│           ├── UserToolErrorMessage
│           ├── UserToolRejectMessage
│           └── UserToolCanceledMessage
│
└── Control Area
    ├── Spinner.tsx
    ├── PermissionRequest.tsx
    │   ├── BashPermissionRequest
    │   ├── FileEditPermissionRequest
    │   ├── FileWritePermissionRequest
    │   ├── FilesystemPermissionRequest
    │   └── FallbackPermissionRequest
    ├── BinaryFeedback.tsx
    ├── CostThresholdDialog.tsx
    └── PromptInput.tsx
```

### 11.3 Static vs Transient Rendering Strategy

Ink's `<Static>` component "locks" completed messages in terminal output (no re-rendering), while in-progress messages are continuously updated as a dynamic area:

```typescript
// Determine if a message should be rendered statically
function shouldRenderStatically(message, messages, unresolvedToolUseIDs): boolean {
  // Resolved tool calls → static
  // In-progress tool calls → dynamic
  // Plain text messages → static
  // Messages with unresolved sibling tool calls → dynamic
}
```

### 11.4 Input Handling (`PromptInput.tsx`)

```text
                    ┌──────────┐
                    │User Input│
                    └────┬─────┘
                         ▼
                  ┌────────────┐
                  │ Input type?│
                  └──┬───┬───┬─┘
                     │   │   │
        ! prefix ────┘   │   └─── Normal text
                         │
                    / prefix
                         │
    ┌────────────┐  ┌────┴───────────┐  ┌────────────────┐
    │Bash mode   │  │ Command mode   │  │ Prompt mode     │
    │Direct      │  │ Show command   │  │ Send to Claude  │
    │Shell cmd   │  │ suggestion list│  └────┬───────────┘
    │execution   │  └────┬───────────┘       ▼
    └────┬───────┘       ▼              ┌──────────────┐
         │         ┌─────────────────┐  │ Has pasted   │
         ▼         │ Command         │  │ image?       │
    ┌──────────┐   │ autocomplete    │  └──┬───────┬───┘
    │ Validate │   │ useSlashCommand │     │ Yes   │ No
    │ command  │   │ Typeahead      │     ▼       ▼
    └────┬─────┘   └────┬────────────┘ ┌─────────┐ ┌─────────┐
         │              ▼            │Create   │ │Create   │
         ▼         ┌──────────┐      │multimodal│ │text     │
    ┌──────────┐   │ Select   │      │message  │ │message  │
    │Execute   │   │ command  │      │image+text│ │         │
    │via       │   └────┬─────┘      └────┬────┘ └────┬────┘
    │BashTool  │        ▼                │          │
    └────┬─────┘   ┌──────────┐          │          │
         │         │ Execute  │          │          │
         │         │ command  │          │          │
         │         └────┬─────┘          │          │
         │              │                │          │
         ▼              ▼                ▼          ▼
    ┌──────────────────────────────────────────────────────┐
    │              Submit to Query Engine                   │
    └──────────────────────────────────────────────────────┘
```

---

## 12. Configuration & State Management

### 12.1 Configuration Hierarchy

```text
┌─ Global Config ─────────────────────────────────────┐
│                                                      │
│  ┌──────────────────────────────────────┐            │
│  │ ~/.claude/config.json (GlobalConfig) │            │
│  └──────────────┬───────────────────────┘            │
│                 │                                    │
│  ┌──────────────────────────────────────┐            │
│  │ ~/.claude/CLAUDE.md (Global rules)   │            │
│  └──────────────┬───────────────────────┘            │
│                 │                                    │
└─────────────────┼────────────────────────────────────┘
                  │
                  ▼  (inherit & merge)
┌─ Project Config ────────────────────────────────────┐
│                                                      │
│  ┌───────────────────────────────────────────┐       │
│  │ <project>/.claude/config.json             │       │
│  │ (ProjectConfig)                           │       │
│  └──────────────┬────────────────────────────┘       │
│                 │                                    │
│  ┌───────────────────────────────────────────┐       │
│  │ <project>/CLAUDE.md (Project rules)       │       │
│  └──────────────┬────────────────────────────┘       │
│                 │ (discover subdirectories)           │
│                 ▼                                    │
│  ┌───────────────────────────────────────────┐       │
│  │ <project>/src/CLAUDE.md (Subdir rules)    │       │
│  └───────────────────────────────────────────┘       │
│                 │                                    │
└─────────────────┼────────────────────────────────────┘
                  │
                  ▼
┌─ Runtime State ─────────────────────────────────────┐
│                                                      │
│  ┌───────────────────────────────────────────┐       │
│  │ In-memory state                           │       │
│  │ Session permissions, CWD, messages        │       │
│  └───────────────────────────────────────────┘       │
│                                                      │
└──────────────────────────────────────────────────────┘
```

### 12.2 Global Configuration (`GlobalConfig`)

```typescript
type GlobalConfig = {
  // User settings
  theme: 'dark' | 'light' | 'light-daltonized' | 'dark-daltonized'
  verbose: boolean
  preferredNotifChannel: string

  // State tracking
  numStartups: number
  hasCompletedOnboarding: boolean
  lastOnboardingVersion: string
  hasAcknowledgedCostThreshold: boolean
  autoUpdaterStatus: 'disabled' | 'enabled' | 'not_configured'

  // Authentication
  primaryApiKey?: string
  oauthAccount?: { email: string; accountUuid: string }
  customApiKeyResponses?: { approved: string[]; rejected: string[] }

  // MCP
  mcpServers?: Record<string, McpServerConfig>

  // Project index
  projects: Record<string, ProjectConfig>
}
```

### 12.3 Project Configuration (`ProjectConfig`)

```typescript
type ProjectConfig = {
  // Permissions
  allowedTools: string[]          // Approved tool permissions list
  hasTrustDialogAccepted: boolean // Trust dialog accepted
  hasCompletedProjectOnboarding: boolean

  // Context
  context: Record<string, string> // Custom context variables
  dontCrawlDirectory: boolean     // Disable directory indexing

  // Tool configuration
  enableArchitectTool: boolean
  mcpServers?: Record<string, McpServerConfig>

  // MCP approval
  approvedMcprcServers?: string[]
  rejectedMcprcServers?: string[]

  // Session stats (saved on last exit)
  lastCost?: number
  lastAPIDuration?: number
  lastDuration?: number
  lastSessionId?: string
}
```

---

## 13. Context Building

### 13.1 Context Collection (`src/context.ts`)

```text
                      ┌──────────────┐
                      │ getContext()  │
                      └──────┬───────┘
                             ▼
                      ┌──────────────┐
                      │  Parallel    │
                      │  Collection  │
                      └──┬─┬─┬─┬─┬─┬┘
                         │ │ │ │ │ │
         ┌───────────────┘ │ │ │ │ └───────────────────┐
         │       ┌─────────┘ │ │ └──────────┐          │
         │       │     ┌─────┘ └─────┐      │          │
         ▼       ▼     ▼             ▼      ▼          ▼
┌──────────┐┌────────┐┌──────────┐┌──────┐┌────────┐┌──────────────┐
│getGit    ││getDir  ││getClaude ││get   ││getCode ││ProjectConfig │
│Status()  ││Struc   ││Files()   ││Readme││Style() ││.context      │
│Branch,   ││ture()  ││Search all││()    ││Code    ││User custom   │
│status,   ││LSTool  ││CLAUDE.md ││Read  ││style   ││context       │
│recent    ││output  ││          ││README││desc    ││              │
│commits   ││        ││          ││      ││        ││              │
└────┬─────┘└───┬────┘└────┬─────┘└──┬───┘└───┬────┘└──────┬───────┘
     │          │          │         │        │            │
     └──────────┴──────┬───┴─────────┴────────┴────────────┘
                       ▼
              ┌────────────────┐
              │  Merge context │
              └───────┬────────┘
                      ▼
     ┌───────────────────────────────────────┐
     │ Format as XML tags                    │
     │ <context name='key'>value</context>   │
     └───────────────────┬───────────────────┘
                         ▼
              ┌────────────────────┐
              │ Append to system   │
              │ prompt             │
              └────────────────────┘
```

### 13.2 System Prompt Composition

```typescript
const systemPrompt = [
  getCLISyspromptPrefix(),   // "You are Claude Code, Anthropic's official CLI..."
  getMainPrompt(),           // Core behavior instructions (security, style, tool usage)
  getEnvInfo(),              // Environment info (CWD, git, platform, date, model)
  getSafetyReminder(),       // Safety reminder (reinforced)
]

// Context dynamically appended during query
formatSystemPromptWithContext(systemPrompt, {
  gitStatus: "Current branch: main\nStatus: ...",
  directoryStructure: "src/\n  index.ts\n  ...",
  claudeFiles: "NOTE: Additional CLAUDE.md files found...",
  readme: "# Project Name\n...",
  codeStyle: "TypeScript, ESM, strict mode...",
  ...customContext,
})
```

---

## 14. Cost Tracking

### 14.1 Tracking Mechanism (`src/cost-tracker.ts`)

```typescript
// Global state
const STATE = {
  totalCost: 0,           // Accumulated USD cost
  totalAPIDuration: 0,    // Accumulated API response time (ms)
  startTime: Date.now(),  // Session start time
}

// Updated after each API call
addToTotalCost(costUSD: number, durationMs: number)

// Saved to project config on session exit
process.on('exit', () => {
  saveCurrentProjectConfig({
    lastCost: STATE.totalCost,
    lastAPIDuration: STATE.totalAPIDuration,
    lastDuration: Date.now() - STATE.startTime,
  })
})

// Report previous session cost on next startup
logEvent('tengu_exit', {
  last_session_cost: projectConfig.lastCost,
  last_session_api_duration: projectConfig.lastAPIDuration,
  last_session_duration: projectConfig.lastDuration,
})
```

### 14.2 Cost Threshold Alert

When accumulated cost exceeds $5, the `CostThresholdDialog` is displayed:

```typescript
useEffect(() => {
  if (getTotalCost() >= 5 && !haveShownCostDialog) {
    setShowCostDialog(true)
  }
}, [messages])
```

---

## 15. Key Design Patterns

### 15.1 AsyncGenerator

The entire tool execution pipeline is built on AsyncGenerator, enabling **streaming processing** and **intermediate progress reporting**:

```text
                    yield              yield progress
┌──────────────┐ ──────────▶ ┌──────────────┐ ──────────▶ ┌──────────────┐
│  query()     │             │ tool.call()  │             │  query()     │
│ AsyncGenerator│ ◀────────── │ AsyncGenerator│ ◀────────── │              │
└──────┬───────┘  yield result└──────────────┘             └──────┬───────┘
       │                                                         │
       │ yield message                                           │
       ▼                                                         │
┌──────────────┐            ┌──────────────┐                     │
│    REPL      │ ──render──▶ │  Terminal UI │                     │
│ setMessages  │            │              │                     │
└──────────────┘            └──────────────┘                     │

(Note: query() calls tool.call(), tool returns progress/result via yield, query then yields message to REPL)
```

**Advantages**:
- Intermediate results displayed in real-time (e.g., sub-agent progress)
- Supports cancellation at any time (via AbortController)
- High memory efficiency (no need to buffer complete results)

### 15.2 Recursive Agent

AgentTool implements sub-agents through recursive `query()` calls, with core constraints:

```
Main Agent (query)
  ├── tools: [Agent, Bash, FileEdit, FileRead, Glob, Grep, ...]
  └── AgentTool.call()
       └── Sub-Agent (query)
            └── tools: [FileRead, Glob, Grep, LS, ...] (read-only tools)
            └── Cannot call AgentTool (prevents infinite recursion)
```

### 15.3 Prompt Caching Strategy

Uses Anthropic's Prompt Caching to reduce repeated token costs:

```
System Prompt  → cache_control: ephemeral (always cached)
Last 2 messages → cache_control: ephemeral (keep cache fresh)
Other messages → No cache marking (relies on server-side auto-caching)
```

### 15.4 Concurrency Control

```typescript
// Read-only tools can execute concurrently (max 10)
if (allToolsAreReadOnly) {
  yield* runToolsConcurrently(toolUseMessages, MAX_CONCURRENCY=10)
} else {
  // Write tools must execute serially
  yield* runToolsSerially(toolUseMessages)
}
```

### 15.5 Message Normalization & Reordering

```text
┌──────────────┐     ┌──────────────────────┐     ┌──────────────────────────┐
│ Raw message   │────▶│ normalizeMessages()  │────▶│ reorderMessages()        │
│ list          │     │ Split multi-block    │     │ Reorder: tool_use→       │
│              │     │ messages             │     │ progress→result          │
└──────────────┘     └──────────────────────┘     └────────┬─────────┬───────┘
                                                           │         │
                                               ┌───────────┘         └──────────┐
                                               ▼                                ▼
                                ┌────────────────────────────┐   ┌────────────────────┐
                                │ normalizeMessagesForAPI()   │   │ Filter empty msgs  │
                                │ Merge tool_result           │   │ Static/Transient   │
                                │ Filter progress             │   │ classification     │
                                └─────────────┬──────────────┘   └─────────┬──────────┘
                                              ▼                            ▼
                                     ┌──────────────┐            ┌──────────────┐
                                     │  Send to API  │            │  Render to UI│
                                     └──────────────┘            └──────────────┘
```

---

## 16. Technology Stack Summary

| Layer | Technology | Purpose |
|-------|-----------|---------|
| **Runtime** | Node.js + Bun compatible | JavaScript runtime |
| **Language** | TypeScript (strict mode) | Type safety |
| **UI Framework** | React + Ink | Terminal UI rendering |
| **Layout Engine** | Yoga (WASM) | CSS Flexbox terminal layout |
| **CLI Parsing** | Commander.js | Command-line argument parsing |
| **API Client** | @anthropic-ai/sdk | Claude API calls |
| **MCP** | @modelcontextprotocol/sdk | MCP protocol client/server |
| **Search** | ripgrep (vendored) | Fast file content search |
| **Validation** | Zod | Runtime type validation |
| **Error Tracking** | Sentry | Production error monitoring |
| **Analytics** | Statsig | Feature flags & event analytics |
| **Authentication** | OAuth 2.0 | Anthropic Console auth |
| **Shell** | PersistentShell (custom) | Persistent Bash process management |

### Data Flow Overview

```text
                                    ┌────────┐
                                    │  User  │◀──────────────────────────────────┐
                                    └───┬────┘                                   │
                                        │ Input                                  │
                                        ▼                                        │
                                 ┌──────────────┐                                │
                                 │ PromptInput  │                                │
                                 └──┬─────┬───┬─┘                                │
                                    │     │   │                                  │
                         Bash cmd ──┘     │   └─ Normal prompt                   │
                                    Slash cmd                                    │
              ┌─────────────────┐    │    │    ┌─────────────────┐               │
              │ BashTool        │    │    │    │                 │               │
              │ Direct exec     │    │    └───▶│  QueryEngine    │◀──────┐       │
              └───────┬─────────┘    │         │                 │       │       │
                      │              ▼         └──┬──────┬───┬───┘       │       │
                      │  ┌────────────────┐       │      │   │          │       │
                      │  │ Command exec   │       │      │   │          │       │
                      │  └──┬──────────┬──┘       │      │   │          │       │
                      │     │          │          │      │   │          │       │
                      │  prompt type  local type  │      │   │          │       │
                      │     │          │          │      │   │          │       │
                      │     └─────────▶│──────────┘      │   │          │       │
                      │                │                 │   │          │       │
                      ▼                │    System prompt │   │          │       │
              ┌───────────────┐        │    + context +   │   │          │       │
              │PersistentShell│        │    messages      │   │          │       │
              └───────┬───────┘        │                 ▼   │          │       │
                      │                │        ┌──────────┐ │          │       │
                      │                │        │Claude API│ │          │       │
                      │                │        └────┬─────┘ │          │       │
                      │                │    Assistant │       │          │       │
                      │                │     Message  │       │          │       │
                      │                │             ─┘       │          │       │
                      │                │                      │          │       │
                      │                │             tool_use ▼          │       │
                      │                │          ┌──────────────┐       │       │
                      │                │          │ Permission   │       │       │
                      │                │          │ Check        │       │       │
                      │                │          └──┬────────┬──┘       │       │
                      │                │          Allow│       │Deny     │       │
                      │                │             │        ▼         │       │
                      │                │             │  ┌──────────┐    │       │
                      │                │             │  │User      │    │       │
                      │                │             │  │Confirm   │    │       │
                      │                │             │  └─┬──────┬─┘    │       │
                      │                │             │ Allow│     │Deny │       │
                      │                │             │    │      │     │       │
                      │                │             ▼    ▼      │     │       │
                      │                │        ┌──────────────┐ │     │       │
                      │                │        │ Tool          │ │     │       │
                      │                │        │ Execution     │ │     │       │
                      │                │        └┬─┬──┬──┬──┬──┘ │     │       │
                      │                │         │ │  │  │  │    │     │       │
                      │   AgentTool ───┼─────────┘ │  │  │  │    │     │       │
                      │                │    ┌──────┘  │  │  │    │     │       │
                      ▲    BashTool ───┼────┘         │  │  │    │     │       │
                      │                │              │  │  │    │     │       │
              ┌───────┴──────┐         │   File*Tool ─┘  │  │    │     │       │
              │ Sub-agent    │         │                 │  │    │     │       │
              │ Query        │─────────┼──▶Claude API    │  │    │     │       │
              │ (recursive)  │         │                 │  │    │     │       │
              └──────────────┘         │        Glob/ ──┘  │    │     │       │
                                       │        Grep       │    │     │       │
                                       │                   │    │     │       │
                              ┌────────┴──┐    MCPTool ────┘    │     │       │
                              │Filesystem │                     │     │       │
                              └───────────┘   ┌────────────────┐│     │       │
                                              │External MCP    ││     │       │
                              ┌───────────┐   │Server          ││     │       │
                              │ripgrep    │   └────────────────┘│     │       │
                              │search     │                    │     │       │
                              └───────────┘       tool_result──▶│     │       │
                                                                │     │       │
                                       Plain text response─────▶│     │       │
                                                                │     │       │
                                                                ▼     ▼       │
                                                        ┌──────────────┐      │
                                                        │ Result       │      │
                                                        │ Messages     │      │
                                                        └──┬─────┬───┬─┘      │
                                                           │     │   │        │
                                                           ▼     │   ▼        │
                                                 ┌──────────┐ │ ┌────────┐    │
                                                 │Cost      │ │ │Log     │    │
                                                 │Tracking  │ │ │File    │    │
                                                 └──────────┘ │ └────────┘    │
                                                              ▼               │
                                                     ┌──────────────┐         │
                                                     │Message List  │─────────┘
                                                     │Rendering     │
                                                     └──────────────┘
```

---

## Appendix: Key File Index

| File | Responsibility |
|------|---------------|
| `src/entrypoints/cli.tsx` | CLI entry, argument parsing, startup flow |
| `src/entrypoints/mcp.ts` | MCP Server entry |
| `src/screens/REPL.tsx` | Interactive session core component |
| `src/query.ts` | Agentic Loop query engine |
| `src/tools.ts` | Tool registry |
| `src/commands.ts` | Command registry |
| `src/permissions.ts` | Permission checking core logic |
| `src/context.ts` | Context building (git, directory, CLAUDE.md) |
| `src/services/claude.ts` | Anthropic API calls, retry, cost calculation |
| `src/services/mcpClient.ts` | MCP client connection & tool/command loading |
| `src/utils/messages.tsx` | Message creation, normalization, reordering |
| `src/utils/PersistentShell.ts` | Persistent Shell process (file IPC) |
| `src/utils/config.ts` | Config read/write (global/project/MCP) |
| `src/constants/prompts.ts` | System prompt definitions |
| `src/cost-tracker.ts` | Cost tracking |
| `src/components/PromptInput.tsx` | Input handling & command autocomplete |
| `src/components/permissions/*.tsx` | Permission request UI components |
| `src/tools/AgentTool/AgentTool.tsx` | Sub-agent tool implementation |
| `src/tools/BashTool/BashTool.tsx` | Shell command tool implementation |
