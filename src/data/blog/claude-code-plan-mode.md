---
title: "Claude Code Plan 模式深度分析"
pubDatetime: 2026-02-18T10:00:00Z
description: "分析 Claude Code Plan 模式的实现原理，对比 v0.2.8 与 v2.x 的演进"
tags: ["claude-code", "plan-mode", "source-code-analysis"]
lang: zh
translationKey: "claude-code-plan-mode"
---

# Claude Code Plan 模式深度分析

> 基于 `sources/claude-code` (v0.2.8 源码) 分析，并结合当前版本 (v2.x) 的 Plan 模式进行对比

## 1. 概述

Claude Code 的 "Plan 模式" 是一种**受限执行模式**，旨在将"思考/规划"与"执行/修改"分离。其核心理念是：在 Plan 模式下，Claude 只能**探索和分析**代码库，输出一份实施方案供用户审阅，在获得用户批准后才进入执行阶段。

在 v0.2.8 中，这一理念通过 **ArchitectTool** 实现（工具级别的原型方案）。在后续的 v1.x/v2.x 中，演进为完整的**系统级 Plan Mode**，配备了 `EnterPlanMode` / `ExitPlanMode` 专用工具。

## 2. 演进历程

```
v0.2.8 (Research Preview)        v1.x+                    v2.x (当前)
┌─────────────────────┐    ┌───────────────────┐    ┌────────────────────────┐
│   ArchitectTool     │    │  Plan Mode v1     │    │   Plan Mode v2         │
│   (工具级原型)       │ →  │  (系统级模式)      │ →  │   (成熟的系统模式)      │
│   - 子代理方式       │    │  - EnterPlanMode  │    │   - 自动建议进入       │
│   - 手动触发         │    │  - ExitPlanMode   │    │   - 权限预声明         │
│   - 需 CLI flag     │    │  - 工具白名单      │    │   - Task 集成          │
└─────────────────────┘    └───────────────────┘    └────────────────────────┘
```

## 3. v0.2.8: ArchitectTool (Plan 模式原型)

### 3.1 整体架构

在 v0.2.8 中，Plan 功能通过 `ArchitectTool` 实现，它是一个独立的**子代理工具**（而非系统级模式）。

**关键源码位置：**
- `src/tools/ArchitectTool/ArchitectTool.tsx` — 工具实现
- `src/tools/ArchitectTool/prompt.ts` — 系统提示词
- `src/tools.ts` — 工具注册与开关
- `src/utils/config.ts` — 配置项定义
- `src/entrypoints/cli.tsx` — CLI 入口，`--enable-architect` 标志

### 3.2 ArchitectTool 工作流

```text
用户              Claude (主对话)         ArchitectTool (子代理)      Claude API
 │                     │                        │                       │
 │  提出任务需求        │                        │                       │
 │────────────────────▶│                        │                       │
 │                     │ 判断需要规划             │                       │
 │                     │ 调用 ArchitectTool       │                       │
 │                     │  传入 {prompt, context}  │                       │
 │                     │───────────────────────▶│                       │
 │                     │                        │ [使用独立的              │
 │                     │                        │  ARCHITECT_SYSTEM_PROMPT]│
 │                     │                        │ [仅限 FS_EXPLORATION_   │
 │                     │                        │  TOOLS]                │
 │                     │                        │  使用受限工具集发起查询   │
 │                     │                        │──────────────────────▶│
 │                     │                        │                       │
 │                     │              ┌─────────┤  探索代码库 (循环)      │
 │                     │              │         │◀─ 返回工具调用指令 ─────│
 │                     │              │         │  执行只读工具            │
 │                     │              │         │  (Read/Glob/Grep/Ls)   │
 │                     │              │         │── 提交工具结果 ────────▶│
 │                     │              └────────▶│                       │
 │                     │                        │                       │
 │                     │                        │◀── 返回最终实施方案 ────│
 │                     │◀── 返回方案文本 ────────│                       │
 │◀── 展示实施方案 ─────│                        │                       │
 │                     │                        │                       │
 │    [用户决定是否继续执行]                      │                       │
```

### 3.3 核心实现解析

#### 3.3.1 工具定义与注册

```typescript
// src/tools.ts
export const getTools = memoize(
  async (enableArchitect?: boolean): Promise<Tool[]> => {
    const tools = [...getAllTools(), ...(await getMCPTools())]
    // ArchitectTool 默认禁用，需显式开启
    if (enableArchitect) {
      tools.push(ArchitectTool)
    }
    const isEnabled = await Promise.all(tools.map(tool => tool.isEnabled()))
    return tools.filter((_, i) => isEnabled[i])
  },
)
```

**开启方式有两种：**

1. **CLI 标志**：`claude --enable-architect` (或 `-ea`)
2. **项目配置**：在 `ProjectConfig` 中设置 `enableArchitectTool: true`

```typescript
// src/entrypoints/cli.tsx (line 384-385)
const [tools, mcpClients] = await Promise.all([
  getTools(enableArchitect ?? getCurrentProjectConfig().enableArchitectTool),
  getClients(),
])
```

#### 3.3.2 受限工具集

ArchitectTool 内部仅允许使用文件探索相关工具：

```typescript
// src/tools/ArchitectTool/ArchitectTool.tsx
const FS_EXPLORATION_TOOLS: Tool[] = [
  BashTool,      // Shell 命令 (可执行 ls, find 等)
  LSTool,        // 目录列表
  FileReadTool,  // 文件读取
  FileWriteTool, // 文件写入 (⚠️ 注意：这里包含了写入工具)
  GlobTool,      // 文件模式匹配
  GrepTool,      // 内容搜索
]
```

> **注意**: `FileWriteTool` 被包含在探索工具集中，这可能用于写入计划文件。但 `FileEditTool` 被排除，表明设计意图是阻止对现有文件的修改。

在工具调用时，会从当前可用工具中过滤出白名单内的工具：

```typescript
// ArchitectTool.tsx (line 67-69)
const allowedTools = (toolUseContext.options.tools ?? []).filter(_ =>
  FS_EXPLORATION_TOOLS.map(_ => _.name).includes(_.name),
)
```

#### 3.3.3 独立系统提示词

ArchitectTool 使用完全独立的系统提示词，而非继承主对话的提示词：

```typescript
// src/tools/ArchitectTool/prompt.ts
export const ARCHITECT_SYSTEM_PROMPT = `You are an expert software architect.
Your role is to analyze technical requirements and produce clear,
actionable implementation plans.
These plans will then be carried out by a junior software engineer
so you need to be specific and detailed.
However do not actually write the code, just explain the plan.
...
IMPORTANT: Do not ask the user if you should implement the changes at the end.
Just provide the plan as described above.
IMPORTANT: Do not attempt to write the code or use any string modification tools.
Just provide the plan.`
```

**核心约束通过提示词工程实现：**
- 角色定位：软件架构师（非程序员）
- 输出格式：实施方案（非代码）
- 明确禁止：不写代码、不用修改类工具、不询问是否执行

#### 3.3.4 子代理执行机制

ArchitectTool 创建一个**独立的对话循环**（子代理），与主对话隔离：

```typescript
// ArchitectTool.tsx (line 57-93)
async *call({ prompt, context }, toolUseContext, canUseTool) {
    // 1. 构建用户消息
    const content = context
      ? `<context>${context}</context>\n\n${prompt}`
      : prompt
    const messages: Message[] = [createUserMessage(content)]

    // 2. 过滤出允许的工具
    const allowedTools = (toolUseContext.options.tools ?? []).filter(_ =>
      FS_EXPLORATION_TOOLS.map(_ => _.name).includes(_.name),
    )

    // 3. 启动独立的查询循环
    const lastResponse = await lastX(
      query(
        messages,
        [ARCHITECT_SYSTEM_PROMPT],  // 使用 Architect 专用提示词
        await getContext(),
        canUseTool,
        {
          ...toolUseContext,
          options: { ...toolUseContext.options, tools: allowedTools },
        },
      ),
    )

    // 4. 返回方案文本
    const data = lastResponse.message.content.filter(_ => _.type === 'text')
    yield {
      type: 'result',
      data,
      resultForAssistant: this.renderResultForAssistant(data),
    }
}
```

### 3.4 v0.2.8 的完整工具对照表

| 工具 | 主对话可用 | ArchitectTool 子代理可用 | 只读属性 |
|------|-----------|-------------------------|---------|
| AgentTool | ✅ | ❌ | ✅ |
| BashTool | ✅ | ✅ | ❌ |
| GlobTool | ✅ | ✅ | ✅ |
| GrepTool | ✅ | ✅ | ✅ |
| LSTool | ✅ | ✅ | ✅ |
| FileReadTool | ✅ | ✅ | ✅ |
| **FileEditTool** | ✅ | ❌ | ❌ |
| FileWriteTool | ✅ | ✅ | ❌ |
| NotebookReadTool | ✅ | ❌ | ✅ |
| NotebookEditTool | ✅ | ❌ | ❌ |
| ThinkTool | ✅ | ❌ | ✅ |
| StickerRequestTool | ✅ | ❌ | ❌ |
| ArchitectTool | ✅ (需开启) | ❌ (不可递归) | ✅ |
| MCP Tools | ✅ | ❌ | 取决于 MCP |

## 4. 当前版本 (v2.x): 系统级 Plan Mode

### 4.1 架构概览

当前版本将 Plan Mode 从"工具级子代理"提升为"系统级执行模式"，引入了两个专用工具：

- **`EnterPlanMode`**: 主动请求进入计划模式
- **`ExitPlanMode`**: 完成计划，提交用户审批

```text
                    ┌─────────────────────────────────┐
                    │          启动 Claude Code         │
                    └────────────────┬────────────────┘
                                     ▼
                ┌────────────────────────────────────────┐
                │            Normal Mode                  │
                │  正常执行 (Read/Write/Edit/Bash...)      │◀─────────────┐
                └──────┬─────────────────────┬───────────┘              │
                       │                     │                          │
          EnterPlanMode│(用户批准)            │ 任务完成                  │
                       ▼                     ▼                          │
                ┌────────────────────────┐  [结束]                      │
                │       Plan Mode        │                              │
                │  ・探索代码              │                              │
                │   (Read/Glob/Grep/Bash)│                              │
                │  ・写入计划文件          │                              │
                │  ・AskUserQuestion     │──── ExitPlanMode (用户批准) ──┘
                │   (澄清需求)           │──── 用户拒绝方案 ─────────────┘
                └────────────────────────┘
```

### 4.2 进入 Plan Mode 的触发条件

Claude 会在以下场景**主动建议**进入 Plan Mode：

1. **新功能实现** — 需要架构决策
2. **多种有效方案** — 需要用户选择
3. **代码修改** — 影响现有行为
4. **架构决策** — 技术选型
5. **多文件变更** — 涉及 2-3 个以上文件
6. **需求不明确** — 需要先探索再理解
7. **用户偏好相关** — 实现方式有多种可能

**不应进入 Plan Mode 的场景：**
- 单行或少量修改（typo、明显 bug）
- 需求非常明确的单函数添加
- 纯研究/探索任务

### 4.3 Plan Mode 下的工具限制

```text
┌─────────────────────────────────┐  ┌──────────────────────────┐  ┌──────────────────────────┐
│     Plan Mode 可用工具           │  │   Plan Mode 禁用工具 [✗]  │  │   Plan Mode 专用          │
│                                 │  │                          │  │                          │
│  ・Read     文件读取             │  │  ✗ Edit     文件编辑      │  │  ✓ ExitPlanMode          │
│  ・Glob     文件搜索             │  │  ✗ Write    文件写入      │  │    退出计划模式            │
│  ・Grep     内容搜索             │  │  ✗ NotebookEdit          │  │                          │
│  ・Bash     命令执行             │  │           笔记本编辑      │  └──────────────────────────┘
│  ・WebFetch 网页获取             │  │                          │
│  ・WebSearch 网页搜索            │  └──────────────────────────┘
│  ・AskUserQuestion 用户交互      │
│  ・Task     子代理               │
└─────────────────────────────────┘
```

### 4.4 Plan Mode 完整工作流

```text
用户              Claude Code              Plan 文件         Claude API
 │                     │                      │                  │
 │  提出实现任务        │                      │                  │
 │────────────────────▶│                      │                  │
 │                     │ 评估任务复杂度         │                  │
 │                     │                      │                  │
 │          ┌──────────┴──────────┐           │                  │
 │          │ 任务需要规划?        │           │                  │
 │          └──┬──────────────┬───┘           │                  │
 │         [是]│              │[否]            │                  │
 │             │              │               │                  │
 │◀─ EnterPlanMode ──────────│               │                  │
 │── 批准进入 Plan Mode ─────▶│               │                  │
 │             │              │               │                  │
 │             │ [进入受限模式: 禁用 Edit/Write/NotebookEdit]      │
 │             │              │               │                  │
 │             │ ── Plan Mode 探索阶段 ──     │                  │
 │             │  Glob/Grep 搜索代码库        │                  │
 │             │  Read 读取关键文件            │                  │
 │             │  Bash 运行分析命令            │                  │
 │             │              │               │                  │
 │             │  (如需求不明确)               │                  │
 │◀─ AskUserQuestion 澄清需求 │               │                  │
 │── 提供澄清信息 ──────────▶│               │                  │
 │             │              │               │                  │
 │             │  写入实施方案 ──────────────▶│                  │
 │             │              │               │                  │
 │◀─ ExitPlanMode (含权限预声明)              │                  │
 │             │              │               │                  │
 │     ┌───────┴───────┐      │               │                  │
 │     │ 用户批准?      │      │               │                  │
 │     └──┬─────────┬──┘      │               │                  │
 │    [批准]        [拒绝]     │               │                  │
 │        │          │        │               │                  │
 │        │ [恢复正常模式]     │               │                  │
 │        │ ── 执行阶段 ──    │               │                  │
 │        │ Edit/Write 实施变更│               │                  │
 │        │ Bash 运行测试      │               │                  │
 │        │          │        │               │                  │
 │        │    拒绝或修改意见   │               │                  │
 │────────│──▶ 调整方案        │               │                  │
 │        │          │        │  直接执行       │                  │
 │        │          │        │ (跳过 Plan Mode)│                  │
```

### 4.5 ExitPlanMode 的权限预声明机制

`ExitPlanMode` 支持 `allowedPrompts` 参数，允许在方案中预声明执行阶段需要的权限：

```typescript
// ExitPlanMode 参数结构
{
  allowedPrompts: [
    { tool: "Bash", prompt: "run tests" },
    { tool: "Bash", prompt: "install dependencies" }
  ]
}
```

这解决了一个关键用户体验问题：**避免在执行阶段频繁弹出权限确认**。用户在审批方案时一次性授权所需操作。

### 4.6 Task 工具中的 Plan Agent

当前版本的 Task 工具还提供了一个专门的 **Plan 子代理类型**：

```
Task(subagent_type="Plan")
```

该 Plan 子代理具备以下特征：
- 角色：软件架构师
- 可用工具：除 Task、ExitPlanMode、Edit、Write、NotebookEdit 外的所有工具
- 输出：分步实施方案，识别关键文件，考虑架构权衡

## 5. 架构对比分析

### 5.1 v0.2.8 vs 当前版本

```text
┌─────────────────────────────────────────────────┐
│            v0.2.8 ArchitectTool                  │
│                                                  │
│  ┌────────┐  调用工具  ┌──────────────────────┐  │
│  │ 主对话  │─────────▶│ ArchitectTool 子代理  │  │
│  │        │◀─────────│  (独立对话循环)        │  │
│  └────────┘ 返回方案   │                      │  │
│                       │──▶ Claude API         │  │
│                       │                      │  │
│                       │···▶ FS_EXPLORATION_   │  │
│                       │     TOOLS (受限工具集) │  │
│                       └──────────────────────┘  │
└─────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────┐
│              v2.x Plan Mode                      │
│                                                  │
│  ┌─────────────┐  EnterPlanMode  ┌───────────┐  │
│  │   主对话     │──────────────▶│  主对话     │  │
│  │ Normal Mode │◀──────────────│ Plan Mode  │  │
│  │             │  ExitPlanMode  │            │  │
│  └──────┬──────┘                │···▶ 工具   │  │
│         │                       │  限制层    │  │
│         │  读取方案              │  (禁用     │  │
│         │       ┌──────────┐   │ Edit/Write)│  │
│         └──────▶│ Plan 文件 │◀──│  写入      │  │
│                 └──────────┘   └───────────┘  │
└─────────────────────────────────────────────────┘
```

| 维度 | v0.2.8 ArchitectTool | v2.x Plan Mode |
|------|---------------------|----------------|
| **实现层级** | 工具级（子代理） | 系统级（模式切换） |
| **上下文** | 独立对话（无法看到主对话历史） | 共享主对话上下文 |
| **触发方式** | Claude 自主决定调用 | Claude 建议 + 用户批准 |
| **启用条件** | 需 `--enable-architect` 标志或配置 | 默认可用 |
| **系统提示词** | 使用独立的 ARCHITECT_SYSTEM_PROMPT | 主提示词 + Plan Mode 补充约束 |
| **工具限制** | 通过 `allowedTools` 过滤 | 通过系统级工具可用性控制 |
| **写入能力** | ✅ (包含 FileWriteTool) | ❌ (Plan 文件通过特殊机制写入) |
| **用户交互** | 无中间交互 | 支持 AskUserQuestion |
| **权限预声明** | 无 | ✅ (allowedPrompts) |
| **方案存储** | 仅在消息中 | 写入独立 plan 文件 |
| **方案审批** | 无正式审批流程 | ExitPlanMode 触发审批 |

### 5.2 关键架构差异

#### 上下文隔离 vs 上下文共享

```text
┌─────────────────────────────────────┐  ┌─────────────────────────────────────┐
│     v0.2.8 - 上下文隔离              │  │      v2.x - 上下文共享              │
│                                     │  │                                     │
│  ┌──────────────┐                   │  │  ┌──────────────┐                   │
│  │ 主对话上下文   │                   │  │  │ 主对话上下文   │                   │
│  │ 100+ 消息     │──▶ ArchitectTool  │  │  │ 100+ 消息     │◀──▶ Plan Mode    │
│  └──────────────┘                   │  │  └──────────────┘     (完整访问)     │
│         ▲              │            │  │                       (记住之前讨论)  │
│         ╳              ▼            │  │                                     │
│    (看不到)     ┌──────────────┐     │  └─────────────────────────────────────┘
│                │ 子代理上下文   │     │
│                │ 仅 prompt+    │     │
│                │ context       │     │
│                └──────────────┘     │
└─────────────────────────────────────┘
```

v0.2.8 的隔离设计意味着 ArchitectTool 子代理**无法利用之前对话中积累的理解**，每次调用都从零开始。v2.x 的共享上下文模式使 Plan Mode 能充分利用对话历史。

#### 工具限制实现方式

v0.2.8 通过**运行时过滤**实现工具限制：

```typescript
// v0.2.8: 在子代理内部过滤
const allowedTools = (toolUseContext.options.tools ?? []).filter(_ =>
  FS_EXPLORATION_TOOLS.map(_ => _.name).includes(_.name),
)
```

v2.x 通过**系统级工具声明**实现，直接在工具列表中移除不可用的工具，模型永远不会"看到"被禁用的工具。

## 6. 底层查询循环与 Plan Mode 的集成

### 6.1 核心查询循环 (`src/query.ts`)

无论是 Normal Mode 还是 Plan Mode，底层查询循环保持一致：

```text
┌──────────┐
│ 用户消息  │
└────┬─────┘
     ▼
┌──────────────────────────┐
│ normalizeMessagesForAPI   │
└────┬─────────────────────┘
     ▼
┌──────────────────────────────┐
│ formatSystemPromptWithContext  │
└────┬─────────────────────────┘
     ▼
┌──────────────────────────────┐◀─── 递归调用 query ◀──┐
│ querySonnet - 调用 Claude API │                       │
└────┬─────────────────────────┘                       │
     ▼                                                 │
  ┌──────────┐                                         │
  │ 响应类型? │                                         │
  └──┬────┬──┘                                         │
     │    │                                            │
 [text] [tool_use]                                     │
     │    │                                            │
     │    ▼                                            │
     │  ┌──────────┐                                   │
     │  │ 工具类型? │                                   │
     │  └──┬────┬──┘                                   │
     │     │    │                                      │
     │ [只读] [修改]                                    │
     │     │    │                                      │
     │     ▼    ▼                                      │
     │  ┌──────┐ ┌──────┐                              │
     │  │并发执行│ │串行执行│                              │
     │  └──┬───┘ └──┬───┘                              │
     │     └───┬────┘                                  │
     │         ▼                                       │
     │  ┌────────────────────┐                         │
     │  │ 权限检查 canUseTool │                         │
     │  └──┬──────────┬──────┘                         │
     │  [允许]      [拒绝]                              │
     │     │          │                                │
     │     ▼          ▼                                │
     │  ┌──────┐  ┌────────┐                           │
     │  │执行工具│  │返回错误 │                           │
     │  └──┬───┘  └──┬─────┘                           │
     │     └────┬────┘                                 │
     │          ▼                                      │
     │   ┌──────────────┐                              │
     │   │ 收集工具结果   │──────────────────────────────┘
     │   └──────────────┘
     ▼
┌────────┐
│  结束   │
└────────┘
```

**Plan Mode 的差异发生在步骤 C 和 G：**
- **步骤 C**：系统提示词会追加 Plan Mode 约束
- **步骤 G**：修改类工具（Edit/Write/NotebookEdit）在 Plan Mode 下不存在于工具列表中

### 6.2 工具执行权限双重检查

```text
┌──────────────┐
│ 工具调用请求   │
└──────┬───────┘
       ▼
┌─────────────────┐
│ inputSchema 验证 │
└──┬───────────┬──┘
 [无效]      [有效]
   │           │
   ▼           ▼
┌────────────────────────┐  ┌────────────────────┐
│ 返回 InputValidation   │  │ normalizeToolInput  │
│ Error                  │  └────────┬───────────┘
└────────────────────────┘           ▼
                            ┌──────────────────┐
                            │ tool.validateInput│
                            └──┬────────────┬──┘
                           [验证失败]     [验证通过]
                              │              │
                              ▼              ▼
                      ┌────────────┐   ┌──────────────┐
                      │ 返回验证错误 │   │ Plan Mode?   │
                      └────────────┘   └──┬────────┬──┘
                                          │        │
                                [是+修改工具]  [否/只读工具]
                                          │        │
                                          ▼        ▼
                               ┌────────────┐ ┌──────────────────┐
                               │ 工具不在列表 │ │canUseTool 权限检查│
                               │ 返回 No such│ └──┬───────────┬──┘
                               │ tool       │ [允许]       [拒绝]
                               └────────────┘    │            │
                                                 ▼            ▼
                                          ┌───────────┐ ┌──────────┐
                                          │tool.call  │ │返回权限拒绝│
                                          │执行       │ └──────────┘
                                          └─────┬─────┘
                                                ▼
                                          ┌──────────┐
                                          │ 返回结果  │
                                          └──────────┘
```

## 7. 设计思想与权衡

### 7.1 为什么需要 Plan Mode？

| 问题 | Plan Mode 如何解决 |
|------|-------------------|
| Claude 直接修改代码，用户无法预审 | 强制先输出方案再执行 |
| 修改类工具的副作用不可逆 | Plan Mode 下禁用修改类工具 |
| 复杂任务方向错误浪费大量 token | 提前对齐方向，减少返工 |
| 用户无法控制 Claude 的行动范围 | 通过 allowedPrompts 预声明权限 |

### 7.2 从 ArchitectTool 到 Plan Mode 的关键改进

1. **上下文保留**: 不再创建独立子代理，方案基于完整对话理解
2. **用户参与**: 引入 `AskUserQuestion`，支持方案制定过程中的双向交互
3. **方案持久化**: 计划写入独立文件，而非仅存在于消息流中
4. **审批流程**: `ExitPlanMode` 提供正式的审批机制
5. **权限预声明**: `allowedPrompts` 减少执行阶段的中断
6. **默认可用**: 不再需要 CLI 标志或配置开关

### 7.3 架构权衡

```
安全性 ←────────────────────────────────────→ 效率
  │                                              │
  │  Plan Mode                                   │
  │  ✓ 防止意外修改                               │
  │  ✓ 用户审批                                   │
  │  ✗ 增加交互轮次                               │
  │  ✗ 消耗更多 token                             │
  │                                              │
  │                    Normal Mode               │
  │                    ✓ 快速执行                  │
  │                    ✓ 减少交互                  │
  │                    ✗ 可能方向错误              │
  │                    ✗ 不可逆修改风险            │
```

## 8. 总结

Claude Code 的 Plan 模式经历了从**工具级原型**到**系统级特性**的演进：

- **v0.2.8**: `ArchitectTool` 作为一个可选的子代理工具，通过独立系统提示词和受限工具集实现"只规划不执行"。需要手动开启，上下文与主对话隔离。
- **v2.x**: Plan Mode 成为一等公民，通过 `EnterPlanMode`/`ExitPlanMode` 工具对实现模式切换，共享主对话上下文，支持用户交互和权限预声明，提供完整的方案审批流程。

核心设计原则始终未变：**将认知（thinking）与行动（acting）分离，让用户在变更发生之前有机会审阅和批准实施方案。**
