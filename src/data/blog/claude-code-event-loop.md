---
title: "Claude Code 事件循环与任务处理机制深度解析"
pubDatetime: 2026-02-17T10:00:00Z
description: "深入分析 Claude Code 的事件循环、流式处理和任务调度机制"
tags: ["claude-code", "event-loop", "source-code-analysis"]
lang: zh
translationKey: "claude-code-event-loop"
---

# Claude Code 事件循环与任务处理机制深度解析

> 基于 claude-code v0.2.8 源码分析

## 一、总览：递归异步生成器驱动的 Agent 循环

Claude Code 的核心架构是一个**递归的异步生成器（recursive async generator）**。与传统的 `while` 循环不同，它通过 `yield*` 递归调用自身来实现持续迭代。整体思路非常清晰：

> 用户输入 → 构造消息 → 调用 API → 检查是否有 tool_use → 执行工具 → 将工具结果追加到消息 → **递归调用自身** → 直到 API 返回中没有 tool_use 为止

**核心判断逻辑只有一条**：API 响应中是否包含 `tool_use` 类型的 content block。如果有，继续迭代；如果没有，任务完成。

---

## 二、整体架构流程图

```text
┌──────────┐
│ 用户输入  │
└────┬─────┘
     ▼
┌──────────────────┐
│PromptInput.onSubmit│
└────┬─────────────┘
     ▼
┌──────────────────────┐
│ 输入类型判断            │
│ processUserInput      │
└──┬───────┬────────┬──┘
   │       │        │
   ▼       ▼        ▼
Bash命令  Slash命令  普通Prompt
   │       │        │
   ▼       ▼        ▼
┌────────────────┐  ┌─────────────────┐
│BashTool.call   │  │createUserMessage │
│直接执行         │  └────┬────────────┘
└────┬───────────┘       │
     │                   ▼
     │            ┌──────────────┐
     │            │ REPL.onQuery  │
     │            └────┬─────────┘
     │                 ▼
     │            ┌───────────────────────┐
     │            │ 准备系统参数             │
     │            │ systemPrompt/context/  │
     │            │ model                  │
     │            └────┬──────────────────┘
     │                 ▼
     │         ┌──────────────────────────┐
     │         │ query() — 核心 Agent 循环  │ ◄─────────────────────┐
     │         └────┬─────────────────────┘                        │
     │              ▼                                              │
     │         ┌───────────────────┐                               │
     │         │ 调用 Claude API    │                               │
     │         │ querySonnet        │                               │
     │         └────┬──────────────┘                               │
     │              ▼                                              │
     │         ┌──────────────────────┐                            │
     │         │ API调用是否被中断?     │                            │
     │         └──┬──────────────┬───┘                             │
     │         是 │              │ 否                               │
     │            ▼              ▼                                  │
     │    ┌───────────────┐ ┌──────────────────┐                   │
     │    │yield 中断消息   │ │yield assistantMsg │                   │
     │    │return          │ └────┬─────────────┘                   │
     │    └───┬───────────┘      ▼                                 │
     │        │            ┌───────────────────────┐               │
     │        │            │ 响应中是否包含          │               │
     │        │            │ tool_use blocks?       │               │
     │        │            └──┬──────────────┬─────┘               │
     │        │            否 │              │ 是                   │
     │        │               ▼              ▼                     │
     │        │     ┌────────────────┐ ┌───────────────────────┐   │
     │        │     │ 任务完成,return │ │ 所有工具都是只读的?     │   │
     │        │     └───┬────────────┘ └──┬──────────────┬─────┘   │
     │        │         │              是 │              │ 否       │
     │        │         │                 ▼              ▼         │
     │        │         │  ┌──────────────────┐ ┌──────────────┐   │
     │        │         │  │runToolsConcurrently│ │runToolsSerially│ │
     │        │         │  │并发执行,最多10个    │ │串行执行        │  │
     │        │         │  └────┬─────────────┘ └────┬─────────┘   │
     │        │         │       └───────┬────────────┘             │
     │        │         │               ▼                          │
     │        │         │       ┌──────────────────┐               │
     │        │         │       │ yield 工具结果     │               │
     │        │         │       └────┬─────────────┘               │
     │        │         │            ▼                             │
     │        │         │  ┌──────────────────────────┐            │
     │        │         │  │ 执行过程中是否被中断?      │            │
     │        │         │  └──┬──────────────────┬────┘            │
     │        │         │  是 │                  │ 否              │
     │        │         │     ▼                  ▼                 │
     │        │         │ ┌──────────────┐ ┌─────────────────────┐ │
     │        │         │ │yield 中断消息  │ │递归调用 query()     ├─┘
     │        │         │ │return         │ │messages += assistant│
     │        │         │ └──┬───────────┘ │+ toolResults        │
     │        │         │    │             └─────────────────────┘
     ▼        ▼         ▼    ▼
┌──────────────────────────────────────┐
│ REPL: setIsLoading(false)            │
│ 等待下一次用户输入                     │
└──────────────────────────────────────┘
```

---

## 三、入口点：用户消息如何进入系统

### 3.1 CLI 启动（`src/entrypoints/cli.tsx`）

程序有两种运行模式：

**非交互模式**（`--print` / `-p` 参数）：调用 `ask()` 函数一次性处理

```typescript
// cli.tsx
const { resultText: response } = await ask({
  commands, hasPermissionsToUseTool, prompt: inputPrompt, tools, ...
})
console.log(response)
process.exit(0)
```

**交互模式**：渲染 React (Ink) 的 REPL 组件

```typescript
render(
  <REPL commands={commands} initialPrompt={inputPrompt} tools={tools} ... />,
  renderContext,
)
```

### 3.2 用户输入处理（`src/utils/messages.tsx` — `processUserInput`）

用户在 `PromptInput` 组件中输入文本后，`processUserInput` 将其分类处理：

```typescript
export async function processUserInput(input, mode, setToolJSX, context, pastedImage) {
  // 1. Bash 模式 → 直接执行命令，不经过 Agent 循环
  if (mode === 'bash') {
    const { data } = await lastX(BashTool.call({ command: input }, context))
    return [userMessage, createAssistantMessage(`<bash-stdout>...</bash-stdout>`)]
  }

  // 2. Slash 命令 → 执行对应命令
  if (input.startsWith('/')) {
    return getMessagesForSlashCommand(commandName, args, ...)
  }

  // 3. 普通 prompt → 包装成 UserMessage，送入 Agent 循环
  return [createUserMessage(input)]
}
```

### 3.3 REPL 的 onQuery 方法（`src/screens/REPL.tsx`）

当 `processUserInput` 返回的最后一条消息是 user 类型时，REPL 启动 Agent 循环：

```typescript
async function onQuery(newMessages, abortController) {
  setMessages(oldMessages => [...oldMessages, ...newMessages])

  const lastMessage = newMessages[newMessages.length - 1]!

  // 如果是 assistant 消息（bash/命令的本地结果），直接结束
  if (lastMessage.type === 'assistant') {
    setIsLoading(false)
    return
  }

  // 准备系统参数
  const [systemPrompt, context, model, maxThinkingTokens] = await Promise.all([
    getSystemPrompt(), getContext(), getSlowAndCapableModel(), getMaxThinkingTokens(...)
  ])

  // ★ 进入核心 Agent 循环
  for await (const message of query(
    [...messages, lastMessage], systemPrompt, context, canUseTool,
    { options: { commands, tools, ... }, abortController, ... },
  )) {
    setMessages(oldMessages => [...oldMessages, message])  // 实时更新 UI
  }
  setIsLoading(false)
}
```

---

## 四、核心 Agent 循环：`query()` 函数

> 文件：`src/query.ts`，这是**整个系统最核心的函数**。

```typescript
export async function* query(
  messages: Message[],
  systemPrompt: string[],
  context: { [k: string]: string },
  canUseTool: CanUseToolFn,
  toolUseContext: ToolUseContext,
  getBinaryFeedbackResponse?: (...) => Promise<BinaryFeedbackResult>,
): AsyncGenerator<Message, void> {

  // ===== 第1步：格式化 system prompt =====
  const fullSystemPrompt = formatSystemPromptWithContext(systemPrompt, context)

  // ===== 第2步：调用 Claude API =====
  function getAssistantResponse() {
    return querySonnet(
      normalizeMessagesForAPI(messages),  // 过滤 progress 消息，合并 tool_result
      fullSystemPrompt,
      toolUseContext.options.maxThinkingTokens,
      toolUseContext.options.tools,
      toolUseContext.abortController.signal,
      { model: toolUseContext.options.slowAndCapableModel, ... },
    )
  }

  const result = await queryWithBinaryFeedback(toolUseContext, getAssistantResponse, ...)

  // ===== 停止条件1：用户中断（API 调用阶段） =====
  if (result.message === null) {
    yield createAssistantMessage(INTERRUPT_MESSAGE)
    return
  }

  const assistantMessage = result.message
  yield assistantMessage  // 将 assistant 回复发送给调用者（REPL 实时渲染）

  // ===== 第3步：检查是否有 tool_use =====
  // 注意：代码注释说 stop_reason === 'tool_use' 不可靠，所以直接检查 content
  const toolUseMessages = assistantMessage.message.content.filter(
    _ => _.type === 'tool_use',
  )

  // ===== 停止条件2：没有 tool_use，任务完成 =====
  if (!toolUseMessages.length) {
    return
  }

  // ===== 第4步：执行工具 =====
  const toolResults: UserMessage[] = []

  if (toolUseMessages.every(msg =>
    toolUseContext.options.tools.find(t => t.name === msg.name)?.isReadOnly()
  )) {
    // 全部是只读工具 → 并发执行（最多 10 个）
    for await (const message of runToolsConcurrently(toolUseMessages, ...)) {
      yield message
      if (message.type === 'user') toolResults.push(message)
    }
  } else {
    // 包含写入工具 → 串行执行
    for await (const message of runToolsSerially(toolUseMessages, ...)) {
      yield message
      if (message.type === 'user') toolResults.push(message)
    }
  }

  // ===== 停止条件3：工具执行中被用户中断 =====
  if (toolUseContext.abortController.signal.aborted) {
    yield createAssistantMessage(INTERRUPT_MESSAGE_FOR_TOOL_USE)
    return
  }

  // ===== 第5步：递归！追加消息后继续下一轮 =====
  const orderedToolResults = toolResults.sort(/* 按原始顺序 */)

  yield* await query(
    [...messages, assistantMessage, ...orderedToolResults],
    systemPrompt, context, canUseTool, toolUseContext, getBinaryFeedbackResponse,
  )
}
```

### 关键设计要点

| 设计决策 | 说明 |
|---------|------|
| **递归而非 while 循环** | 通过 `yield*` 递归调用自身，每次将新消息追加到 `messages` 数组 |
| **AsyncGenerator** | 让调用者（REPL）可以逐步接收消息，实现实时 UI 更新 |
| **不依赖 stop_reason** | 源码注释明确指出 `stop_reason === 'tool_use'` 不可靠，改为直接检查 content 中是否有 tool_use block |
| **并发 vs 串行** | 只有当**所有**请求的工具都是只读的，才并发执行；否则全部串行 |

---

## 五、停止条件总结

Agent 循环有且仅有 **3 个停止条件**：

```text
┌─────────────────────────┐          ┌─────────────────────────────────────┐
│ 停止条件 1               │          │ yield INTERRUPT_MESSAGE             │
│ 用户中断 API 调用         │────────▶│ return                              │
└─────────────────────────┘          └─────────────────────────────────────┘

┌─────────────────────────┐          ┌─────────────────────────────────────┐
│ 停止条件 2               │          │ 直接 return                         │
│ API 响应无 tool_use      │────────▶│ 任务完成                             │
└─────────────────────────┘          └─────────────────────────────────────┘

┌─────────────────────────┐          ┌─────────────────────────────────────┐
│ 停止条件 3               │          │ yield INTERRUPT_MESSAGE_FOR_TOOL_USE│
│ 工具执行中被中断          │────────▶│ return                              │
└─────────────────────────┘          └─────────────────────────────────────┘
```

| 停止条件 | 触发位置 | 触发场景 |
|---------|---------|---------|
| **用户中断（API 阶段）** | `query.ts:159-162` | `abortController` 在 API 返回前被 abort |
| **无 tool_use（核心）** | `query.ts:176-178` | API 返回的 content 中没有 `type === 'tool_use'` 的块 |
| **用户中断（工具执行阶段）** | `query.ts:218-221` | 工具执行期间 `abortController` 被 abort |

**核心思想**：Claude 模型自己决定是否还需要调用工具。当模型认为任务已完成，它会直接返回文本回复（不包含 tool_use），循环自然终止。当模型认为还需要更多信息或操作，它会在回复中包含 tool_use，循环继续。

---

## 六、工具执行管线

### 6.1 完整执行流程

```text
┌──────────────────────────────┐
│ API 响应包含 tool_use blocks  │
└──────────┬───────────────────┘
           ▼
    ┌─────────────┐
    │  runToolUse  │
    └──────┬──────┘
           ▼
    ┌──────────────────┐
    │ 工具是否存在?      │
    └──┬───────────┬───┘
    否 │           │ 是
       ▼           ▼
┌──────────────┐ ┌──────────────────┐
│返回 is_error: │ │ 是否已被中断?     │
│'No such tool'│ └──┬───────────┬───┘
└──────────────┘ 是 │           │ 否
                    ▼           ▼
          ┌─────────────┐ ┌─────────────────────────────┐
          │返回stop消息   │ │checkPermissionsAndCallTool   │
          └─────────────┘ └──────────┬────────────────────┘
                                     ▼
                          ┌──────────────────────────┐
                          │ (1) Zod Schema 验证        │
                          │ inputSchema.safeParse     │
                          └──┬──────────────────┬────┘
                          失败│                  │成功
                             ▼                  ▼
                  ┌────────────────────┐ ┌────────────────────────┐
                  │返回                │ │ (2) 工具自定义验证       │
                  │InputValidationError│ │ tool.validateInput     │
                  └────────────────────┘ └──┬────────────────┬───┘
                                         失败│                │成功
                                            ▼                ▼
                                 ┌──────────────┐ ┌────────────────────┐
                                 │返回验证错误    │ │ (3) 权限检查        │
                                 └──────────────┘ │ canUseTool         │
                                                  └──┬────────────┬───┘
                                                  拒绝│            │通过
                                                     ▼            ▼
                                          ┌────────────────┐ ┌──────────────────┐
                                          │返回权限拒绝消息  │ │ (4) 执行工具      │
                                          └────────────────┘ │ tool.call()      │
                                                             └────┬─────────────┘
                                                                  ▼
                                                          ┌──────────────┐
                                                          │ 结果类型?     │
                                                  ┌───────┼──────┬───────┘
                                                  │       │      │
                                            result │ progress│  异常│
                                                  ▼       ▼      ▼
                                    ┌─────────────────┐ ┌────────────┐ ┌──────────────┐
                                    │创建 tool_result  │ │创建progress │ │捕获错误,      │
                                    │消息,反馈给下一轮  │ │消息,仅用于  │ │返回 is_error  │
                                    │API 调用          │ │UI 显示     │ └──────────────┘
                                    └─────────────────┘ └────────────┘
```

### 6.2 四重验证机制

工具在真正执行前，需要经过四层检查：

```typescript
// ① Zod Schema 验证 — 检查输入类型
const isValidInput = tool.inputSchema.safeParse(input)

// ② 工具自定义验证 — 如 FileEditTool 检查文件是否存在、old_string 是否唯一
const isValidCall = await tool.validateInput?.(normalizedInput, context)

// ③ 权限检查 — 可能弹出 UI 让用户确认
const permissionResult = await canUseTool(tool, normalizedInput, context, assistantMessage)

// ④ 实际调用
const generator = tool.call(normalizedInput, context, canUseTool)
```

每一层失败都会返回 `is_error: true` 的 `tool_result`，让模型知道工具调用失败，可以据此调整策略。

### 6.3 并发工具执行器（`src/utils/generators.ts`）

只读工具可以并发执行，使用 `Promise.race` 实现调度：

```typescript
export async function* all<A>(
  generators: AsyncGenerator<A, void>[],
  concurrencyCap = Infinity,  // 默认 MAX_TOOL_USE_CONCURRENCY = 10
): AsyncGenerator<A, void> {
  const waiting = [...generators]
  const promises = new Set<Promise<QueuedGenerator<A>>>()

  // 启动初始批次
  while (promises.size < concurrencyCap && waiting.length > 0) {
    promises.add(next(waiting.shift()!))
  }

  // 通过 Promise.race 逐个消费完成的结果
  while (promises.size > 0) {
    const { done, value, generator, promise } = await Promise.race(promises)
    promises.delete(promise)
    if (!done) {
      promises.add(next(generator))
      if (value !== undefined) yield value
    } else if (waiting.length > 0) {
      promises.add(next(waiting.shift()!))
    }
  }
}
```

### 6.4 工具结果的双通道设计

每个工具的返回值包含两个通道的数据：

- **`resultForAssistant`**：发送给 Claude API 的文本/内容块，作为模型下一轮推理的上下文
- **`data`**：发送给 UI 层的结构化数据，用于渲染

```typescript
yield createUserMessage(
  [{ type: 'tool_result', content: result.resultForAssistant, tool_use_id: toolUseID }],
  { data: result.data, resultForAssistant: result.resultForAssistant },
)
```

---

## 七、API 调用层（`src/services/claude.ts`）

### 7.1 调用链路

```text
┌───────┐    ┌────────────┐    ┌─────────┐    ┌────────────────────────────┐
│ query │──▶│ querySonnet │──▶│ withVCR  │──▶│querySonnetWithPromptCaching │
└───────┘    └────────────┘    │ 测试录制层│    └──────────┬─────────────────┘
                               └─────────┘                │
                                                          ▼
┌────────────┐    ┌───────────────────┐    ┌──────────────────────────────────┐
│ 计算成本    │◀──│ handleMessageStream│◀──│ anthropic.beta.messages.stream   │
│addToTotalCost│  │ 消费流             │    │ 流式 API 请求                     │
└────────────┘    └───────────────────┘    └──────────────┬───────────────────┘
                                                          │
                                                ┌─────────┴──────────┐
                                                │ withRetry 重试层    │
                                                └────────────────────┘
```

### 7.2 流式请求

```typescript
async function querySonnetWithPromptCaching(...) {
  const anthropic = await getAnthropicClient(options.model)

  // 构造 tool schemas
  const toolSchemas = await Promise.all(
    tools.map(async _ => ({
      name: _.name,
      description: await _.prompt({...}),               // 工具的完整使用说明
      input_schema: zodToJsonSchema(_.inputSchema),      // Zod → JSON Schema
    }))
  )

  // 发起流式请求
  response = await withRetry(async attempt => {
    const s = anthropic.beta.messages.stream({
      model: options.model,
      max_tokens: Math.max(maxThinkingTokens + 1, getMaxTokensForModel(options.model)),
      messages: addCacheBreakpoints(messages),           // Prompt Caching
      temperature: 1,                                     // 为 binary feedback 增加多样性
      system, tools: toolSchemas,
    }, { signal })
    return handleMessageStream(s)
  })
}
```

### 7.3 重试机制

最多重试 10 次（SWE_BENCH 模式 100 次），指数退避，最大延迟 32 秒：

```typescript
function getRetryDelay(attempt, retryAfterHeader) {
  if (retryAfterHeader) return parseInt(retryAfterHeader) * 1000
  return Math.min(500 * Math.pow(2, attempt - 1), 32000)
}
```

### 7.4 Prompt Caching

对最后 3 条消息添加 `cache_control: { type: 'ephemeral' }` 标记，利用 Anthropic 的 prompt caching 功能减少重复 token 计费。

---

## 八、子 Agent（AgentTool）— 嵌套的 Agent 循环

`AgentTool`（`src/tools/AgentTool/AgentTool.tsx`）是一个特殊工具，它**内部也调用 `query()`**，形成嵌套的 Agent 循环：

```text
┌────────────────────────┐
│ 主 Agent 循环 query()   │
└──────────┬─────────────┘
           ▼
┌──────────────────────────────┐
│ API 响应包含                  │
│ tool_use: AgentTool          │
└──────────┬───────────────────┘
           ▼
┌──────────────────────────────┐
│ AgentTool.call()             │
└──────────┬───────────────────┘
           ▼
┌──────────────────────────────┐
│ 创建独立消息历史               │
│ messages = [userMessage]     │
└──────────┬───────────────────┘
           ▼
┌──────────────────────────────┐
│ 子 query() 循环               │
│ (独立的 Agent 循环)           │
└──────────┬───────────────────┘
           ▼
┌──────────────────────────────┐
│ 子循环的每条消息               │
│ 作为 progress 上报            │
└──────────┬───────────────────┘
           ▼
┌──────────────────────────────┐
│ 子循环完成                    │
└──────────┬───────────────────┘
           ▼
┌──────────────────────────────┐
│ 返回最终文本结果               │
│ 给主 Agent 循环               │
└──────────┬───────────────────┘
           ▼
┌──────────────────────────────┐
│ 主循环继续                    │
│ 递归 query()                 │
└──────────────────────────────┘
```

```typescript
export const AgentTool = {
  async *call({ prompt }, { abortController, options, readFileTimestamps }) {
    const messages = [createUserMessage(prompt)]
    const tools = await getAgentTools(dangerouslySkipPermissions)  // 受限的工具子集

    // ★ 嵌套调用 query()
    for await (const message of query(
      messages, agentPrompt, context, hasPermissionsToUseTool,
      { abortController, options: { tools, commands: [], ... }, ... },
    )) {
      messages.push(message)
      // 每个 tool_use 作为 progress 向上层报告
      yield { type: 'progress', content: ..., normalizedMessages, tools }
    }

    // 最终结果是子对话的最后一条 assistant 消息文本
    yield { type: 'result', data, resultForAssistant: ... }
  },
}
```

关键限制：
- **不支持递归 Agent**（从子 Agent 的工具列表中过滤掉 AgentTool 自身）
- 非 `dangerouslySkipPermissions` 模式下**只提供只读工具**
- 每个子 Agent 调用**完全无状态**，不保留跨调用上下文

---

## 九、权限系统：三层防护

```text
┌─────────────────────────────────┐
│ tool.needsPermissions(input)    │
└──┬──────────────────────────┬───┘
   │ 不需要                    │ 需要
   │                          ▼
   │              ┌──────────────────────────┐
   │              │hasPermissionsToUseTool()  │
   │              └──┬───────────────────┬───┘
   │          已有权限│                   │ 无权限
   │                 │                   ▼
   │                 │     ┌────────────────────────┐
   │                 │     │ UI 弹出确认框            │
   │                 │     │ useCanUseTool hook      │
   │                 │     └──┬─────────────────┬───┘
   │                 │  用户允许│                 │用户拒绝
   ▼                 ▼        ▼                 ▼
┌──────────────┐  ┌──────────────────┐  ┌─────────────────────┐
│ 直接执行      │  │ 保存权限 + 执行   │  │abort 所有工具调用    │
└──────────────┘  └──────────────────┘  │返回错误消息给模型     │
                                        └─────────────────────┘
```

**第一层：工具自判断**（`tool.needsPermissions`）
- `ThinkTool` / `AgentTool`：永远返回 `false`（不需要权限）
- `BashTool`：永远返回 `true`（总是检查）
- 文件操作工具：检查目标路径是否在已授权目录内

**第二层：配置检查**（`hasPermissionsToUseTool` in `permissions.ts`）
- 检查项目配置中的 `allowedTools` 列表
- BashTool 有专门逻辑：安全命令白名单、前缀匹配、复合命令拆分

**第三层：UI 确认**（`useCanUseTool` hook）
- 前两层都不通过时，弹出 `PermissionRequest` 组件让用户选择 Allow / Deny
- 用户拒绝时会 `abort` 整个 `abortController`，终止所有并行工具

---

## 十、完整的一次任务执行追踪

以用户输入 `"fix the bug in auth.ts"` 为例：

```
用户输入 "fix the bug in auth.ts"
  │
  ▼ PromptInput.onSubmit()
  │ processUserInput("fix the bug in auth.ts", "prompt", ...)
  │ → 返回 [createUserMessage("fix the bug in auth.ts")]
  │
  ▼ REPL.onQuery([userMessage], abortController)
  │ setMessages([...old, userMessage])
  │ 准备: getSystemPrompt(), getContext(), getSlowAndCapableModel()
  │
  ▼ query(messages=[userMessage], ...)              ← 第 1 次调用
  │
  │ querySonnet() → Claude API 流式请求
  │ → assistantMessage: {
  │     content: [
  │       text("Let me look at the auth.ts file..."),
  │       tool_use(Grep, { pattern: "auth", path: "." })
  │     ]
  │   }
  │
  │ yield assistantMessage → UI 显示文本 + Grep 工具调用
  │
  │ 检测到 tool_use → 不停止
  │ GrepTool.isReadOnly() === true → 并发执行
  │
  │ checkPermissionsAndCallTool(GrepTool, ...)
  │   ├── Zod 验证 → OK
  │   ├── GrepTool.needsPermissions → false（已有读权限）
  │   └── GrepTool.call() → { type: 'result', resultForAssistant: "Found in line 42..." }
  │
  │ yield tool_result_message
  │
  ▼ yield* query([userMsg, assistantMsg, toolResult], ...)   ← 第 2 次调用（递归）
  │
  │ querySonnet() → Claude API（带完整历史）
  │ → assistantMessage2: {
  │     content: [
  │       text("I found the bug. Let me fix it."),
  │       tool_use(Edit, { file_path: "auth.ts", old_string: "...", new_string: "..." })
  │     ]
  │   }
  │
  │ yield assistantMessage2 → UI 显示分析结果 + Edit 工具调用
  │
  │ 检测到 tool_use → 不停止
  │ Edit.isReadOnly() === false → 串行执行
  │
  │ checkPermissionsAndCallTool(FileEditTool, ...)
  │   ├── Zod 验证 → OK
  │   ├── validateInput → 检查文件存在、old_string 唯一匹配 → OK
  │   ├── canUseTool → 需要权限 → UI 弹出确认框
  │   ├── 用户点击 "Allow"
  │   └── FileEditTool.call() → 修改文件 → { type: 'result', ... }
  │
  │ yield tool_result_message
  │
  ▼ yield* query([...所有消息...], ...)              ← 第 3 次调用（递归）
  │
  │ querySonnet() → Claude API
  │ → assistantMessage3: {
  │     content: [
  │       text("Done. I've fixed the authentication bug in auth.ts. The issue was...")
  │     ]
  │   }
  │
  │ yield assistantMessage3 → UI 显示最终结果
  │
  │ ★ 没有 tool_use → return！递归结束，任务完成
  │
  ▼
REPL: setIsLoading(false) → 显示输入框，等待下一次用户输入
```

---

## 十一、消息类型与状态管理

### 11.1 三种消息类型

```typescript
type Message = UserMessage | AssistantMessage | ProgressMessage
```

| 类型 | 说明 | 是否发送给 API |
|-----|------|-------------|
| `UserMessage` | 用户输入 + 工具结果（`tool_result`） | 是 |
| `AssistantMessage` | Claude 的回复（含 tool_use） | 是 |
| `ProgressMessage` | 子 Agent 的中间进度 | **否**（仅 UI 显示） |

### 11.2 消息归一化

`normalizeMessagesForAPI()` 在发送给 API 前会：
1. **过滤** `progress` 类型消息
2. **合并**连续的 `tool_result` 用户消息到同一个 user message

### 11.3 对话状态管理

- REPL 组件的 `useState<MessageType[]>(messages)` 是**唯一的状态源**
- 通过 `useLogMessages` hook 持久化到磁盘日志文件
- 通过 `setMessagesGetter/Setter` 暴露给外部模块（如命令系统）

---

## 十二、工具清单

| 工具名 | API 名称 | 只读 | 需权限 | 说明 |
|-------|---------|------|-------|------|
| BashTool | `Bash` | 否 | 是 | 持久 Shell 执行命令 |
| FileReadTool | `View` | 是 | 按目录 | 读取文件内容 |
| FileEditTool | `Edit` | 否 | 按目录 | 精确字符串替换编辑 |
| FileWriteTool | `Replace` | 否 | 按目录 | 覆写文件 |
| GlobTool | `Glob` | 是 | 按目录 | 文件模式匹配搜索 |
| GrepTool | `Grep` | 是 | 按目录 | 文件内容正则搜索 |
| LSTool | `LS` | 是 | 按目录 | 列出目录内容 |
| AgentTool | `dispatch_agent` | 是* | 否 | 启动子 Agent（嵌套循环） |
| ThinkTool | `Think` | 是 | 否 | 记录思考过程 |
| ArchitectTool | `Architect` | 是 | 否 | 架构设计子 Agent |
| NotebookReadTool | — | 是 | 按目录 | 读取 Jupyter notebook |
| NotebookEditTool | — | 否 | 按目录 | 编辑 Jupyter notebook |
| MCPTool | `mcp__*` | 否 | 是 | 动态加载的外部 MCP 工具 |

---

## 十三、关键设计模式总结

### 13.1 为什么用递归而不是 while 循环？

递归 + `yield*` 让每一层的消息可以自然地通过 generator 向上传播给调用者。如果用 while 循环，也能实现相同效果，但递归写法在代码上更简洁——每次递归调用自带了"将新消息追加到历史"的语义。

### 13.2 模型自主决定完成

Claude Code 没有外部的"任务完成检测器"。**模型本身就是判断者**——当模型认为：
- 已经收集了足够的信息
- 已经完成了所需的代码修改
- 可以给出最终回复

它就会返回一个纯文本回复（不包含 tool_use），循环自然终止。

### 13.3 错误自恢复

工具执行中的任何错误都会被捕获并以 `is_error: true` 的 `tool_result` 反馈给模型。模型收到错误后可以：
- 换一种参数重试
- 使用其他工具
- 调整策略

这形成了一个自然的"错误→反馈→调整"循环。

### 13.4 人在回路（Human-in-the-Loop）

通过权限系统，用户可以在关键操作前介入：
- **允许**：工具继续执行
- **拒绝**：abort 所有工具，模型收到拒绝消息后重新规划

---

## 十四、关键源文件索引

| 文件 | 核心功能 |
|-----|---------|
| `src/query.ts` | **核心 Agent 循环**：递归异步生成器 |
| `src/services/claude.ts` | API 调用层：流式请求、重试、成本计算 |
| `src/screens/REPL.tsx` | 交互 UI 主组件：管理消息状态，调用 `query()` |
| `src/components/PromptInput.tsx` | 用户输入组件：处理输入分发 |
| `src/utils/messages.tsx` | 消息处理：创建、归一化、`processUserInput` |
| `src/tools.ts` | 工具注册表 |
| `src/tools/AgentTool/AgentTool.tsx` | 子 Agent 工具（嵌套循环） |
| `src/hooks/useCanUseTool.ts` | 权限检查 hook |
| `src/permissions.ts` | 权限策略 |
| `src/utils/generators.ts` | `all()` 并发生成器执行器 |
| `src/utils/ask.tsx` | 非交互模式入口 |
| `src/entrypoints/cli.tsx` | CLI 入口 |
| `src/constants/prompts.ts` | 系统提示词 |
