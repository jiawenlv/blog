---
title: "OpenAI Codex CLI Architecture Analysis"
description: "Comprehensive source code analysis of OpenAI Codex CLI, covering both Rust and TypeScript implementations"
pubDatetime: 2026-02-21T10:00:00Z
tags:
  - AI
  - codex
  - rust
  - source-code-analysis
lang: en
translationKey: "codex-arch"
---

# OpenAI Codex CLI Architecture Analysis

> This document is based on an in-depth reading of the [OpenAI Codex](https://github.com/openai/codex) source code, providing a comprehensive analysis of its architectural design, core modules, execution flow, and security mechanisms.

---

## Table of Contents

1. [Project Overview](#1-project-overview)
2. [Top-Level Directory Structure](#2-top-level-directory-structure)
3. [Technology Stack and Build System](#3-technology-stack-and-build-system)
4. [Overall Architecture Diagram](#4-overall-architecture-diagram)
5. [codex-rs Workspace Deep Dive](#5-codex-rs-workspace-deep-dive)
6. [Core Engine codex-core](#6-core-engine-codex-core)
7. [Agent Loop](#7-agent-loop)
8. [Tool System](#8-tool-system)
9. [Approval and Execution Policies](#9-approval-and-execution-policies)
10. [Sandbox and Security Architecture](#10-sandbox-and-security-architecture)
11. [MCP Integration](#11-mcp-integration)
12. [TUI Interactive Interface](#12-tui-interactive-interface)
13. [Session Management and Persistence](#13-session-management-and-persistence)
14. [Configuration System](#14-configuration-system)
15. [codex-cli (TypeScript Legacy Layer)](#15-codex-cli-typescript-legacy-layer)
16. [Data Flow Overview](#16-data-flow-overview)
17. [Key Design Patterns](#17-key-design-patterns)
18. [Summary](#18-summary)

---

## 1. Project Overview

Codex is a **locally-running AI coding agent** developed by OpenAI, allowing users to interact with LLMs through the command line and have AI directly execute shell commands, edit files, search code, and perform other operations locally.

### Core Features

- **Multi-model support**: OpenAI, Azure, Ollama, LM Studio, DeepSeek, Groq, etc.
- **Interactive TUI**: Full-featured terminal interface based on Ratatui
- **Multi-platform sandbox**: macOS (Seatbelt), Linux (Landlock+seccomp), Windows (restricted tokens)
- **Tiered approval**: Flexible policies from fully automatic to per-command confirmation
- **MCP protocol**: Complete Model Context Protocol support
- **Session persistence**: Supports session resume, branching, and review

### Dual Implementation Architecture

The project has two implementations:

| | codex-cli (TypeScript) | codex-rs (Rust) |
|---|---|---|
| **Status** | Legacy/wrapper layer | Officially maintained version |
| **Role** | npm distribution entry point | Core functionality implementation |
| **Distribution** | `@openai/codex` npm package | Natively compiled binary |

In practice, `codex-cli` is merely a thin JavaScript launcher responsible for detecting the platform and then launching the native binary compiled from `codex-rs`.

---

## 2. Top-Level Directory Structure

```
codex/
├── codex-cli/              # TypeScript wrapper layer (npm distribution entry)
├── codex-rs/               # Rust core implementation (54 workspace members)
├── sdk/typescript/         # TypeScript SDK
├── shell-tool-mcp/         # Shell Tool MCP implementation
├── docs/                   # Project documentation
├── scripts/                # Build and maintenance scripts
├── patches/                # Dependency patches
├── third_party/            # Third-party code
├── .github/                # CI/CD workflows
│
├── Cargo.toml              # Rust workspace root config
├── MODULE.bazel            # Bazel module config
├── package.json            # npm monorepo root config
├── pnpm-workspace.yaml     # pnpm workspace
├── justfile                # Just command runner
├── flake.nix               # Nix development environment
├── AGENTS.md               # Development guidelines
└── README.md               # Project description
```

---

## 3. Technology Stack and Build System

### 3.1 Languages and Runtimes

| Technology | Version | Purpose |
|------------|---------|---------|
| **Rust** | 1.93.0 (edition 2024) | Core implementation |
| **TypeScript/Node.js** | Node >=22 | npm wrapper layer, SDK |
| **Bazel** | See .bazelversion | Primary build system |
| **pnpm** | >=10.28.0 | JS package management |

### 3.2 Key Rust Dependencies

```text
┌──────────────────┐  ┌──────────────────┐  ┌──────────────────┐
│   Async Runtime   │  │  Serialization   │  │   Terminal UI    │
│  ┌──────────────┐│  │  ┌──────────────┐│  │  ┌──────────────┐│
│  │ tokio        ││  │  │serde/serde_  ││  │  │ ratatui      ││
│  │ async-trait  ││  │  │  json        ││  │  │ crossterm    ││
│  │ async-channel││  │  │ toml         ││  │  └──────────────┘│
│  └──────────────┘│  │  └──────────────┘│  └──────────────────┘
└──────────────────┘  └──────────────────┘
┌──────────────────┐  ┌──────────────────┐  ┌──────────────────┐
│    Networking     │  │     Sandbox      │  │       MCP        │
│  ┌──────────────┐│  │  ┌──────────────┐│  │  ┌──────────────┐│
│  │ reqwest      ││  │  │ landlock     ││  │  │ rmcp 0.12    ││
│  │ tokio-       ││  │  │ seccompiler  ││  │  └──────────────┘│
│  │  tungstenite ││  │  └──────────────┘│  └──────────────────┘
│  └──────────────┘│  └──────────────────┘
└──────────────────┘
┌──────────────────┐  ┌──────────────────┐
│  Observability   │  │  Code Analysis   │
│  ┌──────────────┐│  │  ┌──────────────┐│
│  │ tracing      ││  │  │ tree-sitter  ││
│  │ opentelemetry││  │  │ regex        ││
│  │ sentry       ││  │  └──────────────┘│
│  └──────────────┘│  └──────────────────┘
└──────────────────┘
```

### 3.3 Multi-Build System Collaboration

```text
┌───────────────────────┐   ┌───────────────────────┐   ┌───────────────────┐
│ Bazel (primary build) │   │ Just (cmd shortcuts)  │   │  Nix (dev env)    │
└───────┬───────┬───────┘   └────────┬──────┬───────┘   └────────┬────┬─────┘
        │       │                    │      │                    │    │
        ▼       ▼                    ▼      ▼                    ▼    ▼
┌──────────────┐  ┌──────────────┐
│Cargo (Rust)  │  │pnpm (JS)     │
└──────┬───────┘  └──────┬───────┘
       │                 │
       ▼                 ▼
┌──────────────┐  ┌──────────────┐
│Native binary │◀─┤  npm package │
└──────────────┘  │  (contains)  │
                  └──────────────┘
```

---

## 4. Overall Architecture Diagram

```text
                          ┌────────┐
                          │  User  │
                          └───┬────┘
                              │
              ┌───────────────▼───────────────┐
              │  codex-cli (npm entry)         │
              │  bin/codex.js                  │
              │  Platform detect + launch      │
              │  native binary                 │
              └───────────────┬───────────────┘
                              │
┌─────────────────────────────▼─────────────────────────────────────┐
│ codex-rs (Rust core)                                              │
│                                                                   │
│  ┌────────────────────┐                                           │
│  │ codex-cli crate    │                                           │
│  │ CLI parsing        │                                           │
│  └──────┬─────┬───────┘                                           │
│         │     │                                                   │
│         ▼     ▼                                                   │
│  ┌──────────┐ ┌──────────┐                                        │
│  │codex-tui │ │codex-exec│   ┌──────────────┐ ┌──────────────┐   │
│  │Interactive│ │Non-inter │   │codex-app-srv │ │codex-mcp-srv │   │
│  │TUI       │ │execution │   └──────┬───────┘ └──────┬───────┘   │
│  └────┬─────┘ └────┬─────┘          │                │            │
│       │            │                └───────┬────────┘            │
│       └──────┬─────┘                        ▼                     │
│              ▼                                                    │
│  ┌─────────────────────────────────────────────────────────────┐  │
│  │ codex-core (Core Engine)                                    │  │
│  │  ┌─────────┐ ┌───────────┐ ┌───────────┐                   │  │
│  │  │ Session │ │Agent Loop │ │Tool System│                   │  │
│  │  └────┬────┘ └─────┬─────┘ └──┬─────┬──┘                   │  │
│  │       │            │          │     │                       │  │
│  │  ┌────┘   ┌────────┘     ┌────┘     └────┐                 │  │
│  │  │        │              │               │                 │  │
│  │  │  ┌─────▼─────┐ ┌─────▼─────┐ ┌───────▼───────┐         │  │
│  │  │  │  Sandbox  │ │MCP Manager│ │    Config     │         │  │
│  │  │  └─────┬──┬──┘ └─────┬─────┘ └───────────────┘         │  │
│  └──│────────│──│──────────│──────────────────────────────────┘  │
│     │        │  │          │                                     │
│  ┌──▼──────────┐│  ┌───────┴──────┐ ┌────────────┐              │
│  │codex-state  ││  │codex-protocol│ │codex-exec- │              │
│  │State persist││  │Message proto │ │  server    │              │
│  └─────────────┘│  └──────────────┘ └────────────┘              │
└─────────────────│───────────────────────────────────────────────┘
                  │          │
        ┌─────────┘          │
        │                    │
┌───────▼────────────────────▼──────────────────────────────┐
│ External Systems                                          │
│  ┌──────────────┐ ┌──────────┐ ┌──────────┐ ┌──────────┐ │
│  │   LLM API    │ │External  │ │Local File│ │System    │ │
│  │OpenAI/Azure/ │ │MCP       │ │System    │ │Shell     │ │
│  │Ollama/...    │ │Servers   │ │          │ │          │ │
│  └──────────────┘ └──────────┘ └──────────┘ └──────────┘ │
└──────────────────────────────────────────────────────────┘
```

---

## 5. codex-rs Workspace Deep Dive

codex-rs contains **54 Rust crates**, categorized by functionality:

### 5.1 Crate Dependency Graph

```text
┌─ Entry Layer ───────────────────────────────────────────────────────────────┐
│ ┌─────────────┐ ┌─────────────┐ ┌─────────────┐ ┌───────────────┐       │
│ │ codex-cli   │ │ codex-tui   │ │ codex-exec  │ │codex-mcp-srv  │       │
│ │(binary      │ │(interactive │ │(non-inter   │ │(MCP server)   │       │
│ │ entry)      │ │ TUI)        │ │ execution)  │ │               │       │
│ └──┬──┬──┬────┘ └──────┬──────┘ └──────┬──────┘ └───────┬───────┘       │
│    │  │  │             │               │                │               │
│    │  │  └─────────────┼───────────────┼────────────────┘               │
│    │  └──▶ codex-tui   │               │   ┌──────────────────┐         │
│    └──▶ codex-exec     │               │   │codex-app-server  │         │
│                        │               │   │(app server)      │         │
│                        │               │   └────────┬─────────┘         │
└────────────────────────│───────────────│────────────│────────────────────┘
                         │               │            │
                         └───────┬───────┘            │
                                 ▼                    │
┌─ Core Layer ─────────────────────────────────────────────────────────────┐
│  ┌──────────────────────────┐  ┌──────────────────────────┐           │
│  │ codex-core (agent engine)│  │ codex-protocol (msg proto)│◀──┐      │
│  └──┬──┬──┬──┬──┬──┬──┬────┘  └──────────────────────────┘   │      │
└─────│──│──│──│──│──│──│───────────────────────────────────────│──────┘
      │  │  │  │  │  │  │                                      │
      │  │  │  │  │  │  │  ┌─ Execution & Sandbox ──────────────────────┐
      │  │  │  │  │  │  └─▶│ codex-execpolicy ──▶ codex-protocol      │
      │  │  │  │  │  └────▶│ codex-linux-sandbox                      │
      │  │  │  │  │        │ codex-windows-sandbox                    │
      │  │  │  │  │        │ process-hardening                        │
      │  │  │  │  └───────▶│ codex-apply-patch                        │
      │  │  │  │           │ codex-exec-server ──▶ codex-core         │
      │  │  │  │           └──────────────────────────────────────────┘
      │  │  │  │
      │  │  │  │  ┌─ AI Providers ──────────────────────────────────────┐
      │  │  │  ├─▶│ codex-chatgpt                                     │
      │  │  │  ├─▶│ codex-ollama                                      │
      │  │  │  └─▶│ codex-lmstudio                                    │
      │  │  │     │ codex-backend-client                              │
      │  │  │     └───────────────────────────────────────────────────┘
      │  │  │
      │  │  │  ┌─ MCP & Networking ─────────────────────────────────────┐
      │  │  ├─▶│ codex-rmcp-client                                    │
      │  │  └─▶│ codex-network-proxy                                  │
      │  │     └───────────────────────────────────────────────────────┘
      │  │
      │  │     ┌─ State & Auth ─────────────────────────────────────────┐
      │  └────▶│ codex-state / codex-secrets / codex-keyring-store    │
      │        │ codex-login                                          │
      │        └───────────────────────────────────────────────────────┘
      │
      │        ┌─ Utilities ────────────────────────────────────────────┐
      └───────▶│ codex-common / codex-git / codex-cache               │
               │ codex-image  / codex-file-search                     │
               └───────────────────────────────────────────────────────┘
```

### 5.2 Crate Responsibilities

| Crate | Type | Responsibility |
|-------|------|---------------|
| `codex-cli` | Binary | Main CLI entry, subcommand dispatch |
| `codex-tui` | Binary | Ratatui interactive terminal UI |
| `codex-exec` | Binary | Non-interactive batch execution |
| `codex-core` | Library | Agent engine, tool system, sandbox management |
| `codex-protocol` | Library | Op/EventMsg message protocol definitions |
| `codex-mcp-server` | Binary | Standalone MCP server |
| `codex-app-server` | Binary | Desktop app WebSocket backend |
| `codex-exec-server` | Binary | Command execution MCP server |
| `codex-execpolicy` | Library | Command execution policy engine |
| `codex-linux-sandbox` | Binary | Linux bubblewrap+seccomp sandbox |
| `codex-windows-sandbox` | Library | Windows restricted token sandbox |
| `codex-apply-patch` | Library | Unified diff format patch parsing and application |
| `codex-rmcp-client` | Library | MCP client (with OAuth2) |
| `codex-network-proxy` | Library | Network proxy and SSRF protection |
| `codex-state` | Library | SQLite session state storage |
| `process-hardening` | Library | Process hardening (disable ptrace/core dump) |

---

## 6. Core Engine codex-core

`codex-core` is the heart of the entire system. Its internal module structure is as follows:

```
core/src/
├── lib.rs                  # Public API exports
├── codex.rs                # Main session coordinator (Session, TurnContext)
├── codex_delegate.rs       # Sub-agent management
├── config/                 # Configuration loading and types
│   ├── mod.rs
│   ├── types.rs
│   └── constraint.rs
├── agent/                  # Agent state machine
│   ├── mod.rs              # AgentStatus, AgentRole
│   ├── control.rs          # AgentControl (multi-agent)
│   └── guards.rs           # Spawn depth limits
├── tools/                  # Tool system
│   ├── mod.rs
│   ├── router.rs           # Tool routing
│   ├── registry.rs         # Tool registry
│   ├── orchestrator.rs     # Execution orchestration (approval -> sandbox -> execution)
│   ├── sandboxing.rs       # Approval store and Approvable trait
│   ├── context.rs          # ToolInvocation, ToolOutput
│   ├── spec.rs             # Tool spec building
│   ├── handlers/           # Concrete tool implementations
│   │   ├── shell.rs
│   │   ├── unified_exec.rs
│   │   ├── apply_patch.rs
│   │   ├── read_file.rs
│   │   ├── list_dir.rs
│   │   ├── grep_files.rs
│   │   ├── mcp.rs
│   │   └── dynamic.rs
│   └── runtimes/           # Runtime implementations
│       ├── shell.rs
│       ├── unified_exec.rs
│       └── apply_patch.rs
├── sandboxing/             # Sandbox abstraction layer
│   └── mod.rs              # SandboxManager, CommandSpec, ExecEnv
├── exec.rs                 # Command execution management
├── exec_policy.rs          # Execution policy management
├── spawn.rs                # Child process spawning
├── seatbelt.rs             # macOS Seatbelt sandbox
├── seatbelt_base_policy.sbpl
├── seatbelt_network_policy.sbpl
├── landlock.rs             # Linux Landlock sandbox
├── windows_sandbox.rs      # Windows sandbox integration
├── mcp/                    # MCP connection management
│   ├── mod.rs
│   └── auth.rs
├── tasks/                  # Task type system
├── state/                  # Session state
├── rollout/                # Session persistence
├── skills/                 # Skills system
├── context_manager/        # Context/history management
├── models_manager/         # Model management
├── error.rs                # Error types
└── message_history.rs      # Message history
```

### 6.1 Core Data Structures

```text
┌──────────────────────────────────┐
│            Codex                 │
├──────────────────────────────────┤
│ + next_id: AtomicU64             │
│ + tx_sub: Sender<Submission>     │
│ + rx_event: Receiver<Event>      │
│ + session: Arc<Session>          │
├──────────────────────────────────┤
│ + submit(Op) -> Result           │
│ + next_event() -> Result<Event>  │
└────────────┬─────────────────────┘
             │
             ▼
┌──────────────────────────────────┐
│           Session                │
├──────────────────────────────────┤
│ + state: SessionState            │
│ + services: SessionServices      │
│ + config: Config                 │
└──────┬───────────────┬───────────┘
       │               │                    creates per turn
       ▼               ▼                  - - - - - - - - ▶
┌────────────────┐  ┌───────────────────────────────────┐  ┌─────────────────────────────────┐
│ SessionState   │  │       SessionServices             │  │         TurnContext              │
├────────────────┤  ├───────────────────────────────────┤  ├─────────────────────────────────┤
│+ configuration │  │+ mcp_connection_manager           │  │+ sub_id: String                 │
│+ history       │  │+ unified_exec_manager             │  │+ config: Arc<Config>            │
│+ rate_limits   │  │+ exec_policy                      │  │+ model_info: ModelInfo          │
└────────────────┘  │+ auth_manager                     │  │+ sandbox_policy: SandboxPolicy  │
                    │+ model_client                     │  │+ approval_policy: AskForApproval│
                    │+ tool_approvals                   │  │+ cwd: PathBuf                   │
                    │+ skills_manager                   │  │+ tools_config: ToolsConfig      │
                    │+ agent_control                    │  └─────────────────────────────────┘
                    │+ rollout                          │
                    └───────────────────────────────────┘
```

### 6.2 Context Manager (ContextManager)

`ContextManager` is responsible for managing conversation history and token usage information, serving as a key intermediary layer for LLM interaction.

```rust
pub(crate) struct ContextManager {
    items: Vec<ResponseItem>,            // History items (oldest to newest)
    token_info: Option<TokenUsageInfo>,  // Token usage info
}
```

#### Core Functionality

| Method | Purpose |
|--------|---------|
| `record_items()` | Record new response items, apply truncation strategy |
| `for_prompt()` | Prepare history for sending to model, normalize and clean |
| `raw_items()` | Get raw history items |
| `estimate_token_count()` | Estimate token usage |
| `drop_last_n_user_turns()` | Roll back N user turns |
| `replace_last_turn_images()` | Replace images in the last turn |

#### History Normalization Mechanism (normalize.rs)

ContextManager performs strict normalization before sending history to the LLM, ensuring call/output pairing consistency:

```text
┌──────────────┐
│ Raw history   │
│ items         │
└──────┬───────┘
       │
       ▼
┌──────────────────┐
│  Normalization   │
└──┬─────┬──────┬──┘
   │     │      │
   ▼     ▼      ▼
┌────────────────────────┐ ┌───────────────────────────┐ ┌──────────────┐
│ensure_call_outputs_    │ │remove_orphan_outputs()    │ │ Truncation   │
│present()               │ │Remove orphan outputs      │ │ strategy     │
│Ensure every function   │ │(no matching call)         │ │Prevent       │
│call has a matching     │ └─────────────┬─────────────┘ │context       │
│output                  │              │                │overflow      │
└────────────┬───────────┘              │                └──────┬───────┘
             │                          │                      │
             └──────────┬───────────────┘                      │
                        │     ┌────────────────────────────────┘
                        ▼     ▼
                ┌──────────────────────┐
                │ Clean history        │
                │ -> Send to LLM      │
                └──────────────────────┘
```

**Key Design**:
- **Bidirectional cleanup**: Adds synthetic items for missing outputs and removes orphan outputs, preventing API errors
- **Truncation strategy**: Applied during recording rather than at send time, reducing memory usage

### 6.3 Models Manager (ModelsManager)

`ModelsManager` manages model lists from multiple providers, implementing smart caching and dynamic refresh.

```rust
pub struct ModelsManager {
    local_models: Vec<ModelPreset>,         // Local preset models
    remote_models: RwLock<Vec<ModelInfo>>,  // Remotely fetched model list
    auth_manager: Arc<AuthManager>,
    etag: RwLock<Option<String>>,           // HTTP ETag cache
    cache_manager: ModelsCacheManager,      // Disk cache manager
    provider: ModelProviderInfo,            // Provider info
}
```

#### Refresh Strategy

```rust
pub enum RefreshStrategy {
    Online,           // Always fetch from network
    Offline,          // Use local cache only
    OnlineIfUncached, // Use cache if present and fresh, otherwise go online
}
```

#### Cache and Merge Flow

```text
                                          ┌─────────────────────┐
                                     ┌───▶│ Network fetch+ETag   │──────┐
                          Online     │    └─────────────────────┘      │
┌────────────┐    ┌─────────────┐    │    ┌─────────────────────┐      │
│Request     │──▶│ Refresh      │────┼───▶│ Read disk cache     │──┐   │
│model list  │    │ strategy?   │    │    └─────────────────────┘  │   │
└────────────┘    └─────────────┘    │              ▲               │   │
                          │         │      Yes     │               │   │
                  OnlineIfUncached   │    ┌─────────┴─────────┐    │   │
                          │         │    │ Cache fresh?       │    │   │
                          └─────────┼───▶│ (TTL=300s)         │    │   │
                                    │    └─────────┬─────────┘    │   │
                                    │        No    │              │   │
                                    │              └──────────────│───┘
                                    │                             │   │
                                    │    ┌────────────────┐       │   │
                                    │    │     Merge      │◀──────┘   │
                                    │    └───────┬────────┘◀──────────┘
                                    │            │
                                    │            ▼
                                    │    ┌────────────────┐
                                    │    │ Local presets   │
                                    │    └───────┬────────┘
                                    │            ▼
                                    │    ┌────────────────┐
                                    │    │ Sort by        │
                                    │    │ priority       │
                                    │    └───────┬────────┘
                                    │            ▼
                                    │    ┌──────────────────────────┐
                                    │    │Filter by auth mode       │
                                    │    │(ChatGPT vs API Key)      │
                                    │    └───────┬──────────────────┘
                                    │            ▼
                                    │    ┌────────────────┐
                                    │    │ Final model    │
                                    │    │ list           │
                                    │    └────────────────┘
```

### 6.4 Skills System (SkillsManager)

The skills system allows users and the system to define reusable agent behavior templates.

```rust
pub struct SkillsManager {
    codex_home: PathBuf,
    cache_by_cwd: RwLock<HashMap<PathBuf, SkillLoadOutcome>>,
}
```

#### Skill File Structure

```
<skill-dir>/
├── SKILL.md          # Main skill file (YAML frontmatter + Markdown body)
├── openai.yaml       # Metadata file (optional)
├── agents/           # Sub-agent directory
├── scripts/          # Scripts directory
└── assets/           # Resource files
```

#### Loading Paths and Priority

```text
┌──────────────────────┐
│ Skill scan (max 6    │
│ levels deep)         │
└──────────┬───────────┘
           │
           ▼
┌─ Search paths (priority high to low) ─────────────────────────┐
│  1. Project local   <project>/.codex/skills/                  │
│  2. User level      $HOME/.agents/skills/                     │
│  3. User level (old)$CODEX_HOME/skills/                       │
│  4. System level    $CODEX_HOME/.system-skills/               │
└──────────────────────────┬───────────────────────────────────┘
                           │
                           ▼
                   ┌───────────────┐
                   │  Scope type?  │
                   └──┬──┬──┬──┬──┘
                      │  │  │  │
          ┌───────────┘  │  │  └───────────┐
          ▼              ▼  ▼              ▼
    ┌──────────┐  ┌────────┐ ┌────────┐ ┌──────────┐
    │  Repo:   │  │ User:  │ │System: │ │ Admin:   │
    │ Project  │  │ User   │ │ System │ │ Admin    │
    │ local    │  │ level  │ │ level  │ │ level    │
    └──────────┘  └────────┘ └────────┘ └──────────┘
```

#### Injection Mechanism

Skills are injected into the conversation context through `injection.rs`, as part of the LLM's `developer_instructions`. Loaded skills are cached by CWD to avoid repeated filesystem scanning.

### 6.5 Multi-Agent Coordination (AgentControl)

`AgentControl` manages the lifecycle of sub-agents, supporting parallel agent execution and cascading control.

```rust
pub(crate) struct AgentControl {
    manager: Weak<ThreadManagerState>,  // Weak reference avoids cycles
    state: Arc<Guards>,                 // Concurrency guards
}
```

#### Agent State Machine

```text
                spawn_agent()
    [*] ──────────────────────▶ ┌─────────────┐
                                │ PendingInit  │
                                └──────┬──────┘
                          Init done    │
                                       ▼
                              ┌─────────────────┐
                 ┌───────────▶│    Running       │◀──────────┐
                 │            └──┬──────┬─────┬──┘           │
                 │               │      │     │   send_prompt()
                 └───────────────┘      │     │   / tool call
                                        │     │
              ┌─────────────────────────┘     └─────────────────┐
              │ Task done         Error                          │ interrupt/
              ▼                    ▼                             ▼ shutdown
      ┌──────────────┐    ┌──────────────┐              ┌──────────────┐
      │  Completed   │    │   Errored    │              │   Shutdown   │
      └──────┬───────┘    └──────┬───────┘              └──────┬───────┘
             │                   │                             │
             └───────────────────┴─────────────────────────────┘
                                 │
                                 ▼
                               [*]
```

#### Concurrency Control

```rust
// Guards implement slot limiting
struct Guards {
    agent_max_threads: usize,      // Maximum agent count
    reserved_slots: AtomicUsize,   // Reserved slots
}
```

**Design Highlights**:
- **Weak references avoid cycles**: `AgentControl` -> `Weak<ThreadManagerState>` avoids `ThreadManagerState -> CodexThread -> Session -> AgentControl` circular references
- **Watch channel subscription**: Uses `tokio::sync::watch` for state change broadcast subscription
- **Cascading cancellation**: Automatic child agent cancellation when parent cancels via `CancellationToken`
- **`MAX_THREAD_SPAWN_DEPTH`**: Prevents infinite nesting

### 6.6 AI Provider Clients

Codex encapsulates each AI provider's client through independent crates:

```text
                  ┌─────────────────────┐
                  │     codex-core      │
                  └──┬──┬──┬──┬────────┘
                     │  │  │  │
       ┌─────────────┘  │  │  └─────────────────┐
       ▼                ▼  ▼                     ▼
┌────────────────┐ ┌───────────┐ ┌───────────┐ ┌─────────────────┐
│codex-backend-  │ │codex-     │ │codex-     │ │codex-lmstudio   │
│client          │ │chatgpt    │ │ollama     │ │LM Studio client │
│Generic backend │ │ChatGPT    │ │Ollama     │ └─────────────────┘
│client          │ │client     │ │client     │
└───────┬────────┘ └───────────┘ └───────────┘
        │
        ▼
  ┌───────────────┐
  │  Path style?  │
  └──┬─────────┬──┘
     │         │
     ▼         ▼
┌──────────┐ ┌──────────┐
│ CodexApi │ │ChatGptApi│
│/api/     │ │/wham/... │
│codex/... │ └──────────┘
└──────────┘
```

| Crate | Auth Method | Default Model | Special Features |
|-------|------------|---------------|-----------------|
| `codex-chatgpt` | Bearer Token + Account ID | -- | WebSocket connector |
| `codex-ollama` | None (local) | `gpt-oss:20b` | Model pull progress reporting, version compatibility check (>=0.13.4) |
| `codex-lmstudio` | None (local) | `openai/gpt-oss-20b` | Background model loading |
| `codex-backend-client` | Bearer Token | -- | Rate limit queries, task management |

**Ollama compatibility check**: The `ensure_responses_supported()` method verifies whether the Ollama version supports the Responses API (requires >= 0.13.4), providing clear upgrade guidance for older versions.

### 6.7 Authentication and Key Management

The authentication system is coordinated by three crates:

```text
┌─ codex-login ──────────────────────────────────┐
│ ┌──────────────────┐ ┌──────────────────────┐  │
│ │ Device code flow │ │ Local HTTP server    │  │
│ │device_code_auth.rs│ │ Handle OAuth callback│  │
│ └────────┬─────────┘ └──────────┬───────────┘  │
│          │   ┌──────────────┐   │              │
│          │   │ PKCE support │   │              │
│          │   └──────────────┘   │              │
└──────────│──────────────────────│───────────────┘
           │                      │
           └──────────┬───────────┘
                      ▼
┌─ codex-secrets ────────────────────────────────┐
│  ┌────────────────┐                            │
│  │ SecretsManager │                            │
│  └───────┬────────┘                            │
│          │                                     │
│    ┌─────▼──────────┐                          │
│    │  SecretScope?   │                         │
│    └──┬──────────┬──┘                          │
│       ▼          ▼                             │
│  ┌────────┐ ┌────────────────────────────┐     │
│  │Global: │ │Environment:                │     │
│  │Global  │ │Based on git repo or CWD    │     │
│  │keys    │ │hash                        │     │
│  └────────┘ └────────────────────────────┘     │
└──────────────────┬─────────────────────────────┘
                   │
                   ▼
┌─ codex-keyring-store ──────────────────────────┐
│  ┌──────────────────────────────┐              │
│  │ trait KeyringStore           │              │
│  │ load / save / delete         │              │
│  └──────────────┬───────────────┘              │
│                 ▼                              │
│  ┌──────────────────────────────┐              │
│  │ DefaultKeyringStore          │              │
│  │ Wraps keyring crate          │              │
│  └──────────────┬───────────────┘              │
└─────────────────│──────────────────────────────┘
                  │
                  ▼
┌──────────────────────────────────────────────────┐
│ OS Keychain                                      │
│ macOS Keychain / Linux Secret Service /           │
│ Windows Credential Manager                        │
└──────────────────────────────────────────────────┘
```

#### Environment Isolation

Keys support per-environment isolation. The `SecretScope::Environment` ID calculation logic:
1. Preferentially uses the git repository root directory name
2. Falls back to the SHA256 hash (first 12 characters) of the CWD path

This ensures that sensitive information like API keys is isolated across different projects.

### 6.8 Patch System Deep Dive (codex-apply-patch)

`codex-apply-patch` implements a **custom patch format** for parsing and application, serving as the core mechanism for file editing.

#### Patch Format

```
*** Begin Patch
*** Add File: new_file.txt
+ line 1
+ line 2

*** Delete File: old_file.txt
- old content

*** Update File: example.txt
@@
- old line
+ new line
@@
- another old
+ another new
*** End Patch
```

#### Processing Flow

```text
┌─────────────────────┐
│LLM output patch text│
└──────────┬──────────┘
           ▼
┌─────────────────────┐
│ parser.rs            │
│ Parse patch format   │
└──────────┬──────────┘
           ▼
┌──────────────────────────┐
│HashMap<PathBuf,FileChange>│
└──────────┬───────────────┘
           ▼
     ┌───────────┐
     │ Op type?  │
     └─┬───┬───┬─┘
       │   │   │
  Add  │   │   │ Update+move_path
       │   │   └────────────────────────────────────────┐
       ▼   │ Delete                                     ▼
┌──────────┐│           ┌──────────────────┐    ┌──────────────┐
│ Create   ││           │ Update           │    │Rename/move   │
│ file     ││           │                  │    │  file        │
│Auto-     │▼           │ apply_hunks()    │    └──────────────┘
│create   │┌──────────┐│ Apply diff chunks │
│parent   ││ Delete   ││                  │
│dirs     ││ file     │└────────┬─────────┘
└──────────┘└──────────┘         │
                                 ▼
                        ┌────────────────────┐
                        │Context line match  │
                        │Locate edit position│
                        └────────┬───────────┘
                                 ▼
                        ┌────────────────────┐
                        │ Remove old lines   │
                        └────────┬───────────┘
                                 ▼
                        ┌────────────────────┐
                        │ Insert new lines   │
                        └────────┬───────────┘
                                 ▼
                        ┌────────────────────┐
                        │ Validate result    │
                        └────────────────────┘
```

#### Invocation Detection

`maybe_parse_apply_patch_verified()` in `invocation.rs` is responsible for detecting `apply_patch` calls from the LLM's tool invocations, with support for heredoc format parsing.

### 6.9 File Search System (codex-file-search)

`codex-file-search` implements high-performance fuzzy file search, similar to an IDE's "Go to File" feature.

#### Core Technology Stack

- **nucleo**: Fuzzy matching engine (from the Helix editor)
- **ignore**: File traversal (automatically respects `.gitignore`)
- **crossbeam-channel**: Efficient inter-thread communication

#### Multi-threaded Architecture

```text
┌─ Walker Thread ──────────────────┐   ┌─ Matcher Thread ─────────────────┐
│                                │   │                                   │
│ ┌──────────────┐ ┌───────────┐ │   │ ┌────────┐ ┌────────┐            │
│ │ WalkBuilder  │ │Inject     │ │   │ │Work    │ │Query   │            │
│ │Parallel file │▶│paths into │─│──▶│ │signal  │ │update  │            │
│ │traversal     │ │Nucleo     │ │   │ └───┬────┘ └───┬────┘            │
│ └──────┬───────┘ │indexer    │ │   │     └─────┬────┘                 │
│        │         └───────────┘ │   │           ▼                      │
│        │                       │   │   ┌───────────────┐              │
│        │                       │   │   │Nucleo fuzzy   │              │
│        │                       │   │   │matching       │              │
│        │                       │   │   └───────┬───────┘              │
│        │                       │   │           ▼                      │
│        │                       │   │   ┌───────────────┐              │
│        │                       │   │   │Generate match │──┐           │
│        │                       │   │   │snapshot       │  │           │
│        │                       │   │   └───────────────┘  │           │
└────────│───────────────────────┘   └──────────────────────│───────────┘
         │                                                  │
         │          ┌─ Reporter (async) ──────────────┐     │
         │          │                                   │    │
         │  Done    │  ┌──────────────┐  ┌────────────┐ │    │
         └─────────▶│  │on_complete() │  │on_update() │◀│────┘
                    │  │Search done   │  │Receive     │ │
                    │  └──────────────┘  │snapshots   │ │
                    │                    └────────────┘ │
                    └───────────────────────────────────┘
```

#### Configuration Options

```rust
pub struct FileSearchOptions {
    limit: NonZero<usize>,        // Result count limit
    exclude: Vec<String>,         // Exclusion patterns
    threads: NonZero<usize>,      // Traversal thread count
    compute_indices: bool,        // Whether to compute match char indices (for highlighting)
    respect_gitignore: bool,      // Whether to respect .gitignore
}
```

**Key Features**:
- **Incremental search**: No need to re-traverse the filesystem when query updates
- **Debounce mechanism**: 10ms delay to merge rapidly typed queries
- **Cancellation support**: Graceful cancellation of in-progress searches via `AtomicBool` flag
- **Sort strategy**: Match score descending -> path lexicographic ascending

---

## 7. Agent Loop

The agent loop is the core execution flow of Codex, using a **Submission Queue (SQ) / Event Queue (EQ)** pattern.

### 7.1 Communication Architecture

```text
Client(TUI/Exec)    Submission Queue    submission_loop       LLM API          Tool System      Event Queue
      │                   │                   │                  │                 │                   │
      │  Op::UserInput    │                   │                  │                 │                   │
      │──────────────────▶│                   │                  │                 │                   │
      │                   │   Receive sub     │                  │                 │                   │
      │                   │──────────────────▶│                  │                 │                   │
      │                   │                   │ new_turn_with_   │                 │                   │
      │                   │                   │  sub_id()        │                 │                   │
      │                   │                   │ Build TurnContext│                 │                   │
      │                   │                   │                  │                 │                   │
      │                   │                   │ Stream req (SSE) │                 │                   │
      │                   │                   │─────────────────▶│                 │                   │
      │                   │                   │                  │                 │                   │
      │                   │                   │ ┌─ Tool call loop ────────────────────────────────────┐ │
      │                   │                   │ │                │                 │                 │ │
      │                   │                   │◀┤─ FunctionCall ─│                 │                 │ │
      │                   │                   │ │                │                 │                 │ │
      │                   │                   │─┤─ EventMsg::ItemStarted ────────────────────────▶  │ │
      │                   │                   │ │                │                 │                 │ │
      │                   │                   │─┤─ dispatch_tool_call() ─────────▶│                 │ │
      │                   │                   │ │                │      Approval  │                 │ │
      │                   │                   │ │                │      check     │                 │ │
      │                   │                   │ │                │      Sandbox   │                 │ │
      │                   │                   │ │                │      execution │                 │ │
      │                   │                   │◀┤────────────── ResponseInputItem ─│                 │ │
      │                   │                   │ │                │                 │                 │ │
      │                   │                   │─┤─ EventMsg::ItemCompleted ──────────────────────▶  │ │
      │                   │                   │ │                │                 │                 │ │
      │                   │                   │─┤─ Continue req ▶│                 │                 │ │
      │                   │                   │ │ (with results) │                 │                 │ │
      │                   │                   │ └────────────────────────────────────────────────────┘ │
      │                   │                   │                  │                 │                   │
      │                   │                   │◀── Done(stop_reason)              │                   │
      │                   │                   │                  │                 │                   │
      │                   │                   │── EventMsg::TurnComplete ────────────────────────────▶│
      │                   │                   │                  │                 │                   │
      │◀──────────────────────────────────────────────────────── Event notification ─────────────────│
      │                   │                   │                  │                 │                   │
```

### 7.2 Operation Types (Op)

Clients send instructions to the agent via the `Op` enum:

```rust
pub enum Op {
    // User messages
    UserInput { items: Vec<UserInput>, final_output_json_schema: Option<Value> },
    UserTurn { cwd, approval_policy, sandbox_policy, model, items, ... },

    // Approval decisions
    ExecApproval { id: String, decision: ReviewDecision },
    PatchApproval { id: String, decision: ReviewDecision },

    // Session control
    Interrupt,                              // Interrupt current task
    Shutdown,                               // Graceful shutdown
    Undo,                                   // Undo last step
    Compact,                                // Compact history
    ThreadRollback { num_turns: usize },    // Roll back specified turns

    // Other
    RunUserShellCommand { command: String },
    ResolveElicitation { ... },
    OverrideTurnContext { ... },
    Review { review_request: ReviewRequest },
}
```

### 7.3 Event Types (EventMsg)

The agent pushes events to clients via the `EventMsg` enum:

```rust
pub enum EventMsg {
    SessionConfigured,
    TurnStarted,
    ItemStarted,
    ItemCompleted,
    TurnComplete(TurnCompleteData),
    TurnAborted(TurnAbortReason),

    // Content streaming
    AgentReasoningSection,
    ReasoningContentDelta,
    PlanDelta,
    RawResponseItem(ResponseItem),

    // Approval requests
    ExecApprovalRequest(ExecApprovalRequestEvent),
    ApplyPatchApprovalRequest(ApplyPatchApprovalRequestEvent),
    RequestUserInput(RequestUserInputEvent),

    // Diagnostics
    TokenCount(TokenUsageInfo),
    Warning(String),
    Error(String),
}
```

### 7.4 Task System

Each user input triggers a Task, with different task types having different execution flows:

```text
                    ┌──────────┐
                    │User input│
                    └────┬─────┘
                         ▼
                  ┌─────────────┐
                  │  Task type? │
                  └──┬──┬──┬──┬──┬──┐
                     │  │  │  │  │  │
     Regular         │  │  │  │  │  │ GhostSnapshot
     ┌───────────────┘  │  │  │  │  └──────────────────┐
     │       Compact    │  │  │  │ UserShellCommand     │
     │       ┌──────────┘  │  │  └──────────────┐      │
     │       │      Undo   │  │ Review          │      │
     │       │      ┌──────┘  └──────┐          │      │
     ▼       ▼      ▼               ▼          ▼      ▼
┌─────────┐┌──────────┐┌──────────┐┌─────────┐┌──────┐┌────────┐
│Standard ││Compact   ││Undo      ││Code     ││User  ││Diff    │
│agent    ││history   ││operation ││review   ││direct││snapshot│
│loop     ││Reorganize││Restore   ││Generate ││shell ││generate│
│LLM->tool││context   ││previous  ││sub-agent││exec  ││        │
│->iterate││          ││state     ││         ││      ││        │
└─────────┘└──────────┘└──────────┘└─────────┘└──────┘└────────┘
```

---

## 8. Tool System

### 8.1 Tool Architecture

```text
┌───────────────────┐
│ LLM Response      │
│ ResponseItem      │
└────────┬──────────┘
         ▼
┌───────────────────┐    Parse tool call    ┌──────────────────┐
│ ToolRouter        │──────────────────────▶│ build_tool_call() │
└───────────────────┘                       └────────┬─────────┘
                                                     ▼
                                            ┌──────────────────────────────┐
                                            │ ToolCall                     │
                                            │ {tool_name, call_id, payload}│
                                            └────────┬─────────────────────┘
                                                     ▼
                                            ┌──────────────────┐
                                            │dispatch_tool_call│
                                            └────────┬─────────┘
                                                     ▼
                                            ┌──────────────────┐
                                            │ToolRegistry      │
                                            └────────┬─────────┘
                                                     ▼
                                            ┌──────────────────────┐
                                            │ToolOrchestrator      │
                                            └────────┬─────────────┘
                                                     ▼
                                              ┌────────────┐
                                              │ Approval?  │
                                     ┌────────┴──┬─────────┴────────┐
                              Skip   │           │ NeedsApproval    │ Forbidden
                                     ▼           ▼                  ▼
                                     │   ┌────────────────┐   ┌──────────┐
                                     │   │Request user    │   │Reject    │
                                     │   │approval        │   │execution │
                                     │   └──┬──────────┬──┘   └──────────┘
                                     │      │ Approved │ Denied     ▲
                                     │      ▼          └────────────┘
                                     │      │
                              ┌──────▼──────▼──┐
                              │  Select sandbox│
                              └───────┬────────┘
                                      ▼
                              ┌───────────────┐
                              │  Execute tool │
                              └──┬─────────┬──┘
                        Success  │         │ Sandbox denied
                                 ▼         ▼
                                 │  ┌─────────────┐
                                 │  │No-sandbox   │
                                 │  │retry        │
                                 │  └──────┬──────┘
                                 │         │
                                 └────┬────┘
                                      ▼
                              ┌───────────────┐
                              │  ToolOutput   │
                              └───────┬───────┘
                                      ▼
                          ┌─────────────────────┐
                          │ ResponseInputItem   │
                          │ Return to LLM       │
                          └─────────────────────┘
```

### 8.2 Tool Payload Types

```rust
pub enum ToolPayload {
    Function { arguments: String },              // Standard JSON argument tool
    Custom { input: String },                    // Free-format tool
    LocalShell { params: ShellToolCallParams },  // Local shell call
    Mcp { server, tool, raw_arguments },         // MCP tool call
}
```

### 8.3 Built-in Tools

| Tool Name | Handler | Mutable | Description |
|-----------|---------|---------|-------------|
| `shell` | `shell.rs` | Yes | Execute shell commands |
| `apply_patch` | `apply_patch.rs` | Yes | Apply file patches |
| `read_file` | `read_file.rs` | No | Read file contents |
| `list_dir` | `list_dir.rs` | No | List directory contents |
| `grep_files` | `grep_files.rs` | No | Search file contents |
| `view_image` | `view_image.rs` | No | View images |
| `plan` | `plan.rs` | No | Generate plans |
| `mcp__*__*` | `mcp.rs` | Varies | MCP server tools |
| `dynamic` | `dynamic.rs` | Varies | Dynamically registered tools |

### 8.4 Tool Execution Flow (Shell Example)

```text
  LLM          ToolRouter       ToolOrchestrator   ApprovalStore   ExecPolicyMgr   SandboxManager    OS
   │               │                  │                │               │               │              │
   │ FunctionCall  │                  │                │               │               │              │
   │{name:"shell", │                  │                │               │               │              │
   │ args:{cmd:    │                  │                │               │               │              │
   │ "ls -la"}}    │                  │                │               │               │              │
   │──────────────▶│                  │                │               │               │              │
   │               │ build_tool_call()│                │               │               │              │
   │               │                  │                │               │               │              │
   │               │ dispatch_tool_   │                │               │               │              │
   │               │  call(ToolCall)  │                │               │               │              │
   │               │─────────────────▶│                │               │               │              │
   │               │                  │                │               │               │              │
   │               │                  │ create_exec_approval_req()     │               │              │
   │               │                  │───────────────────────────────▶│               │              │
   │               │                  │◀── ExecApprovalRequirement::Skip               │              │
   │               │                  │                │               │               │              │
   │               │                  │ check_cached() │               │               │              │
   │               │                  │───────────────▶│               │               │              │
   │               │                  │◀── Miss ───────│               │               │              │
   │               │                  │                │               │               │              │
   │               │                  │ transform(CommandSpec, SandboxPolicy)           │              │
   │               │                  │───────────────────────────────────────────────▶│              │
   │               │                  │◀── ExecEnv{command, sandbox_type} ─────────────│              │
   │               │                  │                │               │               │              │
   │               │                  │ spawn_child_async(program, args, env)                         │
   │               │                  │─────────────────────────────────────────────────────────────▶ │
   │               │                  │◀── stdout + stderr + exit_code ──────────────────────────────│
   │               │                  │                │               │               │              │
   │               │                  │ cache(Approved)│               │               │              │
   │               │                  │───────────────▶│               │               │              │
   │               │                  │                │               │               │              │
   │               │◀── ToolOutput::Function{body, success}           │               │              │
   │               │                  │                │               │               │              │
   │◀── FunctionCallOutput           │                │               │               │              │
   │               │                  │                │               │               │              │
```

---

## 9. Approval and Execution Policies

### 9.1 Approval Modes

```text
┌─ AskForApproval enum ────────────────────────────────────────┐
│                                                                │
│  ┌──────────────┐  ┌────────────────────┐  ┌────────────────┐  │
│  │ Never        │  │ OnlyDangerous      │  │ Always         │  │
│  │ Never ask    │  │ Only dangerous cmds│  │ Always ask     │  │
│  └──────┬───────┘  └────────┬───────────┘  └───────┬────────┘  │
│         │                   │                      │           │
└─────────│───────────────────│──────────────────────│───────────┘
          │                   │                      │
          │                   ▼                      │
          │          ┌────────────────┐               │
          │          │Exec policy     │               │
          │          │check           │               │
          │          └──┬─────┬────┬──┘               │
          │      Allow  │     │    │ Forbidden         │
          │             │     │    │                   │
          ▼             ▼     │    ▼                   ▼
  ┌──────────────────────┐   │  ┌──────────┐   ┌─────────────────┐
  │Auto-execute all cmds │   │  │Block exec│   │Always ask user  │
  └──────────────────────┘   │  └──────────┘   └─────────────────┘
                             │ Prompt
                             ▼
                     ┌────────────────┐
                     │Request user    │
                     │confirmation    │
                     └────────────────┘
```

### 9.2 Execution Policy Engine

`ExecPolicyManager` evaluates command safety based on rule files:

```
Rule file location: ~/.codex/rules/default.rules

Rule types:
├── Prefix match rules (e.g., "git *" -> Allow)
├── Pattern match rules (regex)
├── Known safe command whitelist
└── Dangerous command blacklist
```

### 9.3 Approval Cache

```rust
pub struct ApprovalStore {
    map: HashMap<String, ReviewDecision>,
}

// Approval decision
pub enum ReviewDecision {
    ApprovedForSession,   // Auto-approve for this session
    Denied,               // Denied
}
```

Approval decisions are cached by serialized key; commands with the same pattern only need approval once within a session.

### 9.4 Runtime Policy Amendments

Users can add new execution policy rules at runtime:

```rust
ExecPolicyAmendment {
    prefix: String,        // Command prefix
    decision: Decision,    // Allow / Prompt / Forbidden
}
```

Amendments simultaneously:
1. Update the in-memory policy
2. Persist to disk (`~/.codex/rules/`)

---

## 10. Sandbox and Security Architecture

### 10.1 Sandbox Policies

```rust
pub enum SandboxPolicy {
    DangerFullAccess,                              // Completely unrestricted
    ReadOnly,                                      // Filesystem read-only
    ExternalSandbox { network_access: NetworkAccess }, // External container sandbox
    WorkspaceWrite {                               // Workspace write (default)
        writable_roots: Vec<AbsolutePathBuf>,
        network_access: bool,
        exclude_tmpdir_env_var: bool,
        exclude_slash_tmp: bool,
    },
}
```

### 10.2 Multi-Platform Sandbox Implementation

```text
               ┌──────────────────────────┐
               │ SandboxManager           │
               │ transform()              │
               └────────────┬─────────────┘
                            ▼
                     ┌─────────────┐
                     │ Platform?   │
                     └──┬────┬───┬─┘
               macOS    │    │   │ Windows
                        │    │   │
     ┌──────────────────┘    │   └──────────────────────┐
     ▼                       │ Linux                    ▼
┌─ macOS Seatbelt ──────────────────────┐  ┌─ Windows Sandbox ──────────────────┐
│  ┌──────────────┐                     │  │  ┌───────────────────────────┐   │
│  │ Seatbelt     │                     │  │  │ Restricted token          │   │
│  │ sandbox      │                     │  │  │ CreateRestrictedToken     │   │
│  └──────┬───────┘                     │  │  └───────────────────────────┘   │
│         ▼                             │  │  ┌───────────────────────────┐   │
│  ┌──────────────────┐                 │  │  │ ACL mgmt / file access   │   │
│  │ Generate .sbpl   │                 │  │  │ control                  │   │
│  │ policy           │                 │  │  └───────────────────────────┘   │
│  └──┬──────┬─────┬──┘                 │  │  ┌───────────────────────────┐   │
│     │      │     │                    │  │  │ Firewall / network       │   │
│     ▼      ▼     ▼                    │  │  │ isolation                │   │
│ ┌──────┐┌──────┐┌──────┐              │  │  └───────────────────────────┘   │
│ │Base  ││File  ││Network│             │  └──────────────────────────────────┘
│ │policy││policy││policy│              │
│ │Default││R/W  ││Optional│            │
│ │deny  ││perms ││enable │             │
│ └──────┘└──────┘└──────┘              │
│         ▼                             │
│ ┌────────────────────────────────┐    │
│ │ /usr/bin/sandbox-exec          │    │
│ │ -p policy -D params -- cmd     │    │
│ └────────────────────────────────┘    │
└───────────────────────────────────────┘
                     │
                     ▼
┌─ Linux Multi-Layer Sandbox ──────────────────────────────────┐
│  ┌───────────────────────┐ ┌──────────────┐ ┌──────────────┐ │
│  │ bubblewrap            │ │ seccomp-bpf  │ │ Landlock LSM │ │
│  │ Filesystem isolation  │ │ Syscall      │ │ File access  │ │
│  │                       │ │ filtering    │ │ control      │ │
│  └──┬──────────┬─────────┘ └──┬────────┬──┘ └──────────────┘ │
│     ▼          ▼              ▼        ▼                     │
│ ┌────────┐ ┌──────────┐ ┌─────────┐┌────────────┐           │
│ │Mount   │ │Namespace │ │Network  ││ptrace      │           │
│ │policy  │ │unshare-  │ │block    ││block       │           │
│ │ro-bind │ │pid,      │ │connect/ ││            │           │
│ │-> bind │ │new-      │ │bind/    ││            │           │
│ │writable│ │session   │ │listen/  ││            │           │
│ │->ro-bind│ │          │ │...      ││            │           │
│ │ .git   │ │          │ │         ││            │           │
│ └────────┘ └──────────┘ └─────────┘└────────────┘           │
└──────────────────────────────────────────────────────────────┘
```

### 10.3 macOS Seatbelt Details

Seatbelt uses Apple's `sandbox-exec` mechanism:

**Base policy** (`seatbelt_base_policy.sbpl`):
- Default deny all operations (deny default)
- Allow: process execution, fork, signals
- Allow: user preference reads, sysctl read-only
- Allow: PTY support, Mach IPC (specific services)

**File permissions**:
- Writing allowed within writable roots (`writable_roots`)
- `.git`, `.codex` and other sensitive subpaths forced read-only
- Path canonicalization handling (`/var` -> `/private/var`)

**Network policy** (`seatbelt_network_policy.sbpl`):
- Only enabled when `network_access: true`
- Allows network outbound/inbound, DNS configuration

### 10.4 Linux Multi-Layer Sandbox Details

The Linux sandbox employs three layers of defense:

**Layer 1 - bubblewrap (filesystem isolation)**:
```
Mount order (critical! later mounts override earlier ones):
1. --ro-bind / /              # Entire FS read-only
2. --bind <root> <root>       # Restore write for writable roots
3. --ro-bind <sub> <sub>      # Re-read-only for subpaths
4. --dev-bind /dev/null ...   # Device nodes
5. --unshare-pid              # PID isolation
6. --die-with-parent          # Terminate when parent exits
```

**Layer 2 - seccomp (syscall filtering)**:
```
Blocked syscalls:
├── connect, accept, accept4
├── bind, listen
├── getpeername, getsockname
├── shutdown, sendto, sendmmsg
├── recvmmsg, getsockopt, setsockopt
├── ptrace, io_uring_*
└── socket (only AF_UNIX allowed)
```

**Layer 3 - Landlock (fallback file access control)**:
- Full filesystem read access
- Only `/dev/null` and `writable_roots` are writable
- Enables `PR_SET_NO_NEW_PRIVS`

### 10.5 Process Hardening

The `process-hardening` crate executes at process startup:

| Platform | Measures |
|----------|----------|
| **Linux** | `PR_SET_DUMPABLE=0`, `RLIMIT_CORE=0`, clear `LD_*` env vars |
| **macOS** | `PT_DENY_ATTACH`, `RLIMIT_CORE=0`, clear `DYLD_*` env vars |
| **Windows** | Via restricted tokens and UAC |

### 10.6 Network Proxy and SSRF Protection

`codex-network-proxy` provides an additional network security layer:

```rust
// Blocked private IP ranges
- 10.0.0.0/8
- 172.16.0.0/12
- 192.168.0.0/16
- 127.0.0.0/8 (loopback)
- ::1 (IPv6 loopback)
- fc00::/7 (IPv6 ULA)

// Whitelist
- OpenAI API endpoints
- Other approved external services
```

### 10.7 End-to-End Command Execution Flow

```text
Agent Engine      SandboxManager       spawn_child_async      bubblewrap(Linux)   seccomp(Linux)     Target cmd
   │                  │                     │                      │                  │               │
   │ transform(CommandSpec, SandboxPolicy)  │                      │                  │               │
   │─────────────────▶│                     │                      │                  │               │
   │                  │ Select platform     │                      │                  │               │
   │                  │ sandbox type        │                      │                  │               │
   │                  │ Build ExecEnv       │                      │                  │               │
   │◀── ExecEnv{command, env, sandbox_type} │                      │                  │               │
   │                  │                     │                      │                  │               │
   │ spawn_child_async(program, args, env)  │                      │                  │               │
   │───────────────────────────────────────▶│                      │                  │               │
   │                  │                     │                      │                  │               │
   │                  │      ┌──────────────────────────────┐      │                  │               │
   │                  │      │ Clear env vars               │      │                  │               │
   │                  │      │ Set CODEX_SANDBOX_*           │      │                  │               │
   │                  │      │ Detach from TTY               │      │                  │               │
   │                  │      └──────────────────────────────┘      │                  │               │
   │                  │                     │                      │                  │               │
   │                  │         ┌─ Linux ───│──────────────────────│──────────────────│───────────┐   │
   │                  │         │           │ exec codex-linux-    │                  │           │   │
   │                  │         │           │ sandbox --use-bwrap  │                  │           │   │
   │                  │         │           │─────────────────────▶│                  │           │   │
   │                  │         │           │                      │ Build mounts     │           │   │
   │                  │         │           │                      │ ro-bind / ->     │           │   │
   │                  │         │           │                      │ bind writable -> │           │   │
   │                  │         │           │                      │ ro-bind .git     │           │   │
   │                  │         │           │                      │                  │           │   │
   │                  │         │           │                      │ --apply-seccomp  │           │   │
   │                  │         │           │                      │─────────────────▶│           │   │
   │                  │         │           │                      │                  │           │   │
   │                  │         │           │                      │  set_no_new_privs()         │   │
   │                  │         │           │                      │  install_seccomp_filter()   │   │
   │                  │         │           │                      │                  │           │   │
   │                  │         │           │                      │           execvp(target cmd) │   │
   │                  │         │           │                      │                  │─────────▶│   │
   │                  │         ├─ macOS ───│──────────────────────│──────────────────│──────────│   │
   │                  │         │           │ exec sandbox-exec -p policy -- cmd ────────────────▶   │
   │                  │         └───────────│──────────────────────│──────────────────│──────────┘   │
   │                  │                     │                      │                  │               │
   │◀────────────────────── stdout + stderr + exit_code ─────────────────────────────────────────────│
   │                  │                     │                      │                  │               │
   │  ┌───────────────────────────┐         │                      │                  │               │
   │  │ Output truncation: max    │         │                      │                  │               │
   │  │ 1 MiB                     │         │                      │                  │               │
   │  │ Timeout: default 10 sec   │         │                      │                  │               │
   │  └───────────────────────────┘         │                      │                  │               │
```

---

## 11. MCP Integration

### 11.1 MCP Architecture

Codex operates simultaneously as both an **MCP client** and an **MCP server**:

```text
┌─ Codex as MCP Client ─────────────────────────────────────────────────────┐
│                                                                           │
│  ┌────────────┐     ┌─────────────────────┐     ┌──────────────────────┐  │
│  │ codex-core │────▶│McpConnectionManager │──┬─▶│RmcpClient -> External│  │
│  └────────────┘     └─────────────────────┘  │  │  MCP Server A       │  │
│                                              │  └──────────────────────┘  │
│                                              │  ┌──────────────────────┐  │
│                                              └─▶│RmcpClient -> External│  │
│                                                 │  MCP Server B       │  │
│                                                 └──────────────────────┘  │
└───────────────────────────────────────────────────────────────────────────┘

┌─ Codex as MCP Server ─────────────────────────────────────────────────────┐
│                                                                           │
│  ┌──────────────────┐  stdio   ┌──────────────────┐                      │
│  │ codex-mcp-server │─────────▶│ External MCP     │                      │
│  └──────────────────┘          │ client           │                      │
│  ┌──────────────────────┐ stdio ┌──────────────────┐                     │
│  │codex-exec-mcp-server │──────▶│ External MCP     │                     │
│  └──────────────────────┘       │ client           │                     │
└───────────────────────────────────────────────────────────────────────────┘

┌─ Tool Name Mapping ──────────────────┐
│  mcp__<server>__<tool>               │
└──────────────────────────────────────┘
```

### 11.2 MCP Server Configuration

```toml
# ~/.codex/config.toml
[mcpServers.my-server]
transport = "stdio"
command = "/path/to/mcp-server"
args = ["--flag"]
enabled = true
required = false
startup_timeout_sec = 10
tool_timeout_sec = 30
enabled_tools = ["tool_a", "tool_b"]
```

### 11.3 MCP Transport Types

```rust
pub enum McpServerTransportConfig {
    Stdio {
        command: String,
        args: Vec<String>,
        env: Option<HashMap<String, String>>,
        cwd: Option<PathBuf>,
    },
    StreamableHttp {
        url: String,
        bearer_token_env_var: Option<String>,
        http_headers: Option<HashMap<String, String>>,
    },
}
```

### 11.4 MCP Server Implementation

`codex-mcp-server` runs as a standalone binary, communicating via stdin/stdout:

```text
┌────────┐     ┌───────────────────┐     ┌────────────────────┐
│ stdin  │────▶│ JSON-RPC Reader   │────▶│ MessageProcessor   │
└────────┘     └───────────────────┘     └─────────┬──────────┘
                                                   │
                                            ┌──────▼──────┐
                                            │ Req type?   │
                                    ┌───────┴──┬──┬──┬─────┘
                                    │          │  │  │
                         tools/list │          │  │  │ resources/read
                                    ▼          │  │  ▼
                              ┌──────────┐     │  │  ┌──────────┐
                              │List tools│     │  │  │Read      │
                              └──────────┘     │  │  │resources │
                                  tools/call   │  │  └──────────┘
                                               ▼  ▼
                                         ┌──────────┐  ┌──────────┐
                                         │Call tool │  │List      │
                                         └──────────┘  │resources │
                                                   │   └──────────┘
                                            ┌──────▼──────────────┐
                                            │ JSON-RPC Writer     │
                                            └──────────┬──────────┘
                                                       ▼
                                                 ┌──────────┐
                                                 │  stdout   │
                                                 └──────────┘
```

---

## 12. TUI Interactive Interface

### 12.1 TUI Component Architecture

```text
┌─ Event Sources ──────────────────────────────────────────────────┐
│ ┌────────────┐ ┌────────────┐ ┌────────────┐ ┌────────────────┐  │
│ │ crossterm  │ │CodexThread │ │Frame rate  │ │ File watcher  │  │
│ │ keyboard/  │ │ agent      │ │limiter     │ │                │  │
│ │ mouse      │ │ events     │ │            │ │                │  │
│ └─────┬──────┘ └─────┬──────┘ └─────┬──────┘ └───────┬────────┘  │
└───────│──────────────│──────────────│─────────────────│───────────┘
        └──────────┬───┘              │                 │
                   └──────────┬───────┘                 │
                              └──────────┬──────────────┘
                                         ▼
                               ┌──────────────────┐
                               │   App (main app) │
                               └────────┬─────────┘
                                        ▼
                                ┌──────────────┐
                                │  AppState?   │
                        ┌───────┴──────────────┴───────┐
                        │ Onboarding                   │ Session
                        ▼                              ▼
              ┌──────────────────┐           ┌──────────────────────┐
              │OnboardingScreen  │           │   SessionScreen      │
              │Initial setup     │           │   Main interface     │
              └──────────────────┘           └──┬──────┬─────────┬──┘
                                                │      │         │
                    ┌───────────────────────────┘      │         └────────────────┐
                    ▼                                  ▼                          ▼
          ┌──────────────────┐              ┌──────────────────┐       ┌──────────────────┐
          │  ChatWidget      │              │  ComposerInput   │       │   BottomPane     │
          │  Message history │              │  Input editor    │       │   Approval/diff  │
          └──┬─────┬──────┬──┘              └──┬───────────┬───┘       └──┬────────────┬──┘
             │     │      │                    │           │              │            │
             ▼     ▼      ▼                    ▼           ▼              ▼            ▼
         ┌──────┐┌──────┐┌──────┐       ┌──────────┐┌─────────┐  ┌──────────┐ ┌──────────┐
         │Markd-││Exec  ││Diff  │       │SlashCmd  ││Mention  │  │Approval  │ │Long      │
         │own   ││Cell  ││Render│       │Slash cmds││@ refs   │  │modal     │ │content   │
         │render││Cmd   ││Diff  │       └──────────┘└─────────┘  └──────────┘ │paging    │
         │er    ││output││view  │                                              └──────────┘
         └──────┘└──────┘└──────┘
```

### 12.2 Technology Stack

- **ratatui 0.29** -- Terminal UI framework
- **crossterm 0.28** -- Cross-platform terminal control
- **textwrap** -- Text wrapping
- **tree-sitter** -- Code syntax highlighting

### 12.3 Interaction Flow

```text
  User             TUI (ratatui)       CodexThread         Codex Engine
   │                    │                  │                    │
   │ Type prompt+Enter  │                  │                    │
   │───────────────────▶│                  │                    │
   │                    │ submit(Op::      │                    │
   │                    │  UserInput)      │                    │
   │                    │─────────────────▶│                    │
   │                    │                  │ Forward to SQ      │
   │                    │                  │───────────────────▶│
   │                    │                  │                    │
   │                    │      ┌─ Streaming response loop ──────│──────┐
   │                    │      │           │                    │      │
   │                    │      │           │◀── AgentReasoning  │      │
   │                    │◀─────│── Update reasoning area        │      │
   │                    │      │           │                    │      │
   │                    │      │           │◀── RawResponseItem │      │
   │                    │◀─────│── Real-time Markdown render    │      │
   │                    │      │           │                    │      │
   │                    │      └───────────│────────────────────│──────┘
   │                    │                  │                    │
   │                    │      ┌─ When approval needed ────────│──────┐
   │                    │      │           │                    │      │
   │                    │      │           │◀── ExecApproval    │      │
   │                    │◀─────│── Show approval modal          │      │
   │ Approve/Deny       │      │           │                    │      │
   │───────────────────▶│      │           │                    │      │
   │                    │──────│── submit(Op::ExecApproval)     │      │
   │                    │      │           │──────────────────▶ │      │
   │                    │      └───────────│────────────────────│──────┘
   │                    │                  │                    │
   │                    │                  │◀── TurnComplete ───│
   │                    │◀── Show complete │                    │
   │                    │    status +      │                    │
   │                    │    token usage   │                    │
   │                    │                  │                    │
```

### 12.4 Collaboration Modes

The TUI supports multiple collaboration modes, combining different models and reasoning configurations:

```rust
pub struct CollaborationMode {
    pub mode: ModeKind,        // Default / ExtendedThinking / ...
    pub settings: Settings {
        pub model: String,
        pub reasoning_effort: Option<ReasoningEffort>,
        pub developer_instructions: Option<String>,
    },
}
```

---

## 13. Session Management and Persistence

### 13.1 Session Storage Structure

```
~/.codex/
├── .sessions/
│   └── YYYY/MM/DD/
│       └── <thread-id>/
│           ├── items.jsonl     # Message history (JSONL format)
│           └── meta.json       # Session metadata
├── history.jsonl               # Global command history
├── rules/
│   └── default.rules           # Execution policy rules
├── config.toml                 # User configuration
└── AGENTS.md                   # Global agent instructions
```

### 13.2 Session Lifecycle

```text
                          Create new session   Resume existing     Branch from existing
                [*] ─────────────▶ ┌─────┐    ┌─────────┐    ┌────────┐
                [*] ──────────────▶│ New │    │ Resumed │    │ Forked │
                [*] ──────────────▶└──┬──┘    └────┬────┘    └───┬────┘
                                     │  Init done  │ Rebuild     │ Copy history
                                     │             │ history     │ + new context
                                     └──────┬──────┘             │
                                            └──────────┬─────────┘
                                                       ▼
                                  User interaction ┌──────────────────┐ codex shutdown
                               ┌───────────────────▶│     Active       │──────────────▶ [*]
                               │                   └──┬────────────┬──┘
                               │                      │            │
                               │                      │ Context    │ User exit
                               │                      │ compact    │
                               │                      ▼            ▼
                               │                ┌──────────┐  ┌───────────┐
                               │                │ Compact  │  │ Suspended │
                               │                └────┬─────┘  └──┬─────┬──┘
                               │    Compact done │            │     │
                               └─────────────────┘            │     │
                               ┌──────────────────────────────┘     │
                               │ codex resume                       │ codex fork
                               ▼                                    ▼
                          ┌─────────┐                          ┌────────┐
                          │ Resumed │                          │ Forked │
                          └─────────┘                          └────────┘
```

### 13.3 Session Commands

```bash
codex                           # Create new interactive session
codex "prompt"                  # New session + initial prompt
codex resume [SESSION_ID]       # Resume specific session
codex resume --last             # Resume most recent session
codex fork [SESSION_ID]         # Branch specific session
codex fork --last               # Branch most recent session
codex review <SESSION_ID>       # Review mode
```

### 13.4 Sub-Agent System

Codex supports nested sub-agents for scenarios like code review:

```rust
// codex_delegate.rs
pub async fn run_codex_thread_interactive(
    config, auth_manager, models_manager,
    parent_session, parent_ctx, cancel_token,
) -> Result<Codex, CodexErr>

pub async fn run_codex_thread_one_shot(
    config, auth_manager, models_manager,
    input, parent_session, parent_ctx, cancel_token,
) -> Result<Codex, CodexErr>
```

Sub-agent features:
- Approval requests automatically routed to parent session
- Cascading cancellation via `CancellationToken`
- `MAX_THREAD_SPAWN_DEPTH` prevents infinite nesting

---

## 14. Configuration System

### 14.1 Configuration Hierarchy

```text
┌──────────────────────────┐
│ -c key=value             │──┐
│ CLI flag overrides       │  │
│ (highest priority)       │  │
└──────────────────────────┘  │
┌──────────────────────────┐  │     ┌──────────────┐
│ Project config.toml      │──┼────▶│ Merged config│
│ (project root)           │  │     └──────┬───────┘
└──────────────────────────┘  │            │
┌──────────────────────────┐  │            ▼
│ ~/.codex/config.toml     │──┤     ┌──────────────┐
│ (global user config)     │  │     │ Final Config │
└──────────────────────────┘  │     └──────────────┘
┌──────────────────────────┐  │
│ Built-in defaults        │──┘
│ (lowest priority)        │
└──────────────────────────┘
```

Priority: CLI flags > project config > global config > defaults

### 14.2 Configuration Example

```toml
# ~/.codex/config.toml

model = "o4-mini"
provider = "openai"
approvalMode = "suggest"            # suggest | auto-edit | full-auto
fullAutoErrorMode = "ask-user"      # ask-user | ignore-and-continue
notify = true
sandboxMode = "workspace-write"     # workspace-write | read-only | full-access

[providers.openai]
name = "OpenAI"
baseURL = "https://api.openai.com/v1"
envKey = "OPENAI_API_KEY"

[history]
maxSize = 1000
saveHistory = true

[mcpServers.my-tool]
command = "my-mcp-server"
args = ["--port", "8080"]
enabled = true
```

### 14.3 Constraint System

Configuration items support constraints (Constraint), where certain settings can be forcibly locked by the requirements layer:

```rust
pub struct Constrained<T> {
    value: T,
    allow_override: bool,  // false = locked, user cannot override
}
```

### 14.4 AGENTS.md Instruction System

Codex supports layered agent instruction files:

```
~/.codex/AGENTS.md          # Global instructions (all projects)
./AGENTS.md                 # Project-level instructions
./.codex/AGENTS.md          # Subdirectory instructions
```

Instructions are merged top-down and injected into the LLM's developer_instructions.

---

## 15. codex-cli (TypeScript Legacy Layer)

### 15.1 Role

`codex-cli` is the implementation of the npm package `@openai/codex`, essentially a **platform detection + native binary launcher**:

```javascript
// bin/codex.js core flow
1. Detect platform (darwin/linux/win32) + architecture (x64/arm64)
2. Resolve targetTriple (e.g., aarch64-apple-darwin)
3. Locate vendor/<triple>/codex/codex native binary
4. Augment PATH to include vendor/path tools
5. spawn() the native binary
6. Forward signals (SIGINT/SIGTERM/SIGHUP)
7. Mirror exit code
```

### 15.2 npm Package Structure

```
@openai/codex
├── bin/codex.js                                    # JS launcher
├── vendor/
│   ├── x86_64-apple-darwin/codex/codex            # macOS x64
│   ├── aarch64-apple-darwin/codex/codex           # macOS ARM
│   ├── x86_64-unknown-linux-musl/codex/codex      # Linux x64
│   ├── aarch64-unknown-linux-musl/codex/codex     # Linux ARM
│   └── x86_64-pc-windows-msvc/codex.exe           # Windows x64
└── package.json
```

---

## 16. Data Flow Overview

### 16.1 Complete Request Lifecycle

```text
┌─ User Layer ──────────────────────────────────────────────────────────────────┐
│  ┌──────────┐                                          ┌──────────────┐  │
│  │User input│                                          │UI display    │  │
│  └──┬─────┬─┘                                          └──────▲──▲───┘  │
└─────│─────│───────────────────────────────────────────────────│──│──────┘
      │     │                                                   │  │
┌─ Frontend Layer ──────────────────────────────────────────────────────────┐
│     │     │                                                   │  │      │
│     ▼     ▼                                                   │  │      │
│  ┌──────┐ ┌──────────┐ ┌──────────┐                           │  │      │
│  │ TUI  │ │ Exec CLI │ │App Server│                           │  │      │
│  └──┬───┘ └────┬─────┘ └────┬─────┘                           │  │      │
│     │          │             │    ▲                            │  │      │
└─────│──────────│─────────────│────│────────────────────────────│──│──────┘
      │          │             │    │                            │  │
┌─ Protocol Layer ─────────────────────────────────────────────────────────┐
│     └──────┬───┘             │    │                            │  │      │
│            ▼                 │    │                            │  │      │
│  ┌────────────────────────┐  │    │  ┌────────────────────────┐│  │      │
│  │ Submission Queue (SQ)  │  │    │  │ Event Queue (EQ)       ││  │      │
│  │ async_channel::bounded │  │    │  │ async_channel::unbounded│─┘  │      │
│  └──────────┬─────────────┘  │    │  └────────────▲───────────┘     │      │
└─────────────│────────────────│────│───────────────│─────────────────│──────┘
              │                │    │               │                 │
┌─ Core Layer ─────────────────────────────────────────────────────────────┐
│             ▼                │    │               │                 │      │
│  ┌─────────────────┐        │    │               │                 │      │
│  │ submission_loop │────────────────────────────▶│                 │      │
│  └──────┬──────────┘        │    │                                 │      │
│         ▼                   │    │                                 │      │
│  ┌─────────────┐            │    │                                 │      │
│  │ TurnContext  │            │    │                                 │      │
│  └──────┬──────┘            │    │                                 │      │
│         ▼                   │    │                                 │      │
│  ┌─────────────┐            │    │                                 │      │
│  │ spawn_task  │            │    │                                 │      │
│  └──────┬──────┘            │    │                                 │      │
└─────────│───────────────────│────│─────────────────────────────────│──────┘
          │                   │    │                                 │
┌─ LLM Layer ─────────────────────────────────────────────────────────────┐
│         ▼                   │    │                                 │     │
│  ┌─────────────┐     ┌──────┴────┘                                 │     │
│  │ ModelClient │◀────│ToolOutput                                   │     │
│  └──────┬──────┘     │                                             │     │
│         ▼            │                                             │     │
│  ┌──────────────┐    │                                             │     │
│  │SSE streaming │    │                                             │     │
│  │response      │    │                                             │     │
│  └──────┬───────┘    │                                             │     │
└─────────│────────────│─────────────────────────────────────────────│─────┘
          │FunctionCall│                                             │
┌─ Tool Layer ─────────────────────────────────────────────────────────────┐
│         ▼            │                                             │     │
│  ┌─────────────┐     │                                             │     │
│  │ ToolRouter  │     │                                             │     │
│  └──────┬──────┘     │                                             │     │
│         ▼            │                                             │     │
│  ┌──────────────┐    │                                             │     │
│  │ToolRegistry  │    │                                             │     │
│  └──────┬───────┘    │                                             │     │
│         ▼            │                                             │     │
│  ┌────────────────┐  │                                             │     │
│  │ToolOrchestrator│──┘                                             │     │
│  └──┬──────┬──────┘                                                │     │
└─────│──────│───────────────────────────────────────────────────────│─────┘
      │      │                                                       │
┌─ Execution Layer ────────────────────────────────────────────────────────┐
│     ▼      ▼                                                       │     │
│ ┌───────────┐ ┌──────────────┐ ┌──────────────┐                   │     │
│ │Approval   │ │ExecPolicy    │ │SandboxManager│                   │     │
│ │Store      │ │Manager       │ └──────┬───────┘                   │     │
│ └───────────┘ └──────────────┘        ▼                           │     │
│                                ┌────────────────┐                  │     │
│                                │spawn_child_async│─── Result ──────┘     │
│                                └────────────────┘                        │
└──────────────────────────────────────────────────────────────────────────┘

┌─ Persistence Layer ────────────────────────────────────────┐
│  ┌─────────────────┐ ┌────────────┐ ┌──────────────┐ │
│  │ RolloutRecorder │ │SQLite State│ │History JSONL │ │
│  └─────────────────┘ └────────────┘ └──────────────┘ │
└──────────────────────────────────────────────────────┘
  (submission_loop writes to persistence layer)
```

### 16.2 Error Handling

```rust
pub enum CodexErr {
    TurnAborted,                                    // Turn aborted
    Stream(String, Option<Duration>),               // Stream disconnected, retryable
    ContextWindowExceeded,                          // Context window overflow
    Timeout,                                        // Timeout
    Interrupted,                                    // Interrupted
    QuotaExceeded,                                  // Quota exceeded
    UsageLimitReached,                              // Usage limit reached
    Sandbox(SandboxErr),                            // Sandbox error
    InternalAgentDied,                              // Agent loop crashed
}

pub enum SandboxErr {
    Denied,                                         // Sandbox denied
    Timeout,                                        // Command timeout
    LandlockRestrict,                               // Landlock restriction failed
    SeccompInstall,                                 // Seccomp installation failed
}
```

---

## 17. Key Design Patterns

### 17.1 Actor Model (Core Architecture Pattern)

The overall architecture of Codex is essentially an **Actor system**: each core component is an independent Actor with its own state and event loop, communicating through asynchronous message channels with no shared mutable state between them.

#### Actor Topology

```text
┌─ Actor: TUI / Exec CLI ──────┐      ┌─ Actor: Codex Engine ───────────┐      ┌─ Actor: Sub-Agent ──────────┐
│                               │      │                                 │      │                             │
│  ┌─────────────────────────┐  │      │  ┌───────────────────────────┐  │      │  ┌───────────────────────┐  │
│  │ Own state (UI render    │  │      │  │ Own state                │  │      │  │ Own state (independent│  │
│  │ tree)                   │  │      │  │ (Session, History)       │  │      │  │ Session)              │  │
│  └─────────────────────────┘  │      │  └───────────────────────────┘  │      │  └───────────────────────┘  │
│  ┌─────────────────────────┐  │      │  ┌───────────────────────────┐  │      │  ┌───────────────────────┐  │
│  │ Event loop              │  │      │  │ submission_loop()         │  │      │  │Independent            │  │
│  │(crossterm + Agent evts) │  │      │  │ Main event loop           │  │      │  │submission_loop()      │  │
│  └──────────┬──────────────┘  │      │  └──┬──────────────────┬─────┘  │      │  └───────────┬───────────┘  │
│             │          ▲      │      │     │          ▲       │        │      │              │             │
└─────────────│──────────│──────┘      └─────│──────────│───────│────────┘      └──────────────│─────────────┘
              │          │                   │          │       │                              │
              │ Op (SQ)  │ EventMsg (EQ)     │          │       │  Op (SQ)                     │
              └──────────│──────────────────▶│          │       └──────────────────────────────▶│
                         │                   │          │                                      │
                         └───────────────────┘          └──────────── EventMsg (EQ) ───────────┘
```

#### Codex as an Actor Implementation

```rust
// codex.rs -- The Codex struct is an Actor's external handle
pub struct Codex {
    pub(crate) tx_sub: Sender<Submission>,           // Mailbox entry (send commands)
    pub(crate) rx_event: Receiver<Event>,             // Event output
    pub(crate) agent_status: watch::Receiver<AgentStatus>,
    pub(crate) session: Arc<Session>,
}

// Actor mailbox message
pub struct Submission {
    pub id: String,
    pub op: Op,       // Command (the Actor's "message")
}
```

#### submission_loop -- The Actor's Main Event Loop

`submission_loop()` is the core of the Codex Actor -- an infinite loop that continuously receives and processes messages from the mailbox:

```rust
// codex.rs (simplified)
async fn submission_loop(
    rx_sub: Receiver<Submission>,   // Mailbox
    tx_event: Sender<Event>,        // Event output
    session: Arc<Session>,
) {
    loop {
        match rx_sub.recv().await {
            Ok(sub) => match sub.op {
                Op::Interrupt      => handlers::interrupt(&sess).await,
                Op::UserInput {..} => handlers::user_input_or_turn(...).await,
                Op::Undo           => handlers::undo(&sess, sub.id).await,
                Op::Compact        => handlers::compact(&sess, ...).await,
                Op::Shutdown       => break,  // Terminate Actor
                // ... ~20 message types
            },
            Err(_) => break,  // Channel closed -> Actor terminates naturally
        }
    }
}
```

**Actor Model Characteristic Mapping**:

| Actor Model Concept | Codex Implementation |
|---------------------|---------------------|
| **Actor** | `Codex` struct + `submission_loop` |
| **Mailbox** | `async_channel::bounded` (SQ) |
| **Message** | `Op` enum variants |
| **Behavior** | `match` dispatch in `submission_loop` |
| **State** | `Session` (history, config, services) |
| **Reply** | `async_channel::unbounded` (EQ) sends `EventMsg` |
| **Spawn** | `codex_delegate::run_codex_thread_*` creates child Actors |
| **Supervision** | `CancellationToken` cascading cancellation |

#### Parent-Child Actor Communication (codex_delegate.rs)

Sub-agents are also independent Actors, communicating with the parent Actor through forwarding bridges:

```text
  Parent Actor     Forwarding Bridge      Child Actor
     │                  │                  │
     │ Op (via tx_sub)  │                  │
     │─────────────────▶│                  │
     │                  │ forward_ops()    │
     │                  │ Forward to child │
     │                  │ mailbox          │
     │                  │─────────────────▶│
     │                  │                  │
     │                  │◀── EventMsg ─────│
     │                  │   (via rx_event) │
     │◀── forward_      │                  │
     │    events()      │                  │
     │    Forward to    │                  │
     │    parent EQ     │                  │
     │                  │                  │
     │         ┌────────────────────┐      │
     │         │ Uses child_token() │      │
     │         │ for cascading      │      │
     │         │ cancellation       │      │
     │         └────────────────────┘      │
     │                  │                  │
     │ cancel()         │                  │
     │─────────────────▶│                  │
     │                  │ Auto-cancel      │
     │                  │─────────────────▶│
     │                  │                  │
```

#### SQ/EQ Channel Design

```
Client ──[Op]──→ tx_sub (bounded, cap=8) ──→ submission_loop
                                                   │
Client ←──[Event]── rx_event (unbounded) ←─────────┘
```

- **SQ (Submission Queue)**: **Bounded channel**, provides backpressure, prevents client from sending too fast
- **EQ (Event Queue)**: **Unbounded channel**, ensures no events are lost, prevents Actor from blocking

### 17.2 Command Pattern (Op Enum)

All user operations are encoded as the `Op` enum -- a classic Command Pattern implemented in Rust:

```rust
// protocol.rs -- ~20 command variants
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
#[non_exhaustive]  // Allows future extension without breaking downstream
pub enum Op {
    // User messages
    UserInput { items, final_output_json_schema },
    UserTurn { cwd, approval_policy, sandbox_policy, items, ... },

    // Approval decisions
    ExecApproval { id, decision },
    PatchApproval { id, decision },

    // Session control
    Interrupt,
    Shutdown,
    Undo,
    Compact,
    ThreadRollback { num_turns },

    // ...
}
```

**Key Characteristics**:
- **Serializable**: Supports cross-process transfer via `serde` (for MCP Server, App Server)
- **`#[non_exhaustive]`**: Allows adding new commands without breaking API compatibility
- **Type-safe dispatch**: `match` exhaustiveness ensures all commands have handling logic

### 17.3 Strategy Pattern

Multiple dimensions of the system use the Strategy pattern for configurable behavior:

```text
┌─ Three Strategy Dimensions ───────────────────────────────────────────────┐
│                                                                             │
│  ┌─────────────────────┐  ┌─────────────────────┐  ┌─────────────────────┐  │
│  │  SandboxPolicy      │  │  AskForApproval     │  │  ToolRuntime        │  │
│  │  Sandbox strategy   │  │  Approval strategy  │  │  Tool runtime       │  │
│  │                     │  │                     │  │  strategy            │  │
│  └──┬──┬──┬──┬─────────┘  └──┬──┬──┬────────────┘  └──┬──┬──┬───────────┘  │
│     │  │  │  │               │  │  │                   │  │  │              │
└─────│──│──│──│───────────────│──│──│───────────────────│──│──│──────────────┘
      │  │  │  │               │  │  │                   │  │  │
      ▼  │  │  ▼               ▼  │  ▼                   ▼  │  ▼
┌──────┐ │  │ ┌──────┐  ┌──────┐ │ ┌───────┐   ┌──────────┐│ ┌──────────┐
│No    │ │  │ │Work- │  │Auto  │ │ │Ask on │   │Shell exec││ │Unified   │
│limit │ │  │ │space │  │pass  │ │ │failure│   │          ││ │exec      │
└──────┘ │  │ │sandbox│ └──────┘ │ └───────┘   └──────────┘│ └──────────┘
         ▼  ▼         │         ▼                         ▼
   ┌──────┐┌──────┐   │  ┌──────────┐             ┌──────────┐
   │Read- ││Cont- │   │  │Trust     │             │Patch     │
   │only  ││ainer │   │  │check     │             │apply     │
   │sandbox││sandbox│  │  └──────────┘             └──────────┘
   └──────┘└──────┘   │
```

**ToolRuntime trait composition** -- Strategy pattern combined with the trait system:

```rust
// Tool runtime = Approvable (approval strategy) + Sandboxable (sandbox strategy) + Run (execution strategy)
pub(crate) trait ToolRuntime<Req, Out>: Approvable<Req> + Sandboxable {
    async fn run(
        &mut self, req: &Req,
        attempt: &SandboxAttempt<'_>,
        ctx: &ToolCtx,
    ) -> Result<Out, ToolError>;
}
```

### 17.4 Middleware / Pipeline Pattern (Tool Orchestration Pipeline)

`ToolOrchestrator` implements a middleware-like execution pipeline, where each tool call passes through multiple stages sequentially:

```text
┌──────────────┐
│ Tool call    │
│ request      │
└──────┬───────┘
       │
       ▼
┌─ Pipeline Stages ─────────────────────────────────────────────────────────┐
│                                                                            │
│  ┌───────────────────────────────────────┐                                 │
│  │ 1. Approval middleware                │                                 │
│  │    exec_approval_requirement()        │                                 │
│  └──┬──────────────┬──────────────────┬──┘                                 │
│     │ Skip         │ NeedsApproval   │ Forbidden                           │
│     │              ▼                 └──────────────────────▶ ┌──────┐     │
│     │  ┌───────────────────────────────┐                     │Reject│     │
│     │  │ 2. Approval cache check       │                     └──▲───┘     │
│     │  │    ApprovalStore.check()      │                        │          │
│     │  └──┬───────────────────────┬───┘                        │          │
│     │     │ Cache hit             │ Cache miss                  │          │
│     │     │                      ▼                             │          │
│     │     │              ┌────────────────┐                    │          │
│     │     │              │Request user    │                    │          │
│     │     │              │approval        │                    │          │
│     │     │              └──┬──────────┬──┘                    │          │
│     │     │       Approved  │          │ Denied                │          │
│     │     │                 │          └────────────────────────┘          │
│     ▼     ▼                 ▼                                             │
│  ┌───────────────────────────────────────┐                                 │
│  │ 3. Sandbox selection                  │                                 │
│  │    SandboxManager.select_initial()    │                                 │
│  └──────────────────┬────────────────────┘                                 │
│                     ▼                                                      │
│  ┌───────────────────────────────────────┐                                 │
│  │ 4. First execution                    │                                 │
│  │    tool.run(attempt=sandbox)          │                                 │
│  └──┬──────────────────────────────┬─────┘                                 │
│     │ Success                     │ SandboxDenied                         │
│     │                              ▼                                       │
│     │   ┌────────────────────────────────────────┐                         │
│     │   │ 5. Sandbox downgrade retry              │                         │
│     │   │    tool.run(attempt=no_sandbox)         │                         │
│     │   └───────────────────┬────────────────────┘                         │
│     │                       │                                              │
│     └──────────┬────────────┘                                              │
│                ▼                                                           │
│        ┌──────────────┐                                                    │
│        │  ToolOutput  │                                                    │
│        └──────────────┘                                                    │
└────────────────────────────────────────────────────────────────────────────┘
```

### 17.5 State Machine Pattern

#### Agent State Machine

```text
              spawn_agent()
  [*] ──────────────────────▶ ┌─────────────┐
                              │ PendingInit  │
                              └──────┬──────┘
                       TurnStarted   │
                                     ▼
                            ┌─────────────────┐
               ┌───────────▶│    Running       │◀──────────┐
               │            └──┬──────┬─────┬──┘           │
               │               │      │     │  FunctionCall│
               └───────────────┘      │     │  / ToolOutput│
                                      │     │
            ┌─────────────────────────┘     └─────────────────┐
            │ TurnComplete        TurnAborted/                │ ShutdownComplete
            ▼                     Error                       ▼
    ┌──────────────┐       ┌──────────────┐           ┌──────────────┐
    │  Completed   │       │   Errored    │           │   Shutdown   │
    └──────┬───────┘       └──────┬───────┘           └──────┬───────┘
           │                      │                          │
           └──────────────────────┴──────────────────────────┘
                                  │
                                  ▼
                                [*]
```

State transitions are event-driven, mapped through the `agent_status_from_event()` function:

```rust
pub(crate) fn agent_status_from_event(msg: &EventMsg) -> Option<AgentStatus> {
    match msg {
        EventMsg::TurnStarted(_)  => Some(AgentStatus::Running),
        EventMsg::TurnComplete(ev) => Some(AgentStatus::Completed(...)),
        EventMsg::TurnAborted(ev)  => Some(AgentStatus::Errored(...)),
        EventMsg::ShutdownComplete => Some(AgentStatus::Shutdown),
        _ => None,  // Non-state-transition events
    }
}
```

### 17.6 Builder Pattern

Multiple complex objects use the Builder pattern for construction:

```rust
// ConfigBuilder -- Layered configuration building
let config = ConfigBuilder::new()
    .codex_home(home_path)
    .cli_overrides(vec![("model".into(), "o4-mini".into())])
    .harness_overrides(overrides)
    .build()?;

// ToolRegistryBuilder -- Tool registry building
let mut builder = ToolRegistryBuilder::new();
builder.push_spec(shell_spec);
builder.register_handler("shell".into(), shell_handler);
let (specs, registry) = builder.build();
```

### 17.7 Interior Mutability Pattern

Codex extensively uses Rust's interior mutability pattern, achieving shared mutable state while guaranteeing thread safety:

```text
┌─ Selected by Use Case ────────────────────────────────────────────────────────┐
│                                                                               │
│  ┌──────────────────┐         ┌──────────────────────────────────────────┐    │
│  │ Read-heavy,      │────────▶│ Arc<RwLock<T>>  (mcp_connection_manager) │    │
│  │ write-light      │         └──────────────────────────────────────────┘    │
│  └──────────────────┘                                                        │
│  ┌──────────────────┐         ┌──────────────────────────────────────────┐    │
│  │ Frequent         │────────▶│ Arc<Mutex<T>>   (active_turn, state)     │    │
│  │ modification     │         └──────────────────────────────────────────┘    │
│  └──────────────────┘                                                        │
│  ┌──────────────────┐         ┌──────────────────────────────────────────┐    │
│  │ Perf hot path    │────────▶│ ArcSwap<T>      (exec_policy)            │    │
│  │ (lock-free)      │         └──────────────────────────────────────────┘    │
│  └──────────────────┘                                                        │
│  ┌──────────────────┐         ┌──────────────────────────────────────────┐    │
│  │ Simple counter   │────────▶│ AtomicU64       (next_id)                │    │
│  └──────────────────┘         └──────────────────────────────────────────┘    │
│  ┌──────────────────┐         ┌──────────────────────────────────────────┐    │
│  │ State broadcast  │────────▶│ watch::Sender/Receiver (agent_status)    │    │
│  └──────────────────┘         └──────────────────────────────────────────┘    │
│                                                                               │
└───────────────────────────────────────────────────────────────────────────────┘
```

**Actual choices in SessionServices**:

| Field | Sync Primitive | Rationale |
|-------|---------------|-----------|
| `mcp_connection_manager` | `Arc<RwLock<>>` | Connection pool is read-heavy, write-light |
| `tool_approvals` | `Mutex<ApprovalStore>` | Brief lock hold, frequent writes |
| `exec_policy` | `ArcSwap<Policy>` | Extremely frequent reads, rare writes |
| `rollout` | `Mutex<Option<>>` | Exclusive access to optional resource |
| `agent_status` | `watch::channel` | Single-writer, multi-reader state broadcast |

### 17.8 CancellationToken Cascade

```text
┌──────────────────────────────────┐
│ Root CancellationToken           │
│ (Session level)                  │
└──────┬────────────────────┬──────┘
       │                    │
       ▼                    ▼
┌──────────────────┐  ┌──────────────────┐
│ Task Token       │  │ Sub-Agent Token  │
│ (current turn)   │  └────────┬─────────┘
└────────┬─────────┘           │
         │                     ▼
         ▼              ┌──────────────────┐
┌──────────────────┐    │ Nested Agent     │
│ Tool Execution   │    │ Token            │
│ Token            │    └──────────────────┘
└──────────────────┘

cancel() ──▶ All child tokens auto-cancel
```

```rust
// Create child tokens -- parent cancellation cascades automatically
let cancel_token = CancellationToken::new();
let child_token = cancel_token.child_token();      // Sub-agent
let task_token = cancel_token.child_token();        // Task
let tool_token = task_token.child_token();          // Tool execution

cancel_token.cancel();  // All cascade-cancel
```

### 17.9 Dependency Injection

`SessionServices` serves as the dependency container, centrally managing all service dependencies:

```rust
pub(crate) struct SessionServices {
    pub(crate) mcp_connection_manager: Arc<RwLock<McpConnectionManager>>,
    pub(crate) exec_policy: ExecPolicyManager,
    pub(crate) auth_manager: Arc<AuthManager>,
    pub(crate) model_client: ModelClient,
    pub(crate) models_manager: Arc<ModelsManager>,
    pub(crate) tool_approvals: Mutex<ApprovalStore>,
    pub(crate) skills_manager: Arc<SkillsManager>,
    pub(crate) agent_control: AgentControl,
    pub(crate) hooks: Hooks,
    pub(crate) rollout: Mutex<Option<RolloutRecorder>>,
    pub(crate) file_watcher: Arc<FileWatcher>,
    // ...
}
```

All dependencies are injected once during Session creation, then shared via `Arc` references to subsystems. This enables:
- Clear dependency relationships at a glance
- Easy mock replacement during testing
- Avoidance of global singletons

### 17.10 ArcSwap Lock-Free Updates

The execution policy uses `ArcSwap` for lock-free runtime hot updates -- zero overhead on the read path, atomic replacement on the write path:

```rust
pub struct ExecPolicyManager {
    policy: ArcSwap<Policy>,  // Lock-free reads, atomic write replacement
}

// Read (hot path, zero lock overhead)
let current = self.policy.load();

// Update (atomic replacement, does not block readers)
self.policy.store(Arc::new(new_policy));
```

### 17.11 Defense in Depth

The security system employs a multi-layer defense strategy, where breaching any single layer does not result in complete system compromise:

```
1. Execution policy --- Command-level filtering (whitelist/blacklist)
2. Approval system --- User confirmation for dangerous operations
3. Process hardening --- Disable ptrace/core dump
4. Filesystem sandbox --- Restrict read/write scope
5. Network isolation --- seccomp/Seatbelt block network calls
6. SSRF protection --- Network proxy blocks private IPs
7. Output limits --- Truncate large outputs (1 MiB)
8. Timeout protection --- Default 10-second execution limit
```

### 17.12 Error Handling Pattern

Codex uses `thiserror` to build layered error types, distinguishing between **retryable** and **non-retryable** errors:

```rust
#[derive(Error, Debug)]
pub enum CodexErr {
    #[error("stream disconnected: {0}")]
    Stream(String, Option<Duration>),    // Includes retry delay suggestion

    #[error("sandbox error: {0}")]
    Sandbox(#[from] SandboxErr),         // Auto-convert from sub-error

    #[error(transparent)]
    Io(#[from] io::Error),               // Transparent IO error propagation
    // ...
}

impl CodexErr {
    pub fn is_retryable(&self) -> bool {
        matches!(self, CodexErr::Stream(..))  // Only stream disconnect is retryable
    }
}
```

### 17.13 Design Pattern Overview

```text
┌─ Architectural Patterns ──────────────────────────────────────────────────┐
│  ┌─────────────────────┐  ┌─────────────────────┐  ┌───────────────────┐  │
│  │ Actor Model         │  │ Command Pattern     │  │ Dependency        │  │
│  │ Core communication  │  │ Op enum             │  │ Injection         │  │
│  │ architecture        │  │                     │  │ SessionServices   │  │
│  └──────────┬──────────┘  └──────────┬──────────┘  └───────────────────┘  │
│             │                        │                                    │
└─────────────│────────────────────────│────────────────────────────────────┘
              │                        │
              ▼                        ▼
┌─ Behavioral Patterns ─────────────────────────────────────────────────────┐
│  ┌─────────────────────────────┐  ┌──────────────────┐  ┌──────────────┐  │
│  │ Strategy Pattern            │  │Middleware Pipeline│  │ State Machine│  │
│  │ Sandbox / Approval / Runtime│  │ToolOrchestrator  │  │ AgentStatus  │  │
│  └──────────────┬──────────────┘  └──────────────────┘  └──────────────┘  │
└─────────────────│─────────────────────────────────────────────────────────┘
                  │
                  ▼
┌─ Security Patterns ───────────────┐   ┌─ Creational Patterns ─────────┐
│  ┌────────────────────────┐ │   │  ┌──────────────────────┐ │
│  │ Defense in Depth       │ │   │  │ Builder Pattern      │ │
│  │ 8-layer deep defense   │ │   │  │ Config / ToolRegistry│ │
│  └────────────────────────┘ │   │  └──────────────────────┘ │
└─────────────────────────────┘   └───────────────────────────┘

┌─ Concurrency Patterns ────────────────────────────────────────┐
│  ┌──────────────────────────────┐  ┌─────────────────┐  │
│  │ Interior Mutability          │  │CancellationToken│  │
│  │ Arc+Mutex / ArcSwap / watch  │  │Cascading cancel │  │
│  └──────────────────────────────┘  └─────────────────┘  │
└─────────────────────────────────────────────────────────┘

Relationships: Actor ──▶ Command ──▶ Pipeline ──▶ Strategy ──▶ Defense
       │
       └──▶ CancellationToken
```

---

## 18. Summary

OpenAI Codex is a **production-grade AI coding agent with excellent engineering quality**, whose architecture demonstrates several outstanding design principles:

### Architecture Highlights

1. **Extreme modularity**: 54 Rust crates, each with clear responsibilities and boundaries
2. **Security first**: Multi-platform native sandbox + tiered approval + process hardening + network isolation
3. **Async-first**: Fully asynchronous architecture based on Tokio, with streaming LLM response processing
4. **Protocol-driven**: SQ/EQ message pattern decouples frontend from core engine
5. **Extensibility**: MCP protocol support, dynamic tool registration, skills system
6. **Progressive trust**: Continuous spectrum from fully manual approval to fully automatic execution

### Technical Highlights

| Aspect | Implementation |
|--------|---------------|
| Core language | Rust 2024 edition, strict Clippy rules |
| Async model | Tokio + async-channel + CancellationToken |
| Terminal UI | Ratatui + crossterm, with Markdown rendering |
| Sandbox | Seatbelt (macOS) / Landlock+seccomp (Linux) / RestrictedToken (Windows) |
| Communication | SQ/EQ pattern, JSON-RPC (MCP), WebSocket (App Server) |
| Persistence | JSONL session logs + SQLite state storage |
| Build | Bazel + Cargo + pnpm three-system collaboration |
| Distribution | npm package embedding 6-platform native binaries |
| Observability | OpenTelemetry + Sentry + tracing |

This project is an excellent example for learning **how to build a production-grade AI agent system in Rust**.
