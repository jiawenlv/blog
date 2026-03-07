---
title: "Claude Code 工具调用机制深度解析"
pubDatetime: 2026-02-20T10:00:00Z
description: "深入分析 Claude Code 的工具注册、调用执行与权限控制系统"
tags: ["claude-code", "tool-call", "source-code-analysis"]
lang: zh
translationKey: "claude-code-toolcall"
---

# Claude Code 工具调用机制深度解析

> 基于 claude-code v0.2.8 源码分析

## 目录

1. [整体架构概览](#1-整体架构概览)
2. [Tool 接口定义](#2-tool-接口定义)
3. [工具注册与发现](#3-工具注册与发现)
4. [工具定义到 API 请求的转换](#4-工具定义到-api-请求的转换)
5. [主查询循环 (Agent Loop)](#5-主查询循环-agent-loop)
6. [工具路由与执行](#6-工具路由与执行)
7. [权限控制系统](#7-权限控制系统)
8. [工具结果处理](#8-工具结果处理)
9. [MCP 工具集成](#9-mcp-工具集成)
10. [UI 渲染](#10-ui-渲染)
11. [关键文件索引](#11-关键文件索引)

---

## 1. 整体架构概览

Claude Code 的工具调用系统采用了一个 **递归异步生成器** 驱动的 Agent Loop 模式。整体流程如下：

```text
┌──────────┐
│ 用户输入  │
└────┬─────┘
     │
     ▼
┌──────────┐
│ query 函数│
└────┬─────┘
     │
     ▼
┌─────────────────────────────────┐
│ 调用 querySonnet 发送 API 请求   │◄─────────────────────┐
└────────────┬────────────────────┘                       │
             │                                            │
             ▼                                            │
   ┌─────────────────────────┐                            │
   │ API 响应中是否包含       │                            │
   │ tool_use blocks?        │                            │
   └───┬─────────────┬───────┘                            │
       │             │                                    │
    否 │          是 │                                    │
       ▼             ▼                                    │
┌────────────┐ ┌──────────────────────┐                   │
│返回文本响应 │ │所有工具都是只读的?    │                   │
│给用户       │ └───┬──────────┬───────┘                   │
└────────────┘     │          │                           │
                是 │       否 │                           │
                   ▼          ▼                           │
     ┌──────────────────┐ ┌──────────────────┐            │
     │runToolsConcurrently│ │runToolsSerially  │            │
     │并发执行工具        │ │串行执行工具       │            │
     └────────┬─────────┘ └────────┬─────────┘            │
              │                    │                      │
              └────────┬───────────┘                      │
                       ▼                                  │
             ┌───────────────────┐                        │
             │收集所有 tool_result│                        │
             └────────┬──────────┘                        │
                      ▼                                   │
          ┌──────────────────────────┐                    │
          │ 递归调用 query            │                    │
          │ 携带 tool_result 继续对话 │────────────────────┘
          └──────────────────────────┘
```

核心思想：
- 用户消息和工具结果统一作为 `messages` 数组传递给 API
- 每次 API 返回 `tool_use` 类型的 content block 时，代码执行对应工具，将结果包装为 `tool_result` 返回给 API
- 这个过程 **递归进行**，直到 API 返回不再包含 `tool_use` 的响应

---

## 2. Tool 接口定义

`Tool` 接口定义在 `src/Tool.ts`（编译产物中），是所有工具必须实现的契约。通过分析多个工具实现（BashTool, FileReadTool, AgentTool 等），可以推断出完整接口：

```typescript
type Tool<In extends ZodSchema = ZodSchema, Out = any> = {
  // ===== 基本属性 =====
  name: string                              // 工具名称，与 API 通信时使用
  inputSchema: ZodSchema<In>                // Zod schema，定义输入参数

  // ===== 描述与提示 =====
  description(input: In): Promise<string>   // 动态生成工具描述（展示给用户）
  prompt(options?: { dangerouslySkipPermissions?: boolean }): Promise<string>
                                            // 工具提示词（发送给 API 作为 tool description）

  // ===== 状态查询 =====
  isReadOnly(): boolean                     // 是否只读操作（影响并发策略）
  isEnabled(): Promise<boolean>             // 工具是否启用
  needsPermissions(input: In): boolean      // 是否需要权限检查

  // ===== 输入验证 =====
  validateInput?(input: In, context: ToolUseContext): Promise<ValidationResult>
                                            // 自定义输入验证逻辑

  // ===== 核心执行 =====
  call(
    input: In,
    context: ToolUseContext,
    canUseTool?: CanUseToolFn
  ): AsyncGenerator<
    | { type: 'result'; data: Out; resultForAssistant: string | ContentBlock[] }
    | { type: 'progress'; content: AssistantMessage; normalizedMessages: NormalizedMessage[]; tools: Tool[] }
  >

  // ===== 渲染方法 =====
  userFacingName(input?: In): string        // 用户看到的工具名
  renderToolUseMessage(input: In, options: { verbose: boolean }): string | ReactNode
                                            // 渲染工具调用信息
  renderToolResultMessage(output: Out, options: { verbose: boolean }): ReactNode
                                            // 渲染工具结果
  renderToolUseRejectedMessage(input?: In): ReactNode
                                            // 渲染工具被拒绝的消息
  renderResultForAssistant(data: Out): string | ContentBlock[]
                                            // 将工具结果序列化为 API 可理解的格式

  // ===== 可选属性 =====
  inputJSONSchema?: object                  // 直接提供 JSON Schema（MCP 工具使用）
}
```

### 关键类型

```typescript
// 工具执行上下文
type ToolUseContext = {
  abortController: AbortController          // 用于取消执行
  readFileTimestamps: Record<string, number> // 文件读取时间戳（防止过期写入）
  options: {
    tools: Tool[]                           // 所有可用工具
    commands: Command[]                     // 所有可用命令
    maxThinkingTokens: number               // 最大思考 token 数
    dangerouslySkipPermissions?: boolean    // 是否跳过权限检查
    slowAndCapableModel: string             // 使用的模型
    verbose?: boolean
    forkNumber?: number
    messageLogName?: string
  }
}

// 输入验证结果
type ValidationResult =
  | { result: true }
  | { result: false; message: string; meta?: Record<string, any> }
```

### 工具实现模式（以 BashTool 为例）

每个工具使用 `satisfies Tool<InputSchema, OutputType>` 来确保类型安全：

```typescript
// src/tools/BashTool/BashTool.tsx
export const BashTool = {
  name: 'Bash',
  inputSchema: z.strictObject({
    command: z.string(),
    timeout: z.number().optional(),
  }),
  isReadOnly() { return false },
  needsPermissions() { return true },
  async *call({ command, timeout }, { abortController, readFileTimestamps }) {
    const result = await PersistentShell.getInstance().exec(command, ...)
    yield {
      type: 'result',
      data: { stdout, stderr, interrupted },
      resultForAssistant: this.renderResultForAssistant(data),
    }
  },
  // ... 其他方法
} satisfies Tool<typeof inputSchema, Out>
```

---

## 3. 工具注册与发现

**文件**: `src/tools.ts`

工具系统采用 **静态注册 + 动态加载** 的混合模式：

```text
┌───────────┐     ┌──────────────────────────────────────────────────┐
│ getAllTools │────▶│ 内置工具硬编码列表                                │
└───────────┘     │  ├── AgentTool                                   │
                  │  ├── BashTool                                    │
                  │  ├── GlobTool / GrepTool / LSTool                │
                  │  ├── FileReadTool / FileEditTool / FileWriteTool  │
                  │  ├── NotebookReadTool / NotebookEditTool         │
                  │  ├── StickerRequestTool / ThinkTool              │
                  │  └── USER_TYPE === 'ant'?                        │
                  │       └── 是 ──▶ MemoryReadTool / MemoryWriteTool │
                  └──────────────────────────────────────────────────┘
                        ▲
┌──────────┐            │
│ getTools  │────────────┘
└────┬─────┘
     ├──────────▶ getMCPTools (动态加载 MCP 工具)
     │
     ├──────────▶ enableArchitect?
     │                └── 是 ──▶ 添加 ArchitectTool
     │
     └──────────▶ 过滤: tool.isEnabled
                       │
                       ▼
                ┌──────────────────┐
                │ 返回最终工具列表  │
                └──────────────────┘
```

核心代码：

```typescript
// 静态注册：所有内置工具
export const getAllTools = (): Tool[] => {
  return [
    AgentTool, BashTool, GlobTool, GrepTool, LSTool,
    FileReadTool, FileEditTool, FileWriteTool,
    NotebookReadTool, NotebookEditTool,
    StickerRequestTool, ThinkTool,
    ...(process.env.USER_TYPE === 'ant' ? [MemoryReadTool, MemoryWriteTool] : []),
  ]
}

// 获取所有启用的工具（含 MCP）- 使用 memoize 缓存
export const getTools = memoize(async (enableArchitect?: boolean): Promise<Tool[]> => {
  const tools = [...getAllTools(), ...(await getMCPTools())]  // 合并 MCP 工具
  if (enableArchitect) tools.push(ArchitectTool)
  const isEnabled = await Promise.all(tools.map(tool => tool.isEnabled()))
  return tools.filter((_, i) => isEnabled[i])  // 过滤禁用的工具
})

// 仅获取只读工具（用于子 Agent 等场景）
export const getReadOnlyTools = memoize(async (): Promise<Tool[]> => {
  const tools = getAllTools().filter(tool => tool.isReadOnly())
  const isEnabled = await Promise.all(tools.map(tool => tool.isEnabled()))
  return tools.filter((_, index) => isEnabled[index])
})
```

关键特性：
- **memoize 缓存**: `getTools` 和 `getReadOnlyTools` 使用 lodash 的 `memoize` 确保只计算一次
- **动态启用/禁用**: 每个工具通过 `isEnabled()` 控制是否可用
- **条件加载**: `ArchitectTool` 需要额外配置才启用；`MemoryReadTool/MemoryWriteTool` 仅内部用户可用

---

## 4. 工具定义到 API 请求的转换

**文件**: `src/services/claude.ts` → `querySonnetWithPromptCaching` 函数

这是工具定义转化为 Anthropic API 格式的关键环节：

```text
┌─ Tool 对象 ─────────────────────┐         ┌─ API Tool Schema ────────────────────────┐
│                                  │         │                                          │
│  name: 'Bash'           ─────────┼────────▶│  name: 'Bash'                            │
│                                  │         │                                          │
│  prompt(): Promise<string> ──────┼────────▶│  description: '...'                      │
│           (await tool.prompt())  │         │                                          │
│                                  │         │                                          │
│  inputSchema: ZodSchema  ────────┼──┐      │                                          │
│          (zodToJsonSchema())     │  ├─────▶│  input_schema: { type: 'object', ... }   │
│  inputJSONSchema?: object ───────┼──┘      │                                          │
│          (直接使用, MCP 优先)     │         │                                          │
└──────────────────────────────────┘         └──────────────────────────────────────────┘
```

核心转换代码（`src/services/claude.ts:482-493`）：

```typescript
const toolSchemas = await Promise.all(
  tools.map(async _ => ({
    name: _.name,
    description: await _.prompt({
      dangerouslySkipPermissions: options.dangerouslySkipPermissions,
    }),
    input_schema: ('inputJSONSchema' in _ && _.inputJSONSchema
      ? _.inputJSONSchema                     // MCP 工具：直接使用 JSON Schema
      : zodToJsonSchema(_.inputSchema)        // 内置工具：从 Zod 转换
    ) as Anthropic.Tool.InputSchema,
  })),
)
```

然后将转换后的 toolSchemas 传递给 API：

```typescript
const stream = anthropic.beta.messages.stream({
  model: options.model,
  max_tokens: Math.max(maxThinkingTokens + 1, getMaxTokensForModel(options.model)),
  messages: addCacheBreakpoints(messages),
  temperature: 1,          // 使用温度 1 以获得更多变化
  system,                  // 系统提示词
  tools: toolSchemas,      // ← 工具定义列表
  metadata: getMetadata(),
  // ...
}, { signal })
```

**两种 Schema 来源**：
1. **内置工具**: 使用 `zod` 定义 schema，运行时通过 `zodToJsonSchema()` 转换为 JSON Schema
2. **MCP 工具**: MCP 服务器直接提供 JSON Schema，存储在 `inputJSONSchema` 属性中，无需转换

---

## 5. 主查询循环 (Agent Loop)

**文件**: `src/query.ts` → `query()` 函数

这是整个工具调用系统的核心——一个 **递归异步生成器**：

```text
  ┌─────────────────┐
  │  query 被调用    │
  └───────┬─────────┘
          ▼
  ┌─────────────────┐
  │ 格式化系统提示词 │
  └───────┬─────────┘
          ▼
  ┌──────────────────────────┐◄──────────────────────────────────┐
  │ 调用 querySonnet()        │                                   │
  │ 发送消息给 API             │                                   │
  └───────────┬──────────────┘                                   │
              ▼                                                  │
     ┌──────────────────┐                                        │
     │ 用户是否中断?     │                                        │
     └──┬───────────┬───┘                                        │
     是 │        否 │                                             │
        ▼           ▼                                             │
 ┌──────────────┐ ┌───────────────────────┐                      │
 │yield 中断消息 │ │yield 助手消息          │                      │
 │INTERRUPT_MSG │ │(文本 + tool_use)       │                      │
 └──────────────┘ └───────────┬───────────┘                      │
                              ▼                                  │
                  ┌─────────────────────────┐                    │
                  │ 过滤 tool_use blocks     │                    │
                  │ 有工具调用吗?            │                    │
                  └───┬─────────────┬───────┘                    │
                   无 │          有 │                             │
                      ▼             ▼                             │
             ┌─────────────┐ ┌─────────────────────┐             │
             │返回,结束循环 │ │所有工具 isReadOnly()? │             │
             └─────────────┘ └──┬──────────┬────────┘             │
                             是 │       否 │                      │
                                ▼          ▼                      │
                 ┌────────────────────┐ ┌────────────────┐        │
                 │runToolsConcurrently│ │runToolsSerially │        │
                 │并发执行, 最大并发 10│ │串行执行          │        │
                 └─────────┬──────────┘ └───────┬────────┘        │
                           └──────┬─────────────┘                 │
                                  ▼                               │
                       ┌───────────────────┐                      │
                       │收集所有 tool_result│                      │
                       └────────┬──────────┘                      │
                                ▼                                 │
                       ┌──────────────────┐                       │
                       │ 是否被中断?       │                       │
                       └──┬───────────┬───┘                       │
                       是 │        否 │                            │
                          ▼           ▼                            │
                ┌──────────────┐ ┌─────────────────────┐          │
                │yield 中断消息 │ │排序 toolResults      │          │
                └──────────────┘ │按原始 tool_use 顺序  │          │
                                 └──────────┬──────────┘          │
                                            ▼                     │
                              ┌───────────────────────────────┐   │
                              │ 递归调用 query()               │   │
                              │ messages = [...原消息,         │───┘
                              │   助手消息, ...工具结果]        │
                              └───────────────────────────────┘
```

关键代码（`src/query.ts:124-242`）：

```typescript
export async function* query(
  messages: Message[],
  systemPrompt: string[],
  context: { [k: string]: string },
  canUseTool: CanUseToolFn,
  toolUseContext: ToolUseContext,
  getBinaryFeedbackResponse?: (...) => Promise<BinaryFeedbackResult>,
): AsyncGenerator<Message, void> {

  // 1. 调用 API
  const result = await queryWithBinaryFeedback(toolUseContext, getAssistantResponse, ...)

  if (result.message === null) {
    yield createAssistantMessage(INTERRUPT_MESSAGE)
    return
  }

  const assistantMessage = result.message
  yield assistantMessage  // ← 向 UI 推送助手消息

  // 2. 检测 tool_use blocks
  const toolUseMessages = assistantMessage.message.content.filter(_ => _.type === 'tool_use')
  if (!toolUseMessages.length) return  // 无工具调用，结束

  // 3. 执行策略选择
  const toolResults: UserMessage[] = []
  if (toolUseMessages.every(msg =>
    toolUseContext.options.tools.find(t => t.name === msg.name)?.isReadOnly()
  )) {
    // 只读工具 → 并发执行
    for await (const message of runToolsConcurrently(toolUseMessages, ...)) {
      yield message
      if (message.type === 'user') toolResults.push(message)
    }
  } else {
    // 包含写操作 → 串行执行
    for await (const message of runToolsSerially(toolUseMessages, ...)) {
      yield message
      if (message.type === 'user') toolResults.push(message)
    }
  }

  // 4. 递归：将工具结果追加到消息列表，继续对话
  yield* await query(
    [...messages, assistantMessage, ...orderedToolResults],
    systemPrompt, context, canUseTool, toolUseContext, ...
  )
}
```

### 并发控制

```typescript
const MAX_TOOL_USE_CONCURRENCY = 10  // 最大并发数

async function* runToolsConcurrently(toolUseMessages, ...): AsyncGenerator<Message, void> {
  yield* all(  // all() 来自 utils/generators.js，实现受控并发
    toolUseMessages.map(toolUse => runToolUse(toolUse, ...)),
    MAX_TOOL_USE_CONCURRENCY,
  )
}

async function* runToolsSerially(toolUseMessages, ...): AsyncGenerator<Message, void> {
  for (const toolUse of toolUseMessages) {
    yield* runToolUse(toolUse, ...)
  }
}
```

---

## 6. 工具路由与执行

### 6.1 工具路由

**文件**: `src/query.ts` → `runToolUse()` 函数

当 API 返回 `tool_use` block 时，系统通过 **名称匹配** 路由到具体工具：

```typescript
export async function* runToolUse(
  toolUse: ToolUseBlock,        // { id, name, input }
  siblingToolUseIDs: Set<string>,
  assistantMessage: AssistantMessage,
  canUseTool: CanUseToolFn,
  toolUseContext: ToolUseContext,
  shouldSkipPermissionCheck?: boolean,
): AsyncGenerator<Message, void> {

  const toolName = toolUse.name

  // 1. 查找工具 —— 通过名称匹配
  const tool = toolUseContext.options.tools.find(t => t.name === toolName)

  // 2. 工具不存在 → 返回错误
  if (!tool) {
    yield createUserMessage([{
      type: 'tool_result',
      content: `Error: No such tool available: ${toolName}`,
      is_error: true,
      tool_use_id: toolUse.id,
    }])
    return
  }

  // 3. 检查是否已被中断
  if (toolUseContext.abortController.signal.aborted) {
    yield createUserMessage([createToolResultStopMessage(toolUse.id)])
    return
  }

  // 4. 执行权限检查和工具调用
  for await (const message of checkPermissionsAndCallTool(tool, toolUse.id, ...)) {
    yield message
  }
}
```

### 6.2 权限检查与工具执行

**文件**: `src/query.ts` → `checkPermissionsAndCallTool()` 函数

这是一个完整的管道式处理流程：

```text
┌──────────────────────┐
│ 接收 tool_use block   │
└──────────┬───────────┘
           ▼
┌──────────────────────────────────────┐
│ 1. Zod Schema 验证                    │
│    tool.inputSchema.safeParse(input)  │
└───┬──────────────────────────┬───────┘
    │ 验证失败                  │ 验证成功
    ▼                          ▼
┌──────────────────────┐  ┌──────────────────────────┐
│ 返回 InputValidation │  │ 2. 输入规范化              │
│ Error (is_error:true)│  │    normalizeToolInput()   │
└──────────────────────┘  └────────────┬─────────────┘
                                       ▼
                          ┌──────────────────────────┐
                          │ 3. 自定义输入验证          │
                          │    tool.validateInput?()  │
                          └──┬───────────────────┬───┘
                  验证失败   │     验证成功/无验证 │
                             ▼                    ▼
               ┌──────────────────────┐  ┌──────────────────┐
               │ 返回验证错误信息      │  │ 4. 权限检查       │
               │ (is_error: true)     │  │    canUseTool()   │
               └──────────────────────┘  └──┬──────────┬────┘
                                    被拒绝  │    通过   │
                                            ▼          ▼
                              ┌────────────────┐ ┌──────────────────┐
                              │返回权限拒绝消息  │ │ 5. 执行工具       │
                              │(is_error: true) │ │    tool.call()   │
                              └────────────────┘ └──┬──────────┬────┘
                                                    │          │
                                          正常结果   │    异常   │
                                                    ▼          ▼
                                        ┌─────────────┐ ┌────────────────────┐
                                        │遍历生成器结果 │ │ 捕获异常            │
                                        └──┬──────┬───┘ │ formatError()      │
                               'result'    │      │     └────────┬───────────┘
                                           │      │ 'progress'   ▼
                                           ▼      ▼        ┌─────────────────┐
                              ┌──────────────┐ ┌────────┐  │返回错误 tool_result│
                              │构建 tool_result│ │构建    │  │(is_error: true)  │
                              │消息,返回给 API │ │progress│  └─────────────────┘
                              └──────────────┘ │消息    │
                                               └────────┘
```

关键代码（`src/query.ts:365-495`）：

```typescript
async function* checkPermissionsAndCallTool(tool, toolUseID, siblingToolUseIDs, input, context, canUseTool, assistantMessage, shouldSkipPermissionCheck) {

  // ===== 阶段 1: Zod Schema 输入类型验证 =====
  const isValidInput = tool.inputSchema.safeParse(input)
  if (!isValidInput.success) {
    yield createUserMessage([{
      type: 'tool_result',
      content: `InputValidationError: ${isValidInput.error.message}`,
      is_error: true,
      tool_use_id: toolUseID,
    }])
    return
  }

  // ===== 阶段 2: 输入规范化 =====
  const normalizedInput = normalizeToolInput(tool, input)
  // BashTool 特殊处理：移除 `cd ${cwd} && ` 前缀

  // ===== 阶段 3: 工具级别的自定义验证 =====
  const isValidCall = await tool.validateInput?.(normalizedInput, context)
  if (isValidCall?.result === false) {
    yield createUserMessage([{
      type: 'tool_result',
      content: isValidCall.message,   // 如 "Command 'rm' is not allowed for security reasons"
      is_error: true,
      tool_use_id: toolUseID,
    }])
    return
  }

  // ===== 阶段 4: 权限检查 =====
  const permissionResult = shouldSkipPermissionCheck
    ? { result: true }
    : await canUseTool(tool, normalizedInput, context, assistantMessage)
  if (permissionResult.result === false) {
    yield createUserMessage([{
      type: 'tool_result',
      content: permissionResult.message,  // 如 REJECT_MESSAGE
      is_error: true,
      tool_use_id: toolUseID,
    }])
    return
  }

  // ===== 阶段 5: 执行工具 =====
  try {
    const generator = tool.call(normalizedInput, context, canUseTool)
    for await (const result of generator) {
      switch (result.type) {
        case 'result':
          // 成功结果
          yield createUserMessage([{
            type: 'tool_result',
            content: result.resultForAssistant,  // 返回给 API 的内容
            tool_use_id: toolUseID,
          }], {
            data: result.data,                   // 原始数据（用于 UI 渲染）
            resultForAssistant: result.resultForAssistant,
          })
          return
        case 'progress':
          // 进度信息（AgentTool 使用）
          yield createProgressMessage(toolUseID, siblingToolUseIDs, result.content, ...)
      }
    }
  } catch (error) {
    // 异常处理
    yield createUserMessage([{
      type: 'tool_result',
      content: formatError(error),  // 截断超长错误信息（>10000字符）
      is_error: true,
      tool_use_id: toolUseID,
    }])
  }
}
```

### 6.3 输入规范化

```typescript
export function normalizeToolInput(tool: Tool, input: Record<string, any>): Record<string, any> {
  switch (tool) {
    case BashTool: {
      const { command, timeout } = BashTool.inputSchema.parse(input)
      return {
        command: command.replace(`cd ${getCwd()} && `, ''),  // 移除冗余的 cd 命令
        ...(timeout ? { timeout } : {}),
      }
    }
    default:
      return input
  }
}
```

---

## 7. 权限控制系统

Claude Code 实现了一个 **多层级权限系统**，确保危险操作需要用户确认。

### 7.1 权限检查流程

```text
┌──────────────────────┐
│ canUseTool() 被调用   │
└──────────┬───────────┘
           ▼
    ┌──────────────┐
    │ 是否已中断?   │
    └──┬────────┬──┘
    是 │     否 │
       ▼        ▼
┌────────────┐ ┌───────────────────────────┐
│返回 REJECT │ │ hasPermissionsToUseTool()  │
│  _MESSAGE  │ └─────────────┬─────────────┘
└────────────┘               ▼
                ┌─────────────────────────────┐
                │ dangerouslySkipPermissions?  │
                └──┬───────────────────────┬──┘
                是 │                    否 │
                   ▼                       ▼
             ┌──────────┐   ┌───────────────────────────────┐
             │ 直接允许  │   │ tool.needsPermissions(input)? │
             └──────────┘   └──┬────────────────────────┬───┘
                          不需要│                    需要 │
                               ▼                        ▼
                         ┌──────────┐     ┌───────────────────────┐
                         │ 直接允许  │     │ 检查已保存的权限       │
                         └──────────┘     └───────────┬───────────┘
                                                      ▼
                                          ┌───────────────────────┐
                                          │ tool === BashTool?     │
                                          └──┬─────────────────┬──┘
                                          是 │              否 │
                                             ▼                 ▼
                              ┌─────────────────────┐ ┌──────────────────────────┐
                              │bashToolHasPermission │ │tool === FileEditTool/     │
                              │检查命令前缀匹配      │ │FileWriteTool/             │
                              └──┬──────────┬───────┘ │NotebookEditTool?          │
                          有权限 │    无权限 │         └──┬─────────────────────┬──┘
                                 │          │         是 │                  否 │
                                 │          │            ▼                    ▼
                                 │          │  ┌──────────────────┐ ┌──────────────────┐
                                 │          │  │仅会话级权限       │ │检查 allowedTools  │
                                 │          │  │不持久化           │ │配置               │
                                 │          │  └────────┬─────────┘ └──┬──────────┬────┘
                                 │          │           │          有权限│    无权限│
                                 ▼          └─────┬─────┼───────────────┘         │
                           ┌──────────┐           │     │                         │
                           │  允许    │           │     └────────┬────────────────┘
                           └──────────┘           │              ▼
                                 ▲          ┌────────────────────────┐
                                 │          │   弹出权限请求 UI       │
                                 │          └───────────┬────────────┘
                                 │                      ▼
                                 │            ┌──────────────────┐
                                 │            │    用户选择       │
                                 │            └──┬──────┬─────┬──┘
                                 │           Yes │      │     │ No
                                 │               │      │     │
                                 │               ▼      │     ▼
                                 │    ┌────────────┐    │  ┌────────────────────┐
                                 ├────│允许并记录   │    │  │拒绝并中止所有工具   │
                                 │    └────────────┘    │  └────────────────────┘
                                 │    Yes, don't ask    │
                                 │       again          │
                                 │                      ▼
                                 │       ┌──────────────────────────┐
                                 └───────│允许并保存到配置            │
                                         │savePermission()          │
                                         └──────────────────────────┘
```

### 7.2 权限检查层次

**文件**: `src/permissions.ts`

```typescript
export const hasPermissionsToUseTool = async (tool, input, context, _assistantMessage) => {
  // 层级 1: 全局跳过
  if (context.options.dangerouslySkipPermissions) return { result: true }

  // 层级 2: 工具自身声明不需要权限
  if (!tool.needsPermissions(input)) return { result: true }

  // 层级 3: 按工具类型检查
  const allowedTools = getCurrentProjectConfig().allowedTools ?? []

  switch (tool) {
    case BashTool:
      // 检查安全命令列表 + 命令前缀匹配
      return await bashToolHasPermission(tool, command, context, allowedTools)
    case FileEditTool:
    case FileWriteTool:
    case NotebookEditTool:
      // 文件编辑：仅会话级权限（内存中）
      return { result: false, message: '...' }
    default:
      // 其他工具：检查持久化配置
      if (allowedTools.includes(getPermissionKey(tool, input, null)))
        return { result: true }
      return { result: false, message: '...' }
  }
}
```

### 7.3 BashTool 的特殊权限处理

BashTool 有最复杂的权限逻辑：

```typescript
// 安全命令白名单（无条件允许）
const SAFE_COMMANDS = new Set([
  'git status', 'git diff', 'git log', 'git branch',
  'pwd', 'tree', 'date', 'which',
])

// 权限检查优先级
// 1. 安全命令白名单
// 2. 精确命令匹配：BashTool(git push)
// 3. 命令前缀匹配：BashTool(npm:*)
// 4. 复合命令：逐个子命令检查
// 5. 命令注入检测：只允许精确匹配
```

### 7.4 权限持久化

```typescript
export async function savePermission(tool, input, prefix) {
  // 文件编辑工具：仅内存中存储
  if (tool === FileEditTool || tool === FileWriteTool || tool === NotebookEditTool) {
    grantWritePermissionForOriginalDir()  // 仅在内存中标记
    return
  }
  // 其他工具：写入项目配置文件
  const key = getPermissionKey(tool, input, prefix)  // 如 "BashTool(npm:*)"
  projectConfig.allowedTools.push(key)
  saveCurrentProjectConfig(projectConfig)
}
```

### 7.5 权限 UI 选项

**文件**: `src/components/permissions/toolUseOptions.ts`

用户看到的权限确认选项：

```
┌─────────────────────────────────────────────────────────────┐
│  ● Bash (npm test)…                                        │
│                                                             │
│  > Yes                                                      │
│    Yes, and don't ask again for npm commands in /project     │
│    No, and tell Claude what to do differently (esc)          │
└─────────────────────────────────────────────────────────────┘
```

安全限制：
- 不安全的复合命令不显示 "don't ask again" 选项
- 检测到命令注入时不显示 "don't ask again" 选项

---

## 8. 工具结果处理

### 8.1 结果类型与消息格式

工具执行后，结果被包装为 Anthropic API 的 `tool_result` 格式：

```text
                       ┌──────────┐
                       │ 工具执行  │
                       └────┬─────┘
                            ▼
                     ┌──────────────┐
                     │   执行结果    │
                     └──┬──┬──┬──┬──┬──┐
                        │  │  │  │  │  │
         ┌──────────────┘  │  │  │  │  └─────────────────┐
         │        ┌────────┘  │  │  └──────────┐         │
         ▼        ▼           ▼  ▼             ▼         ▼
┌──────────┐┌──────────┐┌──────────┐┌───────────┐┌──────────┐┌──────────┐
│ 成功      ││输入验证   ││自定义验证 ││权限被拒绝  ││用户取消   ││运行时异常 │
│          ││失败       ││失败      ││           ││          ││          │
│tool_result││tool_result││tool_result││tool_result││tool_result││tool_result│
│(无is_error)││is_error   ││is_error   ││is_error   ││is_error   ││is_error  │
│          ││InputValid-││工具特定   ││REJECT_    ││CANCEL_   ││formatError│
│          ││ationError ││错误信息   ││MESSAGE    ││MESSAGE   ││(error)   │
└─────┬────┘└─────┬────┘└─────┬────┘└─────┬─────┘└─────┬────┘└─────┬────┘
      │           │           │           │            │           │
      └───────────┴───────────┴─────┬─────┴────────────┴───────────┘
                                    ▼
                           ┌─────────────────┐
                           │ 追加到 messages  │
                           └────────┬────────┘
                                    ▼
                           ┌─────────────────┐
                           │ 递归调用 query   │
                           └─────────────────┘
```

### 8.2 消息结构

```typescript
// 成功的工具结果
{
  type: 'user',
  message: {
    role: 'user',
    content: [{
      type: 'tool_result',
      tool_use_id: 'toolu_xxx',
      content: '文件内容...',       // 或 ContentBlock[]（如图片）
      // 注意：成功时 is_error 不设置
    }]
  },
  toolUseResult: {
    data: { /* 工具特定的原始数据，用于 UI 渲染 */ },
    resultForAssistant: '...',       // 发给 API 的内容
  }
}

// 失败的工具结果
{
  type: 'user',
  message: {
    role: 'user',
    content: [{
      type: 'tool_result',
      tool_use_id: 'toolu_xxx',
      content: 'Error: ...',
      is_error: true,                // ← 标记为错误
    }]
  }
}
```

### 8.3 特殊消息常量

```typescript
// src/utils/messages.tsx
export const INTERRUPT_MESSAGE = '[Request interrupted by user]'
export const INTERRUPT_MESSAGE_FOR_TOOL_USE = '[Request interrupted by user for tool use]'
export const CANCEL_MESSAGE = "The user doesn't want to take this action right now..."
export const REJECT_MESSAGE = "The user doesn't want to proceed with this tool use..."
export const NO_RESPONSE_REQUESTED = 'No response requested.'
```

### 8.4 消息规范化（发送给 API 前）

**文件**: `src/utils/messages.tsx` → `normalizeMessagesForAPI()`

在发送给 API 之前，需要对消息做规范化处理：

```typescript
export function normalizeMessagesForAPI(messages: Message[]): (UserMessage | AssistantMessage)[] {
  // 1. 过滤掉 progress 消息（API 不需要）
  messages.filter(_ => _.type !== 'progress')

  // 2. 合并连续的 tool_result 消息
  //    多个 tool_result 需要合并到同一个 user message 中
  //    （API 要求 user/assistant 消息交替出现）
  .forEach(message => {
    if (isToolResult(message) && isToolResult(lastMessage)) {
      // 合并到上一条消息
      lastMessage.content = [...lastMessage.content, ...message.content]
    } else {
      result.push(message)
    }
  })
}
```

### 8.5 错误格式化

```typescript
function formatError(error: unknown): string {
  if (!(error instanceof Error)) return String(error)

  const parts = [error.message]
  if ('stderr' in error) parts.push(error.stderr)
  if ('stdout' in error) parts.push(error.stdout)

  const fullMessage = parts.filter(Boolean).join('\n')

  // 超长错误信息截断处理（保留前后各 5000 字符）
  if (fullMessage.length > 10000) {
    return `${fullMessage.slice(0, 5000)}\n\n... [${fullMessage.length - 10000} characters truncated] ...\n\n${fullMessage.slice(-5000)}`
  }
  return fullMessage
}
```

---

## 9. MCP 工具集成

**文件**: `src/services/mcpClient.ts`

MCP (Model Context Protocol) 是 Claude Code 支持外部工具扩展的机制。

### 9.1 MCP 架构

```text
┌─ MCP 配置来源 ──────────────────────────────────────────────┐
│                                                              │
│  ┌───────────────────────┐                                   │
│  │ 项目配置               │                                   │
│  │ .claude/settings.json  │──┐                               │
│  └───────────────────────┘  │                                │
│  ┌───────────────────────┐  │   ┌───────────────────────────┐│
│  │ 全局配置               │──┼──▶│ 合并配置                   ││
│  │ ~/.claude/settings.json│  │   │ 优先级: 项目 > mcprc > 全局││
│  └───────────────────────┘  │   └─────────────┬─────────────┘│
│  ┌───────────────────────┐  │                 │              │
│  │ mcprc 配置             │──┘                 │              │
│  │ .mcprc                │                    │              │
│  └───────────────────────┘                    │              │
└───────────────────────────────────────────────┼──────────────┘
                                                ▼
                               ┌────────────────────────────┐
                               │ getClients - 连接 MCP 服务器│
                               └──────┬──────────────┬──────┘
                                      │              │
                                      ▼              ▼
                         ┌─────────────────┐ ┌────────────────┐
                         │StdioClient      │ │SSEClient       │
                         │Transport        │ │Transport       │
                         │(命令行进程)      │ │(HTTP SSE)      │
                         └────────┬────────┘ └───────┬────────┘
                                  └──────┬───────────┘
                                         ▼
                                  ┌─────────────┐
                                  │ MCP Client   │
                                  └──────┬──────┘
                                         ▼
                                ┌──────────────────┐
                                │ tools/list 请求   │
                                └────────┬─────────┘
                                         ▼
                                ┌──────────────────┐
                                │   getMCPTools    │
                                └────────┬─────────┘
                                         ▼
                         ┌───────────────────────────────┐
                         │ 为每个 MCP 工具创建 Tool 对象   │
                         │                               │
                         │ ├── 名称: mcp__{server}__{tool}│
                         │ ├── call: 代理到 callMCPTool() │
                         │ └── schema: inputJSONSchema    │
                         └───────────────────────────────┘
```

### 9.2 MCP 工具创建

```typescript
export const getMCPTools = memoize(async (): Promise<Tool[]> => {
  const toolsList = await requestAll<ListToolsResult, ...>(
    { method: 'tools/list' },
    ListToolsResultSchema,
    'tools',
  )

  return toolsList.flatMap(({ client, result: { tools } }) =>
    tools.map((tool): Tool => ({
      ...MCPTool,  // 继承 MCPTool 的默认实现
      name: 'mcp__' + client.name + '__' + tool.name,  // 命名规则
      async description() { return tool.description ?? '' },
      async prompt() { return tool.description ?? '' },
      inputJSONSchema: tool.inputSchema,  // 直接使用 MCP 提供的 JSON Schema
      async *call(args) {
        const data = await callMCPTool({ client, tool: tool.name, args })
        yield { type: 'result', data, resultForAssistant: data }
      },
      userFacingName() { return `${client.name}:${tool.name} (MCP)` },
    })),
  )
})
```

### 9.3 MCP 工具调用

```typescript
async function callMCPTool({ client, tool, args }): Promise<ToolResultBlockParam['content']> {
  const result = await client.callTool({ name: tool, arguments: args }, CallToolResultSchema)

  // 错误处理
  if ('isError' in result && result.isError) {
    throw Error(`Error calling tool ${tool}: ${result.error}`)
  }

  // 处理不同响应格式
  if ('toolResult' in result) return String(result.toolResult)
  if ('content' in result && Array.isArray(result.content)) {
    return result.content.map(item => {
      if (item.type === 'image') {
        return { type: 'image', source: { type: 'base64', data: item.data, media_type: item.mimeType } }
      }
      return item
    })
  }
  throw Error(`Unexpected response format from tool ${tool}`)
}
```

---

## 10. UI 渲染

### 10.1 工具调用消息渲染

**文件**: `src/components/messages/AssistantToolUseMessage.tsx`

```typescript
export function AssistantToolUseMessage({ param, tools, inProgressToolUseIDs, ... }) {
  const tool = tools.find(_ => _.name === param.name)
  if (!tool) return null

  // ThinkTool 特殊处理：渲染为思考气泡
  if (tool === ThinkTool) {
    return <AssistantThinkingMessage param={{ thinking: thought }} />
  }

  // 通用渲染
  return (
    <Box>
      {shouldShowDot && (isQueued
        ? <Text>{BLACK_CIRCLE}</Text>           // 排队中：实心圆
        : <ToolUseLoader isError={...} />)}     // 执行中：闪烁动画
      <Text bold={!isQueued}>{userFacingToolName}</Text>
      <Text>({tool.renderToolUseMessage(param.input, { verbose })})</Text>
      <Text>…</Text>
      <Cost costUSD={costUSD} durationMs={durationMs} />
    </Box>
  )
}
```

### 10.2 工具结果消息渲染

**文件**: `src/components/messages/UserToolResultMessage/UserToolResultMessage.tsx`

根据结果状态分发到不同组件：

```typescript
export function UserToolResultMessage({ param, message, ... }) {
  // 取消
  if (param.content === CANCEL_MESSAGE)
    return <UserToolCanceledMessage />

  // 被拒绝
  if (param.content === REJECT_MESSAGE)
    return <UserToolRejectMessage ... />

  // 错误
  if (param.is_error)
    return <UserToolErrorMessage param={param} ... />

  // 成功
  return <UserToolSuccessMessage param={param} message={message} ... />
}
```

### 10.3 工具状态追踪

```typescript
// 未完成的工具调用（有 tool_use 但无 tool_result）
export function getUnresolvedToolUseIDs(messages): Set<string> { ... }

// 正在执行的工具调用（有 progress 消息或是第一个未完成的）
export function getInProgressToolUseIDs(messages): Set<string> { ... }

// 执行出错的工具调用（有 tool_result 且 is_error === true）
export function getErroredToolUseMessages(messages): AssistantMessage[] { ... }
```

---

## 11. 关键文件索引

| 文件路径 | 职责 |
|---------|------|
| `src/Tool.js` | Tool 接口/类型定义（编译产物） |
| `src/tools.ts` | 工具注册表、`getTools()`、`getAllTools()` |
| `src/query.ts` | **核心**: Agent Loop、工具路由、执行管道 |
| `src/permissions.ts` | 权限检查逻辑、权限持久化 |
| `src/hooks/useCanUseTool.ts` | React Hook：权限检查 + UI 交互 |
| `src/services/claude.ts` | API 调用、Tool Schema 转换 |
| `src/services/mcpClient.ts` | MCP 服务器连接、MCP 工具创建 |
| `src/utils/messages.tsx` | 消息构建、规范化、状态追踪 |
| `src/components/permissions/toolUseOptions.ts` | 权限确认 UI 选项 |
| `src/components/messages/AssistantToolUseMessage.tsx` | 工具调用渲染 |
| `src/components/messages/UserToolResultMessage/` | 工具结果渲染（成功/失败/取消/拒绝） |
| `src/components/ToolUseLoader.tsx` | 工具执行中的加载动画 |
| `src/tools/BashTool/BashTool.tsx` | Bash 工具实现（复杂权限示例） |
| `src/tools/FileReadTool/FileReadTool.tsx` | 文件读取工具（只读工具示例） |
| `src/tools/AgentTool/AgentTool.tsx` | 子 Agent 工具（progress 消息示例） |
| `src/tools/MCPTool/MCPTool.tsx` | MCP 工具基础模板 |

---

## 总结

Claude Code 的工具调用系统有以下核心设计特点：

1. **递归异步生成器驱动的 Agent Loop**: `query()` 函数递归调用自身，实现多轮工具调用，直到 API 不再请求工具
2. **声明式工具定义**: 每个工具通过 `satisfies Tool<In, Out>` 实现标准接口，包含 schema、权限、执行、渲染等全部信息
3. **五阶段执行管道**: Zod 验证 → 输入规范化 → 自定义验证 → 权限检查 → 工具执行
4. **智能并发策略**: 只读工具并发执行（最大 10），写操作串行执行
5. **多层权限控制**: 安全命令白名单 → 持久化配置 → 命令前缀匹配 → 用户交互确认
6. **MCP 扩展机制**: 通过标准协议动态加载外部工具，与内置工具统一处理
7. **统一的错误处理**: 所有失败路径都产生 `is_error: true` 的 `tool_result`，让 API 能感知并调整策略
