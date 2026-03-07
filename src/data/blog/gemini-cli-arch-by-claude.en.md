---
title: "Gemini CLI Architecture Analysis"
pubDatetime: 2026-03-01T10:00:00Z
description: "Comprehensive architecture analysis based on Gemini CLI v0.29.0-nightly source code"
tags: ["gemini-cli", "architecture", "source-code-analysis"]
lang: en
translationKey: "gemini-cli-arch"
---

# Gemini CLI Architecture Analysis

> Based on `gemini-cli v0.29.0-nightly` source code analysis, by Claude Opus 4.6

## 1. Project Overview

Gemini CLI is a **terminal AI coding assistant** launched by Google, similar to Anthropic's Claude Code. It provides natural language interactive programming experience through the Gemini API, supporting file operations, code search, Shell command execution, web search, and more.

**Tech Stack**: TypeScript + React (Ink) + Node.js

**Key Features**:
- Reactive terminal UI based on React/Ink
- Multiple authentication methods (Google OAuth, API Key, Vertex AI, ADC)
- Complete tool system (File I/O, Shell, Web Search, etc.)
- MCP (Model Context Protocol) integration
- Sandboxed command execution (macOS Seatbelt / Docker / Podman)
- Sub-agent architecture
- A2A (Agent-to-Agent) protocol support
- Deep VS Code IDE integration

---

## 2. Monorepo Structure

The project uses npm workspaces monorepo organization:

```
gemini-cli/
├── packages/
│   ├── core/            # Core library: API interaction, tool system, config, policy engine
│   ├── cli/             # CLI app: terminal UI, command system, user interaction
│   ├── a2a-server/      # A2A protocol server: inter-agent communication
│   ├── vscode-ide-companion/  # VS Code extension: IDE integration
│   └── test-utils/      # Test utilities
├── integration-tests/   # Integration tests
├── evals/               # Model evaluations
├── scripts/             # Build and release scripts
├── docs/                # Documentation
└── schemas/             # JSON Schema definitions
```

```text
┌─────────────────────────────────────────────────────────────┐
│                 Monorepo Package Dependencies                │
│                                                             │
│  ┌─────────────────┐         ┌─────────────────────────┐   │
│  │ cli              │         │ vscode-ide-companion     │   │
│  │ (Terminal UI App)│         │ (VS Code Extension)      │   │
│  └────────┬────────┘         └─────────────────────────┘   │
│           │                    ▲              ▲              │
│           │                    │Env Var Comm  │MCP Protocol  │
│           ▼                    │              │              │
│  ┌─────────────────┐ ─────────┘              │              │
│  │ core             │────────────────────────┘              │
│  │ (Core Engine)    │                                       │
│  └────────▲────────┘                                       │
│           │                                                 │
│  ┌────────┴────────┐    ┌─────────────────┐                │
│  │ a2a-server       │    │ test-utils       │                │
│  │ (A2A Protocol    │    │ (Test Utils)     │                │
│  │  Server)         │    │                  │                │
│  └─────────────────┘    └─────────────────┘                │
└─────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────┐
│                    External Dependencies                      │
│                                                             │
│  ┌─────────────────┐  ┌──────────────────────────────────┐ │
│  │ @google/genai    │  │ @modelcontextprotocol/sdk        │ │
│  │ (Gemini SDK)     │  │ (MCP SDK)                        │ │
│  └─────────────────┘  └──────────────────────────────────┘ │
│  ┌─────────────────┐  ┌──────────────────────────────────┐ │
│  │ ink (React)      │  │ OpenTelemetry                    │ │
│  │ (Terminal UI     │  │ (Observability)                  │ │
│  │  Framework)      │  │                                  │ │
│  └─────────────────┘  └──────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────┘

  core ──▶ @google/genai
  core ──▶ @modelcontextprotocol/sdk
  core ──▶ OpenTelemetry
  cli  ──▶ ink (React)
```

---

## 3. Overall Architecture Overview

```text
  ┌──────────┐
  │User Input │
  └─────┬────┘
        ▼
┌──────────────────────────────────────────────────────┐
│                CLI Layer (packages/cli)                │
│                                                       │
│  ┌──────────────┐   ┌────────────┐  ┌──────────────┐│
│  │ Entry         │──▶│ React/Ink  │  │ Auth Dialog   ││
│  │ gemini.tsx    │   │ UI         │  │              ││
│  └──────────────┘   └──┬───┬─────┘  └──────────────┘│
│                        │   │                         │
│                        ▼   │    ┌──────────────┐     │
│                Slash Command    │              │     │
│                   System   │    │              │     │
│                             │    │              │     │
└─────────────────────────────┼────┼──────────────┘
            useGeminiStream   │    │ MCP
                              ▼    ▼
┌──────────────────────────────────────────────────────┐
│                Core Layer (packages/core)              │
│                                                       │
│  ┌───────────────┐  ┌──────────────┐  ┌────────────┐│
│  │ GeminiClient   │  │ PromptProvider│  │ ModelRouter││
│  │ (Session Mgmt) │  │ (Prompts)     │  │ (Model     ││
│  │               │  │              │  │  Routing)  ││
│  └──┬──┬──┬──┬───┘  └──────────────┘  └────────────┘│
│     │  │  │  │                                       │
│     │  │  │  └──▶ ┌──────────────┐                   │
│     │  │  │       │ HookSystem   │                   │
│     │  │  │       │ (Lifecycle   │                   │
│     │  │  │       │  Hooks)      │                   │
│     │  │  │       └──────────────┘                   │
│     │  │  └──▶ ┌──────────────┐                      │
│     │  │       │ AgentRegistry│                      │
│     │  │       │ (Sub-agents) │                      │
│     │  │       └──────────────┘                      │
│     │  └──▶ ┌──────────────────────┐                 │
│     │       │ CoreToolScheduler    │                 │
│     │       │ (Tool Scheduling)    │                 │
│     │       └──┬──┬──┬─────────────┘                 │
│     │          │  │  │                               │
│     │          │  │  └──▶ ┌──────────────┐           │
│     │          │  │       │ ToolRegistry │           │
│     │          │  │       │ (Tool        │           │
│     │          │  │       │  Registry)   │           │
│     │          │  │       └──┬──┬──┬─────┘           │
│     │          │  └──▶ ┌──────────────┐              │
│     │          │       │ MessageBus   │              │
│     │          │       │ (Message Bus)│              │
│     │          │       └──────────────┘              │
│     │          └──▶ ┌──────────────┐                 │
│     │               │ PolicyEngine │                 │
│     │               │ (Policy      │                 │
│     │               │  Engine)     │                 │
│     │               └──────────────┘                 │
│     └──▶ ┌──────────────┐  ┌──────────────┐         │
│          │ GeminiChat   │  │ Services     │         │
│          │ (API Comm)   │  │ (Service     │         │
│          │              │  │  Layer)      │         │
│          └──────┬───────┘  └──────┬───────┘         │
└─────────────────┼─────────────────┼──────────────────┘
                  │                 │
                  ▼                 ▼
┌──────────────────────────────────────────────────────┐
│                      External                         │
│                                                       │
│  ┌───────────┐ ┌───────────┐ ┌─────────────────────┐│
│  │ Gemini API│ │ MCP Server│ │ VS Code IDE          ││
│  └───────────┘ └───────────┘ └─────────────────────┘│
│  ┌───────────┐ ┌───────────┐                         │
│  │File System│ │Shell/     │                         │
│  │           │ │Sandbox    │                         │
│  └───────────┘ └───────────┘                         │
└──────────────────────────────────────────────────────┘

  GeminiChat ──generateContentStream──▶ Gemini API
  ToolRegistry ──▶ File System, Shell/Sandbox, MCP Servers
  Services ──▶ File System
```

---

## 4. Core Package Architecture (packages/core)

The Core package is the engine of the entire system, containing approximately **295 TypeScript source files** distributed across 20+ submodules.

### 4.1 Module Map

```
core/src/
├── core/              # Gemini API interaction core (GeminiClient, GeminiChat, Turn)
├── tools/             # Tool definitions and registration (14+ built-in tools)
├── services/          # Business services (file discovery, Git, Shell execution, context compression, etc.)
├── config/            # Configuration management (Config singleton, model config, storage)
├── scheduler/         # Tool execution scheduler (new architecture, event-driven)
├── confirmation-bus/  # Tool confirmation message bus
├── policy/            # Access control policy engine
├── agents/            # Sub-agent system (local / remote agents)
├── hooks/             # Lifecycle hook system
├── mcp/               # MCP client management and authentication
├── ide/               # IDE integration (detection, client, installation)
├── skills/            # Skill system (discovery and activation)
├── code_assist/       # Google Cloud Code Assist integration
├── telemetry/         # Telemetry and logging (OpenTelemetry + Clearcut)
├── prompts/           # System prompt generation
├── resources/         # Resource registration
├── routing/           # Model routing strategies (Composite, Classifier, Fallback, etc.)
├── safety/            # Safety checks
├── availability/      # Model availability tracking
├── fallback/          # Fallback handling mechanism
├── output/            # Output formatting
└── utils/             # Utility functions (63 files)
```

### 4.2 Core Interaction Layer (core/)

This is the heart of Gemini API interaction.

```text
  User        GeminiClient    PromptProvider   ModelRouter     GeminiChat    ContentGenerator  Gemini API   CoreToolScheduler  Tool
   │                │                │               │               │               │              │               │            │
   │─sendMessage───▶│                │               │               │               │              │               │            │
   │                │─getCoreSystem─▶│               │               │               │              │               │            │
   │                │   Prompt()     │               │               │               │              │               │            │
   │                │─route(context)─────────────────▶               │               │              │               │            │
   │                │◀──RoutingDecision(model)────────│              │               │              │               │            │
   │                │                │               │               │               │              │               │            │
   │                │  ┌─── Multi-turn Dialog (Turn Loop) ─────────────────────────────────────────────────────┐    │            │
   │                │  │                                                                                       │    │            │
   │                │──┼─sendMessageStream(history, parts)──────────▶│               │              │           │    │            │
   │                │  │             │               │               │─generateContent──────────────▶           │    │            │
   │                │  │             │               │               │  Stream(req)  │              │           │    │            │
   │                │  │             │               │               │               │─HTTP Stream──▶           │    │            │
   │                │  │             │               │               │               │◀─Stream Chunks│           │    │            │
   │                │  │             │               │               │◀──AsyncGenerator<Event>──────│           │    │            │
   │                │  │             │               │               │               │              │           │    │            │
   │                │  │  ┌─ [Contains Tool Calls] ─────────────────────────────────────────────────────────┐  │           │    │            │
   │                │  │  │          │               │               │               │           │  │           │    │            │
   │                │◀─┼──┼─ToolCallRequest Event──────────────────│               │           │  │           │    │            │
   │                │──┼──┼─schedule(toolCalls)──────────────────────────────────────────────────┼──┼───────────▶    │            │
   │                │  │  │          │               │               │               │           │  │           │────execute()──▶│
   │                │  │  │          │               │               │               │           │  │           │◀──ToolResult───│
   │                │◀─┼──┼──────────────────────────────────────────────────────────────────────┼──┼─ToolCallResponse            │
   │                │──┼──┼─Continue dialog (with tool results)────────────────────▶│               │           │  │           │    │            │
   │                │  │  └─────────────────────────────────────────────────────────────────────┘   │           │    │            │
   │                │  │  ┌─ [Text Response] ───────────────────────────────────────┐              │           │    │            │
   │                │◀─┼──┼─Content Event──────────────────────────│               │              │           │    │            │
   │◀──Stream Text──┼──┼──┼──────────│               │               │               │              │           │    │            │
   │                │  │  └──────────────────────────────────────────────────────────┘              │           │    │            │
   │                │  └───────────────────────────────────────────────────────────────────────────────────────┘    │            │
   │                │                │               │               │               │              │               │            │
```

**Key Classes**:

| Class | File | Responsibility |
|---|---|---|
| `GeminiClient` | `core/client.ts` | Main client, manages the entire session lifecycle, coordinates all subsystems |
| `GeminiChat` | `core/geminiChat.ts` | Low-level API interaction, handles streaming responses, retries, response validation |
| `Turn` | `core/turn.ts` | Represents a conversation turn, contains event stream and state |
| `ContentGenerator` | `core/contentGenerator.ts` | Abstraction layer for API calls, supports multiple implementations (Direct, Code Assist, Logging, Recording, Fake) |
| `CoreToolScheduler` | `core/coreToolScheduler.ts` | Tool scheduling coordinator, handles tool validation, confirmation, execution |
| `BaseLlmClient` | `core/baseLlmClient.ts` | Stateless LLM client for JSON generation, embeddings, etc. |

**Event Types** (GeminiEventType):
- `Content` — Text content
- `Thought` — Thinking process (Chain-of-Thought)
- `ToolCallRequest` / `ToolCallResponse` — Tool calls
- `ChatCompressed` — Context compression
- `LoopDetected` — Infinite loop detection
- `ContextWindowWillOverflow` — Context overflow warning
- `Finished` / `Error` — Completion and errors

### 4.3 ContentGenerator Abstraction Layer

ContentGenerator is a key abstraction for API calls, implementing multi-layer wrapping using the **Decorator Pattern**:

```text
  ┌─ ContentGenerator Layers ──────────────────────────┐
  │                                                   │
  │  ┌──────────────────────────────────────────────┐ │
  │  │ LoggingContentGenerator (Logging Decorator)  │ │
  │  └──────────────────┬───────────────────────────┘ │
  │                     ▼                             │
  │  ┌──────────────────────────────────────────────┐ │
  │  │ RecordingContentGenerator (Recording         │ │
  │  │  Decorator)                                  │ │
  │  └──────────────────┬───────────────────────────┘ │
  │                     ▼                             │
  │  ┌──────────────────────────────────────────────┐ │
  │  │ Actual ContentGenerator                      │ │
  │  └──────────┬───────────┬───────────┬───────────┘ │
  └─────────────┼───────────┼───────────┼─────────────┘
                │           │           │
                ▼           ▼           ▼
  ┌─ Actual Implementations ───────────────────────────┐
  │                                                  │
  │  ┌──────────────┐ ┌───────────────┐ ┌──────────┐│
  │  │ GoogleGenAI  │ │CodeAssistServer│ │FakeCG    ││
  │  │(Gemini       │ │(Cloud Code    │ │(Test     ││
  │  │ Direct)      │ │ Assist)       │ │ Fakes)   ││
  │  └──────────────┘ └───────────────┘ └──────────┘│
  └──────────────────────────────────────────────────┘
```

### 4.4 Configuration System (config/)

The `Config` class is a global singleton serving as the **configuration hub and component factory** for the entire system.

```text
                       ┌──────────────┐
                       │ Config       │
                       │ Singleton    │
                       └──────┬───────┘
                              │
          ┌───────────┬───────┼───────┬────────────┐
          │           │       │       │            │
          ▼           ▼       ▼       ▼            ▼
  ┌────────────┐┌──────────┐┌──────────┐┌──────────┐┌──────────────┐
  │ToolRegistry││AgentReg  ││PolicyEng ││MessageBus││HookSystem    │
  │(Tool       ││(Agent    ││(Policy   ││(Message  ││(Hook System) │
  │ Registry)  ││ Registry)││ Engine)  ││ Bus)     ││              │
  └────────────┘└──────────┘└──────────┘└──────────┘└──────────────┘

          ┌───────────┬───────┼───────┬────────────┐
          │           │       │       │            │
          ▼           ▼       ▼       ▼            ▼
  ┌────────────┐┌──────────┐┌──────────┐┌──────────┐┌──────────────┐
  │SkillManager││MCPClient ││ContentGen││Storage   ││ModelConfig   │
  │(Skill      ││Manager   ││(Content  ││(Local    ││Service       │
  │ Management)││(MCP Mgmt)││ Gen)     ││ Storage) ││(Model Config)│
  └────────────┘└──────────┘└──────────┘└──────────┘└──────────────┘

          ┌───────────┬───────┼───────┬────────────┐
          │           │       │       │            │
          ▼           ▼       ▼       ▼            ▼
  ┌────────────┐┌──────────┐┌──────────┐┌──────────┐┌──────────────┐
  │ModelRouter ││ModelAvail││GitService││FileSys   ││ShellExec     │
  │Service     ││Service   ││(Git      ││Service   ││Service       │
  │(Model      ││(Avail-   ││ Service) ││(File     ││(Shell        │
  │ Routing)   ││ ability) ││          ││ System)  ││ Execution)   │
  └────────────┘└──────────┘└──────────┘└──────────┘└──────────────┘

                              │
                              ▼
                       ┌──────────────┐
                       │ IdeClient    │
                       │ (IDE Client) │
                       └──────────────┘
```

**Authentication Types** (AuthType enum):

| Type | Identifier | Description |
|---|---|---|
| Google OAuth | `oauth-personal` | Browser OAuth2 login with PKCE support |
| Gemini API Key | `gemini-api-key` | Via `GEMINI_API_KEY` environment variable |
| Vertex AI | `vertex-ai` | Google Cloud Vertex AI authentication |
| Compute ADC | `compute-default-credentials` | Application Default Credentials (GCE, etc.) |

### 4.5 Model Routing System (routing/)

Model routing uses a **Composite Strategy Pattern** supporting chained decision-making:

```text
                    ┌─ CompositeStrategy (Chain of Responsibility) ────────────┐
                    │                                                       │
  ┌──────────┐      │  ┌──────────────────────────────────────────────────┐ │      ┌─────────────────────┐
  │ Routing  │──────▶  │ OverrideStrategy (User-forced model override)   │ │      │                     │
  │ Request  │      │  └──────────────────┬───────────────────────────────┘ │      │                     │
  └──────────┘      │              null   │                                 │      │                     │
                    │                     ▼                                 │      │                     │
                    │  ┌──────────────────────────────────────────────────┐ │      │                     │
                    │  │ ClassifierStrategy (LLM classification routing) │ │      │                     │
                    │  └──────────────────┬───────────────────────────────┘ │      │                     │
                    │              null   │                                 │      │                     │
                    │                     ▼                                 │      │  RoutingDecision    │
                    │  ┌──────────────────────────────────────────────────┐ │      │  {model, metadata}  │
                    │  │ NumericalClassifierStrategy (Numerical          │ │      │                     │
                    │  │  classification routing)                        │ │      │                     │
                    │  └──────────────────┬───────────────────────────────┘ │      │                     │
                    │              null   │                                 │      │                     │
                    │                     ▼                                 │      │                     │
                    │  ┌──────────────────────────────────────────────────┐ │      │                     │
                    │  │ FallbackStrategy (Failure fallback)             │ │      │                     │
                    │  └──────────────────┬───────────────────────────────┘ │      │                     │
                    │              null   │                                 │      │                     │
                    │                     ▼                                 │      │                     │
                    │  ┌──────────────────────────────────────────────────┐ │      │                     │
                    │  │ DefaultStrategy (Default model / catch-all)     │─┼─────▶│                     │
                    │  └──────────────────────────────────────────────────┘ │      │                     │
                    └───────────────────────────────────────────────────────┘      └─────────────────────┘
```

Each strategy can return a `RoutingDecision` or `null` (meaning skip). The final `DefaultStrategy` is a `TerminalStrategy`, guaranteeing a decision is always returned.

---

## 5. CLI Package Architecture (packages/cli)

The CLI package handles all user interaction, built on **React + Ink** as a complete terminal UI application.

### 5.1 Application Startup Flow

```text
  ┌─────────────────────────┐
  │ index.ts                │
  │ #!/usr/bin/env node     │
  └───────────┬─────────────┘
              ▼
  ┌─────────────────────────┐
  │ gemini.tsx -> main()    │
  └───────────┬─────────────┘
              ▼
  ┌─────────────────────────┐
  │ Parse CLI args (yargs)  │
  └───────────┬─────────────┘
              ▼
  ┌─────────────────────────┐
  │ Load user settings      │
  └───────────┬─────────────┘
              ▼
  ┌─────────────────────────┐
  │ Load CLI config         │
  └───────────┬─────────────┘
              ▼
  ┌─────────────────────────┐
  │ Refresh auth credentials│
  └───────────┬─────────────┘
              ▼
  ┌─────────────────────────┐
  │ Initialize application  │
  │ (initializeApp)         │
  └───────────┬─────────────┘
              ▼
       ┌──────────────┐
       │  Run mode?    │
       └──┬─────┬────┬┘
          │     │    │
  --prompt│     │    │--sandbox
          ▼     │    ▼
  ┌────────────┐│  ┌────────────────┐
  │Non-interact││  │Sandbox mode    │
  │ive mode    ││  │start_sandbox() │
  │runNon      ││  └────────────────┘
  │Interactive ││
  └────────────┘│
          TTY terminal
                ▼
  ┌─────────────────────────┐
  │ Interactive mode        │
  │ startInteractiveUI()    │
  └───────────┬─────────────┘
              ▼
  ┌─────────────────────────┐
  │ Ink render()            │
  │ React render to terminal│
  └───────────┬─────────────┘
              ▼
  ┌─────────────────────────┐
  │ AppWrapper              │
  └───────────┬─────────────┘
              ▼
  ┌─────────────────────────┐
  │ AppContainer            │
  │ (Core state management) │
  └───────────┬─────────────┘
              ▼
  ┌─────────────────────────┐
  │ App Component           │
  └─────────────────────────┘
```

### 5.2 React Component Tree and Context System

The CLI uses multi-layered **React Context** for state management instead of external state libraries:

```text
┌─ Context Provider Hierarchy ──────────────────────────┐
│                                                             │
│  SettingsContext (User Settings)                            │
│       │                                                     │
│       ▼                                                     │
│  KeypressProvider (Keypress Events)                         │
│       │                                                     │
│       ▼                                                     │
│  MouseProvider (Mouse Events)                               │
│       │                                                     │
│       ▼                                                     │
│  TerminalProvider (Terminal Capabilities)                   │
│       │                                                     │
│       ▼                                                     │
│  ScrollProvider (Scroll State)                              │
│       │                                                     │
│       ▼                                                     │
│  SessionStatsProvider (Session Statistics)                  │
│       │                                                     │
│       ▼                                                     │
│  VimModeProvider (Vim Mode)                                 │
│                                                             │
└──────────────────────┬──────────────────────────────────────┘
                       ▼
              ┌─────────────────┐
              │ AppContainer    │
              │ (State Compute  │
              │  Center)        │
              └────────┬────────┘
                       │
  ┌────────────┬───────┼───────┬────────────┐
  ▼            ▼       ▼       ▼            ▼
┌────────────┐┌──────────┐┌─────────┐┌──────────┐┌──────────────┐
│UIState     ││UIActions ││AppCtx   ││ConfigCtx ││StreamingCtx  │
│Context     ││Context   ││(App     ││(Config   ││(Stream State)│
│(Global UI  ││(UI       ││ Global) ││ Single-  ││              │
│ State)     ││ Callbacks││         ││ ton)     ││              │
└────────────┘└──────────┘└─────────┘└──────────┘└──────────────┘

┌─ UI Components ──────────────────────────────────────────────┐
│                                                             │
│  ┌──────────────────┐                                      │
│  │ DefaultAppLayout │                                      │
│  └──┬──┬──┬──┬──┬───┘                                      │
│     │  │  │  │  │                                           │
│     ▼  │  │  │  ▼                                           │
│  ┌──────────┐│  │  ┌─────────────────────────┐             │
│  │MainContent││  │  │BackgroundShellDisplay   │             │
│  │(Chat      ││  │  │(Background Shell)       │             │
│  │ History)  ││  │  │                         │             │
│  └──────────┘│  │  └─────────────────────────┘             │
│              ▼  ▼                                           │
│  ┌──────────┐┌──────────────┐┌──────────────┐              │
│  │Composer  ││DialogManager ││Notifications │              │
│  │(Input    ││(Dialogs)     ││(Notification │              │
│  │ Box)     ││              ││ Bar)         │              │
│  └──────────┘└──────────────┘└──────────────┘              │
└─────────────────────────────────────────────────────────────┘
```

### 5.3 User Input Processing Flow

```text
  ┌──────────────┐
  │Terminal Key   │
  │ Input        │
  └──────┬───────┘
         ▼
  ┌──────────────────┐
  │ useKeypress Hook │
  └──────┬───────────┘
         ▼
  ┌──────────────────┐
  │  Input Type      │
  │  Detection       │
  └──┬───┬───┬───┬───┘
     │   │   │   │
"/"  │   │   │   │ "Normal Text"
     ▼   │   │   ▼
┌────────────────┐│   │  ┌─────────────────────┐
│slashCommand    ││   │  │ useGeminiStream Hook │
│Processor       ││   │  └──────────┬──────────┘
└───────┬────────┘│   │             ▼
        ▼         │   │  ┌─────────────────────┐
┌────────────────┐│   │  │ Build message       │
│ Command Loader ││   │  │ content             │
└──┬──┬──┬───────┘│   │  └──────────┬──────────┘
   │  │  │        │   │             ▼
   │  │  │  "@"   │   │  ┌─────────────────────┐
   │  │  │    ┌───┘   │  │ sendMessage()       │
   │  │  │    ▼       │  └──────────┬──────────┘
   │  │  │ ┌────────────────┐ ┌─────────────────────┐
   │  │  │ │atCommand      │ │ Stream response      │
   │  │  │ │Processor      │ │ processing           │
   │  │  │ │(@file ref)    │ └──────────┬──────────┘
   │  │  │ └────────────────┘ ┌──────────────────┐
   │  │  │        "!"        │  Contains tool    │
   │  │  │    ┌───────────┐  │  calls?           │
   │  │  │    │           │  └──┬───────────┬────┘
   │  │  │    ▼           │     │           │
   │  │  │ ┌──────────────┐│ Yes│        No │
   │  │  │ │Direct Shell  ││    ▼           ▼
   │  │  │ │Command       ││ ┌──────────┐ ┌──────────────┐
   │  │  │ └──────────────┘│ │Tool      │ │Display       │
   │  │  │                 │ │Scheduling│ │response text │
   │  │  │                 │ │& Exec    │ └──────────────┘
   │  │  │                 │ └────┬─────┘
   ▼  ▼  ▼                │      ▼
┌──────────────────────┐   │ ┌──────────────┐
│BuiltinCommandLoader │   │ │Continue      │
│(40+ built-in cmds)   │   │ │dialog loop   │
├──────────────────────┤   │ └──────────────┘
│FileCommandLoader     │   │
│(~/.gemini/commands/) │   │
├──────────────────────┤   │
│McpPromptLoader       │   │
│(MCP Prompts)         │   │
└──────────┬───────────┘   │
           ▼               │
┌──────────────────────┐   │
│CommandService.execute│   │
└──────────┬───────────┘   │
           ▼               │
    ┌──────────────┐       │
    │ Return Type   │       │
    └──┬────┬────┬─┘       │
       │    │    │         │
       ▼    ▼    ▼         │
  ┌──────┐┌──────┐┌─────┐ │
  │History││dialog││quit │ │
  │Item[]││open  ││exit │ │
  │add to││dialog││app  │ │
  │chat  ││      ││     │ │
  └──────┘└──────┘└─────┘ │
```

### 5.4 Common Slash Commands

The CLI has **40+** built-in slash commands. Key commands include:

| Command | Function |
|---|---|
| `/help` | Display help information |
| `/clear` | Clear screen |
| `/auth` | Authentication management |
| `/theme` | Theme selection |
| `/settings` | Settings dialog |
| `/model` | Switch model |
| `/chat` | Chat management (new/resume/list) |
| `/shell` | Shell mode toggle |
| `/tools` | Tool management |
| `/vim` | Vim mode toggle |
| `/memory` | Memory management |
| `/rewind` | Rewind to a previous turn |
| `/stats` | Session statistics |
| `/mcp` | MCP server management |

---

## 6. Tool System

### 6.1 Tool Type System

```text
  ┌─────────────────────────────────────┐
  │ <<interface>> ToolInvocation         │
  ├─────────────────────────────────────┤
  │ +params: TParams                    │
  │ +getDescription(): string           │
  │ +toolLocations(): ToolLocation[]    │
  │ +shouldConfirmExecute(): Promise    │
  │ +execute(): Promise<TResult>        │
  └──────────────────┬──────────────────┘
                     ▲
                     │ implements
  ┌──────────────────┴──────────────────┐
  │ <<abstract>> BaseToolInvocation      │
  ├─────────────────────────────────────┤
  │ #messageBus: MessageBus             │
  │ +shouldConfirmExecute()             │
  └─────────────────────────────────────┘

  ┌─────────────────────────────────────┐       ┌─────────────────────────────┐
  │ <<abstract>> BaseDeclarativeTool     │       │ ToolRegistry                │
  ├─────────────────────────────────────┤       ├─────────────────────────────┤
  │ +name: string                       │◀──────│ -tools: Map                 │
  │ +displayName: string                │  has  │ +registerTool(tool)         │
  │ +description: string                │       │ +getTool(name): Tool        │
  │ +kind: Kind                         │       │ +getAllTools(): Tool[]       │
  │ +schema: FunctionDeclaration        │       │ +discoverAllTools()         │
  │ +build(params): ToolInvocation ─────┼──creates──▶ ToolInvocation          │
  │ +buildAndExecute(params): Promise   │       │ +sortTools()                │
  └──────────────────┬──────────────────┘       └─────────────────────────────┘
                     ▲
                     │ extends
    ┌────────┬───────┼───────┬────────┬──────────┬──────────┬────────────┬──────────────┐
    │        │       │       │        │          │          │            │              │
┌───┴───┐┌───┴────┐┌─┴──────┐┌┴──────┐┌┴────────┐┌┴────────┐┌┴──────────┐┌┴────────────┐┌┴──────────────┐
│Shell  ││ReadFile││Write   ││Edit   ││Grep    ││Glob    ││WebFetch   ││WebSearch    ││Discovered    │
│Tool   ││Tool    ││FileTool││Tool   ││Tool    ││Tool    ││Tool       ││Tool         ││MCPTool       │
└───────┘└────────┘└────────┘└───────┘└────────┘└────────┘└───────────┘└─────────────┘└──────────────┘
```

### 6.2 Built-in Tool List

| Tool Name | Kind | Description |
|---|---|---|
| `read_file` | Read | Read file content |
| `read_many_files` | Read | Batch read files |
| `write_file` | Edit | Write to file |
| `replace` | Edit | Edit/replace file content (diff mode) |
| `list_directory` | Read | List directory contents |
| `glob_search` | Search | File pattern matching |
| `grep_search` | Search | Content search (with ripgrep fallback) |
| `run_shell_command` | Execute | Execute Shell commands |
| `web_fetch` | Fetch | Fetch web page content |
| `google_web_search` | Fetch | Google web search |
| `ask_user` | Communicate | Ask the user a question |
| `save_memory` | Other | Save user memory to GEMINI.md |
| `enter_plan_mode` | Plan | Enter planning mode |
| `exit_plan_mode` | Plan | Exit planning mode |
| `activate_skill` | Other | Activate a skill |
| `write_todos` | Other | Write todo list |

**Tool Kind Classification**:
- **Read-only**: Read, Search, Fetch — no confirmation needed
- **Side-effects (MUTATOR)**: Edit, Delete, Move, Execute — requires policy check

### 6.3 Tool Execution Flow

```text
  Gemini Model  CoreToolScheduler   ToolRegistry    PolicyEngine    MessageBus     CLI UI      Tool Instance
     │                │                 │               │              │            │            │
     │─FunctionCall──▶│                 │               │              │            │            │
     │  (name, args)  │─getTool(name)──▶│               │              │            │            │
     │                │◀─DeclarativeTool─│               │              │            │            │
     │                │                 │               │              │            │            │
     │                │─build(args) validate params─────────────────────────────────────────────▶│
     │                │                 │               │              │            │  Zod       │
     │                │                 │               │              │            │  Validate  │
     │                │─shouldConfirmExecute()───────────────────────────────────────────────────▶│
     │                │                 │               │              │            │            │
     │                │                 │               │  ◀─TOOL_CONFIRMATION_REQUEST───────────│
     │                │                 │               │              │            │            │
     │                │                 │  ◀─evaluate(rule)────────────│            │            │
     │                │                 │               │              │            │            │
     │                │                 │  ┌─ [ALLOW] ──────────────┐ │            │            │
     │                │                 │  │ Auto-approve           │ │            │            │
     │                │                 │  └────────────────────────┘ │            │            │
     │                │                 │  ┌─ [ASK_USER] ──────────┐ │            │            │
     │                │                 │  │            │──Show     ─┼─────────────▶│            │
     │                │                 │  │            │  confirm  ─┼─────────────│            │
     │                │                 │  │            │◀─User     ─┼─────────────│            │
     │                │                 │  │            │  confirm  ─┼─────────────│            │
     │                │                 │  └────────────────────────┘ │            │            │
     │                │                 │  ┌─ [DENY] ──────────────┐ │            │            │
     │                │                 │  │ Policy rejected        │ │            │            │
     │                │                 │  └────────────────────────┘ │            │            │
     │                │                 │               │              │            │            │
     │                │                 │          TOOL_CONFIRMATION_RESPONSE──────────────────▶│
     │                │                 │               │              │            │            │
     │                │  ┌─ [Approved] ────────────────────────────────────────────────────┐   │
     │                │──┼─execute(signal, updateOutput)────────────────────────────────────▶   │
     │                │◀─┼─────────────────────────────────────────────────ToolResult────────   │
     │◀─FunctionResp──┼──┼──────────│               │              │            │          │   │
     │                │  └─────────────────────────────────────────────────────────────────┘   │
     │                │  ┌─ [Rejected] ───┐             │              │            │            │
     │◀──Error Resp───│──┤               │             │              │            │            │
     │                │  └───────────────┘             │              │            │            │
```

### 6.4 Tool Call State Machine

```text
                        Received tool call
                             │
                             ▼
                      ┌─────────────┐
                      │ validating  │
                      └──┬──────┬───┘
          Param valid    │      │ Validation failed
                         ▼      ▼
                  ┌──────────┐ ┌───────┐
                  │scheduled │ │ error │──▶ [End]
                  └┬───┬───┬─┘ └───────┘
     Policy allow/ │   │   │ User rejected
     User confirmed│   │   └──────────────┐
                   │   │ Awaiting user     │
                   │   │ confirmation      │
                   ▼   ▼                  ▼
          ┌──────────┐ ┌─────────┐  ┌───────────┐
          │executing │ │ waiting │  │ cancelled │──▶ [End]
          └┬───┬───┬─┘ └──┬───┬─┘  └───────────┘
  Success  │   │   │  User │   │ User rejected
           │   │   │  OK   │   │
           ▼   │   │      ▼   └──▶ cancelled ──▶ [End]
     ┌─────────┐│  │  executing
     │ success ││  │
     └────┬────┘│  │
          │     │  │ AbortSignal
          ▼     │  └──▶ cancelled ──▶ [End]
       [End]   │
                │ Execution failed
                ▼
             ┌───────┐
             │ error │──▶ [End]
             └───────┘
```

---

## 7. Policy and Confirmation System

### 7.1 Message Bus Architecture

```text
  ┌─ Publishers ────────────────┐                                  ┌─ Subscribers ─────────────┐
  │                           │                                  │                        │
  │  ┌────────────┐           │     ┌─ MessageBus ─────────┐     │  ┌──────────────┐      │
  │  │ Tool System│──TOOL_CONFIRMATION_REQUEST──▶           │     │  │ PolicyEngine │      │
  │  └────────────┘           │     │                      │     │  └──────┬───────┘      │
  │                           │     │    EventEmitter       │     │        │              │
  │  ┌────────────┐           │     │                      │     │  ┌─────▼────────┐     │
  │  │ Scheduler  │──TOOL_CALLS_UPDATE──────────▶          │     │  │ CLI UI       │     │
  │  └────────────┘           │     │                      │     │  └──────────────┘     │
  │                           │     └──────────────────────┘     │                        │
  └───────────────────────────┘                                  └────────────────────────┘

  Data Flow:
    Tool System ──TOOL_CONFIRMATION_REQUEST──▶ MessageBus ──evaluate rules──▶ PolicyEngine
    Scheduler   ──TOOL_CALLS_UPDATE──────────▶ MessageBus

    PolicyEngine ──ALLOW─────────────────▶ MessageBus
    PolicyEngine ──DENY/TOOL_POLICY_REJECTION──▶ MessageBus
    PolicyEngine ──ASK_USER──────────────▶ MessageBus ──ASK_USER──▶ CLI UI
    CLI UI ──TOOL_CONFIRMATION_RESPONSE──▶ MessageBus
    MessageBus ──UPDATE_POLICY───────────▶ PolicyEngine
```

**Message Types** (MessageBusType):
- `TOOL_CONFIRMATION_REQUEST` / `RESPONSE` — Tool confirmation request/response
- `TOOL_POLICY_REJECTION` — Policy rejection notification
- `TOOL_EXECUTION_SUCCESS` / `FAILURE` — Tool execution results
- `UPDATE_POLICY` — Dynamic policy rule updates
- `ASK_USER_REQUEST` / `RESPONSE` — User interaction requests
- `TOOL_CALLS_UPDATE` — Batch tool call status updates

### 7.2 Policy Engine

The policy engine decides whether tools need confirmation through rule matching:

```text
  ┌──────────────────┐      ┌──────────────────┐
  │ Tool Call Request │      │ Rule Matching     │
  │ {name, args}     │─────▶│ (Priority Sorted) │
  └──────────────────┘      └──┬─────┬─────┬───┘
                               │     │     │
                               ▼     ▼     ▼
                  ┌──────────┐┌────────┐┌──────────┐
                  │Wildcard  ││Tool    ││Param     │
                  │Match     ││Name    ││Regex     │
                  │server__* ││Match   ││Match     │
                  └─────┬────┘└───┬────┘└────┬─────┘
                        │         │          │
                        └─────────┼──────────┘
                                  ▼
                           ┌──────────┐
                           │ Decision  │
                           └─┬────┬──┬┘
                             │    │  │
                    ALLOW    │    │  │  ASK_USER
                             ▼    │  ▼
                    ┌──────────┐  │  ┌──────────┐
                    │Auto Exec │  │  │User      │
                    │          │  │  │Confirm   │
                    └──────────┘  │  └──────────┘
                            DENY  │
                                  ▼
                            ┌──────────┐
                            │Block Exec│
                            └──────────┘

  ┌─ Approval Modes (ApprovalMode) ────────────────────────┐
  │                                                      │
  │  STRICT      ── Confirm all tools                      │
  │  NORMAL      ── Confirm only MUTATORs                  │
  │  PERMISSIVE  ── All automatic                          │
  │  PLAN        ── Planning mode                          │
  │                                                      │
  └──────────────────────────────────────────────────────┘
```

---

## 8. Agent System (agents/)

### 8.1 Agent Definition and Loading

Agents support both **local** and **remote** types, defined via Markdown + YAML frontmatter:

```text
  ┌─────────────────────────────────────┐
  │ BaseAgentDefinition                  │
  ├─────────────────────────────────────┤
  │ +name: string                       │
  │ +displayName?: string               │
  │ +description: string                │
  │ +inputConfig: InputConfig           │
  │ +outputConfig?: OutputConfig        │
  └──────────────┬──────────────────────┘
                 ▲
                 │ extends
         ┌───────┴───────┐
         │               │
  ┌──────┴──────────────────────┐  ┌──────────────────────────────┐
  │ LocalAgentDefinition         │  │ RemoteAgentDefinition         │
  ├─────────────────────────────┤  ├──────────────────────────────┤
  │ +kind: "local"              │  │ +kind: "remote"              │
  │ +promptConfig: PromptConfig │  │ +agentCardUrl: string        │
  │ +modelConfig: ModelConfig   │  │ +auth?: A2AAuthConfig        │
  │ +runConfig: RunConfig       │  └──────────────────────────────┘
  │ +toolConfig?: ToolConfig    │
  └─────────────────────────────┘
```

**Agent Loading Flow**:
1. Scan `.md` files from `~/.gemini/agents/` and `.gemini/agents/` directories
2. Parse YAML frontmatter for configuration
3. Markdown body serves as `systemPrompt`
4. Validate with Zod and register to `AgentRegistry`

**Built-in Agents**:
- `codebase-investigator` — Codebase investigation agent
- `generalist-agent` — General-purpose agent
- `cli-help-agent` — CLI help agent

### 8.2 Agent Execution Architecture

```text
  Main GeminiClient  SubagentTool    LocalExecutor    Sub GeminiClient     Gemini API
       │                │                │                │                   │
       │─execute({query})──▶             │                │                   │
       │                │─run(agentDef,──▶│                │                   │
       │                │   inputs)      │                │                   │
       │                │                │─Create         │                   │
       │                │                │  independent──▶│                   │
       │                │                │  GeminiClient   │                   │
       │                │                │                ┌┴─────────────────┐ │
       │                │                │                │ Independent tools │ │
       │                │                │                │ Independent sys   │ │
       │                │                │                │  prompt           │ │
       │                │                │                │ Independent chat  │ │
       │                │                │                │  history          │ │
       │                │                │                └┬─────────────────┘ │
       │                │                │                │                   │
       │                │                │  ┌── Sub-agent turns (max maxTurns) ──┐│
       │                │                │  │             │                  ││
       │                │                │  │             │─generateContent──▶│
       │                │                │  │             │  Stream()        ││
       │                │                │  │             │◀──Stream resp────││
       │                │                │  │             │  Handle tool     ││
       │                │                │  │             │  calls           ││
       │                │                │  └─────────────────────────────────┘│
       │                │                │                │                   │
       │                │                │◀─OutputObject──│                   │
       │                │                │  {result,      │                   │
       │                │                │   terminate_   │                   │
       │                │                │   reason}      │                   │
       │                │◀──Result str───│                │                   │
       │◀──ToolResult───│                │                │                   │
       │                │                │                │                   │
```

**Execution Constraints**:
- `maxTurns`: Default 15 turns
- `maxTimeMinutes`: Default 5 minutes
- Termination modes: `GOAL` (normal completion), `TIMEOUT`, `MAX_TURNS`, `ERROR`, `ABORTED`

---

## 9. Prompt System (prompts/)

### 9.1 Prompt Assembly Flow

`PromptProvider` uses a **modular assembly** strategy, dynamically building the system prompt based on runtime context:

```text
  ┌──────────────────────────────────────┐
  │ PromptProvider.getCoreSystemPrompt() │
  └──────────────────┬───────────────────┘
                     ▼
              ┌──────────────────┐
              │ GEMINI_SYSTEM_MD │
              │   Env Var?       │
              └──┬───────────┬───┘
         Set     │           │ Not Set
                 ▼           ▼
  ┌──────────────────┐  ┌──────────────────┐
  │ Load from custom │  │ Standard         │
  │ file + variable  │  │ assembly         │
  │ substitution     │  └────────┬─────────┘
  └────────┬─────────┘           ▼
           │    ┌─ Prompt Fragments ───────────────────────────┐
           │    │                                               │
           │    │  preamble            ── Identity and role      │
           │    │  coreMandates        ── Core rules             │
           │    │  agentContexts       ── Available agent desc   │
           │    │  agentSkills         ── Available skills       │
           │    │  primaryWorkflows    ── Workflow guidance      │
           │    │  planningWorkflow    ── Planning mode guide    │
           │    │  operationalGuidelines ── Operational rules   │
           │    │  sandbox             ── Sandbox mode desc      │
           │    │  git                 ── Git operation guide    │
           │    │  finalReminder       ── Final reminder         │
           │    │                                               │
           │    └───────────────────────┬───────────────────────┘
           │                            │
           └──────────┬─────────────────┘
                      ▼
           ┌──────────────────────┐
           │ renderFinalShell()   │
           │ + User memory inject │
           └──────────┬───────────┘
                      ▼
           ┌──────────────────────┐
           │ Final System Prompt  │
           └──────────────────────┘
```

Each fragment can be enabled/disabled based on conditions (e.g., `isPlanMode` shows planningWorkflow instead of primaryWorkflows).

### 9.2 Memory System (Three-Layer Structure)

```text
  ┌─ Memory Layers (Priority from low to high) ────────────┐
  │                                                   │
  │  Layer 1: Global Memory  ~/.gemini/GEMINI.md        │──┐
  │                                                   │  │
  │  Layer 2: Env Memory     .gemini/GEMINI.md          │──┼──▶ Merged into system prompt
  │                                                   │  │
  │  Layer 3: JIT Memory     On-demand discovery,       │──┘
  │                          traverse up to root        │
  │                                                   │
  └───────────────────────────────────────────────────┘
```

---

## 10. Sandbox System

### 10.1 Three Sandbox Modes

```text
                ┌──────────────┐
                │ Sandbox      │
                │ Config       │
                └──────┬───────┘
                       ▼
                ┌──────────────┐
                │ Detection    │
                │ Method       │
                └──┬─────┬───┬─┘
                   │     │   │
           macOS   │     │   │ Explicitly enabled
                   ▼     │   ▼
  ┌────────────────────┐ │ ┌──────────────┐  ┌──────────────┐
  │ sandbox-exec       │ │ │ Docker       │  │ Podman       │
  │ (macOS Seatbelt)   │ │ │ Container    │  │ Container    │
  └─────────┬──────────┘ │ └──────────────┘  └──────────────┘
            │            │
            ▼            │
  ┌─ Seatbelt Config Files ────────────────────────────────┐
  │                                                          │
  │  permissive-open      ── Allow network + write project   │
  │  permissive-closed    ── No network + write project      │
  │  permissive-proxied   ── Proxy network + write project   │
  │  restrictive-open     ── Allow network + restrict write  │
  │  restrictive-closed   ── No network + restrict write     │
  │  restrictive-proxied  ── Proxy network + restrict write  │
  │                                                          │
  └──────────────────────────────────────────────────────────┘
```

**Seatbelt File Write Control**:
```
Default: deny file-write*
Allow writes to:
  - TARGET_DIR (project directory)
  - TMP_DIR (temp directory)
  - CACHE_DIR (cache directory)
  - ~/.gemini/ (config directory)
  - Up to 5 additional INCLUDE_DIRs
```

### 10.2 Shell Execution Service

```text
  ┌──────────────────────┐
  │ ShellTool.execute()  │
  └──────────┬───────────┘
             ▼
  ┌──────────────────────┐
  │ Path validation      │
  │ validatePathAccess() │
  └──────────┬───────────┘
             ▼
  ┌──────────────────────────────┐
  │ Wrap command                 │
  │ Add pgrep to collect        │
  │ background PIDs              │
  └──────────┬───────────────────┘
             ▼
  ┌──────────────────────────────┐
  │ ShellExecutionService        │
  └──────────┬───────────────────┘
             ▼
      ┌──────────────┐
      │ node-pty      │
      │ available?    │
      └──┬────────┬──┘
      Yes│        │ No
         ▼        ▼
  ┌──────────┐ ┌───────────────┐
  │PTY Exec  │ │child_process  │
  │(Full     │ │(Fallback      │
  │ terminal │ │ execution)    │
  │ emulation│ │               │
  │)         │ │               │
  └────┬─────┘ └──────┬────────┘
       │               │
       └───────┬───────┘
               ▼
       ┌──────────────────┐
       │ Output event     │
       │ stream           │
       └──┬─────┬─────┬───┘
          │     │     │
          ▼     ▼     ▼
  ┌──────┐┌─────────┐┌──────────────────┐
  │data: ││binary_  ││exit:             │
  │text  ││detected:││exit code + signal│
  │output││binary   │└────────┬─────────┘
  └──────┘│detection│         │
          └─────────┘         ▼
                    ┌──────────────────────┐
                    │ ShellExecutionResult  │
                    │ {output, exitCode,   │
                    │  signal, pid}        │
                    └──────────────────────┘
```

**Key Configuration**:
- `scrollback`: 300,000 lines (terminal scrollback)
- Inactivity timeout detection
- Background process management support
- Environment variable sanitization

---

## 11. MCP Integration

### 11.1 MCP Client Management

```text
                    connect()              Connection success
  [Start] ──▶ DISCONNECTED ──────▶ CONNECTING ──────▶ CONNECTED
                  ▲                    │                 │
                  │       Connection    │                 │ disconnect()
                  │       failed       │                 │
                  │                    ▼                 ▼
                  └────────────────────┴──── DISCONNECTING
                         Disconnect complete
```

```text
  ┌─ MCP Architecture ──────────────────────────────────────┐
  │                                                            │
  │  ┌─────────────────────────────────────┐                   │
  │  │ MCPClientManager (Multi-server Mgmt)│                   │
  │  └──────┬──────────┬──────────┬────────┘                   │
  │         │          │          │                             │
  │         ▼          ▼          ▼                             │
  │  ┌───────────┐┌───────────┐┌───────────┐                   │
  │  │MCPClient  ││MCPClient  ││MCPClient  │                   │
  │  │#1 (stdio) ││#2 (SSE)   ││#3 (HTTP)  │                   │
  │  └─────┬─────┘└─────┬─────┘└─────┬─────┘                   │
  │        │            │            │                          │
  │        ▼            ▼            ▼                          │
  │  ┌───────────┐┌───────────┐┌───────────┐                   │
  │  │Discovered ││Discovered ││Discovered │                   │
  │  │MCPTool    ││MCPTool    ││MCPTool    │                   │
  │  └─────┬─────┘└─────┬─────┘└─────┬─────┘                   │
  │        │            │            │                          │
  │        └────────────┼────────────┘                          │
  │                     ▼                                       │
  │          ┌──────────────────────┐                           │
  │          │ ToolRegistry         │                           │
  │          │ (Unified Registration)│                           │
  │          └──────────────────────┘                           │
  └────────────────────────────────────────────────────────────┘

  ┌─ MCP Authentication ────────────────────────────────────┐
  │                                                            │
  │  ┌──────────────────┐     ┌──────────────────────────────┐│
  │  │ MCPOAuthProvider │────▶│ MCPOAuthTokenStorage         ││
  │  └──────────────────┘     │ ~/.gemini/mcp-oauth-tokens   ││
  │                           └──────────────────────────────┘│
  └────────────────────────────────────────────────────────────┘
```

MCP tool naming convention: `{serverName}__{toolName}` (e.g., `google-workspace__create_document`)

### 11.2 MCP Discovery States

```text
                 Start discovery           All servers complete
  [Start] ──▶ INITIALIZING ──▶ DISCOVERING ──────────▶ COMPLETED
                                  │
                                  ├── Some servers failed ──▶ PARTIAL
                                  │
                                  └── All failed ────────▶ FAILED
```

---

## 12. Lifecycle Hook System (hooks/)

```text
  GeminiClient       HookSystem       HookRunner      User Hook Scripts
       │                 │                │                │
       │─fire("before───▶│                │                │
       │  Turn", context)│─plan & ───────▶│                │
       │                 │ execute hooks  │─Execute Shell──▶│
       │                 │                │  Script        │
       │                 │                │◀──Result────────│
       │                 │◀─Aggregate─────│                │
       │                 │  Results       │                │
       │◀──HookResult────│                │                │
       │                 │                │                │
       │  [Execute Turn] │                │                │
       │                 │                │                │
       │─fire("after────▶│                │                │
       │  AgentResponse",│─plan & ───────▶│                │
       │  context)       │ execute hooks  │                │
       │                 │                │                │
```

**Available Hook Points**:
| Hook | Trigger Timing |
|---|---|
| `beforeTurn` | Before each conversation turn starts |
| `afterAgentResponse` | After agent response completes |
| `beforeToolCall` | Before tool call execution |
| `afterToolCall` | After tool call execution |
| `onError` | When an error occurs |
| `onSessionEnd` | When session ends |

---

## 13. Error Handling and Fallback

### 13.1 Multi-Layer Retry Strategy

```text
          ┌───────────┐
          │ API Error   │
          └─────┬─────┘
                ▼
          ┌───────────┐
          │ Error      │
          │ Classify   │
          └─┬──┬──┬──┬┬┘
            │  │  │  ││
            │  │  │  ││ Needs verification
            │  │  │  │└──────────▶ ┌──────────────────┐
            │  │  │  │             │ Show verification │
            │  │  │  │             │ dialog            │
            │  │  │  │             └──────────────────┘
            │  │  │  │ Terminal quota error
            │  │  │  └──▶ ┌──────────────────────┐
            │  │  │       │ Mark model unavailable│
            │  │  │       │ Trigger fallback      │
            │  │  │       └──────────┬───────────┘
            │  │  │                  ▼
            │  │  │       ┌──────────────────────┐
            │  │  │       │ FallbackHandler      │
            │  │  │       └──────────┬───────────┘
            │  │  │                  ▼
            │  │  │           ┌──────────┐
            │  │  │           │ User     │
            │  │  │           │ Intent   │
            │  │  │           └┬──┬──┬──┬┘
            │  │  │            │  │  │  │
            │  │  │  retry_always  │  │  │ upgrade
            │  │  │            ▼  │  │  ▼
            │  │  │  ┌──────────┐│  │ ┌──────────────┐
            │  │  │  │Permanent ││  │ │Open upgrade  │
            │  │  │  │switch to ││  │ │page          │
            │  │  │  │fallback  ││  │ └──────────────┘
            │  │  │  │model     ││  │
            │  │  │  └──────────┘│  │
            │  │  │   retry_once │  │ stop
            │  │  │              ▼  ▼
            │  │  │  ┌──────────┐┌──────────┐
            │  │  │  │Temp use  ││Abort     │
            │  │  │  │fallback  ││execution │
            │  │  │  │model for │└──────────┘
            │  │  │  │this turn │
            │  │  │  └──────────┘
            │  │  │
            │  │  │ Invalid content
            │  │  └──▶ ┌──────────────────────────────┐
            │  │       │ ContentGenerator layer retry  │
            │  │       │ Max 2 times, 500ms delay      │
            │  │       └──────────────────────────────┘
            │  │
            │  │ 429/5xx/Network error
            └──┴──────▶ ┌──────────────────────────────┐
                        │ retryWithBackoff()           │
                        │ Exponential backoff 5s -> 30s│
                        └──────────────────────────────┘
```

### 13.2 Model Availability State Machine

```text
                  Hard failure (quota/capacity)
  ┌─────────┐ ─────────────────────▶ ┌──────────┐
  │ healthy │                        │ terminal │──▶ [Unrecoverable]
  └────┬────┘ ◀── Retry success ──┐  └──────────┘
       │                          │       ▲
       │ Soft failure             │       │ Retry failed
       ▼                          │       │
  ┌──────────────┐ ───────────────┘───────┘
  │ sticky_retry │
  └──────────────┘
```

---

## 14. Auxiliary Packages

### 14.1 A2A Server (packages/a2a-server)

The A2A (Agent-to-Agent) server implements an open inter-agent communication protocol, enabling Gemini CLI to be called as a standardized service by other systems.

```text
  ┌──────────────────────┐
  │ External Systems /   │
  │ Other Agents         │
  └──────────┬───────────┘
             │ POST /tasks
             ▼
  ┌─ A2A Server ─────────────────────────────────────────┐
  │                                                       │
  │  ┌────────────────────────┐    ┌──────────────────┐  │
  │  │ Express HTTP Server    │───▶│ Command Registry │  │
  │  └───────────┬────────────┘    └──────────────────┘  │
  │              │                                        │
  │              ▼                                        │
  │  ┌────────────────────────┐                           │
  │  │ A2AExpressApp          │                           │
  │  │ (A2A Protocol Router)  │                           │
  │  └───────────┬────────────┘                           │
  │              │                                        │
  │              ▼                                        │
  │  ┌────────────────────────┐                           │
  │  │ CoderAgentExecutor     │                           │
  │  │ (Agent Execution       │                           │
  │  │  Engine)               │                           │
  │  └───────────┬────────────┘                           │
  │              │                                        │
  │              ▼                                        │
  │  ┌────────────────────────┐    ┌──────────────────┐  │
  │  │ Task Management        │───▶│ GCSTaskStore     │  │
  │  │ (Lifecycle + Events)   │    │ (Persistence)    │  │
  │  └───────────┬────────────┘    └──────────────────┘  │
  │              │                                        │
  └──────────────┼────────────────────────────────────────┘
                 ▼
         ┌───────────────┐
         │gemini-cli-core│
         └───────────────┘
```

**Endpoints**:
- `POST /tasks` — Create task
- `POST /executeCommand` — Execute command (supports streaming)
- `GET /listCommands` — List available commands
- `GET /tasks/:taskId/metadata` — Get task metadata

### 14.2 VS Code IDE Companion (packages/vscode-ide-companion)

```text
  VS Code         IDE Companion Ext   MCP Server(Express)    Gemini CLI
     │                  │                    │                     │
     │──activate()─────▶│                    │                     │
     │                  │──Start MCP HTTP───▶│                     │
     │                  │  Server            │                     │
     │                  │◀──Port+AuthToken───│                     │
     │◀─Export env vars─│                    │                     │
     │  to terminal     │                    │                     │
     │                  │                    │                     │
     │ ┌─────────────────────────────────┐   │                     │
     │ │ GEMINI_CLI_IDE_SERVER_PORT      │   │                     │
     │ │ GEMINI_CLI_IDE_AUTH_TOKEN       │   │                     │
     │ └─────────────────────────────────┘   │                     │
     │                  │                    │                     │
     │                  │                    │◀─POST /mcp (MCP req)│
     │                  │                    │──Workspace file────▶│
     │                  │                    │  status             │
     │                  │──File switch/──────▶│                     │
     │                  │  selection change   │──ide/contextUpdate─▶│
     │                  │                    │  notification       │
     │                  │                    │                     │
     │                  │                    │◀─showDiff(file,     │
     │                  │                    │   content)          │
     │                  │◀─Create Diff View──│                     │
     │◀──Show Diff──────│                    │                     │
     │   Editor         │                    │                     │
     │──User accept/───▶│                    │                     │
     │  reject          │──ide/diffAccepted──▶│                     │
     │                  │  or diffRejected   │──Confirm result────▶│
     │                  │                    │                     │
```

**Core Features**:
- **OpenFilesManager**: Tracks open files in VS Code, cursor positions, selected text (up to 10 files, selection limit 16KB)
- **DiffManager**: Displays code diff comparison views in VS Code, supports accept/reject
- **IDEServer**: Express-based MCP server with Bearer Token authentication, listens on localhost only

---

## 15. Design Patterns Summary

| Pattern | Application | Description |
|---|---|---|
| **Decorator** | ContentGenerator layers | LoggingCG -> RecordingCG -> Actual CG |
| **Strategy** | Model routing | CompositeStrategy chain of responsibility |
| **Observer / Event-driven** | MessageBus | Tool confirmation, policy updates, UI notifications |
| **Factory** | Config class | Creates ToolRegistry, AgentRegistry, etc. |
| **State Machine** | ToolCall lifecycle | validating -> scheduled -> executing -> success/error |
| **Registry** | ToolRegistry, AgentRegistry | Centralized management and querying |
| **Template Method** | BaseDeclarativeTool | build() -> validate -> create invocation |
| **Context Provider** | React UI | Multi-layer Context replacing external state libs |
| **Hook System** | Lifecycle hooks | beforeTurn, afterToolCall extension points |
| **Adapter** | MCP tools | DiscoveredMCPTool -> unified tool interface |

---

## 16. Data Flow Panorama

```text
  ┌──────────┐
  │User Input │
  └─────┬────┘
        ▼
┌─ CLI Layer ───────────────────────────────────────────────────┐
│                                                             │
│  ┌──────────────┐                                          │
│  │ Key Capture   │                                          │
│  └──┬────────┬──┘                                          │
│  "/"│        │"text"                                       │
│     ▼        ▼                                              │
│  ┌────────┐ ┌─────────────────┐                            │
│  │Slash   │ │ useGeminiStream │                            │
│  │Command │ └────────┬────────┘                            │
│  └────────┘          │                                     │
└──────────────────────┼─────────────────────────────────────┘
                       ▼
┌─ Core Layer ──────────────────────────────────────────────────┐
│                                                             │
│  ┌───────────────┐                                         │
│  │ GeminiClient  │◀ ─ ─ ─ MCP Protocol ─ ─ ─ ┐            │
│  └─┬──┬──┬──┬──┬─┘                        │               │
│    │  │  │  │  │                           │               │
│    │  │  │  │  └──▶ ┌──────────────────┐   │               │
│    │  │  │  │       │ LoopDetection    │   │               │
│    │  │  │  │       └──────────────────┘   │  (VS Code)    │
│    │  │  │  └──────▶ ┌──────────────────┐  │               │
│    │  │  │           │ ChatCompression  │  │               │
│    │  │  │           └──────────────────┘  │               │
│    │  │  └──────────▶ ┌──────────────────┐ │               │
│    │  │               │ HookSystem       │ │               │
│    │  │               └──────────────────┘ │               │
│    │  └─▶ ┌──────────┐  ┌──────────┐      │               │
│    │      │PromptProv│  │ModelRouter│      │               │
│    │      └──────────┘  └──────────┘      │               │
│    ▼                                       │               │
│  ┌───────────────┐                         │               │
│  │ GeminiChat    │──────────────▶ Gemini API               │
│  └───────┬───────┘                         │               │
│          │ Tool calls                      │               │
│          ▼                                 │               │
│  ┌─────────────────────┐                   │               │
│  │ CoreToolScheduler   │                   │               │
│  └──┬──────────┬───────┘                   │               │
│     │          │                           │               │
│     ▼          ▼                           │               │
│  ┌──────────┐ ┌──────────────┐             │               │
│  │PolicyEng │ │ ToolRegistry │             │               │
│  └──────────┘ └──┬──┬──┬──┬─┘             │               │
└──────────────────┼──┼──┼──┼────────────────┘───────────────┘
                   │  │  │  │
┌─ Tool Layer ────┼──┼──┼──┼─────────────────────────────────┐
│                  ▼  │  │  ▼                                  │
│  ┌────────────────┐ │  │ ┌────────────┐                     │
│  │ Built-in Tools │ │  │ │ Sub-agents │──Independent────▶ Gemini API
│  └──┬──┬──┬──┬────┘ │  │ └────────────┘  session          │
│     │  │  │  │      │  │                                     │
│     │  │  │  │      ▼  ▼                                     │
│     │  │  │  │ ┌──────────┐ ┌────────────┐                  │
│     │  │  │  │ │ MCP Tools│ │ Discovered │                  │
│     │  │  │  │ └────┬─────┘ │ Tools      │                  │
│     │  │  │  │      │       └────────────┘                  │
└─────┼──┼──┼──┼──────┼───────────────────────────────────────┘
      │  │  │  │      │
      ▼  ▼  ▼  ▼      ▼
┌─ External Systems ──────────────────────────────────────────────┐
│                                                              │
│  ┌────────┐ ┌─────┐ ┌─────┐ ┌───────────┐ ┌────────────┐  │
│  │File    │ │ Git │ │ Web │ │Shell/     │ │ MCP Servers │  │
│  │System  │ │     │ │     │ │Sandbox    │ │            │  │
│  └────────┘ └─────┘ └─────┘ └───────────┘ └────────────┘  │
│                                                              │
│  ┌──────────┐                                               │
│  │ VS Code  │                                               │
│  └──────────┘                                               │
└──────────────────────────────────────────────────────────────┘
```

---

## 17. Key File Index

| Domain | Key Files |
|---|---|
| App Entry | `cli/index.ts` -> `cli/src/gemini.tsx` |
| Main UI | `cli/src/ui/App.tsx` -> `cli/src/ui/AppContainer.tsx` |
| Gemini Client | `core/src/core/client.ts` |
| API Communication | `core/src/core/geminiChat.ts` |
| Content Generator Abstraction | `core/src/core/contentGenerator.ts` |
| Tool Scheduling | `core/src/core/coreToolScheduler.ts` |
| Tool Base Class | `core/src/tools/tools.ts` |
| Tool Registry | `core/src/tools/tool-registry.ts` |
| Tool Name Constants | `core/src/tools/tool-names.ts` |
| Shell Tool | `core/src/tools/shell.ts` |
| Edit Tool | `core/src/tools/edit.ts` |
| Global Config | `core/src/config/config.ts` |
| Policy Engine | `core/src/policy/` |
| Message Bus | `core/src/confirmation-bus/message-bus.ts` |
| Agent Definitions | `core/src/agents/types.ts` |
| Agent Loader | `core/src/agents/agentLoader.ts` |
| Prompt Generation | `core/src/prompts/promptProvider.ts` |
| Model Routing | `core/src/routing/modelRouterService.ts` |
| Hook System | `core/src/hooks/` |
| MCP Client | `core/src/mcp/` |
| OAuth Auth | `core/src/code_assist/oauth2.ts` |
| Shell Execution | `core/src/services/shellExecutionService.ts` |
| Sandbox Config | `cli/src/config/sandboxConfig.ts` |
| A2A Executor | `a2a-server/src/agent/executor.ts` |
| IDE Server | `vscode-ide-companion/src/ide-server.ts` |
