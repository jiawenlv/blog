---
title: "Claude Code Sub-Agent 机制深度分析"
pubDatetime: 2026-02-19T10:00:00Z
description: "深入分析 Claude Code 的子代理架构与实现机制"
tags: ["claude-code", "sub-agent", "source-code-analysis"]
lang: zh
translationKey: "claude-code-sub-agent"
---

# Claude Code Sub-Agent 机制深度分析

> 基于源码版本 0.2.8 分析

## 1. 概述

Claude Code **支持 Sub-Agent**。其 Sub-Agent 系统通过 `AgentTool`（用户可见名称为 "Task"）实现，本质上是在主 Agent 的工具调用循环中，启动一个**独立的、无状态的 mini-Agent**来执行子任务。此外还有一个实验性的 `ArchitectTool`（架构师工具）也采用了类似的 Sub-Agent 模式。

### 核心设计理念

- **单层嵌套**：Sub-Agent 不可递归（不能创建自己的 Sub-Agent）
- **默认只读**：Sub-Agent 默认只能使用只读工具，不能修改文件
- **无状态**：每次调用都是独立的，无法追加消息
- **并发友好**：支持同时启动多个 Sub-Agent 并行执行

## 2. 架构总览

```text
                        ┌──────────┐
                        │ 用户输入  │
                        └────┬─────┘
                             │
                             ▼
                    ┌─────────────────┐
                    │    主 Agent      │
                    │  (query 循环)    │
                    └───┬─────────┬───┘
                        │         │
       tool_use:        │         │  tool_use:
       dispatch_agent   │         │  Architect
                        ▼         ▼
                 ┌──────────┐  ┌───────────────┐
                 │ AgentTool │  │ ArchitectTool │
                 └─────┬────┘  └──────┬────────┘
                       │              │
   ┌───────────────────┼──┐   ┌───────┼──────────────────────┐
   │ Sub-Agent 执行环境 │  │   │ Architect 执行环境          │
   │                   ▼  │   │       ▼                      │
   │          ┌────────────┴┐ │  ┌────────────────┐          │
   │          │独立 query   │ │  │独立 query 循环  │          │
   │          │循环         │ │  └───────┬────────┘          │
   │          └──────┬─────┘  │          │ 调用              │
   │                 │ 调用   │          ▼                    │
   │                 ▼        │  ┌────────────────┐          │
   │         ┌──────────────┐ │  │ 文件探索工具集  │          │
   │         │ 只读工具集    │ │  ├────────────────┤          │
   │         ├──────────────┤ │  │ Bash           │          │
   │         │ Glob         │ │  │ Glob           │          │
   │         │ Grep         │ │  │ Grep           │          │
   │         │ FileRead/View│ │  │ FileRead       │          │
   │         │ LS           │ │  │ FileWrite      │          │
   │         │ NotebookRead │ │  │ LS             │          │
   │         │ Think        │ │  └────────────────┘          │
   │         └──────────────┘ │                              │
   └──────────────────────────┘  └───────────────────────────┘
                       │              │
          最终文本结果  │              │ 最终文本结果
                       ▼              ▼
                 ┌──────────┐  ┌───────────────┐
                 │ AgentTool │  │ ArchitectTool │
                 └─────┬────┘  └──────┬────────┘
                       │              │
          tool_result  │              │ tool_result
                       ▼              ▼
                    ┌─────────────────┐
                    │    主 Agent      │
                    └─────────────────┘
```

## 3. 关键文件索引

| 文件 | 作用 |
|------|------|
| `src/tools/AgentTool/AgentTool.tsx` | Sub-Agent 核心实现（创建、执行、结果返回） |
| `src/tools/AgentTool/prompt.ts` | Sub-Agent 工具筛选 + 系统提示词生成 |
| `src/tools/AgentTool/constants.ts` | 工具名常量 `dispatch_agent` |
| `src/tools/ArchitectTool/ArchitectTool.tsx` | 架构师 Sub-Agent 实现 |
| `src/query.ts` | Agent 核心执行循环（主 Agent 和 Sub-Agent 共用） |
| `src/context.ts` | 上下文收集（目录结构、git 状态、README 等） |
| `src/tools.ts` | 工具注册中心，`getReadOnlyTools()` 筛选只读工具 |
| `src/constants/prompts.ts` | Sub-Agent 系统提示词（`getAgentPrompt()`） |
| `src/utils/generators.ts` | 并发执行工具（`all()` 函数） |
| `src/services/claude.ts` | Claude API 调用（`querySonnet`、`formatSystemPromptWithContext`） |

## 4. Sub-Agent 创建流程

### 4.1 触发方式

主 Agent（Claude）在对话过程中决定调用 `dispatch_agent` 工具时，会自动创建 Sub-Agent。

```typescript
// src/tools/AgentTool/AgentTool.tsx:32-34
const inputSchema = z.object({
  prompt: z.string().describe('The task for the agent to perform'),
})
```

Sub-Agent 的输入非常简单：**只有一个 `prompt` 字段**，由主 Agent 自行构造任务描述。

### 4.2 创建步骤详解

```text
  主 Agent          AgentTool.call()       Claude API         只读工具
    │                    │                    │                  │
    │ 调用 dispatch_     │                    │                  │
    │ agent(prompt)      │                    │                  │
    │───────────────────▶│                    │                  │
    │                    │                    │                  │
    │                    │ 1. createUserMessage(prompt)          │
    │                    │ 2. getAgentTools() 获取工具集         │
    │                    │                    │                  │
    │◁ ─ ─ ─ ─ ─ ─ ─ ─ ─│ yield progress("Initializing...")    │
    │                    │                    │                  │
    │                    │──┐ 并行获取上下文:  │                  │
    │                    │  │ getAgentPrompt() │                  │
    │                    │  │ getContext()      │                  │
    │                    │  │ getSlowAndCapableModel()            │
    │                    │  │ getMaxThinkingTokens()              │
    │                    │◁─┘                  │                  │
    │                    │                    │                  │
    │                    │ 3. query(messages,  │                  │
    │                    │    agentPrompt,     │                  │
    │                    │    context, ...)    │                  │
    │                    │───────────────────▶│                  │
    │                    │                    │                  │
    │                    │◁───────────────────│                  │
    │                    │  Assistant 响应     │                  │
    │                    │  (可能含 tool_use)  │                  │
    │                    │                    │                  │
    │                    │ ┌─── 工具调用循环 ──────────────────┐  │
    │                    │ │                   │               │  │
    │                    │ │ 执行工具          │               │  │
    │                    │ │ (Glob/Grep/       │               │  │
    │                    │ │  FileRead/...)    │               │  │
    │                    │─┼──────────────────────────────────▶│  │
    │                    │ │                   │               │  │
    │                    │◁┼───────────────────────────────────│  │
    │                    │ │  工具结果          │               │  │
    │◁ ─ ─ ─ ─ ─ ─ ─ ─ ─│ │ yield progress   │               │  │
    │                    │ │                   │               │  │
    │                    │ │ 继续 query        │               │  │
    │                    │ │ (追加消息)        │               │  │
    │                    │─┼─────────────────▶│               │  │
    │                    │ │                   │               │  │
    │                    │◁┼──────────────────│               │  │
    │                    │ │  下一轮响应       │               │  │
    │                    │ └───────────────────────────────────┘  │
    │                    │                    │                  │
    │                    │◁───────────────────│                  │
    │                    │  最终文本响应        │                  │
    │                    │  (无 tool_use)      │                  │
    │                    │                    │                  │
    │◁───────────────────│                    │                  │
    │  yield result      │                    │                  │
    │  (最终文本)        │                    │                  │
    │                    │                    │                  │
```

核心代码（`AgentTool.tsx:45-184`）：

```typescript
async *call({ prompt }, { abortController, options, readFileTimestamps }) {
  const messages: MessageType[] = [createUserMessage(prompt)]
  const tools = await getAgentTools(dangerouslySkipPermissions)

  // 1. 立即向 UI 发送初始化消息
  yield { type: 'progress', content: createAssistantMessage('Initializing…'), ... }

  // 2. 并行获取所有上下文
  const [agentPrompt, context, slowAndCapableModel, maxThinkingTokens] =
    await Promise.all([
      getAgentPrompt(),
      getContext(),
      getSlowAndCapableModel(),
      getMaxThinkingTokens(messages),
    ])

  // 3. 启动独立的 query 循环
  for await (const message of query(messages, agentPrompt, context, ...)) {
    messages.push(message)
    // 记录日志到独立的 sidechain
    overwriteLog(getMessagesPath(..., getSidechainNumber()), ...)
    // 向父 Agent 流式传递进度
    yield { type: 'progress', content: ..., normalizedMessages, tools }
  }

  // 4. 提取最终文本结果返回给主 Agent
  const data = lastMessage.message.content.filter(_ => _.type === 'text')
  yield { type: 'result', data, resultForAssistant: this.renderResultForAssistant(data) }
}
```

## 5. Sub-Agent 的上下文

### 5.1 上下文构成

Sub-Agent 的上下文由两部分组成：**系统提示词** + **项目上下文**。

#### 系统提示词（`getAgentPrompt()`）

```typescript
// src/constants/prompts.ts:144-154
export async function getAgentPrompt(): Promise<string[]> {
  return [
    `You are an agent for Claude Code...
     Notes:
     1. IMPORTANT: You should be concise, direct, and to the point...
     2. When relevant, share file names and code snippets...
     3. Any file paths you return in your final response MUST be absolute...`,
    `${await getEnvInfo()}`,  // 工作目录、平台、日期、模型等
  ]
}
```

注意：Sub-Agent 有**自己独立的系统提示词**，不同于主 Agent。它被要求简洁直接，因为结果会被序列化回主 Agent。

#### 项目上下文（`getContext()`）

```typescript
// src/context.ts:157-180
export const getContext = memoize(async () => {
  return {
    ...projectConfig.context,      // 用户自定义上下文
    directoryStructure,            // 项目目录结构快照
    gitStatus,                     // Git 分支/状态/最近提交
    codeStyle,                     // 代码风格
    claudeFiles,                   // CLAUDE.md 文件路径列表
    readme,                        // README.md 内容
  }
})
```

上下文通过 `formatSystemPromptWithContext()` 注入系统提示词：

```typescript
// src/services/claude.ts:426-441
export function formatSystemPromptWithContext(systemPrompt, context) {
  return [
    ...systemPrompt,
    ...Object.entries(context).map(
      ([key, value]) => `<context name="${key}">${value}</context>`,
    ),
  ]
}
```

### 5.2 上下文传递图

```text
  ┌─────────────────────────────┐          ┌─────────────────────────────┐
  │       主 Agent 上下文        │          │      Sub-Agent 上下文       │
  │                             │          │                             │
  │  ┌───────────────────────┐  │          │  ┌───────────────────────┐  │
  │  │ 主系统提示词 (完整版)  │──┼── 不共享 ──▶│ Agent专用系统提示词    │  │
  │  └───────────────────────┘  │          │  │ (精简版)              │  │
  │                             │          │  └───────────────────────┘  │
  │  ┌───────────────────────┐  │ getContext│  ┌───────────────────────┐  │
  │  │ 项目上下文             │──┼─ 缓存共享 ─▶│ 项目上下文             │  │
  │  └───────────────────────┘  │          │  │ (与主Agent共享)       │  │
  │                             │          │  └───────────────────────┘  │
  │  ┌───────────────────────┐  │          │  ┌───────────────────────┐  │
  │  │ 完整对话历史           │──┼── 不共享 ──▶│ 仅包含 prompt          │  │
  │  └───────────────────────┘  │          │  │ (无历史对话)          │  │
  │                             │          │  └───────────────────────┘  │
  └─────────────────────────────┘          └─────────────────────────────┘
```

**关键差异：**

| 维度 | 主 Agent | Sub-Agent |
|------|----------|-----------|
| 系统提示词 | 完整版（包含所有工具说明、行为规范） | 精简版（仅基本指令 + 环境信息） |
| 项目上下文 | `getContext()` 结果 | 同上（`memoize` 缓存共享） |
| 对话历史 | 完整的用户对话历史 | **仅包含 prompt 一条消息** |
| CLAUDE.md | 通过项目上下文注入 | 相同 |

### 5.3 重要：Sub-Agent 不继承主 Agent 的对话历史

这是一个核心设计决策。Sub-Agent 的消息列表从零开始，只有：

```typescript
const messages: MessageType[] = [createUserMessage(prompt)]
```

因此，主 Agent 需要在 `prompt` 中提供足够的上下文信息，让 Sub-Agent 能够独立完成任务。系统提示词（`prompt.ts:34`）也明确说明了这一点：

> "Each agent invocation is stateless. You will not be able to send additional messages to the agent... Therefore, your prompt should contain a highly detailed task description."

## 6. Sub-Agent 可用的工具

### 6.1 工具筛选逻辑

```typescript
// src/tools/AgentTool/prompt.ts:11-18
export async function getAgentTools(dangerouslySkipPermissions: boolean): Promise<Tool[]> {
  // No recursive agents, yet..
  return (
    await (dangerouslySkipPermissions ? getTools() : getReadOnlyTools())
  ).filter(_ => _.name !== AgentTool.name)  // 过滤掉自身，防止递归
}
```

### 6.2 默认模式（只读）

| 工具 | 内部名称 | 功能 |
|------|----------|------|
| Glob | `Glob` | 文件模式搜索 |
| Grep | `Grep` | 文本内容搜索 |
| FileRead (View) | `View` | 读取文件内容 |
| LS | `LS` | 列出目录 |
| NotebookRead | `NotebookRead` | 读取 Jupyter Notebook |
| Think | `Think` | 内部思考（不产生外部效果） |

### 6.3 危险模式（`dangerouslySkipPermissions`）

当启用 `--dangerously-skip-permissions` 时，Sub-Agent 可以访问所有工具（除了 `AgentTool` 自身），包括 Bash、FileEdit、FileWrite 等写入工具。

### 6.4 递归防护

```typescript
.filter(_ => _.name !== AgentTool.name)  // 明确移除自身
```

注释 `"No recursive agents, yet.."` 表明这是一个有意为之的限制，未来可能会放开。

## 7. 主 Agent 与 Sub-Agent 的通信

### 7.1 主 Agent → Sub-Agent（输入）

通过 `prompt` 参数传递，这是一个纯文本字符串。主 Agent 需要在其中描述：
- 要执行的具体任务
- 需要搜索的关键词或文件
- 期望返回的信息格式

### 7.2 Sub-Agent → 主 Agent（输出）

Sub-Agent 通过两种消息类型与主 Agent 通信：

#### Progress 消息（中间进度）

```typescript
yield {
  type: 'progress',
  content: AssistantMessage,          // 当前 Claude 响应
  normalizedMessages: NormalizedMessage[],  // 规范化的消息历史
  tools: Tool[],                      // 可用工具列表
}
```

Progress 消息用于 **UI 实时展示**，不会传回给主 Agent 的消息历史。

#### Result 消息（最终结果）

```typescript
// AgentTool.tsx:177-184
const data = lastMessage.message.content.filter(_ => _.type === 'text')
yield {
  type: 'result',
  data,                                    // TextBlock[] 原始文本块
  resultForAssistant: this.renderResultForAssistant(data),  // 序列化后的文本
  normalizedMessages,
  tools,
}
```

这个 result 最终会被 `query.ts` 转换为 `tool_result` 消息：

```typescript
// query.ts:449-461
yield createUserMessage([{
  type: 'tool_result',
  content: result.resultForAssistant,  // Sub-Agent 的最终文本
  tool_use_id: toolUseID,
}])
```

### 7.3 信息流完整示意图

```text
  用户            主 Agent          Sub-Agent        Claude API        只读工具
   │                │                  │                │                │
   │ "帮我找到所有  │                  │                │                │
   │  config 相关   │                  │                │                │
   │  的文件"       │                  │                │                │
   │───────────────▶│                  │                │                │
   │                │                  │                │                │
   │                │ 决定使用          │                │                │
   │                │ dispatch_agent   │                │                │
   │                │                  │                │                │
   │                │ ═══════ Sub-Agent 生命周期开始 ═══════              │
   │                │                  │                │                │
   │                │ dispatch_agent({ │                │                │
   │                │  prompt: "搜索   │                │                │
   │                │  config..."})    │                │                │
   │                │─────────────────▶│                │                │
   │                │                  │                │                │
   │                │                  │ query([prompt], │                │
   │                │                  │ agentPrompt,    │                │
   │                │                  │ context)        │                │
   │                │                  │───────────────▶│                │
   │                │                  │                │                │
   │                │                  │◁───────────────│                │
   │                │                  │ tool_use: Grep  │                │
   │                │                  │ ({pattern:      │                │
   │                │                  │  "config"})     │                │
   │                │                  │                │                │
   │                │                  │ Grep("config") │                │
   │                │                  │───────────────────────────────▶│
   │                │                  │◁──────────────────────────────│
   │                │                  │  匹配结果       │                │
   │                │◁ ─ ─ ─ ─ ─ ─ ─ ─│ progress        │                │
   │                │                  │ (UI 展示)       │                │
   │                │                  │                │                │
   │                │                  │ query([prompt,  │                │
   │                │                  │  grep结果], ...)│                │
   │                │                  │───────────────▶│                │
   │                │                  │◁───────────────│                │
   │                │                  │ tool_use:       │                │
   │                │                  │ FileRead        │                │
   │                │                  │ ("config.ts")   │                │
   │                │                  │                │                │
   │                │                  │ FileRead("config.ts")           │
   │                │                  │───────────────────────────────▶│
   │                │                  │◁──────────────────────────────│
   │                │                  │  文件内容       │                │
   │                │◁ ─ ─ ─ ─ ─ ─ ─ ─│ progress        │                │
   │                │                  │ (UI 展示)       │                │
   │                │                  │                │                │
   │                │                  │ query([prompt,  │                │
   │                │                  │  grep结果,      │                │
   │                │                  │  文件内容], ...)│                │
   │                │                  │───────────────▶│                │
   │                │                  │◁───────────────│                │
   │                │                  │  最终文本总结   │                │
   │                │                  │                │                │
   │                │ ═══════ Sub-Agent 生命周期结束 ═══════              │
   │                │                  │                │                │
   │                │◁─────────────────│                │                │
   │                │ result: "找到以下│                │                │
   │                │ config 文件..."  │                │                │
   │                │                  │                │                │
   │                │ 收到 tool_result │                │                │
   │                │ 继续处理         │                │                │
   │                │                  │                │                │
   │◁───────────────│                  │                │                │
   │ "根据搜索结果，│                  │                │                │
   │  项目中有以下  │                  │                │                │
   │  配置文件..."  │                  │                │                │
   │                │                  │                │                │
```

## 8. 并发执行机制

### 8.1 多 Sub-Agent 并发

主 Agent 可以在**一条消息中同时调用多个** `dispatch_agent`，它们会被并发执行：

```typescript
// query.ts:184-201 - 当所有工具都是只读时，使用并发执行
if (toolUseMessages.every(msg =>
  toolUseContext.options.tools.find(t => t.name === msg.name)?.isReadOnly()
)) {
  yield* runToolsConcurrently(toolUseMessages, ...)  // 并发
} else {
  yield* runToolsSerially(toolUseMessages, ...)      // 串行
}
```

由于 `AgentTool.isReadOnly()` 返回 `true`，多个 Sub-Agent 总是并发执行。

### 8.2 并发限制

```typescript
// query.ts:68
const MAX_TOOL_USE_CONCURRENCY = 10  // 最多同时 10 个
```

### 8.3 并发实现（生成器竞速）

```typescript
// utils/generators.ts:22-62
export async function* all<A>(
  generators: AsyncGenerator<A, void>[],
  concurrencyCap = Infinity,
): AsyncGenerator<A, void> {
  // 维护一个大小为 concurrencyCap 的活跃池
  // 使用 Promise.race 等待最先完成的
  // 完成一个就从 waiting 队列补充一个
  // 结果按完成顺序产出（不保证输入顺序）
}
```

## 9. ArchitectTool：另一种 Sub-Agent

除了 `AgentTool`，代码中还有一个 `ArchitectTool`，它也是 Sub-Agent 模式，但有以下不同：

| 对比项 | AgentTool | ArchitectTool |
|--------|-----------|---------------|
| 内部名称 | `dispatch_agent` | `Architect` |
| 用户可见名称 | Task | Architect |
| 默认启用 | 是 | **否**（需配置开启） |
| 输入参数 | `prompt` | `prompt` + `context`（可选） |
| 可用工具 | 只读工具集 | 文件探索工具集（含 Bash、FileWrite） |
| 系统提示词 | 通用 Agent 提示词 | 架构师专用提示词 |
| 流式进度 | 是（yield progress） | 否（等待完成再返回） |
| 实现方式 | 异步生成器 + 流式 | `lastX()` 等待最终结果 |

```typescript
// ArchitectTool.tsx:20-27
const FS_EXPLORATION_TOOLS: Tool[] = [
  BashTool, LSTool, FileReadTool, FileWriteTool, GlobTool, GrepTool,
]

// ArchitectTool.tsx:71
const lastResponse = await lastX(query(...))  // 直接等待最终结果
```

## 10. 日志系统

Sub-Agent 的消息记录到独立的 **sidechain** 日志中，避免与主 Agent 日志混淆：

```typescript
// AgentTool.tsx:80-82
const getSidechainNumber = memoize(() =>
  getNextAvailableLogSidechainNumber(messageLogName, forkNumber),
)

// AgentTool.tsx:107-112
overwriteLog(
  getMessagesPath(messageLogName, forkNumber, getSidechainNumber()),
  messages.filter(_ => _.type !== 'progress'),  // 不记录进度消息
)
```

## 11. 设计总结

### 优势

1. **安全性**：默认只读，Sub-Agent 无法修改文件，降低风险
2. **简单性**：无状态设计，避免复杂的会话管理
3. **高效性**：支持并发执行多个 Sub-Agent，提高搜索效率
4. **隔离性**：独立的日志 sidechain，不污染主对话

### 限制

1. **单层嵌套**：不支持 Sub-Agent 递归创建 Sub-Agent
2. **无对话历史**：Sub-Agent 无法感知主 Agent 的对话上下文
3. **无状态**：无法向已运行的 Sub-Agent 追加指令
4. **只读默认**：无法执行写入操作（安全考虑）

### 对比当前 Claude Code 最新版

见下方第 12 节的详细对比分析。

---

## 12. v0.2.8 vs 最新版 Sub-Agent 系统对比

> 以下对比基于 Claude Code 最新版（2025~2026 年迭代版本）的实际 Task 工具规格，与 v0.2.8 源码进行对比。

### 12.1 总体演进方向

v0.2.8 的 Sub-Agent 是一个**原型级实现**——单一类型、只读、无状态、不可恢复。最新版则演进为一个**完整的多类型 Agent 调度框架**，支持专业化分工、后台执行、会话恢复、模型选择等企业级特性。

```text
  ┌──────────────────────────────────────────────────────────────────┐
  │                   v0.2.8 - 单体 Agent                           │
  │                                                                  │
  │                      ┌──────────┐                                │
  │                      │ 主 Agent  │                                │
  │                      └──┬────┬──┘                                │
  │       dispatch_agent    │    │  Architect                        │
  │       (prompt 唯一参数) │    │  (实验性, 默认关闭)               │
  │                         ▼    ▼                                   │
  │           ┌──────────────┐  ┌─────────────────┐                  │
  │           │ 通用 Sub-Agent│  │ Architect Agent │                  │
  │           │ (只读工具)    │  └─────────────────┘                  │
  │           └──────────────┘                                       │
  └──────────────────────────────────────────────────────────────────┘

  ┌──────────────────────────────────────────────────────────────────┐
  │              最新版 - 多类型 Agent 调度框架                      │
  │                                                                  │
  │                      ┌──────────┐                                │
  │                      │ 主 Agent  │                                │
  │                      └────┬─────┘                                │
  │                           │ subagent_type                        │
  │                           ▼                                      │
  │                    ┌─────────────┐                                │
  │                    │ Agent 路由   │                                │
  │                    └──┬──┬──┬──┬─┘                                │
  │          ┌────────────┘  │  │  └─────────────┐                   │
  │          │     ┌─────────┘  └──────┐         │                   │
  │          ▼     ▼                   ▼         ▼                   │
  │  ┌────────┐ ┌─────────┐    ┌────────┐ ┌───────────────┐         │
  │  │ Bash   │ │ Explore │    │ Plan   │ │general-purpose│         │
  │  │ Agent  │ │ Agent   │    │ Agent  │ │ 通用 Agent    │         │
  │  │ 命令   │ │ 代码    │    │ 架构   │ │ 全能型        │         │
  │  │ 执行   │ │ 探索    │    │ 设计师 │ └───────┬───────┘         │
  │  │ 专家   │ │ 专家    │    └────────┘         │                  │
  │  └───┬────┘ └───┬─────┘                       │                  │
  │      :          :             model: haiku/    │                  │
  │      : run_in_  : resume:     sonnet/opus     │                  │
  │      : back-    : agentId     ................▶│                  │
  │      : ground   :                                                │
  │      ▼          ▼                                                │
  │  ┌────────┐ ┌──────────┐     还有更多类型:                       │
  │  │ 后台   │ │ 会话恢复 │     ── claude-code-guide (文档助手)     │
  │  │ 执行   │ └──────────┘     ── statusline-setup (配置专家)      │
  │  └────────┘                  ── workflow-dsl-generator (DSL生成器)│
  └──────────────────────────────────────────────────────────────────┘
```

### 12.2 参数对比

| 参数 | v0.2.8 | 最新版 | 变化说明 |
|------|--------|--------|----------|
| `prompt` | 唯一参数 | 保留 | 任务描述 |
| `description` | 无 | **新增** | 3-5 词简短摘要，用于 UI 展示 |
| `subagent_type` | 无 | **新增** | 指定 Agent 类型（核心改进） |
| `model` | 固定 Opus | **新增** | 可选 `sonnet`/`opus`/`haiku`，支持按任务复杂度选模型 |
| `max_turns` | 无限制 | **新增** | 限制最大轮次，防止 Agent 无限循环 |
| `run_in_background` | 不支持 | **新增** | 后台执行，不阻塞主 Agent |
| `resume` | 不支持 | **新增** | 通过 agentId 恢复之前的 Agent 会话 |

### 12.3 Agent 类型系统（最核心的改进）

v0.2.8 只有一个通用的 `dispatch_agent`，所有任务用同一套工具和提示词。最新版引入了**专业化 Agent 类型**，每种类型有独立的工具集和行为规范：

| Agent 类型 | 职责 | 可用工具 | 特殊能力 |
|------------|------|----------|----------|
| **Bash** | 命令执行（git、npm 等） | Bash | 专注终端操作 |
| **Explore** | 快速代码探索 | 除 Task/Edit/Write/NotebookEdit 外所有 | 支持 thoroughness 分级：quick/medium/very thorough |
| **Plan** | 架构设计和实现规划 | 除 Task/Edit/Write/NotebookEdit 外所有 | 返回步骤化方案，考虑架构权衡 |
| **general-purpose** | 复杂多步骤任务 | 所有工具（`*`） | 最全能，可读可写 |
| **claude-code-guide** | Claude Code 使用指南 | Glob/Grep/Read/WebFetch/WebSearch | 专注文档和知识检索 |
| **statusline-setup** | 状态栏配置 | Read/Edit | 仅修改配置文件 |
| **workflow-dsl-generator** | 工作流 DSL 生成 | Write/Edit | 专注 DSL 文件生成 |

对比 v0.2.8：

```
v0.2.8:  dispatch_agent → [只读工具集] → 只能搜索和阅读
最新版:  Task(Bash)     → [Bash]       → 专注命令执行
         Task(Explore)  → [搜索+阅读]  → 专注代码探索（类似旧版但更精细）
         Task(Plan)     → [搜索+阅读]  → 专注架构设计（取代 ArchitectTool）
         Task(general)  → [所有工具]   → 可以修改文件！（突破旧版只读限制）
```

### 12.4 后台执行能力

**v0.2.8：** Sub-Agent 始终阻塞主 Agent，必须等待完成才能继续。

**最新版：** 支持 `run_in_background: true`：

```
主 Agent 发起 Task(run_in_background=true)
    │
    ├─→ Sub-Agent 在后台独立运行
    │       ↓
    │   结果写入 output_file
    │
    ├─→ 主 Agent 继续其他工作（不阻塞）
    │
    └─→ 稍后用 Read tool 读取 output_file 获取结果
```

这意味着主 Agent 可以同时启动多个后台任务，然后继续与用户交互，大幅提升了并行效率。

### 12.5 会话恢复能力

**v0.2.8：** 每次调用完全无状态，"Each agent invocation is stateless"。

**最新版：** 支持通过 `resume: agentId` 恢复之前的 Agent：

```
第一次调用: Task(prompt="分析认证模块") → agentId: "abc123"
    ↓
Agent 返回初步结果
    ↓
第二次调用: Task(resume="abc123", prompt="继续深入分析 OAuth 部分")
    ↓
Agent 带着完整的之前上下文继续工作
```

这解决了 v0.2.8 中 Sub-Agent 无法追加指令的根本限制。Agent 可以分多次、渐进式地完成复杂任务。

### 12.6 上下文继承改进

**v0.2.8：** Sub-Agent 完全看不到主 Agent 的对话历史，只有 prompt。

**最新版：** 部分 Agent 类型标记为"access to current context"（可访问当前上下文），可以看到完整的对话历史：

> "Agents with 'access to current context' can see the full conversation history before the tool call. When using these agents, you can write concise prompts that reference earlier context (e.g., 'investigate the error discussed above') instead of repeating information."

这是一个重大改进——主 Agent 不再需要在 prompt 中冗余地复制所有上下文。

### 12.7 模型选择

**v0.2.8：** 固定使用 `getSlowAndCapableModel()`（Opus 级别）。

**最新版：** 支持按任务复杂度选择模型：

| 模型 | 适用场景 | 成本/延迟 |
|------|----------|-----------|
| `haiku` | 快速、简单任务 | 最低 |
| `sonnet` | 中等复杂度 | 中等 |
| `opus` | 复杂推理任务 | 最高 |

> "Prefer haiku for quick, straightforward tasks to minimize cost and latency."

### 12.8 使用策略的演进

**v0.2.8 的使用指导（prompt.ts）：**
- 用于关键词搜索（"config"、"logger"）
- 不要用于精确文件路径查找
- 不要用于精确类定义搜索
- 可以多个并发

**最新版的使用指导：**
- 精细的 Agent 类型匹配（探索用 Explore、命令用 Bash、规划用 Plan）
- 简单搜索直接用 Glob/Grep，不要启动 Agent（避免过度使用）
- 后台执行长时间任务
- 恢复之前的 Agent 而非重新创建
- 部分 Agent 类型建议**主动使用**（proactive），不需要用户明确要求

### 12.9 完整演进对比表

```text
       v0.2.8 限制                              最新版改进
  ┌─────────────────────┐                ┌──────────────────────────────┐
  │                     │                │                              │
  │  单一类型           │───── 演进 ────▶│  7+ Agent 类型               │
  │                     │                │                              │
  │  只读工具           │───── 演进 ────▶│  按类型分配工具               │
  │                     │                │  (general-purpose 可写)      │
  │                     │                │                              │
  │  完全无状态         │───── 演进 ────▶│  可恢复会话                   │
  │                     │                │  (resume agentId)            │
  │                     │                │                              │
  │  同步阻塞           │───── 演进 ────▶│  支持后台执行                 │
  │                     │                │  (run_in_background)         │
  │                     │                │                              │
  │  固定模型           │───── 演进 ────▶│  动态模型选择                 │
  │                     │                │  (haiku/sonnet/opus)         │
  │                     │                │                              │
  │  无上下文继承       │───── 演进 ────▶│  部分类型可继承               │
  │                     │                │  主 Agent 对话历史            │
  │                     │                │                              │
  │  单层嵌套           │───── 未变 ────▶│  仍然单层嵌套                 │
  │                     │                │                              │
  └─────────────────────┘                └──────────────────────────────┘
```

### 12.10 未变的设计决策

尽管有大量改进，以下核心设计在两个版本中保持一致：

1. **单层嵌套**：Sub-Agent 仍然不能创建自己的 Sub-Agent（v0.2.8 的注释 "No recursive agents, yet.." 至今未放开）
2. **工具调用机制**：底层仍是 Claude API 的 tool_use 机制
3. **结果序列化**：Sub-Agent 的最终输出仍然序列化为 `tool_result` 返回主 Agent
4. **并发执行**：多个 Sub-Agent 仍然可以并发启动
5. **结果不可见用户**：Sub-Agent 的返回结果对用户不直接可见，需要主 Agent 转述

### 12.11 总结

从 v0.2.8 到最新版，Claude Code 的 Sub-Agent 系统经历了从**"通用只读搜索助手"**到**"专业化多类型 Agent 调度框架"**的质变。最关键的三个改进是：

1. **专业化分工**（`subagent_type`）—— 不同任务用不同类型的 Agent，工具和提示词都针对性优化
2. **有状态恢复**（`resume`）—— 打破了无状态的限制，Agent 可以跨调用保持记忆
3. **后台执行**（`run_in_background`）—— 从同步阻塞变为异步非阻塞，大幅提升并行能力
