---
title: "Claude Code CLI 架构分析"
pubDatetime: 2026-02-16T10:00:00Z
description: "基于 Claude Code v0.2.8 源码，全面分析其架构设计、核心模块与关键设计模式"
tags: ["claude-code", "architecture", "source-code-analysis"]
lang: zh
translationKey: "claude-code-arch"
---

# Claude Code CLI 架构分析

> 基于 Claude Code v0.2.8 源码分析
> 分析日期: 2026-02-16

## 目录

- [1. 项目概述](#1-项目概述)
- [2. 顶层架构](#2-顶层架构)
- [3. 入口与启动流程](#3-入口与启动流程)
- [4. REPL 交互核心](#4-repl-交互核心)
- [5. 查询引擎 (Query Engine)](#5-查询引擎-query-engine)
- [6. Tool 系统](#6-tool-系统)
- [7. Command 系统](#7-command-系统)
- [8. 权限系统](#8-权限系统)
- [9. 服务层](#9-服务层)
- [10. MCP 集成](#10-mcp-集成)
- [11. UI 组件体系](#11-ui-组件体系)
- [12. 配置与状态管理](#12-配置与状态管理)
- [13. 上下文构建](#13-上下文构建)
- [14. 成本追踪](#14-成本追踪)
- [15. 关键设计模式](#15-关键设计模式)
- [16. 技术栈总结](#16-技术栈总结)

---

## 1. 项目概述

Claude Code 是 Anthropic 官方的 CLI AI 编程助手，用户通过自然语言在终端中与 Claude 交互，完成代码编辑、bug 修复、文件操作、git 工作流等软件工程任务。

### 项目文件结构

```
claude-code/
├── cli.mjs                  # 打包后的主可执行文件
├── yoga.wasm                # Yoga 布局引擎 (用于终端 UI 布局)
├── CLAUDE.md                # 项目自身的 Claude 指令文件
├── vendor/
│   ├── ripgrep/             # 内置的 ripgrep 二进制 (多平台)
│   └── sdk/                 # Anthropic TypeScript SDK v0.36.3
└── src/                     # 源码目录 (已提取 source map)
    ├── entrypoints/         # 入口点
    │   ├── cli.tsx          # CLI 主入口
    │   └── mcp.ts           # MCP Server 入口
    ├── screens/             # 顶层页面组件
    │   ├── REPL.tsx         # 核心交互界面
    │   ├── LogList.tsx      # 日志浏览
    │   ├── Doctor.tsx       # 诊断页面
    │   └── ResumeConversation.tsx
    ├── components/          # UI 组件
    │   ├── PromptInput.tsx  # 输入框
    │   ├── Message.tsx      # 消息渲染
    │   ├── permissions/     # 权限请求组件
    │   ├── messages/        # 各类消息渲染组件
    │   └── binary-feedback/ # A/B 反馈组件
    ├── tools/               # 工具实现
    │   ├── AgentTool/       # 子代理工具
    │   ├── BashTool/        # Shell 命令执行
    │   ├── FileEditTool/    # 文件编辑
    │   ├── FileReadTool/    # 文件读取
    │   ├── FileWriteTool/   # 文件写入
    │   ├── GlobTool/        # 文件搜索
    │   ├── GrepTool/        # 内容搜索
    │   ├── MCPTool/         # MCP 外部工具
    │   ├── ArchitectTool/   # 架构师工具
    │   ├── ThinkTool/       # 思考工具
    │   └── ...
    ├── commands/            # 斜杠命令实现
    ├── services/            # 服务层
    │   ├── claude.ts        # Anthropic API 客户端
    │   ├── mcpClient.ts     # MCP 客户端
    │   ├── oauth.ts         # OAuth 认证
    │   ├── sentry.ts        # 错误追踪
    │   ├── statsig.ts       # 功能标记 & 事件分析
    │   └── vcr.ts           # API 录制/回放
    ├── hooks/               # React Hooks
    ├── utils/               # 工具函数
    ├── constants/           # 常量定义
    ├── query.ts             # 查询引擎核心
    ├── tools.ts             # 工具注册中心
    ├── commands.ts          # 命令注册中心
    ├── permissions.ts       # 权限检查核心
    ├── context.ts           # 上下文构建
    ├── messages.ts          # 消息状态全局存储
    ├── cost-tracker.ts      # 成本追踪
    └── history.ts           # 命令历史
```

---

## 2. 顶层架构

```text
┌─────────────────────────────────────────────────────────────────────────────────┐
│                                  用户层                                         │
│                            ┌──────────────┐                                     │
│                            │   终端用户    │                                     │
│                            └──────┬───┬────┘                                    │
└───────────────────────────────────┼───┼──────────────────────────────────────────┘
                                    │   │
                  ┌─────────────────┘   └─────────────────┐
                  ▼                                       ▼
┌─────────────────────────────────────────────────────────────────────────────────┐
│                                  入口层                                         │
│         ┌─────────────────┐                  ┌────────────────────────┐         │
│         │    cli.tsx       │                  │       mcp.ts           │         │
│         │    CLI 入口      │                  │   MCP Server 入口      │         │
│         └────┬────┬───────┘                  └───────────┬────────────┘         │
└──────────────┼────┼──────────────────────────────────────┼──────────────────────┘
               │    │                                      │
         ┌─────┘    └──────┐                               │
         ▼                 ▼                               │
┌─────────────────────────────────────────────┐            │
│                 交互层                       │            │
│  ┌──────────────┐  ┌──────────────────────┐ │            │
│  │  REPL.tsx    │  │     ask.tsx          │ │            │
│  │  交互式会话   │  │   非交互式调用       │ │            │
│  └──┬───┬───────┘  └──────────┬───────────┘ │            │
│     │   │                     │             │            │
│     │   ▼                     │             │            │
│     │ ┌──────────────────┐    │             │            │
│     │ │PromptInput.tsx   │    │             │            │
│     │ │  输入处理         │    │             │            │
│     │ └────────┬─────────┘    │             │            │
└─────┼──────────┼──────────────┼─────────────┘            │
      │          │              │                          │
      │          ▼              │                          │
┌─────┼────────────────────────────────────────────────────┼──────────────────────┐
│     │        核心引擎                                     │                      │
│     │  ┌──────────────┐  ┌──────────────┐                │                      │
│     │  │ messages.tsx  │  │permissions.ts│──────────┐     │                      │
│     │  │  消息处理     │  │  权限系统     │          │     │                      │
│     │  └──────────────┘  └──────────────┘          │     │                      │
│     │                                              │     │                      │
│     ▼                                              │     │                      │
│  ┌──────────────┐                                  │     │                      │
│  │  query.ts    │──────────────────────┐           │     │                      │
│  │  查询引擎    │                      │           │     │                      │
│  └──┬───┬───────┘                      │           │     │                      │
└─────┼───┼──────────────────────────────┼───────────┼─────┼──────────────────────┘
      │   │                              │           │     │
      │   │                              ▼           │     ▼
      │   │  ┌───────────────────────────────────────┼─────────────────────────┐
      │   │  │               工具层                   │                         │
      │   │  │  ┌────────────────────┐               │                         │
      │   └──┼─▶│ tools.ts           │◀──────────────┼─────────────────────────┤
      │      │  │  工具注册中心       │               │                         │
      │      │  └──┬──┬──┬──┬──┬─────┘               │                         │
      │      │     │  │  │  │  │                     │                         │
      │      │     ▼  │  ▼  │  ▼                     │                         │
      │      │ ┌──────┐│┌──────┐│┌──────────┐        │                         │
      │      │ │Agent ││ │File* ││ │MCPTool   │        │                         │
      │      │ │Tool  ││ │Tool  ││ │外部工具  │        │                         │
      │      │ └──┬───┘│└──────┘│└────┬─────┘        │                         │
      │      │    │    ▼        ▼     │              │                         │
      │      │    │ ┌──────┐┌──────┐  │              │                         │
      │      │    │ │Bash  ││Glob/ │  │              │                         │
      │      │    │ │Tool  ││Grep  │  │              │                         │
      │      │    │ └──┬───┘└──────┘  │              │                         │
      │      │  ┌─┼────┼──────────────┼──────────────┘                         │
      │      └──┼─┼────┼──────────────┼────────────────────────────────────────┘
      │         │ │    │              │
      │  ·······│·│····│··············│···(递归调用)
      │  :      │ │    │              │
      ▼  ▼      │ │    │              │
┌───────────────┼─┼────┼──────────────┼────────────────────────────────────────┐
│   服务层       │ │    │              │                                        │
│  ┌────────────┴─┤    │              │                                        │
│  │ claude.ts    │    │              ▼                                        │
│  │ Anthropic API│    │    ┌────────────────┐  ┌──────────┐  ┌──────────┐    │
│  └──┬───┬───────┘    │    │ mcpClient.ts   │  │statsig.ts│  │sentry.ts │    │
│     │   │            │    │  MCP 客户端     │  │分析&标记  │  │错误追踪  │    │
│     │   │            │    └────────────────┘  └──────────┘  └──────────┘    │
└─────┼───┼────────────┼─────────────────────────────────────────────────────┘
      │   │            │
      ▼   ▼            ▼
┌────────────────────────────────────────────────────────────────────────────┐
│                          基础设施                                          │
│  ┌──────────┐ ┌──────────────┐ ┌──────────────┐ ┌──────────────────────┐  │
│  │config.ts │ │ context.ts   │ │cost-tracker.ts│ │PersistentShell.ts   │  │
│  │配置管理   │ │ 上下文构建   │ │  成本追踪     │ │   Shell 进程         │  │
│  └──────────┘ └──────────────┘ └──────────────┘ └──────────────────────┘  │
│  ┌──────────┐                                                             │
│  │history.ts│                                                             │
│  │命令历史   │                                                             │
│  └──────────┘                                                             │
└───────────────────────────────────────────────────────────────────────────┘
```

---

## 3. 入口与启动流程

### 3.1 CLI 入口 (`src/entrypoints/cli.tsx`)

CLI 使用 [Commander.js](https://github.com/tj/commander.js) 解析命令行参数，支持以下子命令：

| 命令 | 说明 |
|------|------|
| `claude [prompt]` | 启动交互式会话（默认） |
| `claude -p <prompt>` | 非交互模式，输出结果后退出 |
| `claude config` | 配置管理 (get/set/remove/list) |
| `claude mcp` | MCP 服务器管理 (add/remove/list/serve) |
| `claude approved-tools` | 已批准工具管理 |
| `claude resume` | 恢复历史对话 |
| `claude doctor` | 检查安装健康状态 |
| `claude log` | 查看对话日志 |
| `claude update` | 检查并安装更新 |

# 3.2 启动流程

```text
  用户            main()           setup()       showSetupScreens()    REPL 组件
   │                │                 │                 │                  │
   │ claude [prompt] │                 │                 │                  │
   │───────────────▶│                 │                 │                  │
   │                │                 │                 │                  │
   │                │ enableConfigs() │                 │                  │
   │                │ 验证配置        │                 │                  │
   │                │────┐            │                 │                  │
   │                │    │            │                 │                  │
   │                │◀───┘            │                 │                  │
   │                │                 │                 │                  │
   │                │ 读取 stdin      │                 │                  │
   │                │ (如有管道输入)   │                 │                  │
   │                │────┐            │                 │                  │
   │                │◀───┘            │                 │                  │
   │                │                 │                 │                  │
   │                │ parseArgs()     │                 │                  │
   │                │ 解析参数        │                 │                  │
   │                │────┐            │                 │                  │
   │                │◀───┘            │                 │                  │
   │                │                 │                 │                  │
   │                │    ┌─ 首次使用 ─────────────────────────────────┐    │
   │                │    │            │                 │             │    │
   │                │    │ showSetupScreens()           │             │    │
   │                │────┼────────────┼────────────────▶│             │    │
   │                │    │            │   Onboarding 引导             │    │
   │                │    │            │                 │────┐        │    │
   │                │    │            │                 │◀───┘        │    │
   │                │    │            │   ApproveApiKey (如需)        │    │
   │                │    │            │                 │────┐        │    │
   │                │    │            │                 │◀───┘        │    │
   │                │    │            │   TrustDialog 信任确认        │    │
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
   │                │                 │ getExampleCommands() 预加载        │
   │                │                 │────┐            │                  │
   │                │                 │◀───┘            │                  │
   │                │                 │ getContext() 预加载上下文          │
   │                │                 │────┐            │                  │
   │                │                 │◀───┘            │                  │
   │                │                 │ initializeStatsig() 初始化分析     │
   │                │                 │────┐            │                  │
   │                │◀────────────────│◀───┘            │                  │
   │                │                 │                 │                  │
   │                │ getTools()      │                 │                  │
   │                │ 加载工具        │                 │                  │
   │                │────┐            │                 │                  │
   │                │◀───┘            │                 │                  │
   │                │ getClients()    │                 │                  │
   │                │ 连接 MCP 服务器  │                 │                  │
   │                │────┐            │                 │                  │
   │                │◀───┘            │                 │                  │
   │                │                 │                 │                  │
   │                │    ┌─ --print 模式 ─────────────────────────────┐    │
   │                │    │ ask() 非交互执行                           │    │
   │                │    │            │                 │             │    │
   │ 输出结果并退出   │    │            │                 │             │    │
   │◀───────────────│    │            │                 │             │    │
   │                │    ├─ 交互模式 ─────────────────────────────────┤    │
   │                │    │ render(<REPL />)             │             │    │
   │                │────┼────────────┼─────────────────┼────────────▶│    │
   │                │    │            │                 │             │    │
   │ 显示交互界面    │    │            │                 │             │    │
   │◀───────────────┼────┼────────────┼─────────────────┼─────────────│    │
   │                │    └────────────────────────────────────────────┘    │
   │                │                 │                 │                  │
```

### 3.3 关键安全检查

`--dangerously-skip-permissions` 模式下的安全验证：

```typescript
// 1. 禁止 root 用户使用
if (process.getuid() === 0) process.exit(1)

// 2. 必须在 Docker 容器中
const isDocker = await env.getIsDocker()

// 3. 必须无网络访问
const hasInternet = await env.hasInternetAccess()

if (!isDocker || hasInternet) process.exit(1)
```

---

## 4. REPL 交互核心

### 4.1 REPL 组件 (`src/screens/REPL.tsx`)

REPL 是 Claude Code 的核心交互界面，使用 React + [Ink](https://github.com/vadimdemedes/ink) 构建终端 UI。

```text
┌──────────────────────────────────────────────────────────────┐
│                        REPL 组件                             │
│                                                              │
│  ┌────────────────────────────────────────┐                  │
│  │ React State                            │                  │
│  │ messages, isLoading,                   │                  │
│  │ toolJSX, toolUseConfirm               │                  │
│  └────────┬──────────┬──────────┬─────────┘                  │
│           │          │          │                             │
│           ▼          ▼          ▼                             │
│  ┌────────────┐ ┌─────────┐ ┌──────────────────────────────┐ │
│  │Static 区域  │ │动态区域  │ │          控制区域             │ │
│  │已完成的消息  │ │进行中的  │ │                              │ │
│  │            │ │  消息    │ │ ┌──────────┐ ┌────────────┐  │ │
│  │            │ │         │ │ │ Spinner   │ │  toolJSX   │  │ │
│  │            │ │         │ │ │ 加载指示器 │ │  命令 UI   │  │ │
│  │            │ │         │ │ └──────────┘ └────────────┘  │ │
│  │            │ │         │ │ ┌────────────────┐           │ │
│  │            │ │         │ │ │BinaryFeedback  │           │ │
│  │            │ │         │ │ │  A/B 选择       │           │ │
│  │            │ │         │ │ └────────────────┘           │ │
│  │            │ │         │ │ ┌────────────────┐           │ │
│  │            │ │         │ │ │PermissionRequest│          │ │
│  │            │ │         │ │ │  权限确认        │          │ │
│  │            │ │         │ │ └────────────────┘           │ │
│  │            │ │         │ │ ┌──────────────────────┐     │ │
│  │            │ │         │ │ │CostThresholdDialog   │     │ │
│  │            │ │         │ │ │  费用提醒             │     │ │
│  │            │ │         │ │ └──────────────────────┘     │ │
│  │            │ │         │ │ ┌────────────────┐           │ │
│  │            │ │         │ │ │PromptInput     │           │ │
│  │            │ │         │ │ │  用户输入       │           │ │
│  │            │ │         │ │ └────────────────┘           │ │
│  └────────────┘ └─────────┘ └──────────────────────────────┘ │
└──────────────────────────────────────────────────────────────┘
```

### 4.2 核心状态管理

```typescript
// 消息列表 — 整个对话的核心数据结构
const [messages, setMessages] = useState<MessageType[]>([])

// 加载状态
const [isLoading, setIsLoading] = useState(false)

// 中止控制器 — 支持用户取消请求
const [abortController, setAbortController] = useState<AbortController | null>(null)

// 工具 UI — 某些命令/工具需要独占 UI
const [toolJSX, setToolJSX] = useState<{ jsx: ReactNode; shouldHidePromptInput: boolean } | null>(null)

// 权限确认对话框
const [toolUseConfirm, setToolUseConfirm] = useState<ToolUseConfirm | null>(null)

// 文件读取时间戳 — 用于检测文件变更
const readFileTimestamps = useRef<Record<string, number>>({})
```

### 4.3 消息流转过程

```text
 用户输入    PromptInput  processUserInput()  REPL.onQuery()  query()     Claude API   Tool.call()
   │            │              │                  │              │            │            │
   │ 输入文本    │              │                  │              │            │            │
   │───────────▶│              │                  │              │            │            │
   │            │ onSubmit     │                  │              │            │            │
   │            │─────────────▶│                  │              │            │            │
   │            │              │                  │              │            │            │
   │            │              │ ┌─ Bash 模式 (! 前缀) ──────────────────────────────┐     │
   │            │              │ │ BashTool.call() │              │            │     │     │
   │            │              │─┼────────────────────────────────┼────────────┼────▶│     │
   │            │              │ │         结果    │              │            │     │     │
   │            │              │◀┼────────────────────────────────┼────────────┼─────│     │
   │            │              │ │                │              │            │     │     │
   │            │              │ │ [userMsg, assistantMsg]        │            │     │     │
   │            │              │─┼───────────────▶│              │            │     │     │
   │            │              │ ├─ 斜杠命令 (/ 前缀) ───────────────────────────────┤     │
   │            │              │ │ getCommand()   │              │            │     │     │
   │            │              │─┼──┐             │              │            │     │     │
   │            │              │◀┼──┘             │              │            │     │     │
   │            │              │ │ 命令结果消息    │              │            │     │     │
   │            │              │─┼───────────────▶│              │            │     │     │
   │            │              │ ├─ 普通提示 ─────────────────────────────────────────┤     │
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
   │            │              │                  │   ┌── Agentic 循环 ───────────────┐    │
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
   │            │              │                  │   │ ┌─ 包含 tool_use ────────┐   │    │
   │            │              │                  │   │ │ 检查权限│            │  │   │    │
   │            │              │                  │   │ │        │──┐         │  │   │    │
   │            │              │                  │   │ │        │◀─┘         │  │   │    │
   │            │              │                  │   │ │ tool.call(input)    │  │   │    │
   │            │              │                  │   │ │        │────────────┼─▶│   │    │
   │            │              │                  │   │ │        │ result/    │  │   │    │
   │            │              │                  │   │ │        │  progress  │  │   │    │
   │            │              │                  │   │ │        │◀───────────┼──│   │    │
   │            │              │                  │   │ │ yield toolResultMsg │  │   │    │
   │            │              │                  │◀──┼─┼────────│            │  │   │    │
   │            │              │                  │   │ │ 递归调用 query      │  │   │    │
   │            │              │                  │   │ │        │──┐         │  │   │    │
   │            │              │                  │   │ │        │◀─┘         │  │   │    │
   │            │              │                  │   │ ├─ 纯文本响应 ────────┤  │   │    │
   │            │              │                  │   │ │ 结束   │            │  │   │    │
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

## 5. 查询引擎 (Query Engine)

查询引擎 (`src/query.ts`) 是 Claude Code 的核心驱动力，实现了 **Agentic Loop**（代理循环）。

### 5.1 核心函数签名

```typescript
export async function* query(
  messages: Message[],           // 历史消息
  systemPrompt: string[],       // 系统提示词
  context: Record<string, string>, // 环境上下文
  canUseTool: CanUseToolFn,     // 权限检查函数
  toolUseContext: ToolUseContext, // 工具执行上下文
  getBinaryFeedbackResponse?,   // A/B 反馈回调
): AsyncGenerator<Message, void>
```

### 5.2 Agentic Loop 流程

```text
                  ┌──────────┐
                  │   开始    │
                  └────┬─────┘
                       ▼
         ┌───────────────────────────┐
         │ 构建完整系统提示词          │
         │ formatSystemPromptWithContext│
         └─────────────┬─────────────┘
                       ▼
   ┌──▶┌───────────────────────────┐
   │   │ 调用 Claude API           │
   │   │ querySonnet               │
   │   └─────────────┬─────────────┘
   │                 ▼
   │          ┌─────────────┐        ┌────────────────────────┐
   │          │ 用户中止?    │──是──▶│ yield INTERRUPT_MESSAGE │
   │          └──────┬──────┘        │        结束             │
   │                 │ 否            └────────────────────────┘
   │                 ▼
   │   ┌───────────────────────────┐
   │   │ yield assistantMessage    │
   │   └─────────────┬─────────────┘
   │                 ▼
   │          ┌─────────────┐
   │          │包含 tool_use?│──否──▶ ┌──────┐
   │          └──────┬──────┘        │ 结束  │
   │                 │ 是            └──────┘
   │                 ▼
   │          ┌──────────────┐
   │          │全部只读工具?  │
   │          └───┬──────┬───┘
   │              │      │
   │           是 ▼      ▼ 否
   │   ┌────────────┐ ┌────────────┐
   │   │并发执行工具  │ │串行执行工具  │
   │   │runTools     │ │runTools    │
   │   │Concurrently│ │Serially    │
   │   │最大并发: 10 │ │            │
   │   └──────┬─────┘ └──────┬─────┘
   │          │              │
   │          └──────┬───────┘
   │                 ▼
   │   ┌───────────────────────────┐
   │   │ 收集工具结果               │
   │   └─────────────┬─────────────┘
   │                 ▼
   │          ┌─────────────┐     ┌──────────────────────────────┐
   │          │ 用户中止?    │─是─▶│yield INTERRUPT_MESSAGE_FOR   │
   │          └──────┬──────┘     │    _TOOL_USE  结束            │
   │                 │ 否         └──────────────────────────────┘
   │                 ▼
   │   ┌───────────────────────────┐
   │   │ 按原始顺序排列结果         │
   │   └─────────────┬─────────────┘
   │                 ▼
   │   ┌───────────────────────────┐
   │   │ 递归调用 query             │
   │   │ messages + assistant      │
   │   │   + toolResults           │
   └───┤                           │
       └───────────────────────────┘
```

### 5.3 单个工具执行流程 (`runToolUse`)

```text
              ┌─────────────┐
              │ runToolUse   │
              └──────┬──────┘
                     ▼
              ┌─────────────┐     ┌───────────────────────┐
              │ 查找工具?    │─未找到─▶│返回错误:              │
              └──────┬──────┘     │No such tool available │
                     │ 找到       └───────────────────────┘
                     ▼
              ┌─────────────┐     ┌───────────────────────┐
              │  已中止?     │──是──▶│返回 CANCEL_MESSAGE    │
              └──────┬──────┘     └───────────────────────┘
                     │ 否
                     ▼
         ┌──────────────────────┐    ┌──────────────────────┐
         │Zod Schema 验证输入    │─失败─▶│返回 InputValidation  │
         └──────────┬───────────┘    │Error                 │
                    │ 通过           └──────────────────────┘
                    ▼
         ┌──────────────────────┐
         │ 标准化输入             │
         │ normalizeToolInput   │
         └──────────┬───────────┘
                    ▼
         ┌──────────────────────┐    ┌──────────────────────┐
         │ 工具自定义验证         │─失败─▶│返回验证错误           │
         │ tool.validateInput   │    └──────────────────────┘
         └──────────┬───────────┘
                    │ 通过
                    ▼
              ┌─────────────┐     ┌───────────────────────┐
              │ 检查权限      │─拒绝─▶│返回权限拒绝消息        │
              │ canUseTool   │     └───────────────────────┘
              └──────┬──────┘
                     │ 允许
                     ▼
         ┌──────────────────────┐
         │ 执行工具 tool.call    │──异常──┐
         └──────────┬───────────┘        │
                    │                    ▼
                    ▼           ┌──────────────────┐
         ┌──────────────────┐  │ 格式化错误         │
         │ 遍历 AsyncGenerator│  │ 截断至 10000 字符 │
         └──────────┬───────┘  └────────┬─────────┘
                    ▼                   ▼
            ┌──────────────┐   ┌──────────────────┐
            │ 结果类型?     │   │yield 错误的       │
            └───┬──────┬───┘   │ tool_result      │
                │      │       └──────────────────┘
         result ▼      ▼ progress
   ┌────────────────┐ ┌─────────────────┐
   │yield UserMessage│ │yield Progress   │
   │包含 tool_result │ │Message 实时进度  │──┐
   └────────────────┘ └─────────────────┘  │
                              ▲             │
                              └─────────────┘
                           (继续遍历 AsyncGenerator)
```

### 5.4 消息类型定义

```typescript
// 用户消息
type UserMessage = {
  type: 'user'
  message: MessageParam       // Anthropic API 消息格式
  uuid: UUID
  toolUseResult?: FullToolUseResult  // 工具执行的完整结果
}

// 助手消息
type AssistantMessage = {
  type: 'assistant'
  message: APIAssistantMessage // API 返回的原始消息
  costUSD: number              // 本次请求费用
  durationMs: number           // 响应耗时
  uuid: UUID
  isApiErrorMessage?: boolean  // 是否为错误消息
}

// 进度消息 (不发送到 API，仅用于 UI 显示)
type ProgressMessage = {
  type: 'progress'
  content: AssistantMessage          // 子代理的当前响应
  normalizedMessages: NormalizedMessage[]  // 子代理的消息历史
  siblingToolUseIDs: Set<string>     // 同级工具调用 ID
  tools: Tool[]
  toolUseID: string
  uuid: UUID
}
```

---

## 6. Tool 系统

### 6.1 Tool 接口

每个工具都实现以下接口（定义在 `src/Tool.ts`）：

```typescript
type Tool<Input = any, Output = any> = {
  // ---- 标识 ----
  name: string                    // API 中的工具名称
  userFacingName(input?: Input): string  // 用户可见名称

  // ---- 描述 ----
  description(input?: any): Promise<string>  // 动态描述
  prompt(options?: any): Promise<string>     // 系统提示词中的描述

  // ---- 模式定义 ----
  inputSchema: ZodSchema          // Zod 输入验证 Schema
  inputJSONSchema?: object        // 可选: 直接提供 JSON Schema

  // ---- 状态检查 ----
  isReadOnly(): boolean           // 是否只读 (影响并发策略)
  isEnabled(): Promise<boolean>   // 是否启用
  needsPermissions(input: Input): boolean  // 是否需要权限确认

  // ---- 验证 ----
  validateInput?(input: Input, context: ToolUseContext): Promise<ValidationResult>

  // ---- 执行 ----
  call(
    input: Input,
    context: ToolUseContext,
    canUseTool?: CanUseToolFn
  ): AsyncGenerator<
    | { type: 'result'; data: Output; resultForAssistant: string }
    | { type: 'progress'; content: AssistantMessage; normalizedMessages: NormalizedMessage[]; tools: Tool[] }
  >

  // ---- UI 渲染 ----
  renderToolUseMessage(input: Input, options?: any): string | JSX.Element
  renderToolResultMessage(output: Output, options?: any): JSX.Element
  renderToolUseRejectedMessage?(): JSX.Element
}
```

### 6.2 工具注册 (`src/tools.ts`)

```typescript
// 内置工具列表
const ALL_TOOLS: Tool[] = [
  AgentTool,        // 子代理 — 递归调用 query 引擎
  BashTool,         // Shell 命令执行
  GlobTool,         // 文件名搜索 (快速)
  GrepTool,         // 文件内容搜索 (基于 ripgrep)
  LSTool,           // 目录列表
  FileReadTool,     // 文件读取
  FileEditTool,     // 文件编辑 (字符串替换)
  FileWriteTool,    // 文件写入 (整体覆盖)
  NotebookReadTool, // Jupyter Notebook 读取
  NotebookEditTool, // Jupyter Notebook 编辑
  StickerRequestTool, // 贴纸请求 (内部)
  ThinkTool,        // 思考工具 (无操作，仅辅助推理)
]

// 可选工具
const OPTIONAL_TOOLS = [
  ArchitectTool,    // 架构师 (需要 --enable-architect 或配置启用)
  MemoryReadTool,   // 记忆读取 (内部用户专用)
  MemoryWriteTool,  // 记忆写入 (内部用户专用)
]

// 动态加载: 合并 MCP 外部工具
export const getTools = memoize(async (enableArchitect?: boolean): Promise<Tool[]> => {
  const tools = [...getAllTools(), ...(await getMCPTools())]
  if (enableArchitect) tools.push(ArchitectTool)
  const isEnabled = await Promise.all(tools.map(t => t.isEnabled()))
  return tools.filter((_, i) => isEnabled[i])
})
```

### 6.3 工具分类与特性

```text
┌─────────────────────────────┐  ┌─────────────────────────┐  ┌─────────────────────────┐
│  只读工具 isReadOnly=true    │  │ 写入工具 isReadOnly=false│  │      特殊工具            │
│                             │  │                         │  │                         │
│  ┌────────────────────┐     │  │  ┌──────────────────┐   │  │  ┌───────────────────┐  │
│  │ FileReadTool       │     │  │  │ BashTool         │   │  │  │ AgentTool         │  │
│  ├────────────────────┤     │  │  ├──────────────────┤   │  │  │ 递归子代理         │  │
│  │ GlobTool           │     │  │  │ FileEditTool     │   │  │  ├───────────────────┤  │
│  ├────────────────────┤     │  │  ├──────────────────┤   │  │  │ ArchitectTool     │  │
│  │ GrepTool           │     │  │  │ FileWriteTool    │   │  │  │ 只读子代理         │  │
│  ├────────────────────┤     │  │  ├──────────────────┤   │  │  ├───────────────────┤  │
│  │ LSTool             │     │  │  │ NotebookEditTool │   │  │  │ MCPTool           │  │
│  ├────────────────────┤     │  │  └──────────────────┘   │  │  │ 外部工具代理       │  │
│  │ NotebookReadTool   │     │  │                         │  │  └───────────────────┘  │
│  ├────────────────────┤     │  │                         │  │                         │
│  │ ThinkTool          │     │  │                         │  │                         │
│  └────────────────────┘     │  │                         │  │                         │
└─────────────────────────────┘  └─────────────────────────┘  └─────────────────────────┘
```

### 6.4 核心工具详解

#### AgentTool — 子代理

AgentTool 是实现 **递归代理** 的关键工具。它创建一个独立的 Claude 子会话来处理子任务。

```typescript
// 输入: { prompt: string }
// 输出: 子代理的最终文本响应

async *call({ prompt }, context) {
  // 1. 获取专用的子代理系统提示词
  const systemPrompt = await getAgentPrompt()

  // 2. 获取只读工具集 (子代理不能使用 AgentTool 本身，防止无限递归)
  const tools = await getReadOnlyTools()

  // 3. 递归调用 query 引擎
  for await (const message of query(
    [createUserMessage(prompt)],
    systemPrompt,
    context,
    hasPermissionsToUseTool,
    { tools, ... }
  )) {
    // 4. 将子代理的每条消息作为进度上报
    yield { type: 'progress', content: message, ... }
  }

  // 5. 提取最终结果
  yield { type: 'result', data: finalTextBlocks, ... }
}
```

**设计亮点**：
- 子代理使用 **只读工具集**，无需额外权限确认
- 通过 `progress` 消息实现实时进度显示
- 子代理拥有独立的系统提示词（更简洁，聚焦搜索）

#### BashTool — Shell 命令执行

```typescript
// 输入: { command: string, timeout?: number }
// 输出: { stdout, stderr, stdoutLines, stderrLines, interrupted }

async *call({ command, timeout = 120000 }, { abortController }) {
  // 1. 通过 PersistentShell 执行命令
  const result = await PersistentShell.getInstance().exec(
    command, abortController.signal, timeout
  )

  // 2. 检查目录是否逃出限制范围
  if (!isInDirectory(getCwd(), getOriginalCwd())) {
    await PersistentShell.getInstance().setCwd(getOriginalCwd())
  }

  // 3. 截断过长输出 (保留头尾各一半)
  const truncated = formatOutput(result.stdout)

  yield { type: 'result', data: { stdout, stderr, interrupted }, ... }
}
```

#### PersistentShell — 持久化 Shell 进程

```text
 BashTool      PersistentShell           临时文件          Bash 进程
    │                │                      │                │
    │ exec(command,  │                      │                │
    │  signal,       │                      │                │
    │  timeout)      │                      │                │
    │───────────────▶│                      │                │
    │                │ 加入命令队列          │                │
    │                │ (串行执行)            │                │
    │                │──┐                   │                │
    │                │◀─┘                   │                │
    │                │                      │                │
    │                │ 语法检查: bash -n -c "command"         │
    │                │──────────────────────────────────────▶│
    │                │                      │                │
    │                │    ┌─ 语法错误 ──────────────────┐     │
    │                │    │                 │           │     │
    │                │    │ 错误信息        │           │     │
    │                │◀───┼────────────────────────────│─────│
    │ 返回语法错误    │    │                 │           │     │
    │◀───────────────│    │                 │           │     │
    │                │    │                 │           │     │
    │                │    ├─ 语法正确 ──────────────────┤     │
    │                │    │                 │           │     │
    │                │    │ 写入复合命令     │           │     │
    │                │────┼────────────────────────────┼────▶│
    │                │    │                 │           │     │
    │                │    │    ┌─────────────────────────────────────────┐
    │                │    │    │ eval "command" > stdout_file 2> stderr  │
    │                │    │    │ echo $? > status_file                   │
    │                │    │    │ pwd > cwd_file                          │
    │                │    │    └─────────────────────────────────────────┘
    │                │    │                 │           │     │
    │                │    │ 每 10ms 轮询    │           │     │
    │                │    │  status_file    │           │     │
    │                │────┼───────────────▶│           │     │
    │                │    │                 │           │     │
    │                │    │  ┌─ 命令完成 ───────────┐   │     │
    │                │    │  │              │       │   │     │
    │                │    │  │ 读取 stdout/ │       │   │     │
    │                │    │  │ stderr/      │       │   │     │
    │                │    │  │ status/cwd   │       │   │     │
    │                │◀───┼──┼──────────────│       │   │     │
    │                │    │  │ 更新 CWD     │       │   │     │
    │                │──┐ │  │              │       │   │     │
    │                │◀─┘ │  │              │       │   │     │
    │ 返回结果        │    │  │              │       │   │     │
    │◀───────────────│    │  │              │       │   │     │
    │                │    │  │              │       │   │     │
    │                │    │  ├─ 超时/中止 ──────────┤   │     │
    │                │    │  │              │       │   │     │
    │                │    │  │ kill 子进程树 │       │   │     │
    │                │────┼──┼──────────────┼───────┼──▶│     │
    │                │    │  │              │       │   │     │
    │ 返回            │    │  │              │       │   │     │
    │ interrupted     │    │  │              │       │   │     │
    │  =true          │    │  │              │       │   │     │
    │◀───────────────│    │  └──────────────────────┘   │     │
    │                │    └────────────────────────────-─┘     │
    │                │                      │                  │
```

**关键设计**：
- **单例模式**: 全局唯一 Shell 进程实例
- **文件 IPC**: 通过临时文件传递 stdout/stderr/exitcode/cwd
- **命令队列**: 保证串行执行，避免状态竞争
- **进程树清理**: 超时时 kill 整个子进程树而非单个进程

---

## 7. Command 系统

### 7.1 命令类型

```typescript
// 三种命令类型
type Command = {
  name: string
  description: string
  isEnabled: boolean
  isHidden: boolean
  aliases?: string[]
  userFacingName(): string
} & (
  | PromptCommand     // 生成提示词消息，交给 Claude 处理
  | LocalCommand      // 本地执行，返回文本结果
  | LocalJSXCommand   // 本地执行，渲染 React 组件
)

// PromptCommand: 将命令转换为用户消息发送给 Claude
type PromptCommand = {
  type: 'prompt'
  progressMessage: string
  getPromptForCommand(args: string): Promise<MessageParam[]>
}

// LocalCommand: 本地执行并返回文本
type LocalCommand = {
  type: 'local'
  call(args: string, context: CommandContext): Promise<string>
}

// LocalJSXCommand: 渲染 React 组件 (如配置界面)
type LocalJSXCommand = {
  type: 'local-jsx'
  call(onDone: (result?: string) => void, context: ToolUseContext): Promise<React.ReactNode>
}
```

### 7.2 内置命令列表

| 命令 | 类型 | 说明 |
|------|------|------|
| `/help` | local-jsx | 显示帮助信息 |
| `/compact` | local | 压缩对话上下文 |
| `/clear` | local | 清屏 |
| `/config` | local-jsx | 配置管理界面 |
| `/cost` | local | 显示当前费用 |
| `/init` | prompt | 初始化 CLAUDE.md |
| `/review` | prompt | 代码审查 |
| `/pr_comments` | prompt | PR 评论审查 |
| `/bug` | local-jsx | 提交 bug 报告 |
| `/login` | local-jsx | OAuth 登录 |
| `/logout` | local-jsx | 登出 |
| `/doctor` | local | 健康检查 |
| `/terminal-setup` | local | 终端快捷键配置 |
| `/onboarding` | local-jsx | 重新运行引导 |
| `/release-notes` | local | 版本更新日志 |

### 7.3 命令注册与加载

```typescript
// 命令注册 (src/commands.ts)
export const getCommands = memoize(async (): Promise<Command[]> => {
  return [
    ...(await getMCPCommands()),  // MCP 外部命令 (动态)
    ...COMMANDS(),               // 内置命令
  ].filter(_ => _.isEnabled)
})
```

命令通过 MCP Prompts 协议也可以动态注册，命名规则为 `mcp__<serverName>__<commandName>`。

---

## 8. 权限系统

权限系统是 Claude Code 的安全核心，确保所有可能修改系统状态的操作都需要用户明确确认。

### 8.1 权限检查流程

```text
              ┌────────────────┐
              │ 工具调用请求     │
              └───────┬────────┘
                      ▼
             ┌────────────────┐
             │ 跳过权限?       │──是──────────────────────────────────┐
             │ dangerously    │                                     │
             │ SkipPermissions│                                     │
             └───────┬────────┘                                     │
                     │ 否                                           │
                     ▼                                              │
             ┌────────────────┐                                     │
             │ 工具需要权限?   │──否──────────────────────────────────┤
             │ tool.needs     │                                     │
             │ Permissions    │                                     │
             └───────┬────────┘                                     │
                     │ 是                                           │
                     ▼                                              │
             ┌────────────────┐                                     │
             │ 检查配置中的    │──已有权限────────────────────────────┤
             │ allowedTools   │                                     │
             └───────┬────────┘                                     │
                     │ 未授权                                       │
                     ▼                                              │
             ┌────────────────┐                                     │
             │  BashTool?     │                                     │
             └───┬────────┬───┘                                     │
                 │ 是     │ 否                                      │
                 ▼        ▼                                         │
  ┌──────────────────┐ ┌──────────────┐                             │
  │ 检查 Bash 权限    │ │FileEdit/Write?│                            │
  │ 精确/前缀匹配     │ └──┬────────┬──┘                             │
  └──┬──────────┬────┘    │ 是     │ 否                             │
     │ 匹配     │ 不匹配   ▼        │                               │
     │          │  ┌──────────────┐ │                               │
     │          │  │检查会话级     │ │                               │
     │          │  │ 写权限       │ │                               │
     │          │  └─┬─────────┬─┘ │                               │
     │          │    │已授权   │未授权                                │
     │          │    │         │    │                               │
     ├──────────┼────┘         │    │                               │
     │          │              ▼    ▼                               │
     │          │    ┌───────────────────────┐                      │
     │          └───▶│ 显示权限确认对话框      │                      │
     │               │ PermissionRequest     │                      │
     │               └──────────┬────────────┘                      │
     │                          ▼                                   │
     │               ┌───────────────────┐                          │
     │               │   用户选择?        │                          │
     │               └──┬──────┬──────┬──┘                          │
     │        允许此次  │      │      │ 拒绝                        │
     │                 ▼      │      ▼                              │
     │      ┌──────────────┐  │  ┌──────────────┐                   │
     │      │ 临时授权      │  │  │ 拒绝执行      │                   │
     │      │ 仅本次        │  │  │ 中止请求      │                   │
     │      └──────┬───────┘  │  └──────────────┘                   │
     │             │   始终允许 │                                     │
     │             │          ▼                                      │
     │             │  ┌──────────────┐                               │
     │             │  │ 永久授权      │                               │
     │             │  │ 保存到配置    │                               │
     │             │  └──────┬───────┘                               │
     │             │         │                                       │
     ▼             ▼         ▼                                       ▼
  ┌──────────────────────────────────────────────────────────────────────┐
  │                          允许执行                                    │
  └──────────────────────────────────────────────────────────────────────┘
```

### 8.2 Bash 命令权限策略

BashTool 的权限检查最为复杂，支持多级匹配：

```typescript
// 1. 安全命令白名单 (无需权限)
const SAFE_COMMANDS = new Set([
  'git status', 'git diff', 'git log', 'git branch',
  'pwd', 'tree', 'date', 'which'
])

// 2. 精确匹配
// 权限键: "Bash(git commit -m "fix typo")"

// 3. 前缀匹配 (通配符)
// 权限键: "Bash(npm:*)" — 匹配所有 npm 子命令

// 4. 组合命令分解
// "cd src && npm test" → 分别检查 "cd src" 和 "npm test"

// 5. 命令注入检测
// 使用 Haiku 模型分析命令是否包含注入风险
```

### 8.3 权限存储

```typescript
// 持久权限 — 保存到项目配置文件
// ~/.claude/projects/<path-hash>/.claude/config.json
{
  "allowedTools": [
    "Bash(npm test:*)",        // npm test 系列命令
    "Bash(git commit -m:*)",   // git commit 系列
    "Bash(python:*)",          // python 命令
    "FileEdit",                // 文件编辑 (会话级)
    "FileWrite",               // 文件写入 (会话级)
    "Agent"                    // 子代理
  ]
}

// 会话级权限 — 仅存于内存
// FileEditTool, FileWriteTool, NotebookEditTool
// 通过 grantWritePermissionForOriginalDir() 授予
```

---

## 9. 服务层

### 9.1 Claude API 客户端 (`src/services/claude.ts`)

#### 客户端初始化

```typescript
function getAnthropicClient(model?: string): Anthropic {
  // 支持三种后端:
  if (USE_BEDROCK) return new AnthropicBedrock(args)    // AWS Bedrock
  if (USE_VERTEX) return new AnthropicVertex(args)      // Google Vertex AI
  return new Anthropic({ apiKey, ...args })              // 直连 Anthropic API
}
```

#### API 调用流程

```text
 query.ts        claude.ts              Anthropic API       CostTracker
    │                │                       │                   │
    │ querySonnet    │                       │                   │
    │ (messages,     │                       │                   │
    │  systemPrompt, │                       │                   │
    │  tools, ...)   │                       │                   │
    │───────────────▶│                       │                   │
    │                │ withVCR() 包装         │                   │
    │                │ (录制/回放)            │                   │
    │                │──┐                    │                   │
    │                │◀─┘                    │                   │
    │                │ addCacheBreakpoints() │                   │
    │                │ 添加缓存断点           │                   │
    │                │──┐                    │                   │
    │                │◀─┘                    │                   │
    │                │ 构建 system prompt     │                   │
    │                │ (cache_control)       │                   │
    │                │──┐                    │                   │
    │                │◀─┘                    │                   │
    │                │ 构建 tool schemas      │                   │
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
    │                │   ┌── 流式响应 ────────────────┐           │
    │                │   │                  │        │           │
    │                │   │   stream events  │        │           │
    │                │◀──┼──────────────────│        │           │
    │                │   │ handleMessage    │        │           │
    │                │   │ Stream() 记录TTFT│        │           │
    │                │──┐│                  │        │           │
    │                │◀─┘│                  │        │           │
    │                │   └──────────────────────────-┘           │
    │                │                       │                   │
    │                │   finalMessage()      │                   │
    │                │◀──────────────────────│                   │
    │                │                       │                   │
    │                │  ┌─ 成功 ──────────────────────────────┐   │
    │                │  │                    │                │   │
    │                │  │ 计算成本           │                │   │
    │                │  │ (input + output    │                │   │
    │                │  │  + cache tokens)   │                │   │
    │                │  │                    │                │   │
    │                │  │ addToTotalCost(costUSD, duration)   │   │
    │                │──┼────────────────────┼───────────────▶│   │
    │                │  │                    │                │   │
    │ AssistantMessage│  │                    │                │   │
    │◀───────────────│  │                    │                │   │
    │                │  │                    │                │   │
    │                │  ├─ 失败 ──────────────────────────────┤   │
    │                │  │                    │                │   │
    │                │  │ ┌─ 可重试错误 ─────────────────┐    │   │
    │                │  │ │ withRetry()      │           │    │   │
    │                │  │ │ 指数退避重试     │           │    │   │
    │                │  │ │ (最多10次,       │           │    │   │
    │                │  │ │  500ms ~ 32s)   │           │    │   │
    │                │──┼─┼──┐              │           │    │   │
    │                │◀─┼─┼──┘              │           │    │   │
    │                │  │ ├─ 不可重试 ──────────────────┤    │   │
    │                │  │ │                  │          │    │   │
    │                │  │ │ getAssistant     │          │    │   │
    │                │  │ │ MessageFromError │          │    │   │
    │                │──┼─┼──┐              │          │    │   │
    │                │◀─┼─┼──┘              │          │    │   │
    │ 错误            │  │ │                 │          │    │   │
    │ AssistantMessage│  │ │                 │          │    │   │
    │◀───────────────│  │ └─────────────────────────────┘    │   │
    │                │  └────────────────────────────────────┘   │
    │                │                       │                   │
```

#### Prompt Caching 策略

```typescript
// 系统提示词: 始终添加 cache_control
system: [
  { text: "...", cache_control: { type: 'ephemeral' } },
  { text: "...", cache_control: { type: 'ephemeral' } },
]

// 消息: 仅最近 2 条消息添加 cache_control (保持缓存新鲜度)
function addCacheBreakpoints(messages) {
  return messages.map((msg, i) =>
    i > messages.length - 3  // 最后 2 条
      ? addCacheControl(msg)
      : msg
  )
}
```

#### 成本计算

```typescript
// Sonnet 定价
SONNET_INPUT  = $3.00/M tokens
SONNET_OUTPUT = $15.00/M tokens
SONNET_CACHE_WRITE = $3.75/M tokens
SONNET_CACHE_READ  = $0.30/M tokens

// Haiku 定价
HAIKU_INPUT  = $0.80/M tokens
HAIKU_OUTPUT = $4.00/M tokens
HAIKU_CACHE_WRITE = $1.00/M tokens
HAIKU_CACHE_READ  = $0.08/M tokens
```

### 9.2 重试策略

```typescript
// 可重试的错误码
408 → Request Timeout
409 → Lock Timeout (Conflict)
429 → Rate Limited
5xx → Internal Server Error
APIConnectionError → 网络连接失败

// 重试策略
delay = min(500ms * 2^(attempt-1), 32000ms)  // 指数退避
maxRetries = 10 (SWE_BENCH 模式下为 100)

// 特殊: overloaded_error 仅在 SWE_BENCH 模式重试
```

---

## 10. MCP 集成

Claude Code 同时作为 MCP 客户端和 MCP 服务器运行。

### 10.1 双重角色

```text
┌─ 作为 MCP 客户端 ───────────────────────────────────────────────────────┐
│                                                                         │
│  ┌──────────────┐   tools/list    ┌──────────────────────┐              │
│  │              │────────────────▶│                      │              │
│  │  Claude Code │   tools/call    │ 外部 MCP Server 1    │              │
│  │              │────────────────▶│                      │              │
│  │              │                 └──────────────────────┘              │
│  │              │                                                       │
│  │              │   prompts/list  ┌──────────────────────┐              │
│  │              │────────────────▶│                      │              │
│  │              │   prompts/get   │ 外部 MCP Server 2    │              │
│  │              │────────────────▶│                      │              │
│  └──────────────┘                 └──────────────────────┘              │
│                                                                         │
└─────────────────────────────────────────────────────────────────────────┘

┌─ 作为 MCP 服务器 ───────────────────────────────────────────────────────┐
│                                                                         │
│  ┌──────────────────┐   tools/list   ┌────────────────────────────┐     │
│  │ 外部 MCP Client   │──────────────▶│                            │     │
│  │ (如 VS Code 插件) │   tools/call   │ Claude Code MCP Server    │     │
│  │                  │──────────────▶│                            │     │
│  └──────────────────┘               └────────────────────────────┘     │
│                                                                         │
└─────────────────────────────────────────────────────────────────────────┘
```

### 10.2 MCP 客户端 (`src/services/mcpClient.ts`)

#### 服务器配置层级

```
优先级 (高 → 低):
1. 项目配置  (项目 .claude/config.json 中的 mcpServers)
2. .mcprc 文件 (项目根目录的 .mcprc, 需用户审批)
3. 全局配置  (~/.claude/config.json 中的 mcpServers)
```

#### 连接流程

```typescript
// 支持两种传输协议
type McpServerConfig =
  | { type: 'stdio'; command: string; args: string[]; env?: Record<string, string> }
  | { type: 'sse'; url: string }

// 连接所有配置的服务器
const clients = await Promise.all(
  servers.map(async ([name, config]) => {
    const transport = config.type === 'sse'
      ? new SSEClientTransport(new URL(config.url))
      : new StdioClientTransport({ command: config.command, args: config.args })

    const client = new Client({ name: 'claude', version: '0.1.0' })
    await client.connect(transport)  // 5 秒超时
    return { name, client, type: 'connected' }
  })
)
```

#### MCP 工具集成

```typescript
// 将 MCP 服务器的工具转换为内部 Tool 接口
export const getMCPTools = memoize(async (): Promise<Tool[]> => {
  const toolsList = await requestAll('tools/list', ListToolsResultSchema, 'tools')

  return toolsList.flatMap(({ client, result: { tools } }) =>
    tools.map(tool => ({
      ...MCPTool,                                        // 基础模板
      name: `mcp__${client.name}__${tool.name}`,        // 命名: mcp__server__tool
      description: async () => tool.description ?? '',
      inputJSONSchema: tool.inputSchema,                 // 直接使用 JSON Schema
      async *call(args) {
        const data = await callMCPTool({ client, tool: tool.name, args })
        yield { type: 'result', data, resultForAssistant: data }
      },
    }))
  )
})
```

### 10.3 MCP 服务器 (`src/entrypoints/mcp.ts`)

Claude Code 也可作为 MCP 服务器运行，暴露内置工具给其他客户端：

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

## 11. UI 组件体系

### 11.1 技术栈

Claude Code 使用 **React + Ink** 构建终端 UI：
- **React**: 声明式组件模型
- **Ink**: 将 React 组件渲染到终端
- **Yoga (WASM)**: CSS Flexbox 布局引擎

### 11.2 组件层级

```text
REPL.tsx
├── Logo.tsx (品牌标识)
├── ProjectOnboarding.tsx (项目引导)
│
├── 消息列表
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
└── 控制区域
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

### 11.3 Static vs Transient 渲染策略

Ink 的 `<Static>` 组件将已完成的消息"锁定"在终端输出中（不再重新渲染），而进行中的消息作为动态区域持续更新：

```typescript
// 判断消息是否应静态渲染
function shouldRenderStatically(message, messages, unresolvedToolUseIDs): boolean {
  // 已解决的工具调用 → 静态
  // 进行中的工具调用 → 动态
  // 纯文本消息 → 静态
  // 有未解决同级工具调用的消息 → 动态
}
```

### 11.4 输入处理 (`PromptInput.tsx`)

```text
                    ┌──────────┐
                    │ 用户输入  │
                    └────┬─────┘
                         ▼
                  ┌────────────┐
                  │  输入类型?  │
                  └──┬───┬───┬─┘
                     │   │   │
        以 ! 开头 ───┘   │   └─── 普通文本
                         │
                    以 / 开头
                         │
    ┌────────────┐  ┌────┴───────────┐  ┌────────────────┐
    │Bash 模式    │  │ 命令模式        │  │ 提示模式        │
    │直接执行     │  │ 显示命令建议列表 │  │ 发送给 Claude   │
    │Shell 命令   │  └────┬───────────┘  └────┬───────────┘
    └────┬───────┘       ▼                   ▼
         │         ┌─────────────────┐  ┌──────────────┐
         ▼         │ 命令自动补全     │  │ 有粘贴图片?   │
    ┌──────────┐   │ useSlashCommand │  └──┬───────┬───┘
    │ 验证命令  │   │ Typeahead      │     │ 是    │ 否
    └────┬─────┘   └────┬────────────┘     ▼       ▼
         │              ▼            ┌─────────┐ ┌─────────┐
         ▼         ┌──────────┐      │创建多模态│ │创建文本  │
    ┌──────────┐   │ 选择命令  │      │消息      │ │消息     │
    │通过       │   └────┬─────┘      │image+text│ │         │
    │BashTool  │        ▼            └────┬────┘ └────┬────┘
    │执行       │   ┌──────────┐           │          │
    └────┬─────┘   │ 执行命令  │           │          │
         │         └────┬─────┘           │          │
         │              │                 │          │
         ▼              ▼                 ▼          ▼
    ┌──────────────────────────────────────────────────────┐
    │              提交到 query 引擎                        │
    └──────────────────────────────────────────────────────┘
```

---

## 12. 配置与状态管理

### 12.1 配置层级

```text
┌─ 全局配置 ──────────────────────────────────────┐
│                                                  │
│  ┌──────────────────────────────────────┐        │
│  │ ~/.claude/config.json (GlobalConfig) │        │
│  └──────────────┬───────────────────────┘        │
│                 │                                │
│  ┌──────────────────────────────────────┐        │
│  │ ~/.claude/CLAUDE.md (全局指令)        │        │
│  └──────────────┬───────────────────────┘        │
│                 │                                │
└─────────────────┼────────────────────────────────┘
                  │
                  ▼  (继承 & 合并)
┌─ 项目配置 ──────────────────────────────────────┐
│                                                  │
│  ┌───────────────────────────────────────────┐   │
│  │ <project>/.claude/config.json             │   │
│  │ (ProjectConfig)                           │   │
│  └──────────────┬────────────────────────────┘   │
│                 │                                │
│  ┌───────────────────────────────────────────┐   │
│  │ <project>/CLAUDE.md (项目指令)             │   │
│  └──────────────┬────────────────────────────┘   │
│                 │ (发现子目录)                    │
│                 ▼                                │
│  ┌───────────────────────────────────────────┐   │
│  │ <project>/src/CLAUDE.md (子目录指令)       │   │
│  └───────────────────────────────────────────┘   │
│                 │                                │
└─────────────────┼────────────────────────────────┘
                  │
                  ▼
┌─ 运行时状态 ────────────────────────────────────┐
│                                                  │
│  ┌───────────────────────────────────────────┐   │
│  │ 内存状态                                   │   │
│  │ 会话级权限、CWD、消息                       │   │
│  └───────────────────────────────────────────┘   │
│                                                  │
└──────────────────────────────────────────────────┘
```

### 12.2 全局配置 (`GlobalConfig`)

```typescript
type GlobalConfig = {
  // 用户设置
  theme: 'dark' | 'light' | 'light-daltonized' | 'dark-daltonized'
  verbose: boolean
  preferredNotifChannel: string

  // 状态追踪
  numStartups: number
  hasCompletedOnboarding: boolean
  lastOnboardingVersion: string
  hasAcknowledgedCostThreshold: boolean
  autoUpdaterStatus: 'disabled' | 'enabled' | 'not_configured'

  // 认证
  primaryApiKey?: string
  oauthAccount?: { email: string; accountUuid: string }
  customApiKeyResponses?: { approved: string[]; rejected: string[] }

  // MCP
  mcpServers?: Record<string, McpServerConfig>

  // 项目索引
  projects: Record<string, ProjectConfig>
}
```

### 12.3 项目配置 (`ProjectConfig`)

```typescript
type ProjectConfig = {
  // 权限
  allowedTools: string[]          // 已批准的工具权限列表
  hasTrustDialogAccepted: boolean // 已接受信任对话框
  hasCompletedProjectOnboarding: boolean

  // 上下文
  context: Record<string, string> // 自定义上下文变量
  dontCrawlDirectory: boolean     // 禁止索引目录

  // 工具配置
  enableArchitectTool: boolean
  mcpServers?: Record<string, McpServerConfig>

  // MCP 审批
  approvedMcprcServers?: string[]
  rejectedMcprcServers?: string[]

  // 会话统计 (上次退出时保存)
  lastCost?: number
  lastAPIDuration?: number
  lastDuration?: number
  lastSessionId?: string
}
```

---

## 13. 上下文构建

### 13.1 上下文收集 (`src/context.ts`)

```text
                      ┌──────────────┐
                      │ getContext()  │
                      └──────┬───────┘
                             ▼
                      ┌──────────────┐
                      │  并行收集     │
                      └──┬─┬─┬─┬─┬─┬┘
                         │ │ │ │ │ │
         ┌───────────────┘ │ │ │ │ └───────────────────┐
         │       ┌─────────┘ │ │ └──────────┐          │
         │       │     ┌─────┘ └─────┐      │          │
         ▼       ▼     ▼             ▼      ▼          ▼
┌──────────┐┌────────┐┌──────────┐┌──────┐┌────────┐┌──────────────┐
│getGit    ││getDir  ││getClaude ││get   ││getCode ││ProjectConfig │
│Status()  ││Struc   ││Files()   ││Readme││Style() ││.context      │
│分支、状态 ││ture()  ││搜索所有  ││()    ││代码风格 ││用户自定义    │
│最近提交   ││LSTool  ││CLAUDE.md ││读取  ││描述    ││上下文        │
│          ││输出    ││          ││README││        ││              │
└────┬─────┘└───┬────┘└────┬─────┘└──┬───┘└───┬────┘└──────┬───────┘
     │          │          │         │        │            │
     └──────────┴──────┬───┴─────────┴────────┴────────────┘
                       ▼
              ┌────────────────┐
              │  合并上下文     │
              └───────┬────────┘
                      ▼
     ┌───────────────────────────────────────┐
     │ 格式化为 XML 标签                      │
     │ <context name='key'>value</context>   │
     └───────────────────┬───────────────────┘
                         ▼
              ┌────────────────────┐
              │ 附加到系统提示词    │
              └────────────────────┘
```

### 13.2 系统提示词构成

```typescript
const systemPrompt = [
  getCLISyspromptPrefix(),   // "You are Claude Code, Anthropic's official CLI..."
  getMainPrompt(),           // 核心行为指令 (安全、风格、工具使用)
  getEnvInfo(),              // 环境信息 (CWD, git, platform, date, model)
  getSafetyReminder(),       // 安全提醒 (重复强调)
]

// 在 query 时动态附加上下文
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

## 14. 成本追踪

### 14.1 追踪机制 (`src/cost-tracker.ts`)

```typescript
// 全局状态
const STATE = {
  totalCost: 0,           // 累积 USD 费用
  totalAPIDuration: 0,    // 累积 API 响应时间 (ms)
  startTime: Date.now(),  // 会话开始时间
}

// 每次 API 调用后更新
addToTotalCost(costUSD: number, durationMs: number)

// 会话退出时保存到项目配置
process.on('exit', () => {
  saveCurrentProjectConfig({
    lastCost: STATE.totalCost,
    lastAPIDuration: STATE.totalAPIDuration,
    lastDuration: Date.now() - STATE.startTime,
  })
})

// 下次启动时上报上一次的费用
logEvent('tengu_exit', {
  last_session_cost: projectConfig.lastCost,
  last_session_api_duration: projectConfig.lastAPIDuration,
  last_session_duration: projectConfig.lastDuration,
})
```

### 14.2 费用阈值提醒

当累计费用超过 $5 时，显示 `CostThresholdDialog`：

```typescript
useEffect(() => {
  if (getTotalCost() >= 5 && !haveShownCostDialog) {
    setShowCostDialog(true)
  }
}, [messages])
```

---

## 15. 关键设计模式

### 15.1 异步生成器 (AsyncGenerator)

整个工具执行管道基于 AsyncGenerator 构建，实现**流式处理**和**中间进度上报**：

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
│    REPL      │ ──渲染───▶ │   终端 UI    │                     │
│ setMessages  │            │              │                     │
└──────────────┘            └──────────────┘                     │

(注: query() 调用 tool.call(), tool 通过 yield 返回 progress/result, query 再 yield message 给 REPL)
```

**优势**：
- 中间结果实时显示（如子代理进度）
- 支持随时中止（通过 AbortController）
- 内存效率高（无需缓存完整结果）

### 15.2 递归代理 (Recursive Agent)

AgentTool 通过递归调用 `query()` 实现子代理，核心约束：

```
Main Agent (query)
  ├── tools: [Agent, Bash, FileEdit, FileRead, Glob, Grep, ...]
  └── AgentTool.call()
       └── Sub-Agent (query)
            └── tools: [FileRead, Glob, Grep, LS, ...] (只读工具)
            └── 无法调用 AgentTool (防止无限递归)
```

### 15.3 Prompt Caching 策略

使用 Anthropic 的 Prompt Caching 减少重复 token 费用：

```
System Prompt  → cache_control: ephemeral (始终缓存)
最后 2 条消息 → cache_control: ephemeral (保持缓存新鲜)
其他消息     → 无缓存标记 (依赖服务端自动缓存)
```

### 15.4 并发控制

```typescript
// 只读工具可并发执行 (最多 10 个)
if (allToolsAreReadOnly) {
  yield* runToolsConcurrently(toolUseMessages, MAX_CONCURRENCY=10)
} else {
  // 写入工具必须串行执行
  yield* runToolsSerially(toolUseMessages)
}
```

### 15.5 消息规范化与重排序

```text
┌──────────────┐     ┌──────────────────────┐     ┌──────────────────────────┐
│ 原始消息列表  │────▶│ normalizeMessages()  │────▶│ reorderMessages()        │
│              │     │ 拆分多块消息          │     │ 重排序: 工具调用→进度→结果 │
└──────────────┘     └──────────────────────┘     └────────┬─────────┬───────┘
                                                           │         │
                                               ┌───────────┘         └──────────┐
                                               ▼                                ▼
                                ┌────────────────────────────┐   ┌────────────────────┐
                                │ normalizeMessagesForAPI()   │   │ 过滤空消息          │
                                │ 合并 tool_result            │   │ Static/Transient   │
                                │ 过滤 progress              │   │ 分类               │
                                └─────────────┬──────────────┘   └─────────┬──────────┘
                                              ▼                            ▼
                                     ┌──────────────┐            ┌──────────────┐
                                     │  发送到 API   │            │  渲染到 UI    │
                                     └──────────────┘            └──────────────┘
```

---

## 16. 技术栈总结

| 层级 | 技术 | 用途 |
|------|------|------|
| **运行时** | Node.js + Bun 兼容 | JavaScript 运行环境 |
| **语言** | TypeScript (严格模式) | 类型安全 |
| **UI 框架** | React + Ink | 终端 UI 渲染 |
| **布局引擎** | Yoga (WASM) | CSS Flexbox 终端布局 |
| **CLI 解析** | Commander.js | 命令行参数解析 |
| **API 客户端** | @anthropic-ai/sdk | Claude API 调用 |
| **MCP** | @modelcontextprotocol/sdk | MCP 协议客户端/服务器 |
| **搜索** | ripgrep (vendored) | 快速文件内容搜索 |
| **验证** | Zod | 运行时类型验证 |
| **错误追踪** | Sentry | 生产环境错误监控 |
| **分析** | Statsig | 功能标记与事件分析 |
| **认证** | OAuth 2.0 | Anthropic Console 认证 |
| **Shell** | PersistentShell (自研) | 持久化 Bash 进程管理 |

### 数据流总览

```text
                                    ┌────────┐
                                    │  用户   │◀──────────────────────────────────┐
                                    └───┬────┘                                   │
                                        │ 输入                                   │
                                        ▼                                        │
                                 ┌──────────────┐                                │
                                 │ PromptInput  │                                │
                                 └──┬─────┬───┬─┘                                │
                                    │     │   │                                  │
                         Bash 命令 ─┘     │   └─ 普通提示                         │
                                    斜杠命令                                      │
              ┌─────────────────┐    │    │    ┌─────────────────┐               │
              │ BashTool        │    │    │    │                 │               │
              │ 直接执行         │    │    └───▶│  QueryEngine    │◀──────┐       │
              └───────┬─────────┘    │         │                 │       │       │
                      │              ▼         └──┬──────┬───┬───┘       │       │
                      │  ┌────────────────┐       │      │   │          │       │
                      │  │ Command 执行    │       │      │   │          │       │
                      │  └──┬──────────┬──┘       │      │   │          │       │
                      │     │          │          │      │   │          │       │
                      │  prompt 类型   local 类型  │      │   │          │       │
                      │     │          │          │      │   │          │       │
                      │     └─────────▶│──────────┘      │   │          │       │
                      │                │                 │   │          │       │
                      ▼                │    系统提示词 +   │   │          │       │
              ┌───────────────┐        │    上下文 + 消息  │   │          │       │
              │PersistentShell│        │                 ▼   │          │       │
              └───────┬───────┘        │        ┌──────────┐ │          │       │
                      │                │        │Claude API│ │          │       │
                      │                │        └────┬─────┘ │          │       │
                      │                │    Assistant │       │          │       │
                      │                │     Message  │       │          │       │
                      │                │             ─┘       │          │       │
                      │                │                      │          │       │
                      │                │             tool_use ▼          │       │
                      │                │          ┌──────────────┐       │       │
                      │                │          │  权限检查     │       │       │
                      │                │          └──┬────────┬──┘       │       │
                      │                │          允许│        │拒绝     │       │
                      │                │             │        ▼         │       │
                      │                │             │  ┌──────────┐    │       │
                      │                │             │  │用户确认   │    │       │
                      │                │             │  └─┬──────┬─┘    │       │
                      │                │             │ 允许│      │拒绝  │       │
                      │                │             │    │      │     │       │
                      │                │             ▼    ▼      │     │       │
                      │                │        ┌──────────────┐ │     │       │
                      │                │        │  工具执行     │ │     │       │
                      │                │        └┬─┬──┬──┬──┬──┘ │     │       │
                      │                │         │ │  │  │  │    │     │       │
                      │   AgentTool ───┼─────────┘ │  │  │  │    │     │       │
                      │                │    ┌──────┘  │  │  │    │     │       │
                      ▲    BashTool ───┼────┘         │  │  │    │     │       │
                      │                │              │  │  │    │     │       │
              ┌───────┴──────┐         │   File*Tool ─┘  │  │    │     │       │
              │ 子代理 Query  │         │                 │  │    │     │       │
              │  (递归)       │─────────┼──▶Claude API    │  │    │     │       │
              └──────────────┘         │                 │  │    │     │       │
                                       │        Glob/ ──┘  │    │     │       │
                                       │        Grep       │    │     │       │
                                       │                   │    │     │       │
                              ┌────────┴──┐    MCPTool ────┘    │     │       │
                              │文件系统    │                     │     │       │
                              └───────────┘   ┌────────────────┐│     │       │
                                              │外部 MCP 服务器  ││     │       │
                              ┌───────────┐   └────────────────┘│     │       │
                              │ripgrep 搜索│                    │     │       │
                              └───────────┘       tool_result──▶│     │       │
                                                                │     │       │
                                       纯文本响应───────────────▶│     │       │
                                                                │     │       │
                                                                ▼     ▼       │
                                                        ┌──────────────┐      │
                                                        │  结果消息     │      │
                                                        └──┬─────┬───┬─┘      │
                                                           │     │   │        │
                                                           ▼     │   ▼        │
                                                 ┌──────────┐ │ ┌────────┐    │
                                                 │费用追踪   │ │ │日志文件 │    │
                                                 └──────────┘ │ └────────┘    │
                                                              ▼               │
                                                     ┌──────────────┐         │
                                                     │消息列表渲染   │─────────┘
                                                     └──────────────┘
```

---

## 附录: 关键文件索引

| 文件 | 职责 |
|------|------|
| `src/entrypoints/cli.tsx` | CLI 入口，参数解析，启动流程 |
| `src/entrypoints/mcp.ts` | MCP Server 入口 |
| `src/screens/REPL.tsx` | 交互式会话核心组件 |
| `src/query.ts` | Agentic Loop 查询引擎 |
| `src/tools.ts` | 工具注册中心 |
| `src/commands.ts` | 命令注册中心 |
| `src/permissions.ts` | 权限检查核心逻辑 |
| `src/context.ts` | 上下文构建（git、目录、CLAUDE.md） |
| `src/services/claude.ts` | Anthropic API 调用、重试、成本计算 |
| `src/services/mcpClient.ts` | MCP 客户端连接与工具/命令加载 |
| `src/utils/messages.tsx` | 消息创建、规范化、重排序 |
| `src/utils/PersistentShell.ts` | 持久化 Shell 进程（文件 IPC） |
| `src/utils/config.ts` | 配置读写（全局/项目/MCP） |
| `src/constants/prompts.ts` | 系统提示词定义 |
| `src/cost-tracker.ts` | 费用追踪 |
| `src/components/PromptInput.tsx` | 输入处理与命令自动补全 |
| `src/components/permissions/*.tsx` | 权限请求 UI 组件 |
| `src/tools/AgentTool/AgentTool.tsx` | 子代理工具实现 |
| `src/tools/BashTool/BashTool.tsx` | Shell 命令工具实现 |
