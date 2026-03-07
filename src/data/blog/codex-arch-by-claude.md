---
title: "OpenAI Codex CLI 架构分析"
pubDatetime: 2026-02-21T10:00:00Z
description: "基于源码的 OpenAI Codex CLI 全面架构分析，涵盖 Rust 与 TypeScript 双实现"
tags: ["codex", "architecture", "source-code-analysis"]
lang: zh
translationKey: "codex-arch"
---

# OpenAI Codex CLI 架构分析

> 本文档基于对 [OpenAI Codex](https://github.com/openai/codex) 源码的深入阅读，全面分析其架构设计、核心模块、执行流程及安全机制。

---

## 目录

1. [项目概览](#1-项目概览)
2. [顶层目录结构](#2-顶层目录结构)
3. [技术栈与构建系统](#3-技术栈与构建系统)
4. [整体架构图](#4-整体架构图)
5. [codex-rs Workspace 详解](#5-codex-rs-workspace-详解)
6. [核心引擎 codex-core](#6-核心引擎-codex-core)
7. [代理循环（Agent Loop）](#7-代理循环agent-loop)
8. [工具系统](#8-工具系统)
9. [审批与执行策略](#9-审批与执行策略)
10. [沙箱与安全体系](#10-沙箱与安全体系)
11. [MCP 集成](#11-mcp-集成)
12. [TUI 交互界面](#12-tui-交互界面)
13. [会话管理与持久化](#13-会话管理与持久化)
14. [配置系统](#14-配置系统)
15. [codex-cli（TypeScript 遗留层）](#15-codex-clitypescript-遗留层)
16. [数据流总览](#16-数据流总览)
17. [关键设计模式](#17-关键设计模式)
18. [总结](#18-总结)

---

## 1. 项目概览

Codex 是 OpenAI 开发的一款**本地运行的 AI 编码代理**（Coding Agent），用户可以通过命令行与 LLM 交互，让 AI 直接在本地执行 shell 命令、编辑文件、搜索代码等操作。

### 核心特性

- **多模型支持**：OpenAI、Azure、Ollama、LM Studio、DeepSeek、Groq 等
- **交互式 TUI**：基于 Ratatui 的全功能终端界面
- **多平台沙箱**：macOS (Seatbelt)、Linux (Landlock+seccomp)、Windows (受限令牌)
- **分级审批**：从全自动到逐条确认的灵活策略
- **MCP 协议**：完整的 Model Context Protocol 支持
- **会话持久化**：支持会话恢复、分支、审查

### 双实现架构

项目存在两套实现：

| | codex-cli (TypeScript) | codex-rs (Rust) |
|---|---|---|
| **状态** | 遗留/包装层 | 官方维护版本 |
| **角色** | npm 分发入口 | 核心功能实现 |
| **分发** | `@openai/codex` npm 包 | 原生编译二进制 |

实际上 `codex-cli` 只是一个薄 JavaScript 启动器，负责检测平台后启动 `codex-rs` 编译出的原生二进制。

---

## 2. 顶层目录结构

```
codex/
├── codex-cli/              # TypeScript 包装层（npm 分发入口）
├── codex-rs/               # Rust 核心实现（54 个 workspace 成员）
├── sdk/typescript/         # TypeScript SDK
├── shell-tool-mcp/         # Shell Tool MCP 实现
├── docs/                   # 项目文档
├── scripts/                # 构建与维护脚本
├── patches/                # 依赖补丁
├── third_party/            # 第三方代码
├── .github/                # CI/CD 工作流
│
├── Cargo.toml              # Rust workspace 根配置
├── MODULE.bazel            # Bazel 模块配置
├── package.json            # npm monorepo 根配置
├── pnpm-workspace.yaml     # pnpm 工作区
├── justfile                # Just 命令运行器
├── flake.nix               # Nix 开发环境
├── AGENTS.md               # 开发规范指南
└── README.md               # 项目说明
```

---

## 3. 技术栈与构建系统

### 3.1 语言与运行时

| 技术 | 版本 | 用途 |
|------|------|------|
| **Rust** | 1.93.0 (edition 2024) | 核心实现 |
| **TypeScript/Node.js** | Node >=22 | npm 包装层、SDK |
| **Bazel** | 见 .bazelversion | 主构建系统 |
| **pnpm** | >=10.28.0 | JS 包管理 |

### 3.2 关键 Rust 依赖

```text
┌──────────────────┐  ┌──────────────────┐  ┌──────────────────┐
│   异步运行时      │  │     序列化        │  │    终端UI         │
│  ┌──────────────┐│  │  ┌──────────────┐│  │  ┌──────────────┐│
│  │ tokio        ││  │  │serde/serde_  ││  │  │ ratatui      ││
│  │ async-trait  ││  │  │  json        ││  │  │ crossterm    ││
│  │ async-channel││  │  │ toml         ││  │  └──────────────┘│
│  └──────────────┘│  │  └──────────────┘│  └──────────────────┘
└──────────────────┘  └──────────────────┘
┌──────────────────┐  ┌──────────────────┐  ┌──────────────────┐
│     网络          │  │     沙箱          │  │      MCP         │
│  ┌──────────────┐│  │  ┌──────────────┐│  │  ┌──────────────┐│
│  │ reqwest      ││  │  │ landlock     ││  │  │ rmcp 0.12    ││
│  │ tokio-       ││  │  │ seccompiler  ││  │  └──────────────┘│
│  │  tungstenite ││  │  └──────────────┘│  └──────────────────┘
│  └──────────────┘│  └──────────────────┘
└──────────────────┘
┌──────────────────┐  ┌──────────────────┐
│    可观测性       │  │    代码分析       │
│  ┌──────────────┐│  │  ┌──────────────┐│
│  │ tracing      ││  │  │ tree-sitter  ││
│  │ opentelemetry││  │  │ regex        ││
│  │ sentry       ││  │  └──────────────┘│
│  └──────────────┘│  └──────────────────┘
└──────────────────┘
```

### 3.3 多构建系统协作

```text
┌───────────────────────┐   ┌───────────────────────┐   ┌───────────────────┐
│  Bazel (主构建系统)    │   │ Just (命令快捷方式)    │   │  Nix (开发环境)    │
└───────┬───────┬───────┘   └────────┬──────┬───────┘   └────────┬────┬─────┘
        │       │                    │      │                    │    │
        ▼       ▼                    ▼      ▼                    ▼    ▼
┌──────────────┐  ┌──────────────┐
│Cargo (Rust)  │  │pnpm (JS)     │
└──────┬───────┘  └──────┬───────┘
       │                 │
       ▼                 ▼
┌──────────────┐  ┌──────────────┐
│  原生二进制   │◀─┤   npm 包     │
└──────────────┘  │  (包含)      │
                  └──────────────┘
```

---

## 4. 整体架构图

```text
                          ┌────────┐
                          │  用户   │
                          └───┬────┘
                              │
              ┌───────────────▼───────────────┐
              │  codex-cli (npm 入口)          │
              │  bin/codex.js                  │
              │  平台检测 + 启动原生二进制       │
              └───────────────┬───────────────┘
                              │
┌─────────────────────────────▼─────────────────────────────────────┐
│ codex-rs (Rust 核心)                                              │
│                                                                   │
│  ┌────────────────────┐                                           │
│  │ codex-cli crate    │                                           │
│  │ 命令行解析          │                                           │
│  └──────┬─────┬───────┘                                           │
│         │     │                                                   │
│         ▼     ▼                                                   │
│  ┌──────────┐ ┌──────────┐                                        │
│  │codex-tui │ │codex-exec│   ┌──────────────┐ ┌──────────────┐   │
│  │交互式TUI │ │非交互执行 │   │codex-app-srv │ │codex-mcp-srv │   │
│  └────┬─────┘ └────┬─────┘   └──────┬───────┘ └──────┬───────┘   │
│       │            │                │                │            │
│       └──────┬─────┘                └───────┬────────┘            │
│              ▼                              ▼                     │
│  ┌─────────────────────────────────────────────────────────────┐  │
│  │ codex-core (核心引擎)                                       │  │
│  │  ┌─────────┐ ┌───────────┐ ┌───────────┐                   │  │
│  │  │ Session │ │Agent Loop │ │Tool System│                   │  │
│  │  │ 会话管理 │ │ 代理循环   │ │ 工具系统   │                   │  │
│  │  └────┬────┘ └─────┬─────┘ └──┬─────┬──┘                   │  │
│  │       │            │          │     │                       │  │
│  │  ┌────┘   ┌────────┘     ┌────┘     └────┐                 │  │
│  │  │        │              │               │                 │  │
│  │  │  ┌─────▼─────┐ ┌─────▼─────┐ ┌───────▼───────┐         │  │
│  │  │  │  Sandbox  │ │MCP Manager│ │    Config     │         │  │
│  │  │  │  沙箱管理  │ │MCP连接管理 │ │   配置加载    │         │  │
│  │  │  └─────┬──┬──┘ └─────┬─────┘ └───────────────┘         │  │
│  └──│────────│──│──────────│──────────────────────────────────┘  │
│     │        │  │          │                                     │
│  ┌──▼──────────┐│  ┌───────┴──────┐ ┌────────────┐              │
│  │codex-state  ││  │codex-protocol│ │codex-exec- │              │
│  │状态持久化    ││  │ 消息协议定义  │ │  server    │              │
│  └─────────────┘│  └──────────────┘ └────────────┘              │
└─────────────────│───────────────────────────────────────────────┘
                  │          │
        ┌─────────┘          │
        │                    │
┌───────▼────────────────────▼──────────────────────────────┐
│ 外部系统                                                   │
│  ┌──────────────┐ ┌──────────┐ ┌──────────┐ ┌──────────┐ │
│  │   LLM API    │ │外部 MCP  │ │本地文件   │ │系统 Shell│ │
│  │OpenAI/Azure/ │ │  服务器   │ │  系统     │ │          │ │
│  │Ollama/...    │ │          │ │          │ │          │ │
│  └──────────────┘ └──────────┘ └──────────┘ └──────────┘ │
└──────────────────────────────────────────────────────────┘
```

---

## 5. codex-rs Workspace 详解

codex-rs 包含 **54 个 Rust crate**，按功能分为以下几类：

### 5.1 Crate 依赖关系

```text
┌─ 入口层 ─────────────────────────────────────────────────────────────────┐
│ ┌─────────────┐ ┌─────────────┐ ┌─────────────┐ ┌───────────────┐       │
│ │ codex-cli   │ │ codex-tui   │ │ codex-exec  │ │codex-mcp-srv  │       │
│ │(二进制入口) │ │(交互式 TUI) │ │(非交互执行) │ │(MCP 服务器)   │       │
│ └──┬──┬──┬────┘ └──────┬──────┘ └──────┬──────┘ └───────┬───────┘       │
│    │  │  │             │               │                │               │
│    │  │  └─────────────┼───────────────┼────────────────┘               │
│    │  └──▶ codex-tui   │               │   ┌──────────────────┐         │
│    └──▶ codex-exec     │               │   │codex-app-server  │         │
│                        │               │   │(应用服务器)       │         │
│                        │               │   └────────┬─────────┘         │
└────────────────────────│───────────────│────────────│────────────────────┘
                         │               │            │
                         └───────┬───────┘            │
                                 ▼                    │
┌─ 核心层 ───────────────────────────────────────────────────────────────┐
│  ┌──────────────────────────┐  ┌──────────────────────────┐           │
│  │ codex-core (代理引擎)    │  │ codex-protocol (消息协议) │◀──┐      │
│  └──┬──┬──┬──┬──┬──┬──┬────┘  └──────────────────────────┘   │      │
└─────│──│──│──│──│──│──│───────────────────────────────────────│──────┘
      │  │  │  │  │  │  │                                      │
      │  │  │  │  │  │  │  ┌─ 执行与沙箱 ─────────────────────────────┐
      │  │  │  │  │  │  └─▶│ codex-execpolicy ──▶ codex-protocol      │
      │  │  │  │  │  └────▶│ codex-linux-sandbox                      │
      │  │  │  │  │        │ codex-windows-sandbox                    │
      │  │  │  │  │        │ process-hardening                        │
      │  │  │  │  └───────▶│ codex-apply-patch                        │
      │  │  │  │           │ codex-exec-server ──▶ codex-core         │
      │  │  │  │           └──────────────────────────────────────────┘
      │  │  │  │
      │  │  │  │  ┌─ AI 提供商 ───────────────────────────────────────┐
      │  │  │  ├─▶│ codex-chatgpt                                     │
      │  │  │  ├─▶│ codex-ollama                                      │
      │  │  │  └─▶│ codex-lmstudio                                    │
      │  │  │     │ codex-backend-client                              │
      │  │  │     └───────────────────────────────────────────────────┘
      │  │  │
      │  │  │  ┌─ MCP 与网络 ─────────────────────────────────────────┐
      │  │  ├─▶│ codex-rmcp-client                                    │
      │  │  └─▶│ codex-network-proxy                                  │
      │  │     └───────────────────────────────────────────────────────┘
      │  │
      │  │     ┌─ 状态与认证 ─────────────────────────────────────────┐
      │  └────▶│ codex-state / codex-secrets / codex-keyring-store    │
      │        │ codex-login                                          │
      │        └───────────────────────────────────────────────────────┘
      │
      │        ┌─ 工具库 ─────────────────────────────────────────────┐
      └───────▶│ codex-common / codex-git / codex-cache               │
               │ codex-image  / codex-file-search                     │
               └───────────────────────────────────────────────────────┘
```

### 5.2 各 Crate 职责

| Crate | 类型 | 职责 |
|-------|------|------|
| `codex-cli` | 二进制 | 主 CLI 入口，子命令分发 |
| `codex-tui` | 二进制 | Ratatui 交互式终端 UI |
| `codex-exec` | 二进制 | 非交互式批量执行 |
| `codex-core` | 库 | 代理引擎、工具系统、沙箱管理 |
| `codex-protocol` | 库 | Op/EventMsg 消息协议定义 |
| `codex-mcp-server` | 二进制 | 独立 MCP 服务器 |
| `codex-app-server` | 二进制 | 桌面应用 WebSocket 后端 |
| `codex-exec-server` | 二进制 | 命令执行 MCP 服务器 |
| `codex-execpolicy` | 库 | 命令执行策略引擎 |
| `codex-linux-sandbox` | 二进制 | Linux bubblewrap+seccomp 沙箱 |
| `codex-windows-sandbox` | 库 | Windows 受限令牌沙箱 |
| `codex-apply-patch` | 库 | 统一 diff 格式补丁解析与应用 |
| `codex-rmcp-client` | 库 | MCP 客户端（含 OAuth2） |
| `codex-network-proxy` | 库 | 网络代理与 SSRF 防护 |
| `codex-state` | 库 | SQLite 会话状态存储 |
| `process-hardening` | 库 | 进程加固（禁用 ptrace/core dump） |

---

## 6. 核心引擎 codex-core

`codex-core` 是整个系统的心脏，其内部模块结构如下：

```
core/src/
├── lib.rs                  # 公开 API 导出
├── codex.rs                # 主会话协调器（Session、TurnContext）
├── codex_delegate.rs       # 子代理管理
├── config/                 # 配置加载与类型
│   ├── mod.rs
│   ├── types.rs
│   └── constraint.rs
├── agent/                  # 代理状态机
│   ├── mod.rs              # AgentStatus、AgentRole
│   ├── control.rs          # AgentControl（多代理）
│   └── guards.rs           # 生成深度限制
├── tools/                  # 工具系统
│   ├── mod.rs
│   ├── router.rs           # 工具路由
│   ├── registry.rs         # 工具注册表
│   ├── orchestrator.rs     # 执行编排（审批→沙箱→执行）
│   ├── sandboxing.rs       # 审批存储与 Approvable trait
│   ├── context.rs          # ToolInvocation、ToolOutput
│   ├── spec.rs             # 工具规格构建
│   ├── handlers/           # 具体工具实现
│   │   ├── shell.rs
│   │   ├── unified_exec.rs
│   │   ├── apply_patch.rs
│   │   ├── read_file.rs
│   │   ├── list_dir.rs
│   │   ├── grep_files.rs
│   │   ├── mcp.rs
│   │   └── dynamic.rs
│   └── runtimes/           # 运行时实现
│       ├── shell.rs
│       ├── unified_exec.rs
│       └── apply_patch.rs
├── sandboxing/             # 沙箱抽象层
│   └── mod.rs              # SandboxManager、CommandSpec、ExecEnv
├── exec.rs                 # 命令执行管理
├── exec_policy.rs          # 执行策略管理
├── spawn.rs                # 子进程生成
├── seatbelt.rs             # macOS Seatbelt 沙箱
├── seatbelt_base_policy.sbpl
├── seatbelt_network_policy.sbpl
├── landlock.rs             # Linux Landlock 沙箱
├── windows_sandbox.rs      # Windows 沙箱集成
├── mcp/                    # MCP 连接管理
│   ├── mod.rs
│   └── auth.rs
├── tasks/                  # 任务类型系统
├── state/                  # 会话状态
├── rollout/                # 会话持久化
├── skills/                 # 技能系统
├── context_manager/        # 上下文/历史管理
├── models_manager/         # 模型管理
├── error.rs                # 错误类型
└── message_history.rs      # 消息历史
```

### 6.1 核心数据结构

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

### 6.2 上下文管理器（ContextManager）

`ContextManager` 负责管理对话历史和 token 使用信息，是 LLM 交互的关键中间层。

```rust
pub(crate) struct ContextManager {
    items: Vec<ResponseItem>,            // 历史消息项（从旧到新）
    token_info: Option<TokenUsageInfo>,  // token 使用信息
}
```

#### 核心功能

| 方法 | 作用 |
|------|------|
| `record_items()` | 记录新的响应项，应用截断策略 |
| `for_prompt()` | 准备发送给模型的历史，进行规范化和清理 |
| `raw_items()` | 获取原始历史项 |
| `estimate_token_count()` | 估算 token 使用量 |
| `drop_last_n_user_turns()` | 回滚 N 个用户轮次 |
| `replace_last_turn_images()` | 替换最后一轮的图片内容 |

#### 历史规范化机制 (normalize.rs)

ContextManager 在将历史发送给 LLM 前进行严格的规范化，确保调用/输出的配对一致性：

```text
┌──────────────┐
│ 原始历史项    │
└──────┬───────┘
       │
       ▼
┌──────────────────┐
│   规范化处理      │
└──┬─────┬──────┬──┘
   │     │      │
   ▼     ▼      ▼
┌────────────────────────┐ ┌───────────────────────────┐ ┌──────────────┐
│ensure_call_outputs_    │ │remove_orphan_outputs()    │ │ 截断策略      │
│present()               │ │移除孤立输出（无对应调用）  │ │防止上下文溢出 │
│确保每个函数调用都有     │ └─────────────┬─────────────┘ └──────┬───────┘
│对应输出                │              │                      │
└────────────┬───────────┘              │                      │
             │                          │                      │
             └──────────┬───────────────┘                      │
                        │     ┌────────────────────────────────┘
                        ▼     ▼
                ┌──────────────────────┐
                │ 清洁的历史            │
                │ -> 发送给 LLM        │
                └──────────────────────┘
```

**关键设计**：
- **双向清理**：既为缺失输出添加合成项，也删除孤立输出，防止 API 错误
- **截断策略**：在记录时即应用截断，而非发送时才处理，减少内存占用

### 6.3 模型管理器（ModelsManager）

`ModelsManager` 管理多提供商的模型列表，实现智能缓存和动态刷新。

```rust
pub struct ModelsManager {
    local_models: Vec<ModelPreset>,         // 本地预设模型
    remote_models: RwLock<Vec<ModelInfo>>,  // 远程获取的模型列表
    auth_manager: Arc<AuthManager>,
    etag: RwLock<Option<String>>,           // HTTP ETag 缓存
    cache_manager: ModelsCacheManager,      // 磁盘缓存管理
    provider: ModelProviderInfo,            // 提供商信息
}
```

#### 刷新策略

```rust
pub enum RefreshStrategy {
    Online,           // 总是从网络获取
    Offline,          // 仅使用本地缓存
    OnlineIfUncached, // 缓存存在且新鲜则使用，否则联网
}
```

#### 缓存与合并流程

```text
                                          ┌─────────────────────┐
                                     ┌───▶│ 网络获取+ETag校验    │──────┐
                          Online     │    └─────────────────────┘      │
┌────────────┐    ┌─────────────┐    │    ┌─────────────────────┐      │
│请求模型列表 │──▶│  刷新策略?   │────┼───▶│ 读取磁盘缓存        │──┐   │
└────────────┘    └─────────────┘    │    └─────────────────────┘  │   │
                          │         │              ▲               │   │
                  OnlineIfUncached   │      是      │               │   │
                          │         │    ┌─────────┴─────────┐    │   │
                          └─────────┼───▶│ 缓存新鲜?(TTL=300s)│    │   │
                                    │    └─────────┬─────────┘    │   │
                                    │        否    │              │   │
                                    │              └──────────────│───┘
                                    │                             │   │
                                    │    ┌────────────────┐       │   │
                                    │    │     合并        │◀──────┘   │
                                    │    └───────┬────────┘◀──────────┘
                                    │            │
                                    │            ▼
                                    │    ┌────────────────┐
                                    │    │ 本地预设模型    │
                                    │    └───────┬────────┘
                                    │            ▼
                                    │    ┌────────────────┐
                                    │    │ 按优先级排序    │
                                    │    └───────┬────────┘
                                    │            ▼
                                    │    ┌──────────────────────────┐
                                    │    │按认证模式过滤             │
                                    │    │(ChatGPT vs API Key)      │
                                    │    └───────┬──────────────────┘
                                    │            ▼
                                    │    ┌────────────────┐
                                    │    │ 最终模型列表    │
                                    │    └────────────────┘
```

### 6.4 技能系统（SkillsManager）

技能系统允许用户和系统定义可复用的 Agent 行为模板。

```rust
pub struct SkillsManager {
    codex_home: PathBuf,
    cache_by_cwd: RwLock<HashMap<PathBuf, SkillLoadOutcome>>,
}
```

#### Skill 文件结构

```
<skill-dir>/
├── SKILL.md          # 主技能文件（YAML frontmatter + Markdown 正文）
├── openai.yaml       # 元数据文件（可选）
├── agents/           # 子 Agent 目录
├── scripts/          # 脚本目录
└── assets/           # 资源文件
```

#### 加载路径与优先级

```text
┌──────────────────────┐
│ 技能扫描 (最深 6 层)  │
└──────────┬───────────┘
           │
           ▼
┌─ 搜索路径（优先级从高到低）──────────────────────────────┐
│  1. 项目本地     <project>/.codex/skills/                │
│  2. 用户级       $HOME/.agents/skills/                   │
│  3. 用户级（旧） $CODEX_HOME/skills/                     │
│  4. 系统级       $CODEX_HOME/.system-skills/             │
└──────────────────────────┬───────────────────────────────┘
                           │
                           ▼
                   ┌───────────────┐
                   │  作用域分类?   │
                   └──┬──┬──┬──┬──┘
                      │  │  │  │
          ┌───────────┘  │  │  └───────────┐
          ▼              ▼  ▼              ▼
    ┌──────────┐  ┌────────┐ ┌────────┐ ┌──────────┐
    │  Repo:   │  │ User:  │ │System: │ │ Admin:   │
    │ 项目本地 │  │ 用户级  │ │ 系统级 │ │ 管理员级 │
    └──────────┘  └────────┘ └────────┘ └──────────┘
```

#### 注入机制

技能通过 `injection.rs` 注入到对话上下文中，作为 LLM 的 `developer_instructions` 的一部分。按 CWD 缓存已加载的技能，避免重复文件系统扫描。

### 6.5 多 Agent 协调（AgentControl）

`AgentControl` 管理子 Agent 的生命周期，支持并行 Agent 执行和级联控制。

```rust
pub(crate) struct AgentControl {
    manager: Weak<ThreadManagerState>,  // 弱引用避免循环
    state: Arc<Guards>,                 // 并发保护
}
```

#### Agent 状态机

```text
                spawn_agent()
    [*] ──────────────────────▶ ┌─────────────┐
                                │ PendingInit  │
                                └──────┬──────┘
                          初始化完成    │
                                       ▼
                              ┌─────────────────┐
                 ┌───────────▶│    Running       │◀──────────┐
                 │            └──┬──────┬─────┬──┘           │
                 │               │      │     │   send_prompt()
                 └───────────────┘      │     │   / 工具调用
                                        │     │
              ┌─────────────────────────┘     └─────────────────┐
              │ 任务完成        发生错误                          │ interrupt/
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

#### 并发控制

```rust
// Guards 实现槽位限制
struct Guards {
    agent_max_threads: usize,      // 最大 Agent 数量
    reserved_slots: AtomicUsize,   // 已预留槽位
}
```

**设计亮点**：
- **Weak 引用避免循环**：`AgentControl` → `Weak<ThreadManagerState>` 避免 `ThreadManagerState → CodexThread → Session → AgentControl` 循环引用
- **watch 通道订阅**：使用 `tokio::sync::watch` 实现状态变更的广播订阅
- **级联取消**：通过 `CancellationToken` 实现父 Agent 取消时子 Agent 自动取消
- **`MAX_THREAD_SPAWN_DEPTH`**：防止无限嵌套

### 6.6 AI 提供商客户端

Codex 通过独立的 crate 封装各 AI 提供商的客户端：

```text
                  ┌─────────────────────┐
                  │     codex-core      │
                  └──┬──┬──┬──┬────────┘
                     │  │  │  │
       ┌─────────────┘  │  │  └─────────────────┐
       ▼                ▼  ▼                     ▼
┌────────────────┐ ┌───────────┐ ┌───────────┐ ┌─────────────────┐
│codex-backend-  │ │codex-     │ │codex-     │ │codex-lmstudio   │
│client          │ │chatgpt    │ │ollama     │ │LM Studio 客户端 │
│通用后端客户端  │ │ChatGPT    │ │Ollama     │ └─────────────────┘
└───────┬────────┘ │客户端     │ │客户端     │
        │          └───────────┘ └───────────┘
        ▼
  ┌───────────────┐
  │  路径风格?     │
  └──┬─────────┬──┘
     │         │
     ▼         ▼
┌──────────┐ ┌──────────┐
│ CodexApi │ │ChatGptApi│
│/api/     │ │/wham/... │
│codex/... │ └──────────┘
└──────────┘
```

| Crate | 认证方式 | 默认模型 | 特殊功能 |
|-------|----------|----------|----------|
| `codex-chatgpt` | Bearer Token + Account ID | — | WebSocket 连接器 |
| `codex-ollama` | 无（本地） | `gpt-oss:20b` | 模型拉取进度报告、版本兼容检查 (≥0.13.4) |
| `codex-lmstudio` | 无（本地） | `openai/gpt-oss-20b` | 后台模型加载 |
| `codex-backend-client` | Bearer Token | — | 速率限制查询、任务管理 |

**Ollama 兼容性检查**：`ensure_responses_supported()` 方法校验 Ollama 版本是否支持 Responses API（需 ≥ 0.13.4），低版本会给出明确的升级提示。

### 6.7 认证与密钥管理

认证系统由三个 crate 协作完成：

```text
┌─ codex-login ──────────────────────────────────┐
│ ┌──────────────────┐ ┌──────────────────────┐  │
│ │ 设备码流程        │ │ 本地 HTTP 服务器     │  │
│ │device_code_auth.rs│ │ 处理 OAuth 回调      │  │
│ └────────┬─────────┘ └──────────┬───────────┘  │
│          │   ┌──────────────┐   │              │
│          │   │ PKCE 支持    │   │              │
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
│  │全局密钥 │ │基于 git repo 或 CWD 哈希   │     │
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
│  │ 封装 keyring crate           │              │
│  └──────────────┬───────────────┘              │
└─────────────────│──────────────────────────────┘
                  │
                  ▼
┌──────────────────────────────────────────────────┐
│ 操作系统密钥链                                    │
│ macOS Keychain / Linux Secret Service /           │
│ Windows Credential Manager                        │
└──────────────────────────────────────────────────┘
```

#### 环境隔离

密钥支持按环境隔离，`SecretScope::Environment` 的 ID 计算逻辑：
1. 优先使用 git 仓库根目录名
2. 回退到 CWD 路径的 SHA256 哈希（前 12 位）

这确保不同项目的 API Key 等敏感信息相互隔离。

### 6.8 补丁系统详解（codex-apply-patch）

`codex-apply-patch` 实现了一套**自定义补丁格式**的解析与应用，是文件编辑的核心机制。

#### 补丁格式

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

#### 处理流程

```text
┌─────────────────────┐
│LLM 输出的补丁文本    │
└──────────┬──────────┘
           ▼
┌─────────────────────┐
│ parser.rs            │
│ 解析补丁格式         │
└──────────┬──────────┘
           ▼
┌──────────────────────────┐
│HashMap<PathBuf,FileChange>│
└──────────┬───────────────┘
           ▼
     ┌───────────┐
     │ 操作类型?  │
     └─┬───┬───┬─┘
       │   │   │
  Add  │   │   │ Update+move_path
       │   │   └────────────────────────────────────────┐
       ▼   │ Delete                                     ▼
┌──────────┐│           ┌──────────────────┐    ┌──────────────┐
│ 创建文件  ││           │ Update           │    │重命名/移动   │
│自动创建   │▼           │                  │    │  文件        │
│ 父目录   │┌──────────┐│ apply_hunks()    │    └──────────────┘
└──────────┘│ 删除文件  ││ 逐块应用 diff    │
            └──────────┘└────────┬─────────┘
                                 │
                                 ▼
                        ┌────────────────────┐
                        │上下文行匹配         │
                        │定位修改位置         │
                        └────────┬───────────┘
                                 ▼
                        ┌────────────────────┐
                        │ 移除旧行            │
                        └────────┬───────────┘
                                 ▼
                        ┌────────────────────┐
                        │ 插入新行            │
                        └────────┬───────────┘
                                 ▼
                        ┌────────────────────┐
                        │ 验证结果            │
                        └────────────────────┘
```

#### 调用检测

`invocation.rs` 中的 `maybe_parse_apply_patch_verified()` 负责从 LLM 的工具调用中检测 `apply_patch` 调用，支持 heredoc 格式解析。

### 6.9 文件搜索系统（codex-file-search）

`codex-file-search` 实现了高性能的模糊文件搜索，类似于 IDE 的 "Go to File" 功能。

#### 核心技术栈

- **nucleo**：模糊匹配引擎（来自 Helix 编辑器）
- **ignore**：文件遍历（自动遵守 `.gitignore`）
- **crossbeam-channel**：线程间高效通信

#### 多线程架构

```text
┌─ Walker 线程 ──────────────────┐   ┌─ Matcher 线程 ────────────────────┐
│                                │   │                                   │
│ ┌──────────────┐ ┌───────────┐ │   │ ┌────────┐ ┌────────┐            │
│ │ WalkBuilder  │ │注入路径到  │ │   │ │工作信号 │ │查询更新│            │
│ │并行文件遍历  │▶│Nucleo索引器│─│──▶│ └───┬────┘ └───┬────┘            │
│ └──────┬───────┘ └───────────┘ │   │     └─────┬────┘                 │
│        │                       │   │           ▼                      │
│        │                       │   │   ┌───────────────┐              │
│        │                       │   │   │nucleo模糊匹配 │              │
│        │                       │   │   └───────┬───────┘              │
│        │                       │   │           ▼                      │
│        │                       │   │   ┌───────────────┐              │
│        │                       │   │   │生成匹配快照   │──┐           │
│        │                       │   │   └───────────────┘  │           │
└────────│───────────────────────┘   └──────────────────────│───────────┘
         │                                                  │
         │          ┌─ Reporter（异步）─────────────────┐    │
         │          │                                   │    │
         │  完成    │  ┌──────────────┐  ┌────────────┐ │    │
         └─────────▶│  │on_complete() │  │on_update() │◀│────┘
                    │  │搜索完成      │  │接收匹配快照 │ │
                    │  └──────────────┘  └────────────┘ │
                    └───────────────────────────────────┘
```

#### 配置选项

```rust
pub struct FileSearchOptions {
    limit: NonZero<usize>,        // 结果数量限制
    exclude: Vec<String>,         // 排除模式
    threads: NonZero<usize>,      // 遍历线程数
    compute_indices: bool,        // 是否计算匹配字符索引（用于高亮）
    respect_gitignore: bool,      // 是否遵守 .gitignore
}
```

**关键特性**：
- **增量搜索**：查询更新时无需重新遍历文件系统
- **防抖机制**：10ms 延迟合并快速输入的查询
- **取消支持**：通过 `AtomicBool` 标志优雅取消正在进行的搜索
- **排序策略**：匹配分数降序 → 路径字典序升序

---

## 7. 代理循环（Agent Loop）

代理循环是 Codex 的核心执行流程，采用 **提交队列 (SQ) / 事件队列 (EQ)** 模式。

### 7.1 通信架构

```text
客户端(TUI/Exec)    提交队列(tx_sub)    submission_loop       LLM API          工具系统         事件队列(rx_event)
      │                   │                   │                  │                 │                   │
      │  Op::UserInput    │                   │                  │                 │                   │
      │──────────────────▶│                   │                  │                 │                   │
      │                   │   接收提交         │                  │                 │                   │
      │                   │──────────────────▶│                  │                 │                   │
      │                   │                   │ new_turn_with_   │                 │                   │
      │                   │                   │  sub_id()        │                 │                   │
      │                   │                   │ 构建 TurnContext │                 │                   │
      │                   │                   │                  │                 │                   │
      │                   │                   │ 流式请求 (SSE)   │                 │                   │
      │                   │                   │─────────────────▶│                 │                   │
      │                   │                   │                  │                 │                   │
      │                   │                   │ ┌─ 工具调用循环 ─────────────────────────────────────┐ │
      │                   │                   │ │                │                 │                 │ │
      │                   │                   │◀┤─ FunctionCall ─│                 │                 │ │
      │                   │                   │ │                │                 │                 │ │
      │                   │                   │─┤─ EventMsg::ItemStarted ─────────────────────────▶ │ │
      │                   │                   │ │                │                 │                 │ │
      │                   │                   │─┤─ dispatch_tool_call() ─────────▶│                 │ │
      │                   │                   │ │                │        审批检查 │                 │ │
      │                   │                   │ │                │        沙箱执行 │                 │ │
      │                   │                   │◀┤────────────── ResponseInputItem ─│                 │ │
      │                   │                   │ │                │                 │                 │ │
      │                   │                   │─┤─ EventMsg::ItemCompleted ───────────────────────▶ │ │
      │                   │                   │ │                │                 │                 │ │
      │                   │                   │─┤─ 继续请求 ───▶│                 │                 │ │
      │                   │                   │ │ （含工具结果） │                 │                 │ │
      │                   │                   │ └────────────────────────────────────────────────────┘ │
      │                   │                   │                  │                 │                   │
      │                   │                   │◀── 完成(stop_reason)              │                   │
      │                   │                   │                  │                 │                   │
      │                   │                   │── EventMsg::TurnComplete ─────────────────────────────▶│
      │                   │                   │                  │                 │                   │
      │◀──────────────────────────────────────────────────────── 事件通知 ─────────────────────────────│
      │                   │                   │                  │                 │                   │
```

### 7.2 操作类型 (Op)

客户端通过 `Op` 枚举向代理发送指令：

```rust
pub enum Op {
    // 用户消息
    UserInput { items: Vec<UserInput>, final_output_json_schema: Option<Value> },
    UserTurn { cwd, approval_policy, sandbox_policy, model, items, ... },

    // 审批决定
    ExecApproval { id: String, decision: ReviewDecision },
    PatchApproval { id: String, decision: ReviewDecision },

    // 会话控制
    Interrupt,                              // 中断当前任务
    Shutdown,                               // 优雅关闭
    Undo,                                   // 撤销上一步
    Compact,                                // 压缩历史
    ThreadRollback { num_turns: usize },    // 回退指定轮数

    // 其他
    RunUserShellCommand { command: String },
    ResolveElicitation { ... },
    OverrideTurnContext { ... },
    Review { review_request: ReviewRequest },
}
```

### 7.3 事件类型 (EventMsg)

代理通过 `EventMsg` 枚举向客户端推送事件：

```rust
pub enum EventMsg {
    SessionConfigured,
    TurnStarted,
    ItemStarted,
    ItemCompleted,
    TurnComplete(TurnCompleteData),
    TurnAborted(TurnAbortReason),

    // 内容流
    AgentReasoningSection,
    ReasoningContentDelta,
    PlanDelta,
    RawResponseItem(ResponseItem),

    // 审批请求
    ExecApprovalRequest(ExecApprovalRequestEvent),
    ApplyPatchApprovalRequest(ApplyPatchApprovalRequestEvent),
    RequestUserInput(RequestUserInputEvent),

    // 诊断
    TokenCount(TokenUsageInfo),
    Warning(String),
    Error(String),
}
```

### 7.4 任务系统

每次用户输入触发一个 Task，不同类型的任务有不同的执行流程：

```text
                    ┌──────────┐
                    │ 用户输入  │
                    └────┬─────┘
                         ▼
                  ┌─────────────┐
                  │  任务类型?   │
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
│标准代理  ││压缩历史  ││撤销操作  ││代码审查 ││用户  ││差异快照│
│循环      ││重新组织  ││恢复上一  ││生成子   ││直接  ││生成    │
│LLM→工具 ││上下文    ││状态      ││代理     ││执行  ││        │
│→迭代    ││          ││          ││         ││shell ││        │
└─────────┘└──────────┘└──────────┘└─────────┘└──────┘└────────┘
```

---

## 8. 工具系统

### 8.1 工具架构

```text
┌───────────────────┐
│ LLM 响应           │
│ ResponseItem       │
└────────┬──────────┘
         ▼
┌───────────────────┐    解析工具调用    ┌──────────────────┐
│ ToolRouter 路由器  │─────────────────▶│ build_tool_call() │
└───────────────────┘                   └────────┬─────────┘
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
                                        │ToolRegistry 注册表│
                                        └────────┬─────────┘
                                                 ▼
                                        ┌──────────────────────┐
                                        │ToolOrchestrator 编排器│
                                        └────────┬─────────────┘
                                                 ▼
                                          ┌────────────┐
                                          │ 审批检查?   │
                                 ┌────────┴──┬─────────┴────────┐
                          Skip   │           │ NeedsApproval    │ Forbidden
                                 ▼           ▼                  ▼
                                 │   ┌────────────────┐   ┌──────────┐
                                 │   │ 请求用户审批    │   │ 拒绝执行  │
                                 │   └──┬──────────┬──┘   └──────────┘
                                 │      │ Approved │ Denied     ▲
                                 │      ▼          └────────────┘
                                 │      │
                          ┌──────▼──────▼──┐
                          │   选择沙箱      │
                          └───────┬────────┘
                                  ▼
                          ┌───────────────┐
                          │   执行工具     │
                          └──┬─────────┬──┘
                    成功     │         │ 沙箱拒绝
                             ▼         ▼
                             │  ┌─────────────┐
                             │  │ 无沙箱重试   │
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
                      │ 返回给 LLM           │
                      └─────────────────────┘
```

### 8.2 工具载荷类型

```rust
pub enum ToolPayload {
    Function { arguments: String },              // 标准 JSON 参数工具
    Custom { input: String },                    // 自由格式工具
    LocalShell { params: ShellToolCallParams },  // 本地 Shell 调用
    Mcp { server, tool, raw_arguments },         // MCP 工具调用
}
```

### 8.3 内置工具

| 工具名 | 处理器 | 是否可变 | 描述 |
|--------|--------|----------|------|
| `shell` | `shell.rs` | 是 | 执行 shell 命令 |
| `apply_patch` | `apply_patch.rs` | 是 | 应用文件补丁 |
| `read_file` | `read_file.rs` | 否 | 读取文件内容 |
| `list_dir` | `list_dir.rs` | 否 | 列出目录内容 |
| `grep_files` | `grep_files.rs` | 否 | 搜索文件内容 |
| `view_image` | `view_image.rs` | 否 | 查看图片 |
| `plan` | `plan.rs` | 否 | 生成计划 |
| `mcp__*__*` | `mcp.rs` | 视情况 | MCP 服务器工具 |
| `dynamic` | `dynamic.rs` | 视情况 | 动态注册工具 |

### 8.4 工具执行流程（Shell 为例）

```text
  LLM          ToolRouter       ToolOrchestrator   ApprovalStore   ExecPolicyMgr   SandboxManager    操作系统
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
   │               │                  │◀── 未命中 ─────│               │               │              │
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

## 9. 审批与执行策略

### 9.1 审批模式

```text
┌─ AskForApproval 枚举 ──────────────────────────────────────────┐
│                                                                │
│  ┌──────────────┐  ┌────────────────────┐  ┌────────────────┐  │
│  │ Never        │  │ OnlyDangerous      │  │ Always         │  │
│  │ 从不询问     │  │ 仅危险命令         │  │ 总是询问       │  │
│  └──────┬───────┘  └────────┬───────────┘  └───────┬────────┘  │
│         │                   │                      │           │
└─────────│───────────────────│──────────────────────│───────────┘
          │                   │                      │
          │                   ▼                      │
          │          ┌────────────────┐               │
          │          │ 执行策略检查    │               │
          │          └──┬─────┬────┬──┘               │
          │      Allow  │     │    │ Forbidden         │
          │             │     │    │                   │
          ▼             ▼     │    ▼                   ▼
  ┌──────────────────────┐   │  ┌──────────┐   ┌─────────────────┐
  │ 自动执行所有命令      │   │  │ 阻止执行  │   │ 每次都询问用户   │
  └──────────────────────┘   │  └──────────┘   └─────────────────┘
                             │ Prompt
                             ▼
                     ┌────────────────┐
                     │ 请求用户确认    │
                     └────────────────┘
```

### 9.2 执行策略引擎

`ExecPolicyManager` 基于规则文件评估命令的安全性：

```
规则文件位置：~/.codex/rules/default.rules

规则类型：
├── 前缀匹配规则（如 "git *" → Allow）
├── 模式匹配规则（正则表达式）
├── 已知安全命令白名单
└── 危险命令黑名单
```

### 9.3 审批缓存

```rust
pub struct ApprovalStore {
    map: HashMap<String, ReviewDecision>,
}

// 审批决策
pub enum ReviewDecision {
    ApprovedForSession,   // 本会话内自动通过
    Denied,               // 拒绝
}
```

审批决策按序列化键缓存，相同模式的命令在同一会话内只需审批一次。

### 9.4 运行时策略修订

用户可以在运行时添加新的执行策略规则：

```rust
ExecPolicyAmendment {
    prefix: String,        // 命令前缀
    decision: Decision,    // Allow / Prompt / Forbidden
}
```

修订会同时：
1. 更新内存中的策略
2. 持久化到磁盘 (`~/.codex/rules/`)

---

## 10. 沙箱与安全体系

### 10.1 沙箱策略

```rust
pub enum SandboxPolicy {
    DangerFullAccess,                              // 完全无限制
    ReadOnly,                                      // 文件系统只读
    ExternalSandbox { network_access: NetworkAccess }, // 外部容器沙箱
    WorkspaceWrite {                               // 工作区写入（默认）
        writable_roots: Vec<AbsolutePathBuf>,
        network_access: bool,
        exclude_tmpdir_env_var: bool,
        exclude_slash_tmp: bool,
    },
}
```

### 10.2 多平台沙箱实现

```text
               ┌──────────────────────────┐
               │ SandboxManager           │
               │ transform()              │
               └────────────┬─────────────┘
                            ▼
                     ┌─────────────┐
                     │  平台检测?   │
                     └──┬────┬───┬─┘
               macOS    │    │   │ Windows
                        │    │   │
     ┌──────────────────┘    │   └──────────────────────┐
     ▼                       │ Linux                    ▼
┌─ macOS Seatbelt ──────────────────────┐  ┌─ Windows 沙箱 ───────────────────┐
│  ┌──────────────┐                     │  │  ┌───────────────────────────┐   │
│  │ Seatbelt 沙箱│                     │  │  │ 受限令牌                  │   │
│  └──────┬───────┘                     │  │  │ CreateRestrictedToken     │   │
│         ▼                             │  │  └───────────────────────────┘   │
│  ┌──────────────────┐                 │  │  ┌───────────────────────────┐   │
│  │ 生成 .sbpl 策略  │                 │  │  │ ACL 管理 / 文件访问控制    │   │
│  └──┬──────┬─────┬──┘                 │  │  └───────────────────────────┘   │
│     │      │     │                    │  │  ┌───────────────────────────┐   │
│     ▼      ▼     ▼                    │  │  │ 防火墙 / 网络隔离         │   │
│ ┌──────┐┌──────┐┌──────┐              │  │  └───────────────────────────┘   │
│ │基础  ││文件  ││网络  │              │  └──────────────────────────────────┘
│ │策略  ││策略  ││策略  │              │
│ │默认  ││读/写 ││可选  │              │
│ │拒绝  ││权限  ││启用  │              │
│ └──────┘└──────┘└──────┘              │
│         ▼                             │
│ ┌────────────────────────────────┐    │
│ │ /usr/bin/sandbox-exec          │    │
│ │ -p policy -D params -- cmd     │    │
│ └────────────────────────────────┘    │
└───────────────────────────────────────┘
                     │
                     ▼
┌─ Linux 多层沙箱 ──────────────────────────────────────────────┐
│  ┌───────────────────────┐ ┌──────────────┐ ┌──────────────┐ │
│  │ bubblewrap            │ │ seccomp-bpf  │ │ Landlock LSM │ │
│  │ 文件系统隔离          │ │ 系统调用过滤  │ │ 文件访问控制  │ │
│  └──┬──────────┬─────────┘ └──┬────────┬──┘ └──────────────┘ │
│     ▼          ▼              ▼        ▼                     │
│ ┌────────┐ ┌──────────┐ ┌─────────┐┌────────────┐           │
│ │挂载策略│ │命名空间   │ │网络阻断 ││ptrace 阻断 │           │
│ │ro-bind │ │unshare-  │ │connect/ ││            │           │
│ │→ bind  │ │pid,      │ │bind/    ││            │           │
│ │writable│ │new-      │ │listen/  ││            │           │
│ │→ro-bind│ │session   │ │...      ││            │           │
│ │ .git   │ │          │ │         ││            │           │
│ └────────┘ └──────────┘ └─────────┘└────────────┘           │
└──────────────────────────────────────────────────────────────┘
```

### 10.3 macOS Seatbelt 详解

Seatbelt 使用 Apple 的 `sandbox-exec` 机制：

**基础策略** (`seatbelt_base_policy.sbpl`)：
- 默认拒绝所有操作（deny default）
- 允许：进程执行、fork、信号
- 允许：用户偏好读取、sysctl 只读
- 允许：PTY 支持、Mach IPC（特定服务）

**文件权限**：
- 可写根目录（`writable_roots`）内允许写入
- `.git`、`.codex` 等敏感子路径强制只读
- 路径规范化处理（`/var` → `/private/var`）

**网络策略** (`seatbelt_network_policy.sbpl`)：
- 仅在 `network_access: true` 时启用
- 允许网络出站/入站、DNS 配置

### 10.4 Linux 多层沙箱详解

Linux 沙箱采用三层防御：

**第一层 - bubblewrap（文件系统隔离）**：
```
挂载顺序（关键！后挂载覆盖先挂载）：
1. --ro-bind / /              # 整个 FS 只读
2. --bind <root> <root>       # 可写根恢复写权限
3. --ro-bind <sub> <sub>      # 子路径重新只读
4. --dev-bind /dev/null ...   # 设备节点
5. --unshare-pid              # PID 隔离
6. --die-with-parent          # 父进程退出时终止
```

**第二层 - seccomp（系统调用过滤）**：
```
阻断的系统调用：
├── connect, accept, accept4
├── bind, listen
├── getpeername, getsockname
├── shutdown, sendto, sendmmsg
├── recvmmsg, getsockopt, setsockopt
├── ptrace, io_uring_*
└── socket（仅允许 AF_UNIX）
```

**第三层 - Landlock（备用文件访问控制）**：
- 全文件系统读访问
- 仅 `/dev/null` 和 `writable_roots` 可写
- 启用 `PR_SET_NO_NEW_PRIVS`

### 10.5 进程加固

`process-hardening` crate 在进程启动时执行：

| 平台 | 措施 |
|------|------|
| **Linux** | `PR_SET_DUMPABLE=0`、`RLIMIT_CORE=0`、清除 `LD_*` 环境变量 |
| **macOS** | `PT_DENY_ATTACH`、`RLIMIT_CORE=0`、清除 `DYLD_*` 环境变量 |
| **Windows** | 通过受限令牌和 UAC |

### 10.6 网络代理与 SSRF 防护

`codex-network-proxy` 提供额外的网络安全层：

```rust
// 阻断的私有 IP 范围
- 10.0.0.0/8
- 172.16.0.0/12
- 192.168.0.0/16
- 127.0.0.0/8 (loopback)
- ::1 (IPv6 loopback)
- fc00::/7 (IPv6 ULA)

// 白名单
- OpenAI API 端点
- 其他已批准的外部服务
```

### 10.7 命令执行端到端流程

```text
代理引擎         SandboxManager       spawn_child_async      bubblewrap(Linux)   seccomp(Linux)     目标命令
   │                  │                     │                      │                  │               │
   │ transform(CommandSpec, SandboxPolicy)  │                      │                  │               │
   │─────────────────▶│                     │                      │                  │               │
   │                  │ 选择平台沙箱类型     │                      │                  │               │
   │                  │ 构建 ExecEnv         │                      │                  │               │
   │◀── ExecEnv{command, env, sandbox_type} │                      │                  │               │
   │                  │                     │                      │                  │               │
   │ spawn_child_async(program, args, env)  │                      │                  │               │
   │───────────────────────────────────────▶│                      │                  │               │
   │                  │                     │                      │                  │               │
   │                  │      ┌──────────────────────────────┐      │                  │               │
   │                  │      │ 清除环境变量                  │      │                  │               │
   │                  │      │ 设置 CODEX_SANDBOX_*          │      │                  │               │
   │                  │      │ 从 TTY 分离                   │      │                  │               │
   │                  │      └──────────────────────────────┘      │                  │               │
   │                  │                     │                      │                  │               │
   │                  │         ┌─ Linux ───│──────────────────────│──────────────────│───────────┐   │
   │                  │         │           │ exec codex-linux-    │                  │           │   │
   │                  │         │           │ sandbox --use-bwrap  │                  │           │   │
   │                  │         │           │─────────────────────▶│                  │           │   │
   │                  │         │           │                      │ 构建挂载点       │           │   │
   │                  │         │           │                      │ ro-bind / →      │           │   │
   │                  │         │           │                      │ bind writable →  │           │   │
   │                  │         │           │                      │ ro-bind .git     │           │   │
   │                  │         │           │                      │                  │           │   │
   │                  │         │           │                      │ --apply-seccomp  │           │   │
   │                  │         │           │                      │─────────────────▶│           │   │
   │                  │         │           │                      │                  │           │   │
   │                  │         │           │                      │  set_no_new_privs()         │   │
   │                  │         │           │                      │  install_seccomp_filter()   │   │
   │                  │         │           │                      │                  │           │   │
   │                  │         │           │                      │           execvp(目标命令)   │   │
   │                  │         │           │                      │                  │─────────▶│   │
   │                  │         ├─ macOS ───│──────────────────────│──────────────────│──────────│   │
   │                  │         │           │ exec sandbox-exec -p policy -- cmd ────────────────▶   │
   │                  │         └───────────│──────────────────────│──────────────────│──────────┘   │
   │                  │                     │                      │                  │               │
   │◀────────────────────── stdout + stderr + exit_code ─────────────────────────────────────────────│
   │                  │                     │                      │                  │               │
   │  ┌───────────────────────────┐         │                      │                  │               │
   │  │ 输出截断: max 1 MiB       │         │                      │                  │               │
   │  │ 超时: 默认 10 秒          │         │                      │                  │               │
   │  └───────────────────────────┘         │                      │                  │               │
```

---

## 11. MCP 集成

### 11.1 MCP 架构

Codex 同时作为 **MCP 客户端**和 **MCP 服务器**运行：

```text
┌─ Codex 作为 MCP 客户端 ───────────────────────────────────────────────────┐
│                                                                           │
│  ┌────────────┐     ┌─────────────────────┐     ┌──────────────────────┐  │
│  │ codex-core │────▶│McpConnectionManager │──┬─▶│RmcpClient → 外部    │  │
│  └────────────┘     └─────────────────────┘  │  │  MCP 服务器 A       │  │
│                                              │  └──────────────────────┘  │
│                                              │  ┌──────────────────────┐  │
│                                              └─▶│RmcpClient → 外部    │  │
│                                                 │  MCP 服务器 B       │  │
│                                                 └──────────────────────┘  │
└───────────────────────────────────────────────────────────────────────────┘

┌─ Codex 作为 MCP 服务器 ───────────────────────────────────────────────────┐
│                                                                           │
│  ┌──────────────────┐  stdio   ┌──────────────────┐                      │
│  │ codex-mcp-server │─────────▶│ 外部 MCP 客户端   │                      │
│  └──────────────────┘          └──────────────────┘                      │
│  ┌──────────────────────┐ stdio ┌──────────────────┐                     │
│  │codex-exec-mcp-server │──────▶│ 外部 MCP 客户端   │                     │
│  └──────────────────────┘       └──────────────────┘                     │
└───────────────────────────────────────────────────────────────────────────┘

┌─ 工具名称映射 ─────────────────┐
│  mcp__<server>__<tool>         │
└────────────────────────────────┘
```

### 11.2 MCP 服务器配置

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

### 11.3 MCP 传输类型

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

### 11.4 MCP 服务器实现

`codex-mcp-server` 作为独立二进制运行，通过 stdin/stdout 通信：

```text
┌────────┐     ┌───────────────────┐     ┌────────────────────┐
│ stdin  │────▶│ JSON-RPC 读取器   │────▶│ MessageProcessor   │
└────────┘     └───────────────────┘     └─────────┬──────────┘
                                                   │
                                            ┌──────▼──────┐
                                            │  请求类型?   │
                                    ┌───────┴──┬──┬──┬─────┘
                                    │          │  │  │
                         tools/list │          │  │  │ resources/read
                                    ▼          │  │  ▼
                              ┌──────────┐     │  │  ┌──────────┐
                              │ 列出工具  │     │  │  │ 读取资源  │
                              └──────────┘     │  │  └──────────┘
                                  tools/call   │  │ resources/list
                                               ▼  ▼
                                         ┌──────────┐  ┌──────────┐
                                         │ 调用工具  │  │ 列出资源  │
                                         └──────────┘  └──────────┘
                                                   │
                                            ┌──────▼──────────────┐
                                            │ JSON-RPC 写入器     │
                                            └──────────┬──────────┘
                                                       ▼
                                                 ┌──────────┐
                                                 │  stdout   │
                                                 └──────────┘
```

---

## 12. TUI 交互界面

### 12.1 TUI 组件架构

```text
┌─ 事件源 ──────────────────────────────────────────────────────────┐
│ ┌────────────┐ ┌────────────┐ ┌────────────┐ ┌────────────────┐  │
│ │ crossterm  │ │CodexThread │ │帧率限制器   │ │ 文件监视器      │  │
│ │ 键盘/鼠标  │ │ 代理事件    │ │            │ │                │  │
│ └─────┬──────┘ └─────┬──────┘ └─────┬──────┘ └───────┬────────┘  │
└───────│──────────────│──────────────│─────────────────│───────────┘
        └──────────┬───┘              │                 │
                   └──────────┬───────┘                 │
                              └──────────┬──────────────┘
                                         ▼
                               ┌──────────────────┐
                               │   App (主应用)    │
                               └────────┬─────────┘
                                        ▼
                                ┌──────────────┐
                                │  AppState?   │
                        ┌───────┴──────────────┴───────┐
                        │ Onboarding                   │ Session
                        ▼                              ▼
              ┌──────────────────┐           ┌──────────────────────┐
              │OnboardingScreen  │           │   SessionScreen      │
              │初始设置           │           │      主界面           │
              └──────────────────┘           └──┬──────┬─────────┬──┘
                                                │      │         │
                    ┌───────────────────────────┘      │         └────────────────┐
                    ▼                                  ▼                          ▼
          ┌──────────────────┐              ┌──────────────────┐       ┌──────────────────┐
          │  ChatWidget      │              │  ComposerInput   │       │   BottomPane     │
          │  消息历史区       │              │  输入编辑器       │       │   审批/差异区     │
          └──┬─────┬──────┬──┘              └──┬───────────┬───┘       └──┬────────────┬──┘
             │     │      │                    │           │              │            │
             ▼     ▼      ▼                    ▼           ▼              ▼            ▼
         ┌──────┐┌──────┐┌──────┐       ┌──────────┐┌─────────┐  ┌──────────┐ ┌──────────┐
         │Markd-││Exec  ││Diff  │       │SlashCmd  ││Mention  │  │审批模态框│ │长内容分页│
         │own   ││Cell  ││Render│       │斜杠命令  ││@ 引用   │  │          │ │          │
         │渲染器 ││命令  ││差异  │       └──────────┘└─────────┘  └──────────┘ └──────────┘
         │      ││输出  ││视图  │
         └──────┘└──────┘└──────┘
```

### 12.2 技术栈

- **ratatui 0.29** — 终端 UI 框架
- **crossterm 0.28** — 跨平台终端控制
- **textwrap** — 文本换行
- **tree-sitter** — 代码语法高亮

### 12.3 交互流程

```text
  用户             TUI (ratatui)       CodexThread         Codex 引擎
   │                    │                  │                    │
   │ 输入提示语+Enter   │                  │                    │
   │───────────────────▶│                  │                    │
   │                    │ submit(Op::      │                    │
   │                    │  UserInput)      │                    │
   │                    │─────────────────▶│                    │
   │                    │                  │ 转发到提交队列     │
   │                    │                  │───────────────────▶│
   │                    │                  │                    │
   │                    │      ┌─ 流式响应循环 ─────────────────│──────┐
   │                    │      │           │                    │      │
   │                    │      │           │◀── AgentReasoning  │      │
   │                    │◀─────│── 更新推理区域                 │      │
   │                    │      │           │                    │      │
   │                    │      │           │◀── RawResponseItem │      │
   │                    │◀─────│── 实时渲染 Markdown            │      │
   │                    │      │           │                    │      │
   │                    │      └───────────│────────────────────│──────┘
   │                    │                  │                    │
   │                    │      ┌─ 需要审批时 ───────────────────│──────┐
   │                    │      │           │                    │      │
   │                    │      │           │◀── ExecApproval    │      │
   │                    │◀─────│── 显示审批模态框               │      │
   │ 批准/拒绝          │      │           │                    │      │
   │───────────────────▶│      │           │                    │      │
   │                    │──────│── submit(Op::ExecApproval)     │      │
   │                    │      │           │──────────────────▶ │      │
   │                    │      └───────────│────────────────────│──────┘
   │                    │                  │                    │
   │                    │                  │◀── TurnComplete ───│
   │                    │◀── 显示完成状态   │                    │
   │                    │    + Token 用量   │                    │
   │                    │                  │                    │
```

### 12.4 协作模式

TUI 支持多种协作模式，组合不同的模型和推理配置：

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

## 13. 会话管理与持久化

### 13.1 会话存储结构

```
~/.codex/
├── .sessions/
│   └── YYYY/MM/DD/
│       └── <thread-id>/
│           ├── items.jsonl     # 消息历史（JSONL 格式）
│           └── meta.json       # 会话元数据
├── history.jsonl               # 全局命令历史
├── rules/
│   └── default.rules           # 执行策略规则
├── config.toml                 # 用户配置
└── AGENTS.md                   # 全局代理指令
```

### 13.2 会话生命周期

```text
                          创建新会话         恢复已有会话        从已有会话分支
                [*] ─────────────▶ ┌─────┐    ┌─────────┐    ┌────────┐
                [*] ──────────────▶│ New │    │ Resumed │    │ Forked │
                [*] ──────────────▶└──┬──┘    └────┬────┘    └───┬────┘
                                     │  初始化完成  │ 重建历史    │ 复制历史+新上下文
                                     └──────┬──────┘             │
                                            └──────────┬─────────┘
                                                       ▼
                                  用户交互  ┌──────────────────┐  codex shutdown
                               ┌───────────▶│     Active       │──────────────▶ [*]
                               │            └──┬────────────┬──┘
                               │               │            │
                               │               │ 上下文压缩  │ 用户退出
                               │               ▼            ▼
                               │         ┌──────────┐  ┌───────────┐
                               │         │ Compact  │  │ Suspended │
                               │         └────┬─────┘  └──┬─────┬──┘
                               │    压缩完成  │            │     │
                               └──────────────┘            │     │
                               ┌───────────────────────────┘     │
                               │ codex resume                    │ codex fork
                               ▼                                 ▼
                          ┌─────────┐                       ┌────────┐
                          │ Resumed │                       │ Forked │
                          └─────────┘                       └────────┘
```

### 13.3 会话命令

```bash
codex                           # 新建交互式会话
codex "prompt"                  # 新建会话 + 初始提示
codex resume [SESSION_ID]       # 恢复指定会话
codex resume --last             # 恢复最近会话
codex fork [SESSION_ID]         # 分支指定会话
codex fork --last               # 分支最近会话
codex review <SESSION_ID>       # 审查模式
```

### 13.4 子代理系统

Codex 支持嵌套子代理，用于代码审查等场景：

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

子代理特性：
- 审批请求自动路由到父会话
- 使用 `CancellationToken` 级联取消
- `MAX_THREAD_SPAWN_DEPTH` 防止无限嵌套

---

## 14. 配置系统

### 14.1 配置层次

```text
┌──────────────────────────┐
│ -c key=value             │──┐
│ CLI 标志覆盖 (最高优先级) │  │
└──────────────────────────┘  │
┌──────────────────────────┐  │     ┌──────────────┐
│ 项目 config.toml         │──┼────▶│   合并配置    │
│ (项目根目录)              │  │     └──────┬───────┘
└──────────────────────────┘  │            │
┌──────────────────────────┐  │            ▼
│ ~/.codex/config.toml     │──┤     ┌──────────────┐
│ (全局用户配置)            │  │     │  最终 Config  │
└──────────────────────────┘  │     └──────────────┘
┌──────────────────────────┐  │
│ 内置默认值 (最低优先级)   │──┘
└──────────────────────────┘
```

优先级：CLI 标志 > 项目配置 > 全局配置 > 默认值

### 14.2 配置示例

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

### 14.3 约束系统

配置项支持约束（Constraint），某些设置可以被需求层强制锁定：

```rust
pub struct Constrained<T> {
    value: T,
    allow_override: bool,  // false = 锁定，不允许用户覆盖
}
```

### 14.4 AGENTS.md 指令系统

Codex 支持分层的代理指令文件：

```
~/.codex/AGENTS.md          # 全局指令（所有项目）
./AGENTS.md                 # 项目级指令
./.codex/AGENTS.md          # 子目录指令
```

指令自上而下合并，注入到 LLM 的 developer_instructions 中。

---

## 15. codex-cli（TypeScript 遗留层）

### 15.1 角色

`codex-cli` 是 npm 包 `@openai/codex` 的实现，实质上是一个**平台检测 + 原生二进制启动器**：

```javascript
// bin/codex.js 核心流程
1. 检测平台 (darwin/linux/win32) + 架构 (x64/arm64)
2. 解析 targetTriple (如 aarch64-apple-darwin)
3. 定位 vendor/<triple>/codex/codex 原生二进制
4. 增强 PATH 包含 vendor/path 下的工具
5. spawn() 启动原生二进制
6. 转发信号 (SIGINT/SIGTERM/SIGHUP)
7. 镜像退出代码
```

### 15.2 npm 包结构

```
@openai/codex
├── bin/codex.js                                    # JS 启动器
├── vendor/
│   ├── x86_64-apple-darwin/codex/codex            # macOS x64
│   ├── aarch64-apple-darwin/codex/codex           # macOS ARM
│   ├── x86_64-unknown-linux-musl/codex/codex      # Linux x64
│   ├── aarch64-unknown-linux-musl/codex/codex     # Linux ARM
│   └── x86_64-pc-windows-msvc/codex.exe           # Windows x64
└── package.json
```

---

## 16. 数据流总览

### 16.1 完整请求生命周期

```text
┌─ 用户层 ──────────────────────────────────────────────────────────────────┐
│  ┌──────────┐                                          ┌──────────────┐  │
│  │ 用户输入  │                                          │  界面显示    │  │
│  └──┬─────┬─┘                                          └──────▲──▲───┘  │
└─────│─────│───────────────────────────────────────────────────│──│──────┘
      │     │                                                   │  │
┌─ 前端层 ─│──────────────────────────────────────────────────────────────┐
│     │     │                                                   │  │      │
│     ▼     ▼                                                   │  │      │
│  ┌──────┐ ┌──────────┐ ┌──────────┐                           │  │      │
│  │ TUI  │ │ Exec CLI │ │App Server│                           │  │      │
│  └──┬───┘ └────┬─────┘ └────┬─────┘                           │  │      │
│     │          │             │    ▲                            │  │      │
└─────│──────────│─────────────│────│────────────────────────────│──│──────┘
      │          │             │    │                            │  │
┌─ 协议层 ──────────────────────────│──────────────────────────────────────┐
│     └──────┬───┘             │    │                            │  │      │
│            ▼                 │    │                            │  │      │
│  ┌────────────────────────┐  │    │  ┌────────────────────────┐│  │      │
│  │ 提交队列 (SQ)          │  │    │  │ 事件队列 (EQ)          ││  │      │
│  │ async_channel::bounded │  │    │  │ async_channel::unbounded│─┘  │      │
│  └──────────┬─────────────┘  │    │  └────────────▲───────────┘     │      │
└─────────────│────────────────│────│───────────────│─────────────────│──────┘
              │                │    │               │                 │
┌─ 核心层 ────│──────────────────────────────────────────────────────────────┐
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
┌─ LLM 层 ────────────────────────────────────────────────────────────────┐
│         ▼                   │    │                                 │     │
│  ┌─────────────┐     ┌──────┴────┘                                 │     │
│  │ ModelClient │◀────│ToolOutput                                   │     │
│  └──────┬──────┘     │                                             │     │
│         ▼            │                                             │     │
│  ┌──────────────┐    │                                             │     │
│  │SSE 流式响应  │    │                                             │     │
│  └──────┬───────┘    │                                             │     │
└─────────│────────────│─────────────────────────────────────────────│─────┘
          │FunctionCall│                                             │
┌─ 工具层 ────────────────────────────────────────────────────────────────┐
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
┌─ 执行层 ──────────────────────────────────────────────────────────────────┐
│     ▼      ▼                                                       │     │
│ ┌───────────┐ ┌──────────────┐ ┌──────────────┐                   │     │
│ │Approval   │ │ExecPolicy    │ │SandboxManager│                   │     │
│ │Store      │ │Manager       │ └──────┬───────┘                   │     │
│ └───────────┘ └──────────────┘        ▼                           │     │
│                                ┌────────────────┐                  │     │
│                                │spawn_child_async│─── 结果 ────────┘     │
│                                └────────────────┘                        │
└──────────────────────────────────────────────────────────────────────────┘

┌─ 持久化层 ───────────────────────────────────────────┐
│  ┌─────────────────┐ ┌────────────┐ ┌──────────────┐ │
│  │ RolloutRecorder │ │SQLite State│ │History JSONL │ │
│  └─────────────────┘ └────────────┘ └──────────────┘ │
└──────────────────────────────────────────────────────┘
  (submission_loop 写入持久化层)
```

### 16.2 错误处理

```rust
pub enum CodexErr {
    TurnAborted,                                    // 转换被中止
    Stream(String, Option<Duration>),               // 流断开，可重试
    ContextWindowExceeded,                          // 上下文窗口溢出
    Timeout,                                        // 超时
    Interrupted,                                    // 被中断
    QuotaExceeded,                                  // 配额不足
    UsageLimitReached,                              // 使用限制
    Sandbox(SandboxErr),                            // 沙箱错误
    InternalAgentDied,                              // 代理循环崩溃
}

pub enum SandboxErr {
    Denied,                                         // 沙箱拒绝
    Timeout,                                        // 命令超时
    LandlockRestrict,                               // Landlock 限制失败
    SeccompInstall,                                 // Seccomp 安装失败
}
```

---

## 17. 关键设计模式

### 17.1 Actor Model（核心架构模式）

Codex 的整体架构本质上是一个 **Actor 系统**：每个核心组件都是一个独立的 Actor，拥有自己的状态和事件循环，通过异步消息通道进行通信，彼此间没有共享可变状态。

#### Actor 拓扑

```text
┌─ Actor: TUI / Exec CLI ──────┐      ┌─ Actor: Codex Engine ───────────┐      ┌─ Actor: Sub-Agent ──────────┐
│                               │      │                                 │      │                             │
│  ┌─────────────────────────┐  │      │  ┌───────────────────────────┐  │      │  ┌───────────────────────┐  │
│  │ 自身状态 (UI 渲染树)    │  │      │  │ 自身状态                  │  │      │  │ 自身状态 (独立Session) │  │
│  └─────────────────────────┘  │      │  │ (Session, History)        │  │      │  └───────────────────────┘  │
│  ┌─────────────────────────┐  │      │  └───────────────────────────┘  │      │  ┌───────────────────────┐  │
│  │ 事件循环                │  │      │  ┌───────────────────────────┐  │      │  │独立 submission_loop() │  │
│  │(crossterm + Agent事件)  │  │      │  │ submission_loop()         │  │      │  └───────────┬───────────┘  │
│  └──────────┬──────────────┘  │      │  │ 主事件循环                │  │      │              │             │
│             │          ▲      │      │  └──┬──────────────────┬─────┘  │      │              │             │
└─────────────│──────────│──────┘      └─────│──────────────────│────────┘      └──────────────│─────────────┘
              │          │                   │          ▲       │                              │
              │ Op (SQ)  │ EventMsg (EQ)     │          │       │  Op (SQ)                     │
              └──────────│──────────────────▶│          │       └──────────────────────────────▶│
                         │                   │          │                                      │
                         └───────────────────┘          └──────────── EventMsg (EQ) ───────────┘
```

#### Codex 作为 Actor 的实现

```rust
// codex.rs — Codex 结构体就是一个 Actor 的外部句柄
pub struct Codex {
    pub(crate) tx_sub: Sender<Submission>,           // 邮箱入口（发送命令）
    pub(crate) rx_event: Receiver<Event>,             // 事件输出
    pub(crate) agent_status: watch::Receiver<AgentStatus>,
    pub(crate) session: Arc<Session>,
}

// Actor 邮箱消息
pub struct Submission {
    pub id: String,
    pub op: Op,       // 命令（Actor 的"消息"）
}
```

#### submission_loop — Actor 的主事件循环

`submission_loop()` 是 Codex Actor 的核心——一个无限循环，持续从邮箱中接收消息并处理：

```rust
// codex.rs (简化)
async fn submission_loop(
    rx_sub: Receiver<Submission>,   // 邮箱
    tx_event: Sender<Event>,        // 事件输出
    session: Arc<Session>,
) {
    loop {
        match rx_sub.recv().await {
            Ok(sub) => match sub.op {
                Op::Interrupt      => handlers::interrupt(&sess).await,
                Op::UserInput {..} => handlers::user_input_or_turn(...).await,
                Op::Undo           => handlers::undo(&sess, sub.id).await,
                Op::Compact        => handlers::compact(&sess, ...).await,
                Op::Shutdown       => break,  // 终止 Actor
                // ... 约 20 种消息类型
            },
            Err(_) => break,  // 通道关闭 → Actor 自然终止
        }
    }
}
```

**Actor Model 特征对照**：

| Actor Model 概念 | Codex 实现 |
|------------------|-----------|
| **Actor** | `Codex` 结构体 + `submission_loop` |
| **Mailbox** | `async_channel::bounded` (SQ) |
| **Message** | `Op` 枚举的各变体 |
| **Behavior** | `submission_loop` 中的 `match` 分发 |
| **State** | `Session`（历史、配置、服务） |
| **Reply** | `async_channel::unbounded` (EQ) 发送 `EventMsg` |
| **Spawn** | `codex_delegate::run_codex_thread_*` 创建子 Actor |
| **Supervision** | `CancellationToken` 级联取消 |

#### 父子 Actor 通信（codex_delegate.rs）

子 Agent 也是独立的 Actor，通过转发桥接与父 Actor 通信：

```text
  父 Actor          转发桥接            子 Actor
     │                  │                  │
     │ Op (via tx_sub)  │                  │
     │─────────────────▶│                  │
     │                  │ forward_ops()    │
     │                  │ 转发到子邮箱     │
     │                  │─────────────────▶│
     │                  │                  │
     │                  │◀── EventMsg ─────│
     │                  │   (via rx_event) │
     │◀── forward_      │                  │
     │    events()      │                  │
     │    转发到父      │                  │
     │    事件队列      │                  │
     │                  │                  │
     │         ┌────────────────────┐      │
     │         │ 使用 child_token() │      │
     │         │ 实现级联取消       │      │
     │         └────────────────────┘      │
     │                  │                  │
     │ cancel()         │                  │
     │─────────────────▶│                  │
     │                  │ 自动取消         │
     │                  │─────────────────▶│
     │                  │                  │
```

#### SQ/EQ 通道设计

```
客户端 ──[Op]──→ tx_sub (bounded, cap=8) ──→ submission_loop
                                                   │
客户端 ←──[Event]── rx_event (unbounded) ←─────────┘
```

- **SQ（Submission Queue）**：**有界通道**，提供背压（backpressure），防止客户端发送过快
- **EQ（Event Queue）**：**无界通道**，保证事件不丢失，避免 Actor 阻塞

### 17.2 Command Pattern（Op 枚举）

所有用户操作被编码为 `Op` 枚举——这是经典 Command Pattern 的 Rust 实现：

```rust
// protocol.rs — 约 20 种命令变体
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
#[non_exhaustive]  // 允许未来扩展而不破坏下游
pub enum Op {
    // 用户消息
    UserInput { items, final_output_json_schema },
    UserTurn { cwd, approval_policy, sandbox_policy, items, ... },

    // 审批决策
    ExecApproval { id, decision },
    PatchApproval { id, decision },

    // 会话控制
    Interrupt,
    Shutdown,
    Undo,
    Compact,
    ThreadRollback { num_turns },

    // ...
}
```

**关键特性**：
- **可序列化**：通过 `serde` 支持跨进程传递（用于 MCP Server、App Server）
- **`#[non_exhaustive]`**：允许在不破坏 API 兼容性的情况下添加新命令
- **类型安全的分发**：`match` 穷举确保所有命令都有处理逻辑

### 17.3 Strategy Pattern（策略模式）

系统中多个维度使用策略模式实现可配置行为：

```text
┌─ 三大策略维度 ──────────────────────────────────────────────────────────────┐
│                                                                             │
│  ┌─────────────────────┐  ┌─────────────────────┐  ┌─────────────────────┐  │
│  │  SandboxPolicy      │  │  AskForApproval     │  │  ToolRuntime        │  │
│  │  沙箱策略            │  │  审批策略            │  │  工具运行时策略     │  │
│  └──┬──┬──┬──┬─────────┘  └──┬──┬──┬────────────┘  └──┬──┬──┬───────────┘  │
│     │  │  │  │               │  │  │                   │  │  │              │
└─────│──│──│──│───────────────│──│──│───────────────────│──│──│──────────────┘
      │  │  │  │               │  │  │                   │  │  │
      ▼  │  │  ▼               ▼  │  ▼                   ▼  │  ▼
┌──────┐ │  │ ┌──────┐  ┌──────┐ │ ┌───────┐   ┌──────────┐│ ┌──────────┐
│无限制│ │  │ │工作区│  │自动  │ │ │失败后 │   │Shell 执行││ │统一执行  │
│      │ │  │ │沙箱  │  │通过  │ │ │询问   │   │          ││ │          │
└──────┘ │  │ └──────┘  └──────┘ │ └───────┘   └──────────┘│ └──────────┘
         ▼  ▼                    ▼                         ▼
   ┌──────┐┌──────┐       ┌──────────┐             ┌──────────┐
   │只读  ││容器  │       │信任检查  │             │补丁应用  │
   │沙箱  ││沙箱  │       │          │             │          │
   └──────┘└──────┘       └──────────┘             └──────────┘
```

**ToolRuntime trait 组合**——策略模式与 trait 系统的结合：

```rust
// 工具运行时 = Approvable（审批策略）+ Sandboxable（沙箱策略）+ Run（执行策略）
pub(crate) trait ToolRuntime<Req, Out>: Approvable<Req> + Sandboxable {
    async fn run(
        &mut self, req: &Req,
        attempt: &SandboxAttempt<'_>,
        ctx: &ToolCtx,
    ) -> Result<Out, ToolError>;
}
```

### 17.4 Middleware / Pipeline Pattern（工具编排管道）

`ToolOrchestrator` 实现了一个类似中间件的执行管道，每个工具调用依次经过多个阶段：

```text
┌──────────────┐
│ 工具调用请求  │
└──────┬───────┘
       │
       ▼
┌─ Pipeline 阶段 ────────────────────────────────────────────────────────────┐
│                                                                            │
│  ┌───────────────────────────────────────┐                                 │
│  │ 1. 审批中间件                          │                                 │
│  │    exec_approval_requirement()         │                                 │
│  └──┬──────────────┬──────────────────┬──┘                                 │
│     │ Skip         │ NeedsApproval   │ Forbidden                           │
│     │              ▼                 └──────────────────────▶ ┌──────┐     │
│     │  ┌───────────────────────────────┐                     │ 拒绝  │     │
│     │  │ 2. 审批缓存检查               │                     └──▲───┘     │
│     │  │    ApprovalStore.check()      │                        │          │
│     │  └──┬───────────────────────┬───┘                        │          │
│     │     │ 缓存命中              │ 缓存未命中                  │          │
│     │     │                      ▼                             │          │
│     │     │              ┌────────────────┐                    │          │
│     │     │              │ 请求用户审批    │                    │          │
│     │     │              └──┬──────────┬──┘                    │          │
│     │     │       Approved  │          │ Denied                │          │
│     │     │                 │          └────────────────────────┘          │
│     ▼     ▼                 ▼                                             │
│  ┌───────────────────────────────────────┐                                 │
│  │ 3. 沙箱选择                            │                                 │
│  │    SandboxManager.select_initial()    │                                 │
│  └──────────────────┬────────────────────┘                                 │
│                     ▼                                                      │
│  ┌───────────────────────────────────────┐                                 │
│  │ 4. 首次执行                            │                                 │
│  │    tool.run(attempt=sandbox)          │                                 │
│  └──┬──────────────────────────────┬─────┘                                 │
│     │ 成功                         │ SandboxDenied                         │
│     │                              ▼                                       │
│     │   ┌────────────────────────────────────────┐                         │
│     │   │ 5. 沙箱降级重试                         │                         │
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

### 17.5 State Machine Pattern（状态机模式）

#### Agent 状态机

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

状态转换由事件驱动，通过 `agent_status_from_event()` 函数映射：

```rust
pub(crate) fn agent_status_from_event(msg: &EventMsg) -> Option<AgentStatus> {
    match msg {
        EventMsg::TurnStarted(_)  => Some(AgentStatus::Running),
        EventMsg::TurnComplete(ev) => Some(AgentStatus::Completed(...)),
        EventMsg::TurnAborted(ev)  => Some(AgentStatus::Errored(...)),
        EventMsg::ShutdownComplete => Some(AgentStatus::Shutdown),
        _ => None,  // 非状态转换事件
    }
}
```

### 17.6 Builder Pattern（构建器模式）

多个复杂对象使用 Builder 模式构建：

```rust
// ConfigBuilder — 分层配置构建
let config = ConfigBuilder::new()
    .codex_home(home_path)
    .cli_overrides(vec![("model".into(), "o4-mini".into())])
    .harness_overrides(overrides)
    .build()?;

// ToolRegistryBuilder — 工具注册表构建
let mut builder = ToolRegistryBuilder::new();
builder.push_spec(shell_spec);
builder.register_handler("shell".into(), shell_handler);
let (specs, registry) = builder.build();
```

### 17.7 Interior Mutability（内部可变性模式）

Codex 大量使用 Rust 的内部可变性模式，在保证线程安全的前提下实现共享可变状态：

```text
┌─ 按使用场景选择 ──────────────────────────────────────────────────────────────┐
│                                                                               │
│  ┌──────────────────┐         ┌──────────────────────────────────────────┐    │
│  │ 读多写少          │────────▶│ Arc<RwLock<T>>  (mcp_connection_manager) │    │
│  └──────────────────┘         └──────────────────────────────────────────┘    │
│  ┌──────────────────┐         ┌──────────────────────────────────────────┐    │
│  │ 频繁修改          │────────▶│ Arc<Mutex<T>>   (active_turn, state)     │    │
│  └──────────────────┘         └──────────────────────────────────────────┘    │
│  ┌──────────────────┐         ┌──────────────────────────────────────────┐    │
│  │ 性能热路径 (无锁) │────────▶│ ArcSwap<T>      (exec_policy)            │    │
│  └──────────────────┘         └──────────────────────────────────────────┘    │
│  ┌──────────────────┐         ┌──────────────────────────────────────────┐    │
│  │ 简单计数          │────────▶│ AtomicU64       (next_id)                │    │
│  └──────────────────┘         └──────────────────────────────────────────┘    │
│  ┌──────────────────┐         ┌──────────────────────────────────────────┐    │
│  │ 状态广播          │────────▶│ watch::Sender/Receiver (agent_status)    │    │
│  └──────────────────┘         └──────────────────────────────────────────┘    │
│                                                                               │
└───────────────────────────────────────────────────────────────────────────────┘
```

**SessionServices 中的实际选择**：

| 字段 | 同步原语 | 选择原因 |
|------|---------|---------|
| `mcp_connection_manager` | `Arc<RwLock<>>` | 连接池读多写少 |
| `tool_approvals` | `Mutex<ApprovalStore>` | 短暂持锁，写频繁 |
| `exec_policy` | `ArcSwap<Policy>` | 读取极频繁，写入稀少 |
| `rollout` | `Mutex<Option<>>` | 可选资源的独占访问 |
| `agent_status` | `watch::channel` | 一写多读的状态广播 |

### 17.8 CancellationToken 级联

```text
┌──────────────────────────────────┐
│ 根 CancellationToken (Session级) │
└──────┬────────────────────┬──────┘
       │                    │
       ▼                    ▼
┌──────────────────┐  ┌──────────────────┐
│ Task Token       │  │ 子 Agent Token   │
│ (当前轮次)        │  └────────┬─────────┘
└────────┬─────────┘           │
         │                     ▼
         ▼              ┌──────────────────┐
┌──────────────────┐    │ 嵌套 Agent Token │
│ 工具执行 Token   │    └──────────────────┘
└──────────────────┘

cancel() ──▶ 所有子 Token 自动取消
```

```rust
// 创建子 Token — 父取消自动级联
let cancel_token = CancellationToken::new();
let child_token = cancel_token.child_token();      // 子 Agent
let task_token = cancel_token.child_token();        // 任务
let tool_token = task_token.child_token();          // 工具执行

cancel_token.cancel();  // 全部级联取消
```

### 17.9 Dependency Injection（依赖注入）

`SessionServices` 作为依赖容器，集中管理所有服务依赖：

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

所有依赖在 Session 创建时一次性注入，之后通过 `Arc` 共享引用传递给各子系统。这使得：
- 依赖关系一目了然
- 便于测试时替换 mock 实现
- 避免全局单例

### 17.10 ArcSwap 无锁更新

执行策略使用 `ArcSwap` 实现无锁的运行时热更新——读取路径零开销，写入路径原子替换：

```rust
pub struct ExecPolicyManager {
    policy: ArcSwap<Policy>,  // 读取无锁，写入原子替换
}

// 读取（热路径，零锁开销）
let current = self.policy.load();

// 更新（原子替换，不阻塞读者）
self.policy.store(Arc::new(new_policy));
```

### 17.11 纵深防御（Defense in Depth）

安全系统采用多层防御策略，任何单一层被突破不会导致系统完全失守：

```
1. 执行策略 ─── 命令级别过滤（白名单/黑名单）
2. 审批系统 ─── 用户确认危险操作
3. 进程加固 ─── 禁用 ptrace/core dump
4. 文件系统沙箱 ─── 限制读写范围
5. 网络隔离 ─── seccomp/Seatbelt 阻断网络调用
6. SSRF 防护 ─── 网络代理阻断私有 IP
7. 输出限制 ─── 截断大输出（1 MiB）
8. 超时保护 ─── 默认 10 秒执行限制
```

### 17.12 错误处理模式

Codex 使用 `thiserror` 构建分层错误类型，并区分**可重试**与**不可重试**错误：

```rust
#[derive(Error, Debug)]
pub enum CodexErr {
    #[error("stream disconnected: {0}")]
    Stream(String, Option<Duration>),    // 包含重试延迟建议

    #[error("sandbox error: {0}")]
    Sandbox(#[from] SandboxErr),         // 自动从子错误转换

    #[error(transparent)]
    Io(#[from] io::Error),               // 透明传播 IO 错误
    // ...
}

impl CodexErr {
    pub fn is_retryable(&self) -> bool {
        matches!(self, CodexErr::Stream(..))  // 仅流断开可重试
    }
}
```

### 17.13 设计模式总览

```text
┌─ 架构模式 ─────────────────────────────────────────────────────────────────┐
│  ┌─────────────────────┐  ┌─────────────────────┐  ┌───────────────────┐  │
│  │ Actor Model         │  │ Command Pattern     │  │ Dependency        │  │
│  │ 核心通信架构         │  │ Op 枚举              │  │ Injection         │  │
│  └──────────┬──────────┘  └──────────┬──────────┘  │ SessionServices   │  │
│             │                        │             └───────────────────┘  │
└─────────────│────────────────────────│───────────────────────────────────┘
              │                        │
              ▼                        ▼
┌─ 行为模式 ──────────────────────────────────────────────────────────────────┐
│  ┌─────────────────────────────┐  ┌──────────────────┐  ┌──────────────┐  │
│  │ Strategy Pattern            │  │Middleware Pipeline│  │ State Machine│  │
│  │ Sandbox / Approval / Runtime│  │ToolOrchestrator  │  │ AgentStatus  │  │
│  └──────────────┬──────────────┘  └──────────────────┘  └──────────────┘  │
└─────────────────│────────────────────────────────────────────────────────┘
                  │
                  ▼
┌─ 安全模式 ──────────────────┐   ┌─ 创建模式 ────────────────┐
│  ┌────────────────────────┐ │   │  ┌──────────────────────┐ │
│  │ Defense in Depth       │ │   │  │ Builder Pattern      │ │
│  │ 8 层纵深防御            │ │   │  │ Config / ToolRegistry│ │
│  └────────────────────────┘ │   │  └──────────────────────┘ │
└─────────────────────────────┘   └───────────────────────────┘

┌─ 并发模式 ──────────────────────────────────────────────┐
│  ┌──────────────────────────────┐  ┌─────────────────┐  │
│  │ Interior Mutability          │  │CancellationToken│  │
│  │ Arc+Mutex / ArcSwap / watch  │  │ 级联取消         │  │
│  └──────────────────────────────┘  └─────────────────┘  │
└─────────────────────────────────────────────────────────┘

关系: Actor ──▶ Command ──▶ Pipeline ──▶ Strategy ──▶ Defense
       │
       └──▶ CancellationToken
```

---

## 18. 总结

OpenAI Codex 是一个**工程质量极高的 AI 编码代理**，其架构展现了多项优秀的设计理念：

### 架构亮点

1. **极致的模块化**：54 个 Rust crate，各司其职，边界清晰
2. **安全第一**：多平台原生沙箱 + 分级审批 + 进程加固 + 网络隔离
3. **异步优先**：基于 Tokio 的全异步架构，流式处理 LLM 响应
4. **协议驱动**：SQ/EQ 消息模式解耦前端与核心引擎
5. **可扩展性**：MCP 协议支持、动态工具注册、技能系统
6. **渐进式信任**：从全手动审批到全自动执行的连续谱

### 技术特色

| 方面 | 实现 |
|------|------|
| 核心语言 | Rust 2024 edition，严格 Clippy 规则 |
| 异步模型 | Tokio + async-channel + CancellationToken |
| 终端 UI | Ratatui + crossterm，支持 Markdown 渲染 |
| 沙箱 | Seatbelt (macOS) / Landlock+seccomp (Linux) / RestrictedToken (Windows) |
| 通信 | SQ/EQ 模式，JSON-RPC (MCP)，WebSocket (App Server) |
| 持久化 | JSONL 会话日志 + SQLite 状态存储 |
| 构建 | Bazel + Cargo + pnpm 三系统协作 |
| 分发 | npm 包内嵌 6 平台原生二进制 |
| 可观测性 | OpenTelemetry + Sentry + tracing |

该项目是学习**如何在 Rust 中构建生产级 AI 代理系统**的优秀范例。
