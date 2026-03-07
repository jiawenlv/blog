---
title: "OpenCode 架构分析文档"
pubDatetime: 2026-03-04T10:00:00Z
description: "OpenCode TUI AI 编码助手的全面架构分析"
tags: ["open-code", "architecture", "source-code-analysis"]
lang: zh
translationKey: "open-code-arch"
---

# OpenCode 架构分析文档

## 1. 项目概述

OpenCode 是一个**开源的 AI 编程助手**，类似于 Claude Code，但具有以下核心差异点：

- **100% 开源**
- **不绑定任何特定 LLM 供应商**（支持 Anthropic、OpenAI、Google、Bedrock、本地模型等 20+ 提供商）
- **内置 LSP 支持**
- **TUI 优先**，使用 SolidJS + [opentui](https://github.com/sst/opentui) 构建终端 UI
- **客户端/服务端分离架构**，支持 TUI、Web、Desktop 多种前端

**技术栈**: TypeScript, Bun, SolidJS, Hono, Tauri, SST (Cloudflare), Zod, Vercel AI SDK

---

## 2. Monorepo 整体结构

```
opencode/
├── packages/
│   ├── opencode/       # 核心包：业务逻辑 + API 服务器 + TUI
│   ├── app/            # Web UI (SolidJS SPA)
│   ├── desktop/        # 桌面应用 (Tauri 封装 app)
│   ├── web/            # 营销官网 (opencode.ai)
│   ├── ui/             # 共享 UI 组件库
│   ├── sdk/            # JavaScript SDK (@opencode-ai/sdk)
│   ├── plugin/         # 插件 SDK (@opencode-ai/plugin)
│   ├── console/        # 云端控制台 (SaaS 管理界面)
│   ├── enterprise/     # 企业版功能
│   ├── identity/       # 认证服务 (OpenAuth)
│   ├── function/       # Serverless 函数
│   ├── slack/          # Slack 集成
│   ├── util/           # 共享工具库
│   └── script/         # 构建脚本
├── infra/              # SST 基础设施定义 (Cloudflare)
├── specs/              # 测试规格
├── themes/             # 主题定义
└── sst.config.ts       # SST 配置入口
```

```text
┌─────────────────────────────────────────────────────────────┐
│                       用户界面层                             │
│  ┌──────────────┐ ┌──────────────┐ ┌────────────┐ ┌───────┐ │
│  │ TUI (终端 UI) │ │  Web App     │ │Desktop App │ │  CLI  │ │
│  │ opentui +    │ │  SolidJS SPA │ │  Tauri     │ │opencode│ │
│  │ SolidJS      │ │              │ │            │ │  run  │ │
│  └──────┬───────┘ └──────┬───────┘ └─────┬──────┘ └───┬───┘ │
└─────────┼────────────────┼───────────────┼─────────────┼─────┘
          │                │               │             │
          │         ┌──────▼───────────────▼──────┐      │
          │         │      SDK 层                  │      │
          │         │  @opencode-ai/sdk            │      │
          │         │  TypeScript Client           │      │
          │         └──────────────┬───────────────┘      │
          │                       │                       │
┌─────────▼───────────────────────▼───────────────────────▼─────┐
│                 核心服务层 (packages/opencode)                  │
│              Hono HTTP Server (REST API + SSE)                │
└───────────────────────────┬───────────────────────────────────┘
                            │
               ┌────────────▲────────────┐
               │                         │
┌──────────────┴──────────────────────────┴──────┐
│                 云服务 (可选)                    │
│  ┌────────┐   ┌────────┐   ┌──────────┐       │
│  │ 控制台  │   │  认证   │   │  企业版   │       │
│  └────────┘   └────────┘   └──────────┘       │
└────────────────────────────────────────────────┘
```

---

## 3. 核心包架构 (`packages/opencode`)

这是整个项目的核心，包含所有业务逻辑。它既是 API 服务器，也包含 TUI 客户端。

### 3.1 目录结构

```
packages/opencode/src/
├── index.ts            # CLI 入口 (yargs)
├── cli/                # CLI 命令与 TUI
│   ├── cmd/            # 各命令实现
│   │   ├── run.ts      # opencode run (非交互模式)
│   │   ├── serve.ts    # opencode serve (无头服务器)
│   │   ├── web.ts      # opencode web (启动 Web UI)
│   │   ├── tui/        # TUI 交互界面 (SolidJS)
│   │   └── ...
│   ├── bootstrap.ts    # 启动引导
│   └── ui.ts           # CLI 输出工具
├── server/             # HTTP API 服务器 (Hono)
│   ├── server.ts       # 服务器核心
│   └── routes/         # 路由定义
├── session/            # 会话管理 (核心业务)
│   ├── index.ts        # Session CRUD
│   ├── prompt.ts       # 提示处理 (SessionPrompt)
│   ├── llm.ts          # LLM 调用封装
│   ├── processor.ts    # 流式响应处理
│   ├── compaction.ts   # 上下文压缩
│   ├── message-v2.ts   # 消息模型
│   ├── system.ts       # 系统提示词
│   ├── instruction.ts  # 指令加载
│   └── ...
├── agent/              # Agent 定义与管理
│   ├── agent.ts        # Agent 配置
│   └── prompt/         # 各 Agent 的系统提示词
├── provider/           # LLM 提供商适配
│   ├── provider.ts     # 多提供商管理
│   ├── models.ts       # models.dev 模型数据库
│   ├── transform.ts    # 提供商特定参数转换
│   └── sdk/            # 特殊 SDK (如 Copilot)
├── tool/               # 工具系统
│   ├── tool.ts         # 工具抽象定义
│   ├── registry.ts     # 工具注册表
│   ├── bash.ts         # Bash 执行
│   ├── edit.ts         # 文件编辑
│   ├── read.ts         # 文件读取
│   ├── write.ts        # 文件写入
│   ├── glob.ts         # 文件搜索
│   ├── grep.ts         # 内容搜索
│   ├── task.ts         # 子任务 (子 Agent)
│   ├── webfetch.ts     # 网页抓取
│   ├── websearch.ts    # 网页搜索
│   └── ...
├── permission/         # 权限系统
│   └── next.ts         # 规则集匹配引擎
├── bus/                # 事件总线
│   ├── index.ts        # 实例级事件
│   ├── bus-event.ts    # 事件定义
│   └── global.ts       # 全局事件
├── storage/            # 持久化存储 (JSON 文件)
│   └── storage.ts      # 文件系统 KV 存储
├── config/             # 配置管理
│   └── config.ts       # 多层级配置合并
├── project/            # 项目管理
│   ├── project.ts      # 项目发现 (git root)
│   ├── instance.ts     # 实例上下文
│   └── state.ts        # 实例状态管理
├── mcp/                # MCP 协议集成
├── lsp/                # LSP 协议集成
├── plugin/             # 插件系统
├── skill/              # 技能 (斜杠命令)
├── command/            # 命令系统
├── snapshot/           # 快照 (文件变更追踪)
├── shell/              # Shell 执行
├── worktree/           # Git Worktree 管理
├── auth/               # 认证管理
├── ide/                # IDE 集成
└── util/               # 工具函数
```

### 3.2 核心模块关系图

```text
                    ┌──────────────────────┐
                    │     CLI 入口          │
                    │  index.ts + yargs    │
                    └──┬───────┬────────┬──┘
                       │       │        │
              ┌────────▼┐  ┌──▼─────┐ ┌▼────┐
              │RunCommand│  │ServeCmd│ │ TUI │
              └────┬─────┘  └──┬─────┘ └─────┘
                   │           │
           ┌───────▼──────┐    │
           │SDK (内部调用)  │    │
           └───────┬──────┘    │
                   │           │
              ┌────▼───────────▼────┐
              │   Server (Hono)     │
              └──┬──────────────┬───┘
                 │ REST API     │ SSE /event
          ┌──────▼──────┐  ┌───▼──────┐
          │   路由层      │  │ 事件总线  │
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
     │    提示处理       │      │
     └┬──┬──┬──┬──┬─────┘      │
      │  │  │  │  │            │
      │  │  │  │  └──────────────────────┐
      │  │  │  │               │         │
      │  │  │  │  ┌────────────▼──┐  ┌───▼──────────┐
      │  │  │  │  │  Session      │  │  Agent        │
      │  │  │  │  │  会话管理     │  │  智能体配置    │
      │  │  │  │  └──┬────────────┘  └───────────────┘
      │  │  │  │     │
      │  │  │  │  ┌──▼────────────┐
      │  │  │  │  │  Storage      │
      │  │  │  │  │  JSON文件存储  │
      │  │  │  │  └───────────────┘
      │  │  │  │
      │  │  │  └──┐
      │  │  │     │
      │  │  │  ┌──▼──────────────┐   ┌────────────────┐
      │  │  │  │ Compaction      │   │ Instruction    │
      │  │  │  │ 上下文压缩      │   │ 指令加载       │
      │  │  │  └─────────────────┘   └────────────────┘
      │  │  │
      │  │  └──────────────┐
      │  │                 │
  ┌───▼──▼───┐    ┌────────▼─────────┐
  │   LLM    │    │ SessionProcessor │
  │  模型调用 │    │    流式处理       │
  └───┬──────┘    └────────┬─────────┘
      │                    │
  ┌───▼──────────┐   ┌────▼──────────┐
  │  Provider    │   │  工具执行      │
  │ 多提供商适配  │   └──┬─────────┬──┘
  └───┬──────────┘      │         │
      │            ┌────▼────┐ ┌──▼──────────┐
  ┌───▼──────────┐ │ToolReg. │ │PermissionNext│
  │Vercel AI SDK │ └──┬──┬──┬┘ │ 权限检查     │
  └──────────────┘    │  │  │  └──────────────┘
                      │  │  │
         ┌────────────▼┐ │ ┌▼────────────┐
         │内置工具      │ │ │ 插件工具     │
         │bash,read,   │ │ └─────────────┘
         │edit...      │ │
         └─────────────┘ │
                   ┌─────▼──────┐
                   │ MCP 工具    │
                   └────────────┘
```

---

## 4. 核心子系统详解

### 4.1 CLI 入口与启动流程

**入口文件**: `src/index.ts`

使用 `yargs` 定义 CLI 命令体系：

```text
                    ┌──── (默认) TUI 交互
                    ├──── run    - 非交互执行
                    ├──── serve  - 无头服务器
                    ├──── web    - 启动 Web UI
 ┌──────────┐       ├──── auth   - 认证管理
 │ opencode ├───────┼──── agent  - Agent 管理
 └──────────┘       ├──── mcp    - MCP 管理
                    ├──── models - 模型列表
                    ├──── pr     - PR 管理
                    ├──── export - 导出
                    └──── import - 导入
```

**启动流程**:

1. `yargs` 解析参数，初始化日志
2. 对于 `serve` / TUI：调用 `bootstrap()` 初始化实例
3. `bootstrap()` → `Instance.provide()` → `Project.fromDirectory()` (通过 `.git` 确定项目 ID)
4. 实例化 Server，注册路由
5. TUI 模式：启动 opentui 渲染引擎；Serve 模式：`Bun.serve()` 监听端口

### 4.2 客户端/服务器架构

OpenCode 采用独特的**进程内 C/S 架构**：

```text
 用户        TUI/CLI      SDK Client    Hono Server    Session     LLM Provider
  │             │              │              │            │             │
  │ 输入消息    │              │              │            │             │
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
  │             │              │              │            │ 流式响应     │
  │             │              │              │◀─ ─ ─ ─ ─ ┤ (tokens)    │
  │             │              │              │ Bus.publish│             │
  │             │              │◀─ ─ ─ ─ ─ ─ ┤ (事件)     │             │
  │             │              │ SSE /event   │            │             │
  │             │◀─ ─ ─ ─ ─ ─ ┤              │            │             │
  │             │ 实时更新      │              │            │             │
  │◀─ ─ ─ ─ ─ ─┤              │              │            │             │
  │  显示响应   │              │              │            │             │
  │             │              │              │            │             │
```

关键特点：
- **TUI 模式**：Server 运行在同进程 Worker 线程中，SDK 通过直接函数调用 (`Server.App().fetch()`) 与之通信，无需网络
- **Serve 模式**：Server 通过 `Bun.serve()` 暴露 HTTP 端口，外部客户端通过 SDK 连接
- **Web/Desktop 模式**：Server 暴露端口，Web App / Desktop App 通过 SDK 连接
- **事件流**：所有状态变化通过 `SSE /event` 端点推送，客户端实时订阅

### 4.3 Session (会话系统)

会话是整个系统的核心业务实体。

```text
                  Session.create()
        [*] ──────────────────────▶ ┌─────────┐
                                    │ Created │
                                    └────┬────┘
                              初始化完成 │
                                    ┌────▼────┐   Session.remove()
                          ┌────────▶│  Idle   ├──────────────────▶ [*]
                          │         └────┬────┘
                          │  LLM        │ 收到用户消息
                          │  完成回复    │
                          │         ┌────▼────┐
                          ├─────────┤  Busy   │◀──────────────┐
                          │         └──┬───┬──┘               │
                          │            │   │                   │
                          │  LLM请求   │   │ 上下文超限        │ 压缩完成
                          │  工具调用   │   │                   │
                          │    ┌───────▼┐  │    ┌─────────────┴──┐
                          │    │ToolExec│◀─┼────┤  Compaction    │
                          │    └───┬──▲─┘  │    │  上下文压缩     │
                          │        │  │    │    └────────────────┘
                          │  权限   │  │ 允许执行
                          │  检查   │  │
                          │   ┌────▼──┴──┐
                          │   │PermCheck │
                          │   └────┬─────┘
                          │        │ 需要确认
                          │   ┌────▼─────┐
                          │   │ AskUser  │
                          │   └──┬───┬───┘
                          │      │   │
                  用户拒绝 │      │   │ 用户允许
                          └──────┘   └──────▶ ToolExec
```

**核心组件**:

| 组件 | 文件 | 职责 |
|---|---|---|
| `Session` | `session/index.ts` | 会话 CRUD、消息管理、分享、Fork |
| `SessionPrompt` | `session/prompt.ts` | 接收用户输入、编排 LLM 调用、处理工具循环 |
| `LLM` | `session/llm.ts` | 封装 Vercel AI SDK 的 `streamText()`，组装系统提示词和参数 |
| `SessionProcessor` | `session/processor.ts` | 处理 LLM 流式输出：文本、推理、工具调用、错误 |
| `SessionCompaction` | `session/compaction.ts` | 上下文窗口溢出时的压缩策略 (pruning + summarization) |
| `MessageV2` | `session/message-v2.ts` | 消息和消息部件的 Zod 类型定义 |
| `SystemPrompt` | `session/system.ts` | 根据模型选择不同的系统提示词模板 |
| `InstructionPrompt` | `session/instruction.ts` | 加载 AGENTS.md、opencode.md 等指令文件 |

**消息模型** (MessageV2):
- `User`: 用户消息（文本 + 文件附件）
- `Assistant`: AI 回复（包含 tokens 使用量、model/agent 信息）
- 消息部件 (Parts): `TextPart`, `ReasoningPart`, `ToolPart`, `FilePart`, `StepStartPart`, `StepFinishPart`

**上下文压缩策略**:
1. **Pruning (修剪)**: 保留最近 40K tokens 的工具输出，更早的工具调用结果被裁剪
2. **Compaction (压缩)**: 当总 token 超过模型上下文限制时，使用小模型生成对话摘要

### 4.4 Agent (智能体系统)

Agent 定义了 LLM 的行为模式和权限规则。

```text
┌──────────────────────────────────────────────────────────────┐
│                        内置 Agent                            │
│                                                              │
│  ┌─────────────────┐  ┌─────────────────┐                   │
│  │ build            │  │ plan             │   Primary        │
│  │ 默认 Agent       │  │ 只读模式         │                   │
│  │ 完全开发权限     │  │ 禁止编辑         │                   │
│  └────────┬────────┘  └────────┬────────┘                   │
│           │                    │                             │
│  ┌────────┴────────┐  ┌───────┴─────────┐                   │
│  │ general          │  │ explore          │   Subagent       │
│  │ 通用子 Agent     │  │ 探索子 Agent     │                   │
│  │ 多步骤任务       │  │ 代码搜索         │                   │
│  └────────┬────────┘  └────────┬────────┘                   │
│           │                    │                             │
│  ┌────────┴────────┐  ┌───────┴─────────┐  ┌──────────────┐ │
│  │ compaction       │  │ title            │  │ summary      │ │
│  │ 压缩 Agent       │  │ 标题生成         │  │ 摘要生成     │ │
│  │ (隐藏)           │  │ (隐藏)           │  │ (隐藏)       │ │
│  └─────────────────┘  └─────────────────┘  └──────────────┘ │
└──────────────────────────┬───────────────────────────────────┘
                           │
                           ▼
            ┌──────────────────────────────┐
            │         Agent 属性            │
            │  name: 名称                  │
            │  mode: primary | subagent    │
            │  permission: 权限规则集      │
            │  prompt: 系统提示词          │
            │  model: 可指定模型           │
            │  temperature / topP          │
            └──────────────────────────────┘
```

- **Primary Agent** (`build`, `plan`): 主交互 Agent，用户可用 Tab 键切换
- **Subagent** (`general`, `explore`): 由主 Agent 通过 `task` 工具调用的子 Agent
- **Hidden Agent** (`compaction`, `title`, `summary`): 内部使用的辅助 Agent
- Agent 可通过 `opencode.json` 配置文件自定义或新增

### 4.5 Provider (LLM 提供商)

提供商系统负责适配不同的 LLM API。

```text
  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  ┌──────────────────┐
  │ models.dev   │  │opencode.json │  │   Auth       │  │  Env             │
  │ 模型数据库    │  │provider 配置 │  │API Key/OAuth │  │ANTHROPIC_API_KEY │
  └──────┬───────┘  └──────┬───────┘  └──────┬───────┘  └────────┬─────────┘
         │  模型发现        │ 配置            │ 认证              │ 环境变量
         └────────┬────────┴────────┬────────┘                   │
                  │                 │                             │
             ┌────▼─────────────────▼─────────────────────────────▼──┐
             │                  Provider 管理器                      │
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
  │compatible (通用)  │  │ Cohere, Perplexity, TogetherAI, GitLab...      │
  └──────────────────┘  └──────────────────────────────────────────────────┘
```

**提供商加载优先级**:
1. 环境变量 (如 `ANTHROPIC_API_KEY`)
2. `opencode auth` 存储的凭证
3. 插件认证 (如 GitHub Copilot)
4. 自定义加载器 (`CUSTOM_LOADERS`)
5. 配置文件 (`opencode.json` 的 `provider` 字段)

**模型选择**: 使用 `models.dev` 作为模型信息数据库，提供成本、能力、上下文限制等元数据。

### 4.6 Tool (工具系统)

```text
                ┌──────────────────────────┐
                │     ToolRegistry         │
                │     工具注册中心          │
                └──┬─────┬─────┬───────┬───┘
                   │     │     │       │
        ┌──────────▼┐ ┌──▼───┐│  ┌────▼─────┐
        │ 自定义工具 │ │插件  ││  │ MCP 工具  │
        │.opencode/ │ │工具  ││  └──────────┘
        │ tools/    │ └──────┘│
        └───────────┘         │
                   ┌──────────▼─────────────────────────────────┐
                   │                内置工具                      │
                   │                                             │
                   │  bash ─────── Shell 命令执行                 │
                   │  read ─────── 文件读取                       │
                   │  edit ─────── 文件编辑 (search/replace)      │
                   │  write ────── 文件写入                       │
                   │  glob ─────── 文件模式搜索                   │
                   │  grep ─────── 内容搜索 (ripgrep)             │
                   │  task ─────── 子 Agent 任务                  │
                   │  webfetch ─── 网页抓取                       │
                   │  websearch ── 网页搜索                       │
                   │  codesearch ─ 代码搜索                       │
                   │  todowrite ── TODO 管理                      │
                   │  skill ────── 技能调用                       │
                   │  question ─── 向用户提问                     │
                   │  apply_patch ─ 应用补丁 (GPT-5)              │
                   │  plan_enter ── 进入计划模式                   │
                   │  plan_exit ─── 退出计划模式                   │
                   │  lsp ──────── LSP 诊断 (实验性)              │
                   │                                             │
                   └─────────────────────────────────────────────┘
```

**工具定义** (`Tool.define()`):
- `id`: 工具标识符
- `init()`: 初始化函数，返回 description、parameters (Zod schema)、execute 函数
- 自动输出截断 (`Truncate.output()`)
- 自动参数校验 (Zod parse)

**工具条件加载**:
- `apply_patch` vs `edit`/`write`: GPT-5 系列使用 apply_patch，其他使用 edit/write
- `websearch`/`codesearch`: 仅 opencode provider 或启用 flag 时可用
- `question`: 仅 app/cli/desktop 客户端可用
- `lsp`: 实验性功能，需 flag 启用

### 4.7 Permission (权限系统)

```text
  ┌──────────────┐
  │ 工具执行请求  │
  └──────┬───────┘
         │
  ┌──────▼───────────────┐
  │PermissionNext.check()│
  └──────┬───────────────┘
         │
  ┌──────▼───────────────┐
  │ 规则匹配              │
  │(permission+glob pat) │
  └──┬──────┬─────────┬──┘
     │      │         │
     │allow │deny     │ask
     │      │         │
     │  ┌───▼────┐  ┌─▼──────────────┐
     │  │拒绝执行 │  │ 提示用户确认    │
     │  └────▲───┘  └─┬──────┬───────┘
     │       │         │      │
     │       │ 拒绝    │允许  │总是允许
     │       │         │      │
     │       └─────────┤   ┌──▼────────┐
     │                 │   │ 记住规则   │
     │                 │   └──┬────────┘
     │                 │      │
  ┌──▼─────────────────▼──────▼──┐
  │          直接执行              │
  └──────────────────────────────┘

  ┌──────────────────────────────┐
  │     规则来源 (按优先级)       │
  │  1. 默认规则                 │
  │  2. Agent 规则               │
  │  3. 用户配置 (opencode.json) │
  │  4. 会话级规则               │
  └──────────────────────────────┘
```

**权限规则 (`PermissionNext.Rule`)**:
```typescript
{
  permission: string  // 工具 ID，如 "bash", "edit", "read"
  pattern: string     // Glob 模式，如 "*.env", "src/**"
  action: "allow" | "deny" | "ask"
}
```

规则合并策略：**后定义的规则优先**（通过数组拼接实现 `merge()`），每个 Agent 有自己的权限规则集。

### 4.8 Event Bus (事件总线)

```text
┌───────────────────────────────────────────────────┐
│                   事件发布者                        │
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
│     实例级事件总线            ├─────▶│   客户端    │
│                              │      │            │
└──────────▲───────────────────┘      └────────────┘
           │                      SSE /event
┌──────────┴───────────┐
│      GlobalBus       │
│    跨实例事件         │
└──────────────────────┘
```

- **Bus** (实例级): 基于 `Map<eventType, callback[]>` 的发布/订阅模式
- **GlobalBus** (全局): 使用 Node.js EventEmitter，用于跨实例通信
- **SSE 端点** (`/event`): Server 订阅 Bus 所有事件，通过 SSE 推送给客户端

### 4.9 Storage (存储层)

```text
  ┌───────────────────────┐        ┌────────────┐
  │      Storage          │        │            │
  │  JSON 文件 KV 存储     ├───────▶│  文件系统   │
  └───┬───────────────────┘        └────────────┘
      │
      │  存储结构
      │
      ├──▶ session/{projectID}/{sessionID}.json
      ├──▶ message/{sessionID}/{messageID}.json
      ├──▶ part/{messageID}/{partID}.json
      ├──▶ project/{projectID}.json
      ├──▶ auth.json
      └──▶ share/{sessionID}.json
```

- **纯 JSON 文件存储**，无数据库依赖
- 路径格式: `~/.local/share/opencode/storage/{key1}/{key2}/.../{keyN}.json`
- 支持读写锁 (`Lock.read()`, `Lock.write()`)
- 内置迁移系统 (`MIGRATIONS[]`)
- 操作: `read<T>()`, `write<T>()`, `update<T>()`, `remove()`, `list()`

### 4.10 Config (配置系统)

```text
  配置源 (低 ──▶ 高优先级)

  1. .well-known/opencode (组织默认)          ──┐
  2. ~/.config/opencode/opencode.json (用户)   ──┤
  3. OPENCODE_CONFIG 环境变量 (自定义路径)      ──┤
  4. ./opencode.json (项目级)                  ──┼──▶ mergeDeep() ──▶ 最终 Config
  5. .opencode/ 目录 (agents, commands, ...)   ──┤
  6. OPENCODE_CONFIG_CONTENT (内联配置)         ──┤
  7. /etc/opencode (企业管理, 最高优先级)        ──┘
```

支持的配置项包括：模型选择、提供商配置、Agent 定义、权限规则、插件列表、LSP 服务器、Formatter、MCP 服务器、主题等。

### 4.11 Project & Instance (项目与实例管理)

```text
  ┌──────────┐  查找 .git   ┌─────────────────────────────┐
  │ 工作目录  ├─────────────▶│ Project                     │
  └──────────┘              │ 项目标识 (git root commit)   │
                            └──────────────┬──────────────┘
                                           │
                                   ┌───────▼────────┐
                                   │   Instance     │
                                   │   运行时实例    │
                                   └───┬────────┬───┘
                                       │        │
                          上下文注入    │        │
                     ┌─────────────────┘        │
                     │                          │
          ┌──────────▼──────────┐    ┌──────────▼──────────────┐
          │ AsyncLocalStorage   │    │ Instance.state()        │
          │ Context.create()    │    │ 实例级状态工厂           │
          └─────────────────────┘    └──┬──┬──┬──┬──┬──────────┘
                                        │  │  │  │  │
                              ┌─────────┘  │  │  │  └─────────┐
                              │      ┌─────┘  │  └─────┐      │
                              ▼      ▼        ▼        ▼      ▼
                        ┌───────┐┌──────┐┌────────┐┌──────┐┌──────┐
                        │Session││ Bus  ││Provider││Config││ Tool │
                        │ 状态  ││ 订阅 ││  缓存  ││ 缓存 ││ 注册 │
                        └───────┘└──────┘└────────┘└──────┘└──────┘
```

- **Project**: 通过 git root commit hash 唯一标识一个项目
- **Instance**: 使用 `AsyncLocalStorage` 实现请求级上下文注入
- **Instance.state()**: 工厂函数，创建与实例绑定的懒初始化状态，实例销毁时自动清理

### 4.12 MCP (Model Context Protocol)

集成 MCP SDK (`@modelcontextprotocol/sdk`)，支持：
- 通过 `opencode.json` 配置 MCP 服务器
- 支持 stdio 和 SSE 两种传输方式
- MCP 工具自动注册到 ToolRegistry
- OAuth 认证支持

### 4.13 LSP (Language Server Protocol)

内置 LSP 客户端，可自动启动语言服务器并获取：
- 代码诊断信息 (errors/warnings)
- 代码补全
- 符号定义/引用

LSP 服务器通过 `opencode.json` 的 `lsp` 字段配置。

### 4.14 Plugin (插件系统)

```text
                  ┌──────────────────┐
                  │   Plugin 系统     │
                  └──┬──┬──┬──┬──┬───┘
                     │  │  │  │  │
          ┌──────────┘  │  │  │  └──────────────┐
          │             │  │  │                  │
          ▼             │  │  │                  ▼
  ┌───────────────┐     │  │  │        ┌────────────────┐
  │ npm 包插件     │     │  │  │        │ 本地插件        │
  │ opencode.json │     │  │  │        │.opencode/      │
  │ plugins       │     │  │  │        │ plugins/       │
  └───────────────┘     │  │  │        └────────────────┘
                        │  │  │
       提供             │  │  │ Hook
  ┌─────────────────────┘  │  └─────────────────────┐
  │              提供       │              Hook      │
  ▼                        ▼                        ▼
┌──────────┐  ┌────────────────┐  ┌──────────────────────┐
│ 自定义工具│  │ 认证加载器      │  │ system prompt 转换    │
└──────────┘  └────────────────┘  │ chat 参数修改         │
                                  └──────────────────────┘
```

---

## 5. 前端架构

### 5.1 TUI (终端 UI)

- 位于 `packages/opencode/src/cli/cmd/tui/`
- 使用 **opentui** (SST 团队开发的终端 UI 框架) + **SolidJS**
- 包含: 路由系统、组件库、主题系统、上下文管理
- 通过 `Bun.serve()` 在 Worker 线程启动 Server，TUI 进程直接函数调用

### 5.2 Web App (`packages/app`)

- **SolidJS** 单页应用
- 使用 `@solidjs/start` (SSR 框架)
- 通过 `@opencode-ai/sdk` 与 Server 通信
- 共享 `packages/ui` 的组件
- Tailwind CSS 样式

### 5.3 Desktop App (`packages/desktop`)

- **Tauri v2** (Rust) 封装 Web App
- 前端复用 `packages/app` 代码
- 支持 macOS (Intel/ARM), Windows, Linux

### 5.4 前端通信流

```text
 UI (TUI/Web/        @opencode-ai/       SSE /event        REST API
  Desktop)               sdk
     │                    │                   │                 │
     │createOpencodeClient│                   │                 │
     ├───────────────────▶│                   │                 │
     │                    │ GET /event        │                 │
     │                    │  (建立连接)        │                 │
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
     │                    │   ┌───── 流式响应循环 ─────┐         │
     │                    │   │                       │         │
     │                    │◀──┼─ message.part.updated  │         │
     │◀─ ─ ─ ─ ─ ─ ─ ─ ─ ┤   │   (text delta)        │         │
     │   实时渲染          │   │                       │         │
     │                    │◀──┼─ message.part.updated  │         │
     │◀─ ─ ─ ─ ─ ─ ─ ─ ─ ┤   │   (tool call)         │         │
     │   显示工具执行      │   │                       │         │
     │                    │   └───────────────────────┘         │
     │                    │                   │                 │
     │                    │◀─ ─ ─ ─ ─ ─ ─ ─ ─┤                 │
     │                    │ session.status    │                 │
     │◀─ ─ ─ ─ ─ ─ ─ ─ ─ ┤ (idle)           │                 │
     │   完成             │                   │                 │
     │                    │                   │                 │
```

---

## 6. 数据流与核心流程

### 6.1 用户发送消息的完整流程

```text
  ┌──────────────────┐
  │  用户输入消息      │
  └────────┬─────────┘
           ▼
  ┌──────────────────────────────┐
  │ SDK 调用                     │
  │ POST /session/:id/prompt     │
  └────────┬─────────────────────┘
           ▼
  ┌──────────────────┐
  │SessionPrompt     │
  │  .chat()         │
  └────────┬─────────┘
           ▼
  ┌──────────────────┐
  │创建 User Message │
  └────────┬─────────┘
           ▼
  ┌──────────────────────────┐
  │加载系统提示词              │
  │(SystemPrompt+Instruction)│
  └────────┬─────────────────┘
           ▼
  ┌──────────────────────────┐
  │构建工具集                 │
  │(ToolRegistry.tools())    │
  └────────┬─────────────────┘
           ▼
  ┌──────────────────────────┐
  │创建 SessionProcessor     │
  └────────┬─────────────────┘
           ▼
  ┌──────────────────────────┐◀───────────────────────────┐
  │ LLM.stream()             │                            │
  │(Vercel AI SDK streamText)│                            │
  └────────┬─────────────────┘                            │
           ▼                                              │
    ┌──────────────┐                                      │
    │LLM 输出类型?  │                                      │
    └──┬─────┬───┬─┘                                      │
       │     │   │                                        │
  text-│     │   │tool-call                               │
  delta│     │   │                                        │
       │     │   ▼                                        │
       │     │ ┌──────────────┐                           │
       │     │ │  权限检查     │                           │
       │     │ └──┬─────┬───┬─┘                           │
       │     │    │     │   │                              │
       │     │ allow  ask  deny                           │
       │     │    │     │   │                              │
       │     │    │     ▼   │                              │
       │     │    │  ┌──────────────────┐                  │
       │     │    │  │发布 permission   │                  │
       │     │    │  │.asked 等待回复   │                  │
       │     │    │  └──┬──────────┬───┘                  │
       │     │    │  approve    reject                    │
       │     │    │     │         │                        │
       │     │    ▼     ▼         ▼                        │
       │     │  ┌─────────┐  ┌──────────┐                 │
       │     │  │ 执行工具 │  │返回拒绝   │                 │
       │     │  └────┬────┘  │消息       │                 │
       │     │       │       └──────────┘                 │
       │     │       ▼                                    │
       │     │  ┌──────────────┐                          │
       │     │  │ 保存工具结果  │                          │
       │     │  └────┬─────────┘                          │
       │     │       ▼                                    │
       │     │  ┌──────────────────┐                      │
       │     │  │还有更多工具调用?  │                      │
       │     │  └──┬───────────┬──┘                      │
       │     │     │ 是        │ 否                       │
       │     │     │           ▼                          │
       │     │     │     ┌─────────────┐                  │
       │     │     │     │ 上下文溢出?  │                  │
       │     │     │     └──┬───────┬──┘                  │
       │     │     │        │ 是    │ 否                   │
       │     │     │        ▼       │                      │
       │     │     │  ┌───────────┐ │                      │
       │     │     │  │Compaction │ │                      │
       │     │     │  │上下文压缩  │ │                      │
       │     │     │  └─────┬─────┘ │                      │
       │     │     │        │       │                      │
       │     │     └────────┼───────┼──────────────────────┘
       │     │              │       │
       │ reasoning-delta    │       │
       │     │              │       │
       ▼     ▼              │       ▼
  ┌────────────────────┐    │  ┌──────────┐
  │累积文本/推理        │    │  │  完成     │
  │发布 Part 事件       │    │  └────┬─────┘
  └─────────┬──────────┘    │       ▼
            │               │  ┌──────────────────────────┐
            └───────────────┼─▶│ 生成标题 (如果是新会话)    │
                            │  └────────┬─────────────────┘
                            │          ▼
                            │  ┌──────────────────────────┐
                            │  │ 生成摘要 (diff)           │
                            │  └────────┬─────────────────┘
                            │          ▼
                            │  ┌──────────────────────────┐
                            │  │发布 session.status = idle │
                            │  └──────────────────────────┘
                            │
```

### 6.2 子 Agent (Task) 执行流程

```text
  主 Agent         TaskTool        子 Session          LLM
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
     │                │                │   流式响应      │
     │                │                │                │
     │                │                ├──┐             │
     │                │                │  │ 工具调用循环 │
     │                │                │◀─┘             │
     │                │                │                │
     │                │◀─ ─ ─ ─ ─ ─ ─ ┤                │
     │                │  最终文本结果   │                │
     │◀─ ─ ─ ─ ─ ─ ─ ┤                │                │
     │  返回工具输出   │                │                │
     │                │                │                │
```

---

## 7. 云服务架构 (可选)

```text
┌──────────────────────────────────────────────────────┐
│                  SST on Cloudflare                    │
│                                                      │
│  ┌──────────────────┐    ┌────────────────────────┐  │
│  │ app.opencode.ai  │    │ console.opencode.ai    │  │
│  │  (Web App CDN)   │    │   (管理控制台)          │  │
│  └──────────────────┘    └────┬───────────┬───────┘  │
│                               │           │          │
│                               ▼           ▼          │
│  ┌────────────────────────┐  ┌────────────────────┐  │
│  │ identity.opencode.ai   │  │ Cloudflare Workers │  │
│  │   (OpenAuth 认证)      │  │   (API 函数)       │  │
│  └────────────────────────┘  └──┬──────┬──────┬───┘  │
│                                 │      │      │      │
└─────────────────────────────────┼──────┼──────┼──────┘
                                  │      │      │
                    ┌─────────────┘      │      └────────────┐
                    │                    │                    │
                    ▼                    ▼                    ▼
         ┌──────────────────┐ ┌──────────────────┐ ┌─────────────────┐
         │  PlanetScale     │ │   Stripe         │ │   AWS S3        │
         │   (数据库)       │ │    (支付)         │ │    (存储)       │
         └──────────────────┘ └──────────────────┘ └─────────────────┘

                          外部服务
```

---

## 8. 设计模式与架构特点

### 8.1 TypeScript Namespace 模式

整个项目广泛使用 TypeScript `namespace` 而非 `class` 来组织代码：

```typescript
export namespace Session {
  export const Info = z.object({...})  // Zod schema 即类型
  export type Info = z.output<typeof Info>

  export const Event = {
    Created: BusEvent.define("session.created", ...),
  }

  export async function create(...) { ... }
  export async function get(...) { ... }
}
```

优点: 避免 class 实例化开销，函数式组织，Zod schema 统一类型定义和运行时校验。

### 8.2 `fn()` 函数包装器

```typescript
export const create = fn(
  z.object({ title: z.string().optional() }),
  async (input) => { ... }
)
```

所有对外暴露的函数使用 `fn()` 包装，自动进行 Zod 参数校验。

### 8.3 `Instance.state()` 状态工厂

```typescript
const state = Instance.state(async () => {
  // 懒初始化，绑定到实例生命周期
  return { providers, models }
})
```

每个模块通过 `Instance.state()` 创建实例级缓存状态，实例销毁时自动清理。

### 8.4 事件驱动解耦

所有状态变化通过 `Bus.publish()` 发布事件，客户端通过 SSE 订阅，实现前后端完全解耦。

### 8.5 Zod 贯穿全栈

- **类型定义**: `z.object()` 同时作为 TypeScript 类型和运行时 schema
- **API 校验**: Hono 路由使用 `validator("json", schema)` 自动校验请求
- **OpenAPI 生成**: 通过 `hono-openapi` 自动生成 API 文档
- **SDK 生成**: 基于 OpenAPI spec 自动生成客户端 SDK

---

## 9. 关键依赖关系

| 依赖 | 用途 |
|---|---|
| `ai` (Vercel AI SDK v5) | 核心 LLM 调用抽象层 |
| `hono` | HTTP 服务器框架 |
| `solid-js` + `@opentui/solid` | TUI 渲染引擎 |
| `zod` v4 | 全栈类型校验 |
| `yargs` | CLI 参数解析 |
| `bun` | 运行时 (取代 Node.js) |
| `@modelcontextprotocol/sdk` | MCP 协议集成 |
| `@parcel/watcher` | 文件变更监听 |
| `web-tree-sitter` | 代码解析 (AST) |
| `tauri` | 桌面应用框架 |
| `sst` | 云基础设施 (Cloudflare) |

---

## 10. 总结

OpenCode 的架构设计围绕以下核心原则:

1. **前后端分离**: 通过 HTTP API + SSE 事件流实现 TUI/Web/Desktop 多端统一
2. **提供商无关**: 通过 Vercel AI SDK + 自定义适配器支持 20+ LLM 提供商
3. **可扩展性**: 插件系统 + 自定义工具 + 自定义 Agent + MCP 协议
4. **安全性**: 细粒度权限系统 (permission per tool per glob pattern)
5. **轻量存储**: 纯 JSON 文件存储，无需数据库
6. **Bun 原生**: 充分利用 Bun 的性能优势和 API (Bun.serve, Bun.file, Bun.Glob, $`` shell)
7. **类型安全**: Zod schema 贯穿全栈，从 API 定义到 SDK 生成
