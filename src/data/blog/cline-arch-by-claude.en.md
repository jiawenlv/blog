---
title: "Cline Architecture Analysis"
pubDatetime: 2026-02-25T10:00:00Z
description: "Comprehensive architecture analysis of the Cline VS Code autonomous coding agent extension"
tags: ["cline", "architecture", "source-code-analysis"]
lang: en
translationKey: "cline-arch"
---

# Cline Architecture Analysis

## 1. Project Overview

Cline is an **autonomous coding agent VS Code extension** capable of creating/editing files, executing commands, using browsers, and connecting to MCP servers within the IDE, requiring user confirmation at each step. Its core positioning is as an "AI companion that thinks and codes like a real developer."

**Tech Stack**: TypeScript, React 18, VS Code Extension API, Protobuf/gRPC-like messaging, Puppeteer, MCP SDK, Tree-sitter, Tailwind CSS, Vite

**Core Features**:
- Support for 40+ LLM providers (Anthropic, OpenAI, Gemini, OpenRouter, Ollama, Bedrock, etc.)
- Modular system prompt architecture with optimized prompts customized for 12+ model families
- Protobuf-based gRPC-style WebView communication protocol (ProtoBus)
- MCP (Model Context Protocol) support with three transport modes (Stdio/SSE/StreamableHTTP)
- Puppeteer browser automation (local + remote)
- Dual-mode terminal integration (VS Code Shell Integration + Standalone subprocess)
- Checkpoint system (Git-based task snapshots and rollback)
- Multi-platform deployment: VS Code extension, CLI, JetBrains (Standalone mode)

---

## 2. Directory Structure

```
cline/
├── src/                              # Extension core source
│   ├── extension.ts                  # VS Code extension entry point
│   ├── common.ts                     # Common initialization logic
│   ├── config.ts                     # Configuration management
│   ├── core/                         # Core business logic
│   │   ├── controller/               # Central controller (gRPC handlers)
│   │   ├── task/                     # Agent task loop
│   │   ├── api/                      # LLM API abstraction layer
│   │   │   ├── providers/            # 40+ provider implementations
│   │   │   ├── transform/            # Message format conversion
│   │   │   ├── adapters/             # Tool call adapters
│   │   │   └── retry.ts              # Retry decorator
│   │   ├── prompts/                  # System prompt engineering
│   │   │   └── system-prompt/        # Modular prompt system
│   │   │       ├── registry/         # PromptRegistry + PromptBuilder
│   │   │       ├── components/       # Reusable prompt components
│   │   │       ├── variants/         # Model family variant configs
│   │   │       ├── tools/            # Tool spec definitions
│   │   │       └── templates/        # Template engine + placeholders
│   │   ├── context/                  # Context management
│   │   │   ├── context-management/   # ContextManager (window management)
│   │   │   ├── context-tracking/     # File/environment/model tracking
│   │   │   └── instructions/         # User instructions and rules
│   │   ├── assistant-message/        # Assistant message parser
│   │   ├── storage/                  # StateManager state persistence
│   │   └── slash-commands/           # Slash commands
│   ├── services/                     # External service integrations
│   │   ├── mcp/                      # MCP Hub + OAuth
│   │   ├── browser/                  # Puppeteer browser session
│   │   └── telemetry/                # Telemetry service
│   ├── integrations/                 # IDE integration layer
│   │   ├── terminal/                 # Terminal manager (CommandExecutor)
│   │   ├── editor/                   # Diff editor Provider
│   │   └── webview/                  # WebView Provider
│   ├── shared/                       # Shared types and utilities
│   │   ├── api.ts                    # API type definitions (40+ providers)
│   │   ├── tools.ts                  # ClineDefaultTool enum
│   │   ├── prompts.ts                # ModelFamily enum
│   │   ├── proto/                    # Generated Protobuf types
│   │   ├── proto-conversions/        # Proto ↔ TypeScript conversions
│   │   ├── messages/                 # Message content types
│   │   ├── net.ts                    # Proxy-aware fetch/axios
│   │   └── storage/                  # State key definitions
│   ├── hosts/                        # Platform adaptation layer
│   │   ├── vscode/                   # VS Code implementation
│   │   └── standalone/               # CLI/JetBrains implementation
│   └── utils/                        # Utility functions
├── webview-ui/                       # React WebView frontend
│   ├── src/
│   │   ├── App.tsx                   # Root component
│   │   ├── Providers.tsx             # Context Provider layer
│   │   ├── components/
│   │   │   ├── chat/                 # Chat UI (ChatView, ChatRow, etc.)
│   │   │   ├── settings/             # Settings panel
│   │   │   ├── history/              # Task history
│   │   │   ├── mcp/                  # MCP server management
│   │   │   └── account/              # User account
│   │   ├── context/                  # React Context (state, auth, platform)
│   │   └── services/                 # gRPC client infrastructure
│   └── package.json                  # HeroUI, Tailwind, Framer Motion
├── proto/                            # Protobuf definitions
│   └── cline/
│       ├── ui.proto                  # UI interaction service
│       ├── task.proto                # Task management service
│       ├── state.proto               # State management service
│       ├── models.proto              # Model configuration
│       ├── account.proto             # Account and authentication
│       └── common.proto              # Common message types
├── cli/                              # CLI client (React Ink)
├── evals/                            # Evaluation framework
└── standalone/                       # Standalone mode entry point
```

---

## 3. High-Level Architecture

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                          User Interface Layer                            │
│  ┌──────────────┐  ┌───────────────────────────┐  ┌──────────────────┐  │
│  │ VS Code IDE  │  │ React WebView             │  │ CLI Terminal     │  │
│  │              │  │ (Chat/Settings/History)    │  │ (React Ink)      │  │
│  └──────┬───────┘  └─────────┬─────────────────┘  └────────┬─────────┘  │
└─────────┼────────────────────┼──────────────────────────────┼───────────┘
          │                    │                              │
          ▼                    ▼                              │
┌─────────────────────────────────────────────────────────────┼───────────┐
│                          Communication Layer                 │           │
│  ┌──────────────────────────────────────┐                   │           │
│  │ ProtoBus (gRPC over postMessage)     │◄──────────────────┘           │
│  └──────────────────┬───────────────────┘                               │
│                     │                                                   │
│  ┌──────────────────▼───────────────────┐                               │
│  │ Protobuf Serialization (proto/*.proto)│                               │
│  └──────────────────┬───────────────────┘                               │
└─────────────────────┼───────────────────────────────────────────────────┘
                      │
                      ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                        Core Control Layer                                │
│  ┌────────────────────────┐  ┌──────────────────────┐                   │
│  │ gRPC Handler           │  │ Controller           │                   │
│  │ (Request Routing) ─────┼─▶│ (Central Coordinator) │                   │
│  └────────────────────────┘  └───────┬──────────────┘                   │
│                                      │                                  │
│  ┌───────────────────────────────────▼──────────────┐                   │
│  │ StateManager (Memory Cache + Disk Persistence)    │                   │
│  └──────────────────────────────────────────────────┘                   │
└──────────────────────────────┬──────────────────────────────────────────┘
                               │
                               ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                        Agent Execution Layer                             │
│  ┌───────────────────────────┐  ┌──────────────────────────────────┐    │
│  │ Task (Agent Loop Core)    │  │ ToolExecutor (Tool Coordinator)  │    │
│  └─────────┬─────────────────┘  └──────────────────────────────────┘    │
│            │                                                            │
│  ┌─────────▼─────────────────┐  ┌──────────────────────────────────┐    │
│  │ AssistantMessage Parser   │  │ ContextManager                   │    │
│  │ (XML/Native Tool Parsing) │  │ (Context Window Management)      │    │
│  └───────────────────────────┘  └──────────────────────────────────┘    │
└──────────────────────────────┬──────────────────────────────────────────┘
                               │
                               ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                        Prompt Engineering Layer                          │
│  ┌────────────────────────┐  ┌──────────────────────────────────┐       │
│  │ PromptRegistry         │──▶ PromptBuilder (Prompt Assembly)  │       │
│  │ (Variant Selection)    │  └──────┬───────────────┬───────────┘       │
│  └────────────────────────┘         │               │                   │
│                              ┌──────▼──────┐  ┌─────▼──────────┐       │
│                              │ ClineToolSet│  │ TemplateEngine │       │
│                              │ (Tool       │  │ (Placeholder   │       │
│                              │  Registry)  │  │  Replacement)  │       │
│                              └─────────────┘  └────────────────┘       │
└──────────────────────────────┬──────────────────────────────────────────┘
                               │
                               ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                        API Abstraction Layer                             │
│  ┌──────────────────────────────────────────────────────────────────┐   │
│  │ buildApiHandler() (Factory Pattern)                               │   │
│  └──┬────────┬────────┬──────────┬─────────────────┬────────┬──────┘   │
│     ▼        ▼        ▼          ▼                 ▼        ▼          │
│  ┌──────┐ ┌──────┐ ┌──────┐ ┌──────────┐ ┌────────────┐ ┌─────────┐  │
│  │Anthr.│ │OpenAI│ │Gemini│ │OpenRouter│ │40+ Other   │ │Transform│  │
│  └──────┘ └──────┘ └──────┘ └──────────┘ │Providers   │ │Pipeline │  │
│                                           └────────────┘ └─────────┘  │
│  ┌─────────────────────────┐                                           │
│  │ @withRetry() (Exponential│                                           │
│  │  Backoff)                │                                           │
│  └─────────────────────────┘                                           │
└─────────────────────────────────────────────────────────────────────────┘
                               │
                               ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                          Integration Layer                               │
│  ┌──────────────┐ ┌──────────────┐ ┌──────────────┐ ┌──────────────┐   │
│  │ McpHub       │ │BrowserSession│ │CommandExecutor│ │DiffView     │   │
│  │ (MCP Mgmt)   │ │ (Puppeteer)  │ │ (Terminal     │ │Provider     │   │
│  │              │ │              │ │  Management)  │ │             │   │
│  └──────────────┘ └──────────────┘ └──────────────┘ └──────────────┘   │
│  ┌──────────────────────┐                                              │
│  │ FileContextTracker   │                                              │
│  │ (File Monitoring)    │                                              │
│  └──────────────────────┘                                              │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## 4. Core Module Details

### 4.1 Extension Initialization Flow

```text
  VS Code         extension.ts      common.ts       HostProvider     StateManager    WebviewProvider   Controller
    │                  │                │                │                │                │               │
    │ activate(ctx)    │                │                │                │                │               │
    │─────────────────▶│                │                │                │                │               │
    │                  │ setupHost(ctx) │                │                │                │               │
    │                  │───────────────────────────────▶│                │                │               │
    │                  │                │                │                │                │               │
    │                  │                │    ┌───────────┴───────────┐   │                │               │
    │                  │                │    │ Initialize platform   │   │                │               │
    │                  │                │    │ adapters:             │   │                │               │
    │                  │                │    │ DiffViewProvider,     │   │                │               │
    │                  │                │    │ TerminalManager       │   │                │               │
    │                  │                │    └───────────┬───────────┘   │                │               │
    │                  │                │                │                │                │               │
    │                  │ initialize(ctx)│                │                │                │               │
    │                  │───────────────▶│                │                │                │               │
    │                  │                │ SM.initialize(ctx)             │                │               │
    │                  │                │───────────────────────────────▶│                │               │
    │                  │                │                │  ┌────────────┴────────────┐   │               │
    │                  │                │                │  │ Read disk state into    │   │               │
    │                  │                │                │  │ memory cache:           │   │               │
    │                  │                │                │  │ globalState, secrets,   │   │               │
    │                  │                │                │  │ workspaceState          │   │               │
    │                  │                │                │  └────────────┬────────────┘   │               │
    │                  │                │                │                │                │               │
    │                  │                │ Initialize Logger, ErrorService│                │               │
    │                  │                │ Initialize ClineEndpoint config│                │               │
    │                  │                │ Initialize PostHog telemetry   │                │               │
    │                  │                │                │                │                │               │
    │                  │                │ new WebviewProvider(ctx)       │                │               │
    │                  │                │───────────────────────────────────────────────▶│               │
    │                  │                │                │                │    new Controller()            │
    │                  │                │                │                │                │──────────────▶│
    │                  │                │                │                │                │  ┌────────────┴──────┐
    │                  │                │                │                │                │  │ Init McpHub      │
    │                  │                │                │                │                │  │ Init Account     │
    │                  │                │                │                │                │  │ Init Workspace   │
    │                  │                │                │                │                │  └────────────┬──────┘
    │                  │                │                │                │                │               │
    │  Register cmds   │                │                │                │                │               │
    │◄─────────────────│ (addToChat, explainCode, etc.)  │                │                │               │
    │  Register code   │               │                │                │                │               │
    │  action providers│               │                │                │                │               │
    │◄─────────────────│                │                │                │                │               │
    │  Register URI    │ (OAuth callback)│               │                │                │               │
    │  Handler         │                │                │                │                │               │
    │◄─────────────────│                │                │                │                │               │
    │                  │                │                │                │                │               │
    │                  │ performStorageMigrations()      │                │                │               │
    │                  │───────────────▶│                │                │                │               │
    │                  │                │ Execute one-time data migrations│                │               │
    │                  │                │                │                │                │               │
```

### 4.2 Controller — Central Coordinator

The Controller is the hub of the entire extension, responsible for managing task lifecycle, state synchronization, and external services.

```typescript
class Controller {
    task?: Task                          // Currently running task
    mcpHub: McpHub                       // MCP server management
    accountService: ClineAccountService  // Account management
    authService: AuthService             // Authentication flow
    stateManager: StateManager           // State persistence
    workspaceManager?: WorkspaceRootManager  // Multi-root workspace
}
```

**Core Responsibilities**:
- **Task Management**: Create/resume/cancel tasks, using SQLite for task locking to prevent concurrent execution
- **State Synchronization**: Push complete serialized state to WebView via `postStateToWebview()`
- **gRPC Routing**: Receive ProtoBus requests and dispatch to corresponding Handlers
- **Remote Configuration**: Periodically (1 hour) fetch enterprise policies and MCP allowlists

### 4.3 Task — Agent Loop Core

The Task class implements Cline's **Agentic Loop**, the most critical component of the entire system.

```text
  ┌──────────────────┐
  │  User submits task│
  └────────┬─────────┘
           ▼
  ┌──────────────────┐
  │ startTask(prompt) │
  └────────┬─────────┘
           ▼
  ┌──────────────────────────┐
  │ say('task', prompt)      │
  │ Display in chat          │
  └────────┬─────────────────┘
           ▼
  ┌──────────────────────────┐
  │ initiateTaskLoop()       │
  └────────┬─────────────────┘
           ▼
  ┌────────────────────────────────────┐◄──────────────────────────────────┐
  │ recursivelyMakeClineRequests()     │                                   │
  └────────┬───────────────────────────┘                                   │
           ▼                                                               │
      ┌────────────┐    abort=true    ┌─────────────────────┐              │
      │ Check abort │───────────────▶│ Throw exception,    │              │
      │ flag        │                 │ end task            │              │
      └────┬───────┘                  └─────────────────────┘              │
           │ Continue                         ▲                           │
           ▼                                   │                           │
  ┌──────────────────────┐  Exceeded+YOLO      │                           │
  │ Check consecutive    │────────────────────┘                           │
  │ error limit          │                                                 │
  └───┬──────────┬───────┘                                                 │
      │          │ Exceeded+Interactive                                    │
      │          ▼                                                         │
      │  ┌─────────────────────────────┐                                   │
      │  │ ask('mistake_limit_reached') │                                   │
      │  │ Request user guidance        │                                   │
      │  └────────────┬────────────────┘                                   │
      │ Not exceeded   │                                                   │
      ▼               ▼                                                    │
  ┌──────────────────────┐                                                 │
  │ Build system prompt   │                                                 │
  └────────┬─────────────┘                                                 │
           ▼                                                               │
  ┌──────────────────────────┐                                             │
  │ Initialize checkpoint    │                                             │
  │ (if enabled)             │                                             │
  └────────┬─────────────────┘                                             │
           ▼                                                               │
  ┌──────────────────────────────┐                                         │
  │ Check if context compression │                                         │
  │ is needed                    │                                         │
  └────────┬─────────────────────┘                                         │
           ▼                                                               │
  ┌──────────────────────────────┐                                         │
  │ api.createMessage()          │                                         │
  │ Stream LLM call              │                                         │
  └────────┬─────────────────────┘                                         │
           ▼                                                               │
  ┌──────────────────────────────┐                                         │
  │ Process streaming response   │                                         │
  └────────┬─────────────────────┘                                         │
           ▼                                                               │
      ┌──────────────┐                                                     │
      │ Parse content │                                                     │
      │ type          │                                                     │
      └──┬─────┬─────┴────┐                                                │
         │     │          │                                                │
   Text  │ Reasoning│  Tool call│                                           │
         ▼     ▼          ▼                                                │
  ┌──────────┐ ┌──────────┐ ┌─────────────────────────┐                    │
  │say('text')│ │say       │ │executeTool(name, params) │                    │
  │Display   │ │('reason')│ └────────────┬────────────┘                    │
  │text      │ │Display   │              ▼                                  │
  └─────┬────┘ │thinking  │       ┌────────────┐                           │
        │      └──────────┘       │ User       │                           │
        │                         │ approves?  │                           │
        │                         └──┬──────┬──┘                           │
        │                    Reject  │      │ Approve                      │
        │                    ┌──────┘      └──────┐                        │
        │                    ▼                     ▼                        │
        │   ┌──────────────────────┐  ┌──────────────────────┐             │
        │   │recordToolRejection() │  │ Execute tool         │             │
        │   │Return rejection info │  │ (File/Cmd/Browser/MCP)│             │
        │   └──────────┬───────────┘  └──────────┬───────────┘             │
        │              │                         │                         │
        │              ▼                         ▼                         │
        │         ┌──────────────────────────────────┐                     │
        │         │ Collect tool results              │                     │
        │         └──────────────┬───────────────────┘                     │
        │                        │                                         │
        ▼                        ▼                                         │
  ┌───────────────────────────────────┐                                    │
  │ More content?                     │                                    │
  └───────┬───────────────────┬───────┘                                    │
          │                   │                                            │
    Yes   │      attempt_     │                                            │
          │      completion   ▼                                            │
          │           ┌────────────────┐                                   │
          └──────────▶│ Task complete   │                                   │
          │           └────────────────┘                                   │
          └────────────────────────────────────────────────────────────────┘
```

**Recursive Loop Core — `recursivelyMakeClineRequests()`**:

1. **Pre-checks**: Abort flag, consecutive error count, API request count
2. **Checkpoint Management**: Create Git snapshot on first request
3. **Context Compression**: Detect if context window is approaching limit, trigger automatic summarization or file read optimization
4. **API Call**: Build system prompt + message history + tool definitions, send to LLM
5. **Stream Processing**: Parse text, reasoning, and tool calls chunk by chunk
6. **Tool Execution**: Parse tool parameters → Request user approval → Execute → Collect results
7. **Recursion**: Feed tool results back as new user messages, recursively call itself

**Key States (TaskState)**:

| State | Type | Description |
|------|------|------|
| `isStreaming` | boolean | Whether currently receiving API response |
| `abort` | boolean | Abort flag |
| `consecutiveMistakeCount` | number | Consecutive error count (pauses when limit reached) |
| `apiRequestCount` | number | Total API request count |
| `conversationHistoryDeletedRange` | [number, number] | Deleted message range in history (compression) |
| `currentlySummarizing` | boolean | Whether context summarization is in progress |

### 4.4 MessageStateHandler — Dual-Track Message Management

Task internally maintains two independent message histories:

```text
 ┌─────────────────────────────────────────┐     ┌─────────────────────────────────────┐
 │   API History (apiConversationHistory)   │     │   UI Messages (clineMessages)       │
 │                                         │     │                                     │
 │  ┌───────────────────────────────────┐  │     │  ┌─────────────────────────────┐    │
 │  │ system prompt                     │──┼─ ─ ─┼─▶│ say: task                   │    │
 │  └───────────────────────────────────┘  │Format│  └─────────────────────────────┘    │
 │  ┌───────────────────────────────────┐  │     │  ┌─────────────────────────────┐    │
 │  │ user: task description            │  │     │  │ say: api_req_started        │    │
 │  └───────────────────────────────────┘  │     │  └─────────────────────────────┘    │
 │  ┌───────────────────────────────────┐  │     │  ┌─────────────────────────────┐    │
 │  │ assistant: text + tool_use        │──┼─ ─ ─┼─▶│ say: text                   │    │
 │  │                                   │──┼─ ─ ─┼─▶│ ask: tool (approval request) │    │
 │  └───────────────────────────────────┘  │Split │  └─────────────────────────────┘    │
 │  ┌───────────────────────────────────┐  │Display│  ┌─────────────────────────────┐    │
 │  │ user: tool_result                 │──┼─ ─ ─┼─▶│ say: command_output          │    │
 │  └───────────────────────────────────┘  │Tool  │  └─────────────────────────────┘    │
 │  ┌───────────────────────────────────┐  │Output│  ┌─────────────────────────────┐    │
 │  │ assistant: attempt_completion     │  │     │  │ say: completion_result       │    │
 │  └───────────────────────────────────┘  │     │  └─────────────────────────────┘    │
 └─────────────────────────────────────────┘     └─────────────────────────────────────┘
```

- **API History**: Anthropic SDK format, passed directly to LLM, contains complete tool_use/tool_result pairs
- **UI Messages**: Formatted ClineMessages, rendered as different components by type (text, commands, browser screenshots, etc.)

---

## 5. API Abstraction Layer

### 5.1 Provider Architecture

```text
                  ┌─────────────────────────────────────────────────┐
                  │           <<interface>> ApiHandler               │
                  ├─────────────────────────────────────────────────┤
                  │ + createMessage(systemPrompt, messages,         │
                  │                 tools?) : ApiStream             │
                  │ + getModel() : ApiHandlerModel                  │
                  │ + getApiStreamUsage?() : ApiStreamUsageChunk    │
                  │ + abort?() : void                               │
                  └──────────────────────┬──────────────────────────┘
                                         │
             ┌───────────┬───────────┬───┴────┬───────────┬───────────┐
             │           │           │        │           │           │
             ▼           ▼           ▼        ▼           ▼           ▼
  ┌────────────────┐┌──────────┐┌────────┐┌───────────┐┌────────┐┌───────────┐
  │ Anthropic      ││ OpenAI   ││ Gemini ││OpenRouter ││ Ollama ││ VsCodeLm  │
  │ Handler        ││ Handler  ││ Handler││ Handler   ││ Handler││ Handler   │
  ├────────────────┤├──────────┤├────────┤├───────────┤├────────┤├───────────┤
  │-client:        ││-client:  ││-client:││-client:   ││-client:││-client:   │
  │ Anthropic      ││ OpenAI   ││ GenAI  ││ OpenAI    ││ Ollama ││ LangModel │
  ├────────────────┤├──────────┤├────────┤├───────────┤├────────┤├───────────┤
  │+createMessage()││+create   ││+create ││+create    ││+create ││+create    │
  │+getModel()     ││ Message()││ Msg()  ││ Message() ││ Msg()  ││ Message() │
  └────────────────┘│+getModel()│+get    ││+getModel()││+get    ││+getModel()│
                    └──────────┘│ Model()│└───────────┘│ Model()│└───────────┘
                                └────────┘             └────────┘

         ┌──────────────────────────────────────┐
         │    <<factory>> buildApiHandler        │
         ├──────────────────────────────────────┤
         │ + buildApiHandler(config, mode)       │──────creates──────▶ ApiHandler
         └──────────────────────────────────────┘
```

**Unified Stream Type**: All providers' `createMessage()` returns the same `ApiStream`:

```typescript
type ApiStream = AsyncGenerator<ApiStreamChunk>

type ApiStreamChunk =
  | { type: "text", text: string }
  | { type: "usage", inputTokens, outputTokens, cacheWriteTokens?, ... }
  | { type: "tool_calls", tool_call: { id, name, arguments } }
  | { type: "reasoning", reasoning: string, signature?, ... }
```

### 5.2 Message Format Conversion Pipeline

```text
                                                  ┌──────────────────────────┐
                                          ┌──────▶│ anthropic-format.ts      │──────┐
                                          │       │ Add cache control /      │      │
                                          │       │ handle thinking blocks   │      │
                                          │       └──────────────────────────┘      │
                                          │       ┌──────────────────────────┐      │
                                          ├──────▶│ openai-format.ts         │──────┤
                                          │       │ Standardize tool call IDs│      │
                                          │       │ Handle reasoning details │      │
 ┌─────────────────────┐  ┌────────────┐  │       └──────────────────────────┘      │
 │ ClineStorageMsg[]   │  │            │  │       ┌──────────────────────────┐      │  ┌─────────────┐
 │ (Anthropic extended │─▶│ Target     │──┼──────▶│ gemini-format.ts         │──────┼─▶│ ApiStream   │
 │  format)            │  │ provider?  │  │       │ Thinking signature map / │      │  │ (Unified    │
 └─────────────────────┘  │            │  │       │ function calls           │      │  │  stream out)│
                          └────────────┘  │       └──────────────────────────┘      │  └─────────────┘
                                          │       ┌──────────────────────────┐      │
                                          ├──────▶│ r1-format.ts             │──────┤
                                          │       │ Reasoning model format   │      │
                                          │       │ (DeepSeek)               │      │
                                          │       └──────────────────────────┘      │
                                          │       ┌──────────────────────────┐      │
                                          ├──────▶│ o1-format.ts             │──────┤
                                          │       │ O1/O3 reasoning format   │      │
                                          │       └──────────────────────────┘      │
                                          │       ┌──────────────────────────┐      │
                                          └──────▶│ openai-response-format   │──────┘
                                                  │ Responses API format     │
                                                  └──────────────────────────┘
```

### 5.3 Retry Mechanism

Uses the `@withRetry()` decorator for automatic retries:

- **Exponential backoff**: `delay = min(maxDelay, baseDelay * 2^attempt)`
- **Rate limit aware**: Parses `retry-after` header (supports seconds and Unix timestamps)
- **AsyncGenerator compatible**: Seamlessly integrates with streaming APIs
- Default configuration: max 3 retries, base delay 1s, max delay 10s

---

## 6. System Prompt Engineering

### 6.1 Modular Prompt Architecture

```text
 ┌──────────────────────── Variant Selection ────────────────────────────────────────────┐
 │                                                                                 │
 │  ┌─────────────────────────┐    ┌────────────────┐    ┌─────────────────────┐   │
 │  │ SystemPromptContext     │───▶│ PromptRegistry │───▶│ Variant Matcher     │   │
 │  │ (Model/Provider/        │    │ (Singleton)     │    │ (Match by model     │   │
 │  │  Settings)              │    │                │    │  family)            │   │
 │  └─────────────────────────┘    └────────────────┘    └──────────┬──────────┘   │
 └─────────────────────────────────────────────────────────────────┬───────────────┘
                                                                   │
                                          ┌──────────┬─────────┬───┴───┬─────────┬───────────┬──────────┐
                                          ▼          ▼         ▼       ▼         ▼           ▼          ▼
 ┌──────────────────────── Variant Library (variants/) ──────────────────────────────────────────────────────┐
 │  ┌──────────┐ ┌───────────┐ ┌───────────────┐ ┌────┐ ┌──────────────┐ ┌─────────┐ ┌────────────────┐  │
 │  │ GENERIC  │ │ NEXT_GEN  │ │NATIVE_NEXT_GEN│ │ XS │ │GPT_5 /       │ │GEMINI_3 │ │HERMES / GLM /  │  │
 │  │(Generic  │ │(Claude 4, │ │(Native tool   │ │(Small│ │NATIVE_GPT_5  │ │         │ │DEVSTRAL...     │  │
 │  │ fallback)│ │ GPT-5)    │ │ calls)        │ │models)│ │              │ │         │ │                │  │
 │  └─────┬────┘ └─────┬─────┘ └──────┬────────┘ └──┬─┘ └──────────────┘ └─────────┘ └────────────────┘  │
 └────────┼────────────┼──────────────┼─────────────┼────────────────────────────────────────────────────┘
          │            │              │             │
          └────────────┴──────┬───────┴─────────────┘
                              ▼
 ┌──────────────────────── Prompt Assembly ───────────────────────────────────────────┐
 │  ┌──────────────┐                                                              │
 │  │ PromptBuilder│                                                              │
 │  └──┬─────┬─────┴──┐                                                           │
 │     │     │        │                                                           │
 │     ▼     ▼        ▼                                                           │
 │  ┌──────────┐ ┌──────────────┐ ┌──────────────────┐                            │
 │  │Component │ │ Template     │ │ Tool Definitions  │                            │
 │  │Library   │ │ Engine       │ │ tools/            │                            │
 │  │components│ │ templates/   │ │                   │                            │
 │  └────┬─────┘ └──────┬───────┘ └──────┬──────┬────┘                            │
 └───────┼──────────────┼────────────────┼──────┼─────────────────────────────────┘
         │              │                │      │
         │              │                │      │
         ▼              ▼                ▼      ▼
 ┌──────────────────────── Output ──────────────────────────────────────────────────┐
 │                                                                                │
 │  ┌──────────────────────────────────┐    ┌────────────────────────────────┐    │
 │  │ Complete System Prompt            │    │ Native Tool Definitions        │    │
 │  │ ◄── AGENT_ROLE, RULES,          │    │ (JSON Schema)                  │    │
 │  │     CAPABILITIES, SYSTEM_INFO   │    │ ◄── Native format conversion   │    │
 │  │ ◄── {{PLACEHOLDER}} replacement │    │                                │    │
 │  │ ◄── Tool specs → XML/JSON       │    │                                │    │
 │  └──────────────────────────────────┘    └────────────────────────────────┘    │
 └────────────────────────────────────────────────────────────────────────────────┘
```

### 6.2 System Prompt Composition

The system prompt consists of the following composable Sections:

| Section | Description | Example Content |
|---------|------|----------|
| `AGENT_ROLE` | Agent identity and role | "You are Cline, a professional software engineering assistant..." |
| `TOOL_USE` | Tool usage instructions | Tool format description, usage specifications, examples |
| `TOOLS` | Specific tool definitions | Parameters and descriptions for write_to_file, execute_command, etc. |
| `MCP` | MCP server information | Tool/resource list of connected servers |
| `EDITING_FILES` | File editing guidelines | Diff editing format, search-replace rules |
| `CAPABILITIES` | Agent capability description | File operations, command execution, browser control |
| `RULES` | Behavioral rules | Safety constraints, interaction specifications |
| `SYSTEM_INFO` | System environment info | OS, Shell, working directory, current date |
| `OBJECTIVE` | Current task objective | User-input task description |
| `USER_INSTRUCTIONS` | User custom instructions | .clinerules file contents |

### 6.3 Variant Configuration Example

```typescript
// variants/next-gen/config.ts
export const config = createVariant(ModelFamily.NEXT_GEN)
  .description("Optimized prompts for next-gen models")
  .version(1)
  .tags("next-gen", "production")
  .matcher((ctx) => isNextGenModelFamily(ctx.providerInfo.model.id))
  .template(baseTemplate)
  .components(
    SystemPromptSection.AGENT_ROLE,
    SystemPromptSection.TOOL_USE,
    SystemPromptSection.RULES,
    SystemPromptSection.CAPABILITIES,
    SystemPromptSection.OBJECTIVE,
    // ...
  )
  .tools(
    ClineDefaultTool.BASH,
    ClineDefaultTool.FILE_READ,
    ClineDefaultTool.FILE_EDIT,
    ClineDefaultTool.BROWSER_ACTION,
    ClineDefaultTool.ASK_FOLLOWUP,
    ClineDefaultTool.ATTEMPT_COMPLETION,
    // ...
  )
  .overrideComponent(SystemPromptSection.RULES, {
    template: customRulesTemplate  // Override generic rules
  })
  .build()
```

### 6.4 Tool Specification System

Each tool is defined as a `ClineToolSpec`, supporting multiple variants:

```typescript
interface ClineToolSpec {
  variant: ModelFamily       // Applicable model family
  id: ClineDefaultTool       // Tool enum ID
  name: string               // Tool name
  description: string        // Functionality description
  contextRequirements?: (ctx) => boolean  // Conditional enablement
  parameters?: ClineToolSpecParameter[]
}
```

**Automatic Fallback**: If a tool lacks a variant for a specific ModelFamily, the GENERIC variant is used automatically.

**Multi-format Conversion**: The same tool spec can be converted to:
- **XML format**: Text description embedded in system prompt (for standard models)
- **OpenAI Tool**: `{ type: "function", function: { name, parameters } }`
- **Anthropic Tool**: `{ name, input_schema: { type: "object", properties } }`
- **Gemini Tool**: `{ name, parameters: { type: "OBJECT", properties } }`

---

## 7. Communication Layer — ProtoBus

### 7.1 Communication Architecture

Cline uses a custom **ProtoBus protocol** for communication between the extension and WebView. This is a gRPC simulation layer built on the VS Code `postMessage` API.

```text
  WebView (React)    ProtoBus Client    VS Code postMessage    gRPC Handler       Controller
       │                   │                    │                    │                  │
       │ TaskService       │                    │                    │                  │
       │ .newTask(req)     │                    │                    │                  │
       │──────────────────▶│                    │                    │                  │
       │                   │ postMessage({      │                    │                  │
       │                   │  type:"grpc_req",  │                    │                  │
       │                   │  service:"Task..", │                    │                  │
       │                   │  method:"newTask", │                    │                  │
       │                   │  request_id: uuid  │                    │                  │
       │                   │ })                 │                    │                  │
       │                   │───────────────────▶│                    │                  │
       │                   │                    │ handleGrpcRequest()│                  │
       │                   │                    │───────────────────▶│                  │
       │                   │                    │                    │ handleInitTask() │
       │                   │                    │                    │─────────────────▶│
       │                   │                    │                    │                  │
       │                   │                    │                    │  Create Task     │
       │                   │                    │                    │  instance        │
       │                   │                    │                    │                  │
       │                   │                    │                    │◄─────────────────│
       │                   │                    │ postMessage({      │  return response │
       │                   │                    │◄───────────────────│                  │
       │                   │                    │  type:"grpc_resp", │                  │
       │                   │  event listener    │  request_id: uuid})│                  │
       │                   │◄───────────────────│                    │                  │
       │  Promise resolve  │                    │                    │                  │
       │◄──────────────────│                    │                    │                  │
       │                   │                    │                    │                  │
       │                   │      ┌─────────── Streaming Subscribe (subscribeToState) ─┐  │
       │                   │      │             │                    │                │  │
       │                   │      │  grpc_response (is_streaming=true)               │  │
       │                   │◄─────┼─────────────│◄───────────────────┼────────────────│  │
       │ Update React State│      │             │                    │                │  │
       │◄──────────────────│      │             │                    │                │  │
       │                   │      │  grpc_response (is_streaming=true)               │  │
       │                   │◄─────┼─────────────│◄───────────────────┼────────────────│  │
       │ Update React State│      │             │                    │                │  │
       │◄──────────────────│      │             │                    │                │  │
       │                   │      │  grpc_response (is_streaming=false)              │  │
       │                   │◄─────┼─────────────│◄───────────────────┼────────────────│  │
       │                   │      │             │                    │                │  │
       │                   │      │   is_streaming=false means       │                │  │
       │                   │      │   stream ended                  │                │  │
       │                   │      └─────────────┼────────────────────┼────────────────┘  │
       │                   │                    │                    │                   │
```

### 7.2 Service Definitions

| Proto Service | Description | Key RPCs |
|---|---|---|
| `TaskService` | Task management | newTask, askResponse, cancelTask, showTaskWithId |
| `StateService` | State management | subscribeToState (stream), updateSettings, resetState |
| `UiService` | UI interaction | subscribeToPartialMessage (stream), scrollToSettings |
| `FileService` | File operations | searchFiles, openFile |
| `AccountService` | Account authentication | subscribeToAuthStatusUpdate (stream) |
| `ModelsService` | Model configuration | getAvailableModels |
| `McpService` | MCP management | getMcpServers, updateMcpServer |

### 7.3 Platform Differences

| Feature | VS Code WebView | Standalone (CLI/JetBrains) |
|------|-----------------|---------------------------|
| Message encoding | Direct object passing (none) | JSON serialization |
| Message sending | `vscode.postMessage()` | Custom `standalonePostMessage` |
| Navigation bar | Hidden (uses VS Code title bar) | Custom navigation bar displayed |
| Terminal mentions | Supported | Not supported |

---

## 8. WebView UI Architecture

### 8.1 Tech Stack

- **React 18.3** + TypeScript
- **Vite 7.1** build tool
- **HeroUI 2.8** (based on Radix UI) component library
- **Tailwind CSS 4.1** styling
- **React Virtuoso** virtual scrolling list
- **Framer Motion** animations
- **Mermaid** diagram rendering

### 8.2 Component Hierarchy

```text
  ┌──────────┐
  │ App.tsx  │
  └────┬─────┘
       ▼
  ┌─────────────────────────────────┐
  │ Providers.tsx                   │
  │ (Platform, State, Auth)         │
  └────┬────────────────────────────┘
       ▼
  ┌──────────┐
  │ View     │
  │ Router   │
  └──┬──┬──┬──┬──┬──┘
     │  │  │  │  │
     │  │  │  │  └──── Account ──▶ AccountView
     │  │  │  └─────── MCP ──▶ McpView
     │  │  └────────── History ──▶ HistoryView
     │  └───────────── Settings ──▶ SettingsView
     └──────────────── Chat ──▶ ┌──────────────────────────────────────────────┐
                                │ ChatView (Main Chat Interface)               │
                                ├──────────────────────────────────────────────┤
                                │                                              │
                                │  ┌────────────────────────────────────────┐  │
                                │  │ TaskSection (Task Header + Progress)    │  │
                                │  └────────────────────────────────────────┘  │
                                │                                              │
                                │  ┌────────────────────────────────────────┐  │
                                │  │ MessagesArea (Virtuoso Virtual List)   │  │
                                │  │                                        │  │
                                │  │  ┌──────────────────────────────────┐  │  │
                                │  │  │ ChatRow (Message Renderer, 46KB) │  │  │
                                │  │  ├──────────────────────────────────┤  │  │
                                │  │  │ ├── TextRow / MarkdownRow       │  │  │
                                │  │  │ ├── CommandOutputRow            │  │  │
                                │  │  │ ├── DiffEditRow                 │  │  │
                                │  │  │ ├── BrowserSessionRow           │  │  │
                                │  │  │ │   (Screenshots + Actions)     │  │  │
                                │  │  │ ├── McpResponseDisplay          │  │  │
                                │  │  │ └── ReasoningRow (Thinking      │  │  │
                                │  │  │     Process)                    │  │  │
                                │  │  └──────────────────────────────────┘  │  │
                                │  └────────────────────────────────────────┘  │
                                │                                              │
                                │  ┌────────────────────────────────────────┐  │
                                │  │ InputSection                           │  │
                                │  │  ┌──────────────────────────────────┐  │  │
                                │  │  │ ChatTextArea (57KB, Auto-expand) │  │  │
                                │  │  │  ├── Slash command autocomplete  │  │  │
                                │  │  │  │   (fuse.js fuzzy search)      │  │  │
                                │  │  │  └── File/image attachments      │  │  │
                                │  │  │      (max 10 items)              │  │  │
                                │  │  └──────────────────────────────────┘  │  │
                                │  └────────────────────────────────────────┘  │
                                └──────────────────────────────────────────────┘
```

### 8.3 State Management

The WebView uses **React Context** for global state management:

```text
  ┌───────────────────────────────────────────────────────────────────────┐
  │ ExtensionStateContext (~1000 lines)                                   │
  └──────┬────────────────────┬──────────────────────┬────────────────────┘
         │                    │                      │
         │ subscribeToState   │ subscribeToPartial   │ subscribeToShow
         │                    │ Message              │ Webview
         ▼                    ▼                      ▼
  ┌──────────────────┐ ┌──────────────┐       ┌──────────┐
  │Full              │ │Streaming     │       │ Focus    │
  │ExtensionState    │ │message update│       │ events   │
  ├──────────────────┤ └──────────────┘       └──────────┘
  │ clineMessages[]  │
  │ apiConfiguration │
  │ autoApproval     │
  │   Settings       │
  │ mcpServers[]     │
  │ taskHistory[]    │
  │ userInfo         │
  └──────────────────┘

  ┌───────────────────────────────┐
  │ ClineAuthContext              │
  └──────┬────────────────────────┘
         │ subscribeToAuthStatusUpdate
         ▼
  ┌──────────────┐
  │ Auth status   │
  ├──────────────┤
  │ User org list │
  └──────────────┘

  ┌───────────────────────────────┐
  │ PlatformContext               │
  └──────┬────────────────────────┘
         │
         ▼
  ┌──────────────────────────────┐
  │ Platform config              │
  │ (VSCode/Standalone)          │
  └──────────────────────────────┘
```

---

## 9. Integration Layer

### 9.1 MCP (Model Context Protocol)

```text
                         ┌─────────────────────────┐
                         │ McpHub (Central Manager)  │
                         └──┬──┬──┬──┬──┬──┬──┬──┬─┘
                            │  │  │  │  │  │  │  │
        ┌───────────────────┘  │  │  │  │  │  │  └──────────────────────┐
        │       ┌──────────────┘  │  │  │  │  └──────────┐             │
        │       │       ┌─────────┘  │  │  └────┐        │             │
        ▼       ▼       ▼            │  │       ▼        ▼             ▼
 ┌───────────┐┌──────────────┐┌──────┴──┴──────┐┌──────────┐┌──────────────────┐
 │mcpSettings││chokidar      ││ McpConnection  ││McpOAuth  ││ Server status    │
 │.json      ││file watch    ││ (3 transports) ││Manager   ││ tracking         │
 │(config    ││(auto-reconnect)│               ││OAuth 2.0 ││ connecting/      │
 │ file)     ││              ││               ││+ PKCE    ││ connected/       │
 └───────────┘└──────────────┘│               ││          ││ disconnected     │
                              └──┬────┬────┬──┘└──────────┘└──────────────────┘
                                 │    │    │
                    ┌────────────┘    │    └────────────┐
                    ▼                 ▼                 ▼
             ┌─────────────┐  ┌─────────────┐  ┌──────────────┐
             │ Stdio       │  │ SSE         │  │ StreamableHTTP│
             │ Transport   │  │ Transport   │  │ Transport    │
             └──────┬──────┘  └──────┬──────┘  └──────┬───────┘
                    ▼                ▼                 ▼
             ┌─────────────┐  ┌─────────────┐  ┌──────────────┐
             │ Local MCP   │  │ Remote MCP  │  │ Remote MCP   │
             │ Server      │  │ Server      │  │ Server       │
             │ (subprocess)│  │ (SSE, auto- │  │ (HTTP        │
             │             │  │  reconnect) │  │  streaming)  │
             └─────────────┘  └─────────────┘  └──────────────┘

        ┌──────────────┐  ┌──────────────┐  ┌──────────────┐
        │ Tool Discovery│  │ Resource     │  │ Prompt       │
        │ (listTools)  │  │ Discovery    │  │ Discovery    │
        │              │  │(listResources)│  │(listPrompts) │
        └──────────────┘  └──────────────┘  └──────────────┘

        ┌──────────────────────┐
        │ Auto-approve settings│
        │ (per-tool)           │
        └──────────────────────┘
```

**Key Features**:
- **Three transports**: Stdio (local process), SSE (Server-Sent Events, auto-reconnect), StreamableHTTP
- **OAuth support**: `ClineOAuthClientProvider` manages PKCE flow, token storage, and refresh
- **File monitoring**: Monitors MCP server executable changes, auto-restart
- **Namespacing**: nanoid-prefixed short keys (`c` + 5 random chars) to avoid overly long tool names
- **Environment variable expansion**: Support for `${env:VAR_NAME}` syntax in configuration

### 9.2 Browser Automation

```text
  ┌──────────────────┐     ┌──────────────────────────────────────────────────────────┐
  │ browser_action   │────▶│ BrowserSession                                          │
  │ tool             │     ├──────────────────────────────────────────────────────────┤
  └──────────────────┘     │                                                          │
                           │  Modes:                                                  │
                           │  ┌─────────────────────┐  ┌───────────────────────────┐  │
                           │  │ Local Mode           │  │ Remote Mode               │  │
                           │  │ (Puppeteer Launch)   │  │ (WebSocket CDP)           │  │
                           │  └─────────────────────┘  └───────────────────────────┘  │
                           │                                                          │
                           │  Actions:                                                │
                           │  ┌──────────┐ ┌──────────┐ ┌─────────┐ ┌─────────────┐  │
                           │  │navigate  │ │click     │ │type     │ │scroll_up /  │  │
                           │  │(url)     │ │(x, y)   │ │(text)   │ │scroll_down  │  │
                           │  └──────────┘ └──────────┘ └─────────┘ └─────────────┘  │
                           │                                                          │
                           │  Output:                                                 │
                           │  ┌──────────────────┐ ┌──────────┐ ┌──────────┐         │
                           │  │ Screenshots       │ │ Console  │ │ Page     │         │
                           │  │ (WebP/PNG, base64)│ │ logs     │ │ errors   │         │
                           │  └──────────────────┘ └──────────┘ └──────────┘         │
                           │                                                          │
                           │  Features:                                               │
                           │  ┌───────────────────┐ ┌────────────────┐ ┌────────────┐│
                           │  │ User-Agent spoof  │ │ HTML stability │ │ WebSocket  ││
                           │  │ (Chrome 128)      │ │ detection      │ │ endpoint   ││
                           │  └───────────────────┘ │ (500ms polling)│ │ cache      ││
                           │                        └────────────────┘ │ (1h TTL)   ││
                           │                                           └────────────┘│
                           └──────────────────────────────────────────────────────────┘
```

### 9.3 Terminal Integration

```text
  ┌──────────────────────────────────────┐
  │ CommandExecutor (Unified Entry)       │
  └──────┬────────────────────┬──────────┘
         │                    │
         ▼                    ▼
  ┌──────────────┐    ┌──────────────────────────────────────────────┐
  │ Route        │    │ CommandOrchestrator (Shared Logic)            │
  │ Selection    │    ├──────────────────────────────────────────────┤
  └──┬─────┬──┬──┘    │ ┌─────────────────┐ ┌────────────────────┐  │
     │     │  │       │ │ Output Buffer    │ │ Debounced Update   │  │
     │     │  │       │ │ (60KB, 100 lines)│ │ (100ms, 10x/sec)  │  │
     │     │  │       │ └─────────────────┘ └────────────────────┘  │
     │     │  │       │ ┌─────────────────┐ ┌────────────────────┐  │
     │     │  │       │ │ Timeout Handling │ │ Stall Detection    │  │
     │     │  │       │ │ (user-config)    │ │ (5s no output)     │  │
     │     │  │       │ └─────────────────┘ └────────────────────┘  │
     │     │  │       │ ┌──────────────────────────────────────┐    │
     │     │  │       │ │ Background Cmd Tracking               │    │
     │     │  │       │ │ (Proceed While Running)               │    │
     │     │  │       │ └──────────────────────────────────────┘    │
     │     │  │       └──────────────────────────────────────────────┘
     │     │  │
     │     │  └── Sub-agent cmd ──┐
     │     │                      │
     │     └── CLI/JetBrains ─────┤
     │                            ▼
     │              ┌───────────────────────────────┐
     │              │ StandaloneTerminalManager      │
     │              │ (child_process)                │
     │              ├───────────────────────────────┤
     │              │ Node.js child_process          │
     │              │ (spawn/exec)                   │
     │              └───────────────────────────────┘
     │
     └── VS Code user commands
                    │
                    ▼
         ┌───────────────────────────────┐
         │ VscodeTerminalManager         │
         │ (Shell Integration)           │
         ├───────────────────────────────┤
         │ Shell Integration             │
         │ (Command output parsing)      │
         └───────────────────────────────┘
```

**Key Design Decisions**:
- Sub-agent commands are **always** routed to `StandaloneTerminalManager` (hidden terminal, doesn't interfere with user)
- "Proceed While Running" feature: Users can continue while commands execute, with background output tracking
- Large output handling: Outputs exceeding `MAX_BYTES_BEFORE_FILE` are dumped to disk files
- Shell Integration warning detection: Suggests switching to background terminal after 3+ warnings

### 9.4 Editor/Diff Integration

```text
                         openDiffEditor()
              ┌─────────────────────────────────┐
              ▼                                 │
  ┌─────────────────────────────┐               │
  │ [*] Initial State            │               │
  └──────────────┬──────────────┘               │
                 │                              │
                 ▼                              │
  ┌─────────────────────────────┐               │
  │          Open               │               │
  │ ┌─────────────────────────┐ │               │
  │ │ · Detect file encoding  │ │               │
  │ │ · Capture pre-edit      │ │               │
  │ │   diagnostics           │ │               │
  │ │ · Create Diff view      │ │               │
  │ └─────────────────────────┘ │               │
  └──────┬──────────────┬───────┘               │
         │              │                       │
   Stream update     User rejects               │
   content               │                       │
         │              │                       │
         ▼              ▼                       │
  ┌────────────────┐  ┌──────────────────────┐  │
  │   Streaming    │  │     Reverted         │  │
  │ ┌────────────┐ │  ├──────────────────────┤  │
  │ │·Throttled  │ │  │ Restore original     │  │
  │ │ updates    │ │  │ content /            │  │
  │ │ (10x/sec)  │ │  │ delete new files     │  │
  │ │·Smooth     │ │  └──────────┬───────────┘  │
  │ │ scroll     │ │             │              │
  │ │ animation  │ │             ▼              │
  │ │·Handle BOM │ │  ┌──────────────────────┐  │
  │ │ and EOL    │ │  │ [*] End              │  │
  │ └────────────┘ │  └──────────────────────┘  │
  │                │                            │
  │ ◄──── replaceText() (throttle 100ms) ────┐ │
  │                │                          │ │
  └───────┬────────┘                          │ │
          │                                   │ │
    User accepts/auto-save                    │ │
          │                                   │ │
          ▼                                   │ │
  ┌────────────────────────┐                  │ │
  │        Saved           │                  │ │
  │ ┌────────────────────┐ │                  │ │
  │ │·Compare auto-format│ │                  │ │
  │ │ differences        │ │                  │ │
  │ │·Capture post-edit  │ │                  │ │
  │ │ diagnostics        │ │                  │ │
  │ │·Report only new    │ │                  │ │
  │ │ Errors             │ │                  │ │
  │ └────────────────────┘ │                  │ │
  └──────────┬─────────────┘                  │ │
             │ Complete                       │ │
             ▼                                │ │
  ┌──────────────────────┐                    │ │
  │ [*] End              │                    │ │
  └──────────────────────┘                    │ │
```

**Abstract Design**: `DiffViewProvider` is an abstract base class supporting multiple platforms:
- **VS Code**: Native Diff Editor API
- **CLI/JetBrains**: `FileEditProvider` (pure Node.js fs implementation)
- **Jupyter Notebook**: Special handling for `.ipynb`, strips outputs to reduce context

### 9.5 Context Management

```text
  ┌──────────────────────────────────────────┐
  │ ContextManager (Context Window Mgmt)      │
  └──────┬──────────────┬──────────────┬─────┘
         │              │              │
         ▼              ▼              ▼
  ┌─────────────┐ ┌──────────────┐ ┌──────────────────┐
  │ Checkpoint   │ │ Context      │ │ File Read         │
  │ Truncation   │ │ Compression  │ │ Optimization      │
  │ (timestamp-  │ │ Detection    │ │ (replace stale    │
  │  based binary│ │ (token       │ │  file content)    │
  │  search)     │ │  threshold)  │ │                  │
  └─────────────┘ └──────────────┘ └──────────────────┘

  ┌──────────────────── Three-Layer Tracking System ────────────────────────┐
  │                                                                     │
  │  ┌──────────────────────────────────────────────────────────────┐   │
  │  │ FileContextTracker (File Tracking)                           │   │
  │  ├──────────────────────────────────────────────────────────────┤   │
  │  │ chokidar file monitoring                                     │   │
  │  │                                                              │   │
  │  │ Operation type tracking:                                     │   │
  │  │  ├── read_tool: read                                         │   │
  │  │  ├── cline_edited: edited by Cline                           │   │
  │  │  ├── user_edited: externally edited by user                  │   │
  │  │  └── file_mentioned: mentioned                               │   │
  │  └──────────────────────────────────────────────────────────────┘   │
  │                                                                     │
  │  ┌──────────────────────────────────────────────────────────────┐   │
  │  │ EnvironmentContextTracker (Environment Tracking)             │   │
  │  ├──────────────────────────────────────────────────────────────┤   │
  │  │ Environment metadata (OS, version, hostname)                  │   │
  │  └──────────────────────────────────────────────────────────────┘   │
  │                                                                     │
  │  ┌──────────────────────────────────────────────────────────────┐   │
  │  │ ModelContextTracker (Model Tracking)                         │   │
  │  ├──────────────────────────────────────────────────────────────┤   │
  │  │ Model usage records (provider, model ID, timestamp)           │   │
  │  └──────────────────────────────────────────────────────────────┘   │
  └─────────────────────────────────────────────────────────────────────┘
```

**FileContextTracker Core Logic**:
- Distinguishes between Cline edits vs. user external edits, avoiding false reports of "file changed" for its own modifications
- Uses a `recentlyEditedByCline` set to track recent edits
- After detecting external modifications, prompts Cline to re-read the file, preventing Diff edits based on stale content

---

## 10. State Management

### 10.1 StateManager Architecture

```text
                     ┌──────────────────────────┐
                     │ StateManager (Singleton)   │
                     └──┬──────────┬──────────┬──┘
                        │          │          │
            ┌───────────┘          │          └───────────────┐
            ▼                      ▼                          ▼
  ┌──────────────────┐   ┌─────────────────────┐   ┌───────────────────────┐
  │ Memory Cache      │   │ Debounced           │   │ API Methods            │
  │ (Instant R/W)     │   │ Persistence         │   │                       │
  ├──────────────────┤   │ (500ms batch write)  │   ├───────────────────────┤
  │ globalStateCache │   └────┬──────────┬─────┘   │ initialize(context)   │
  │ (API config,     │        │          │         │   Load from disk to   │
  │  mode, settings) │        ▼          ▼         │   cache               │
  │                  │   ┌─────────┐ ┌─────────┐   │                       │
  │ taskStateCache   │   │VS Code  │ │VS Code  │   │ setGlobalState(k, v)  │
  │ (task-level      │   │global   │ │Secret   │   │   Update cache +      │
  │  settings)       │   │State    │ │Storage  │   │   queue persistence   │
  │                  │   │(disk)   │ │(encrypted)│  │                       │
  │ secretsCache     │   └─────────┘ └─────────┘   │ getGlobalStateKey(k)  │
  │ (API keys,       │                              │   Read from cache     │
  │  encrypted)      │                              │   immediately         │
  │                  │                              │                       │
  │ workspaceState   │                              │                       │
  │ Cache            │                              │                       │
  │ (workspace-local │                              │                       │
  │  state)          │                              │                       │
  └──────────────────┘                              └───────────────────────┘
```

**Key Design Decisions**:
- **Debounced writes**: 500ms delayed batch writes to avoid frequent I/O
- **Multi-window isolation**: Each VS Code window has its own memory cache, no automatic cross-window synchronization
- **Direct reads at startup**: Cross-window state (e.g., `worktreeAutoOpenPath`) is read directly from `context.globalState` during `common.ts` initialization, bypassing the not-yet-ready cache
- **Mutex locks**: Uses `p-mutex` to prevent race conditions in message saving

---

## 11. Assistant Message Parsing

### 11.1 Parser Architecture

Cline uses a **state machine pattern** to parse LLM streaming output, supporting both XML tool tags and native tool call modes.

```text
                      Start parsing
                         │
                         ▼
  ┌─────────────────────────────────────────┐
  │              TextOrTag                  │    Output: TextStreamContent
  │                                         │    { type: "text", content, partial }
  │  ◄─── Normal text chars (loop) ──┐     │
  └─────┬────────────────────┬──┘───────────┘
        │                    │
        │ Detected tool      │ Input ends
        │ opening tag        │
        │ e.g. <write_to_file>│
        │                    ▼
        │            ┌──────────────┐
        │            │  [*] End     │
        │            └──────────────┘
        ▼
  ┌───────────────────────────────────────────┐
  │             InsideTool                    │    Output: ToolUse
  │                                           │    { type: "tool_use", name,
  │                                           │      params, partial }
  └──────┬──────────────────────┬─────────────┘
         │                      │
         │ Detected param       │ Detected tool
         │ opening tag          │ closing tag
         │ e.g. <path>          │
         │                      │
         ▼                      │
  ┌──────────────────────────┐  │
  │        InsideParam       │  │
  │                          │  │
  │ ◄── Accumulate param     │  │
  │     value (loop) ──┐     │  │
  └──────────┬─────────┘     │  │
             │                │  │
             │ Detected param │  │
             │ closing tag    │  │
             │                │  │
             └────▶ InsideTool│  │
                              │  │
                              └──┘───────▶ TextOrTag
```

**V2 Parser Optimizations**:
- Character-by-character iteration + state machine, avoiding V1's character accumulator overhead
- Pre-computed opening tag Map for O(1) lookup
- Special handling of "content parameters" (`write_to_file`, `new_rule`): Uses `lastIndexOf` to prevent nested closing tag false truncation
- Support for `partial: true` flag: Incomplete tool call blocks in streaming output

---

## 12. Data Flow Overview

### 12.1 Complete Task Execution Flow

```text
  User          WebView        ProtoBus       Controller       Task           LLM API      ToolExecutor
   │               │               │               │               │              │              │
   │ Input task    │               │               │               │              │              │
   │ + send        │               │               │               │              │              │
   │──────────────▶│               │               │               │              │              │
   │               │ newTask()     │               │               │              │              │
   │               │──────────────▶│               │               │              │              │
   │               │               │handleInitTask()               │              │              │
   │               │               │──────────────▶│               │              │              │
   │               │               │               │ Acquire task  │              │              │
   │               │               │               │ lock (SQLite) │              │              │
   │               │               │               │ new Task()    │              │              │
   │               │               │               │──────────────▶│              │              │
   │               │               │               │               │              │              │
   │               │◄──────────────┼───────────────┼── say("task") │              │              │
   │               │               │               │               │              │              │
   │               │               │               │  initiateTaskLoop()          │              │
   │               │               │               │               │              │              │
   │               │               │     ┌────── Agent Loop ───────┤              │              │
   │               │               │     │         │               │              │              │
   │               │               │     │         │ recursivelyMakeClineRequests()│              │
   │               │               │     │         │ Build system prompt           │              │
   │               │               │     │         │ (PromptRegistry)              │              │
   │               │               │     │         │ Load context (ContextManager) │              │
   │               │               │     │         │               │              │              │
   │               │               │     │         │ createMessage(prompt,history) │              │
   │               │               │     │         │─────────────────────────────▶│              │
   │               │               │     │         │              │              │              │
   │               │               │     │  ┌── Streaming Response ──┐           │              │
   │               │               │     │  │      │       │         │           │              │
   │               │               │     │  │      │ TextChunk / ReasoningChunk  │              │
   │               │               │     │  │      │◄────────────────────────────│              │
   │               │◄──────────────┼─────┼──┼── say("text")/say("reasoning")    │              │
   │               │               │     │  │      │       │         │           │              │
   │               │               │     │  │      │ ToolCallChunk   │           │              │
   │               │               │     │  │      │◄────────────────────────────│              │
   │               │               │     │  └──────┘       │         │           │              │
   │               │               │     │         │              │              │              │
   │               │               │     │  Parse tool calls (AssistantMessageParser)           │
   │               │               │     │         │              │              │              │
   │               │               │     │  [If tool call]        │              │              │
   │               │◄──────────────┼─────┼── ask("tool", description)            │              │
   │  Approve/     │               │     │         │              │              │              │
   │  Reject       │               │     │         │              │              │              │
   │──────────────▶│               │     │         │              │              │              │
   │               │ askResponse() │     │         │              │              │              │
   │               │──────────────▶┼─────┼────────▶│              │              │              │
   │               │               │     │         │              │              │              │
   │               │               │     │  [Approved] executeTool()             │              │
   │               │               │     │         │─────────────────────────────────────────▶│
   │               │               │     │         │              │              │  Tool result │
   │               │               │     │         │◄────────────────────────────────────────│
   │               │◄──────────────┼─────┼── say("command_output"/"tool_result") │              │
   │               │               │     │         │              │              │              │
   │               │               │     │  [Rejected] Record rejection, notify LLM            │
   │               │               │     │         │              │              │              │
   │               │               │     │  Recurse: Feed results back to LLM    │              │
   │               │               │     │         │              │              │              │
   │               │               │     │  [attempt_completion]  │              │              │
   │               │◄──────────────┼─────┼── say("completion_result")            │              │
   │               │               │     │         │ End loop      │              │              │
   │               │               │     └─────────┤              │              │              │
   │               │               │               │              │              │              │
   │               │               │    abortTask()/Task complete  │              │              │
   │               │               │◄──────────────┼──────────────│              │              │
   │               │               │               │ Release task │              │              │
   │               │               │               │ lock         │              │              │
   │               │◄──────────────┼── postStateToWebview()       │              │              │
   │               │               │               │              │              │              │
```

---

## 13. Key Design Patterns Summary

| Design Pattern | Application | Implementation Location |
|----------|----------|----------|
| **Strategy Pattern** | API provider abstraction | `ApiHandler` interface + 40+ implementations |
| **Factory Pattern** | Provider instance creation | `buildApiHandler()` |
| **Decorator Pattern** | API retry mechanism | `@withRetry()` |
| **Singleton Pattern** | Prompt registry, state management | `PromptRegistry`, `StateManager` |
| **Builder Pattern** | Variant configuration | `createVariant().matcher().tools().build()` |
| **State Machine Pattern** | Message parsing, terminal output handling | `parse-assistant-message.ts` |
| **Pub/Sub** | WebView communication, file monitoring | ProtoBus streaming subscriptions, chokidar |
| **Adapter Pattern** | Tool format conversion | `adapters/index.ts`, `transform/*.ts` |
| **Template Method** | Diff editor lifecycle | `DiffViewProvider` abstract class |
| **Command Pattern** | Tool execution coordination | `ToolExecutorCoordinator` |
| **Proxy Pattern** | Lazy API client initialization | `ensureClient()` pattern |
| **Observer Pattern** | File change tracking | `FileContextTracker` + chokidar |

---

## 14. Security and Permission Model

```text
  ┌────────┐
  │  User   │
  └───┬────┘
      │
      ▼
  ┌──────────────┐
  │ Approve/     │
  │ Reject UI    │
  └───┬──────────┘
      │
      ▼
  ┌────────────────────── Permission Levels ──────────────────────────────────────────┐
  │                                                                             │
  │  ┌──────────────┐    ┌──────────────────────┐    ┌───────────────────────┐  │
  │  │ Manual       │    │ Auto-Approve         │    │ YOLO Mode             │  │
  │  │ Approval     │    │ Settings             │    │ (Fully Automatic)     │  │
  │  │ (Default)    │    │                      │    │                       │  │
  │  └──────────────┘    └──────────┬───────────┘    └──────────┬────────────┘  │
  └──────────────────────────────────┼──────────────────────────┼───────────────┘
                                     │ Per-action config         │ Skip all confirms
                                     ▼                          │
  ┌────────────────────── Controllable Actions ────────────────┼───────────────┐
  │                                                             │               │
  │  ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌──────────┐       │               │
  │  │ Read File│ │ Edit File│ │ Safe Cmds│ │ All Cmds │◄──────┘               │
  │  └──────────┘ └──────────┘ └──────────┘ └──────────┘                       │
  │  ┌──────────┐ ┌──────────┐                                                 │
  │  │ Browser  │ │ MCP Tools│                                                 │
  │  │ Actions  │ │          │                                                 │
  │  └──────────┘ └──────────┘                                                 │
  └─────────────────────────────────────────────────────────────────────────────┘

  ┌────────────────────── Additional Safety ───────────────────────────────────────┐
  │                                                                             │
  │  ┌───────────────────────┐    ┌────────────────────────────┐               │
  │  │ Consecutive Error     │    │ Task Lock (SQLite, prevent │               │
  │  │ Limit (default 5)     │    │ concurrent execution)      │               │
  │  └───────────────────────┘    └────────────────────────────┘               │
  │  ┌───────────────────────┐    ┌────────────────────────────┐               │
  │  │ Proxy-aware fetch     │    │ Encrypted key storage      │               │
  │  │ (enterprise networks) │    │ (VS Code SecretStorage)    │               │
  │  └───────────────────────┘    └────────────────────────────┘               │
  └─────────────────────────────────────────────────────────────────────────────┘
```

---

## 15. Performance Optimization Strategies

| Strategy | Description |
|----------|------|
| **StateManager Memory Cache** | O(1) reads, avoids disk I/O |
| **Debounced Persistence** | 500ms batch writes, merge high-frequency updates |
| **Message Mutex Locks** | `p-mutex` prevents concurrent write race conditions |
| **Streaming Throttle** | Editor updates max 10x/sec (100ms) |
| **Virtual Scrolling** | React Virtuoso handles long message lists |
| **Output Buffering** | 60KB chunks + 100-line batched terminal output |
| **Context Compression** | Auto-detect and trigger conversation summarization (autoCondense) |
| **File Read Optimization** | Replace stale file content rather than full compression |
| **Lazy Initialization** | API clients, MCP connections, browser created on demand |
| **HookDiscoveryCache** | Cache hooks directory contents to avoid repeated scanning |
| **Model List Cache** | OpenRouter/Groq model list TTL=1 hour |

---

## 16. Comparison with Other AI Coding Tools

| Feature | Cline Characteristics |
|------|-----------|
| **Multi-model Support** | 40+ providers, industry's broadest coverage |
| **Prompt Engineering** | Specialized variant optimizations for 12+ model families, not a "one prompt fits all" approach |
| **Human-Computer Interaction** | Step-by-step confirmation (configurable auto-approval), rather than fully autonomous |
| **MCP Ecosystem** | Native MCP support with built-in Marketplace |
| **Browser Integration** | Puppeteer automation (local + remote Chrome) with screenshot feedback |
| **Multi-platform** | VS Code + CLI + JetBrains (Standalone) |
| **Checkpoints** | Git-based task snapshots and rollback |
| **Extensibility** | Hook system, .clinerules custom instructions, MCP tool extensions |
| **Communication Protocol** | Custom ProtoBus (gRPC over postMessage), type-safe |
