---
title: "Deep Dive into Claude Code Tool Call Mechanism"
pubDatetime: 2026-02-20T10:00:00Z
description: "In-depth analysis of Claude Code's tool registration, execution, and permission control system"
tags: ["claude-code", "tool-call", "source-code-analysis"]
lang: en
translationKey: "claude-code-toolcall"
---

# Deep Dive into Claude Code Tool Call Mechanism

> Based on claude-code v0.2.8 source code analysis

## Table of Contents

1. [Architecture Overview](#1-architecture-overview)
2. [Tool Interface Definition](#2-tool-interface-definition)
3. [Tool Registration and Discovery](#3-tool-registration-and-discovery)
4. [Tool Definition to API Request Conversion](#4-tool-definition-to-api-request-conversion)
5. [Main Query Loop (Agent Loop)](#5-main-query-loop-agent-loop)
6. [Tool Routing and Execution](#6-tool-routing-and-execution)
7. [Permission Control System](#7-permission-control-system)
8. [Tool Result Handling](#8-tool-result-handling)
9. [MCP Tool Integration](#9-mcp-tool-integration)
10. [UI Rendering](#10-ui-rendering)
11. [Key File Index](#11-key-file-index)

---

## 1. Architecture Overview

Claude Code's tool call system is driven by a **recursive async generator** Agent Loop pattern. The overall flow is as follows:

```text
┌──────────────┐
│ User Input   │
└────┬─────────┘
     │
     ▼
┌──────────────┐
│ query function│
└────┬─────────┘
     │
     ▼
┌─────────────────────────────────┐
│ Call querySonnet to send API    │◄─────────────────────┐
│ request                         │                       │
└────────────┬────────────────────┘                       │
             │                                            │
             ▼                                            │
   ┌─────────────────────────┐                            │
   │ Does API response       │                            │
   │ contain tool_use blocks?│                            │
   └───┬─────────────┬───────┘                            │
       │             │                                    │
    No │          Yes│                                    │
       ▼             ▼                                    │
┌────────────┐ ┌──────────────────────┐                   │
│Return text  │ │Are all tools         │                   │
│response to  │ │read-only?            │                   │
│user         │ └───┬──────────┬───────┘                   │
└────────────┘     │          │                           │
                Yes│       No │                           │
                   ▼          ▼                           │
     ┌──────────────────┐ ┌──────────────────┐            │
     │runToolsConcurrently│ │runToolsSerially  │            │
     │Execute tools in   │ │Execute tools     │            │
     │parallel           │ │serially          │            │
     └────────┬─────────┘ └────────┬─────────┘            │
              │                    │                      │
              └────────┬───────────┘                      │
                       ▼                                  │
             ┌───────────────────┐                        │
             │Collect all        │                        │
             │tool_results       │                        │
             └────────┬──────────┘                        │
                      ▼                                   │
          ┌──────────────────────────┐                    │
          │ Recursively call query   │                    │
          │ with tool_results to     │────────────────────┘
          │ continue conversation    │
          └──────────────────────────┘
```

Core concepts:
- User messages and tool results are uniformly passed to the API as a `messages` array
- Each time the API returns a `tool_use` type content block, the code executes the corresponding tool and wraps the result as a `tool_result` to send back to the API
- This process **recurses** until the API returns a response that no longer contains `tool_use`

---

## 2. Tool Interface Definition

The `Tool` interface is defined in `src/Tool.ts` (compiled artifact) and serves as the contract that all tools must implement. By analyzing multiple tool implementations (BashTool, FileReadTool, AgentTool, etc.), the complete interface can be inferred:

```typescript
type Tool<In extends ZodSchema = ZodSchema, Out = any> = {
  // ===== Basic Properties =====
  name: string                              // Tool name, used for API communication
  inputSchema: ZodSchema<In>                // Zod schema defining input parameters

  // ===== Description & Prompts =====
  description(input: In): Promise<string>   // Dynamically generate tool description (shown to user)
  prompt(options?: { dangerouslySkipPermissions?: boolean }): Promise<string>
                                            // Tool prompt (sent to API as tool description)

  // ===== State Queries =====
  isReadOnly(): boolean                     // Whether this is a read-only operation (affects concurrency strategy)
  isEnabled(): Promise<boolean>             // Whether the tool is enabled
  needsPermissions(input: In): boolean      // Whether permission check is required

  // ===== Input Validation =====
  validateInput?(input: In, context: ToolUseContext): Promise<ValidationResult>
                                            // Custom input validation logic

  // ===== Core Execution =====
  call(
    input: In,
    context: ToolUseContext,
    canUseTool?: CanUseToolFn
  ): AsyncGenerator<
    | { type: 'result'; data: Out; resultForAssistant: string | ContentBlock[] }
    | { type: 'progress'; content: AssistantMessage; normalizedMessages: NormalizedMessage[]; tools: Tool[] }
  >

  // ===== Rendering Methods =====
  userFacingName(input?: In): string        // Tool name displayed to user
  renderToolUseMessage(input: In, options: { verbose: boolean }): string | ReactNode
                                            // Render tool call information
  renderToolResultMessage(output: Out, options: { verbose: boolean }): ReactNode
                                            // Render tool result
  renderToolUseRejectedMessage(input?: In): ReactNode
                                            // Render tool rejection message
  renderResultForAssistant(data: Out): string | ContentBlock[]
                                            // Serialize tool result for API consumption

  // ===== Optional Properties =====
  inputJSONSchema?: object                  // Provide JSON Schema directly (used by MCP tools)
}
```

### Key Types

```typescript
// Tool execution context
type ToolUseContext = {
  abortController: AbortController          // For canceling execution
  readFileTimestamps: Record<string, number> // File read timestamps (prevent stale writes)
  options: {
    tools: Tool[]                           // All available tools
    commands: Command[]                     // All available commands
    maxThinkingTokens: number               // Maximum thinking tokens
    dangerouslySkipPermissions?: boolean    // Whether to skip permission checks
    slowAndCapableModel: string             // Model being used
    verbose?: boolean
    forkNumber?: number
    messageLogName?: string
  }
}

// Input validation result
type ValidationResult =
  | { result: true }
  | { result: false; message: string; meta?: Record<string, any> }
```

### Tool Implementation Pattern (BashTool Example)

Each tool uses `satisfies Tool<InputSchema, OutputType>` to ensure type safety:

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
  // ... other methods
} satisfies Tool<typeof inputSchema, Out>
```

---

## 3. Tool Registration and Discovery

**File**: `src/tools.ts`

The tool system uses a **static registration + dynamic loading** hybrid approach:

```text
┌───────────┐     ┌──────────────────────────────────────────────────┐
│ getAllTools │────▶│ Hardcoded built-in tool list                     │
└───────────┘     │  ├── AgentTool                                   │
                  │  ├── BashTool                                    │
                  │  ├── GlobTool / GrepTool / LSTool                │
                  │  ├── FileReadTool / FileEditTool / FileWriteTool  │
                  │  ├── NotebookReadTool / NotebookEditTool         │
                  │  ├── StickerRequestTool / ThinkTool              │
                  │  └── USER_TYPE === 'ant'?                        │
                  │       └── Yes ──▶ MemoryReadTool / MemoryWriteTool│
                  └──────────────────────────────────────────────────┘
                        ▲
┌──────────┐            │
│ getTools  │────────────┘
└────┬─────┘
     ├──────────▶ getMCPTools (dynamically load MCP tools)
     │
     ├──────────▶ enableArchitect?
     │                └── Yes ──▶ Add ArchitectTool
     │
     └──────────▶ Filter: tool.isEnabled
                       │
                       ▼
                ┌──────────────────┐
                │ Return final     │
                │ tool list        │
                └──────────────────┘
```

Core code:

```typescript
// Static registration: all built-in tools
export const getAllTools = (): Tool[] => {
  return [
    AgentTool, BashTool, GlobTool, GrepTool, LSTool,
    FileReadTool, FileEditTool, FileWriteTool,
    NotebookReadTool, NotebookEditTool,
    StickerRequestTool, ThinkTool,
    ...(process.env.USER_TYPE === 'ant' ? [MemoryReadTool, MemoryWriteTool] : []),
  ]
}

// Get all enabled tools (including MCP) - cached with memoize
export const getTools = memoize(async (enableArchitect?: boolean): Promise<Tool[]> => {
  const tools = [...getAllTools(), ...(await getMCPTools())]  // Merge MCP tools
  if (enableArchitect) tools.push(ArchitectTool)
  const isEnabled = await Promise.all(tools.map(tool => tool.isEnabled()))
  return tools.filter((_, i) => isEnabled[i])  // Filter disabled tools
})

// Get read-only tools only (used for sub-Agent scenarios)
export const getReadOnlyTools = memoize(async (): Promise<Tool[]> => {
  const tools = getAllTools().filter(tool => tool.isReadOnly())
  const isEnabled = await Promise.all(tools.map(tool => tool.isEnabled()))
  return tools.filter((_, index) => isEnabled[index])
})
```

Key features:
- **Memoize caching**: `getTools` and `getReadOnlyTools` use lodash's `memoize` to ensure single computation
- **Dynamic enable/disable**: Each tool controls availability through `isEnabled()`
- **Conditional loading**: `ArchitectTool` requires additional configuration to enable; `MemoryReadTool/MemoryWriteTool` are only available to internal users

---

## 4. Tool Definition to API Request Conversion

**File**: `src/services/claude.ts` → `querySonnetWithPromptCaching` function

This is the critical step where tool definitions are converted to the Anthropic API format:

```text
┌─ Tool Object ──────────────────┐         ┌─ API Tool Schema ────────────────────────┐
│                                  │         │                                          │
│  name: 'Bash'           ─────────┼────────▶│  name: 'Bash'                            │
│                                  │         │                                          │
│  prompt(): Promise<string> ──────┼────────▶│  description: '...'                      │
│           (await tool.prompt())  │         │                                          │
│                                  │         │                                          │
│  inputSchema: ZodSchema  ────────┼──┐      │                                          │
│          (zodToJsonSchema())     │  ├─────▶│  input_schema: { type: 'object', ... }   │
│  inputJSONSchema?: object ───────┼──┘      │                                          │
│          (used directly, MCP     │         │                                          │
│           takes priority)        │         │                                          │
└──────────────────────────────────┘         └──────────────────────────────────────────┘
```

Core conversion code (`src/services/claude.ts:482-493`):

```typescript
const toolSchemas = await Promise.all(
  tools.map(async _ => ({
    name: _.name,
    description: await _.prompt({
      dangerouslySkipPermissions: options.dangerouslySkipPermissions,
    }),
    input_schema: ('inputJSONSchema' in _ && _.inputJSONSchema
      ? _.inputJSONSchema                     // MCP tools: use JSON Schema directly
      : zodToJsonSchema(_.inputSchema)        // Built-in tools: convert from Zod
    ) as Anthropic.Tool.InputSchema,
  })),
)
```

The converted toolSchemas are then passed to the API:

```typescript
const stream = anthropic.beta.messages.stream({
  model: options.model,
  max_tokens: Math.max(maxThinkingTokens + 1, getMaxTokensForModel(options.model)),
  messages: addCacheBreakpoints(messages),
  temperature: 1,          // Use temperature 1 for more variation
  system,                  // System prompt
  tools: toolSchemas,      // ← Tool definition list
  metadata: getMetadata(),
  // ...
}, { signal })
```

**Two Schema sources**:
1. **Built-in tools**: Define schemas using `zod`, converted to JSON Schema at runtime via `zodToJsonSchema()`
2. **MCP tools**: MCP servers provide JSON Schema directly, stored in the `inputJSONSchema` property, no conversion needed

---

## 5. Main Query Loop (Agent Loop)

**File**: `src/query.ts` → `query()` function

This is the heart of the entire tool call system — a **recursive async generator**:

```text
  ┌─────────────────┐
  │  query is called │
  └───────┬─────────┘
          ▼
  ┌─────────────────┐
  │ Format system   │
  │ prompt          │
  └───────┬─────────┘
          ▼
  ┌──────────────────────────┐◄──────────────────────────────────┐
  │ Call querySonnet()        │                                   │
  │ Send messages to API      │                                   │
  └───────────┬──────────────┘                                   │
              ▼                                                  │
     ┌──────────────────┐                                        │
     │ User interrupted? │                                        │
     └──┬───────────┬───┘                                        │
     Yes│        No │                                             │
        ▼           ▼                                             │
 ┌──────────────┐ ┌───────────────────────┐                      │
 │yield interrupt│ │yield assistant message│                      │
 │INTERRUPT_MSG │ │(text + tool_use)      │                      │
 └──────────────┘ └───────────┬───────────┘                      │
                              ▼                                  │
                  ┌─────────────────────────┐                    │
                  │ Filter tool_use blocks   │                    │
                  │ Any tool calls?          │                    │
                  └───┬─────────────┬───────┘                    │
                   No │          Yes│                             │
                      ▼             ▼                             │
             ┌─────────────┐ ┌─────────────────────┐             │
             │Return, end  │ │All tools isReadOnly()│             │
             │loop         │ └──┬──────────┬────────┘             │
             └─────────────┘ Yes│       No │                      │
                                ▼          ▼                      │
                 ┌────────────────────┐ ┌────────────────┐        │
                 │runToolsConcurrently│ │runToolsSerially │        │
                 │Concurrent, max 10 │ │Serial execution │        │
                 └─────────┬──────────┘ └───────┬────────┘        │
                           └──────┬─────────────┘                 │
                                  ▼                               │
                       ┌───────────────────┐                      │
                       │Collect all        │                      │
                       │tool_results       │                      │
                       └────────┬──────────┘                      │
                                ▼                                 │
                       ┌──────────────────┐                       │
                       │ Interrupted?      │                       │
                       └──┬───────────┬───┘                       │
                       Yes│        No │                            │
                          ▼           ▼                            │
                ┌──────────────┐ ┌─────────────────────┐          │
                │yield interrupt│ │Sort toolResults      │          │
                │message       │ │by original tool_use  │          │
                └──────────────┘ │order                 │          │
                                 └──────────┬──────────┘          │
                                            ▼                     │
                              ┌───────────────────────────────┐   │
                              │ Recursively call query()       │   │
                              │ messages = [...original msgs,  │───┘
                              │   assistant msg, ...tool results]│
                              └───────────────────────────────┘
```

Key code (`src/query.ts:124-242`):

```typescript
export async function* query(
  messages: Message[],
  systemPrompt: string[],
  context: { [k: string]: string },
  canUseTool: CanUseToolFn,
  toolUseContext: ToolUseContext,
  getBinaryFeedbackResponse?: (...) => Promise<BinaryFeedbackResult>,
): AsyncGenerator<Message, void> {

  // 1. Call API
  const result = await queryWithBinaryFeedback(toolUseContext, getAssistantResponse, ...)

  if (result.message === null) {
    yield createAssistantMessage(INTERRUPT_MESSAGE)
    return
  }

  const assistantMessage = result.message
  yield assistantMessage  // ← Push assistant message to UI

  // 2. Detect tool_use blocks
  const toolUseMessages = assistantMessage.message.content.filter(_ => _.type === 'tool_use')
  if (!toolUseMessages.length) return  // No tool calls, end

  // 3. Execution strategy selection
  const toolResults: UserMessage[] = []
  if (toolUseMessages.every(msg =>
    toolUseContext.options.tools.find(t => t.name === msg.name)?.isReadOnly()
  )) {
    // Read-only tools → concurrent execution
    for await (const message of runToolsConcurrently(toolUseMessages, ...)) {
      yield message
      if (message.type === 'user') toolResults.push(message)
    }
  } else {
    // Contains write operations → serial execution
    for await (const message of runToolsSerially(toolUseMessages, ...)) {
      yield message
      if (message.type === 'user') toolResults.push(message)
    }
  }

  // 4. Recurse: append tool results to message list, continue conversation
  yield* await query(
    [...messages, assistantMessage, ...orderedToolResults],
    systemPrompt, context, canUseTool, toolUseContext, ...
  )
}
```

### Concurrency Control

```typescript
const MAX_TOOL_USE_CONCURRENCY = 10  // Maximum concurrency

async function* runToolsConcurrently(toolUseMessages, ...): AsyncGenerator<Message, void> {
  yield* all(  // all() from utils/generators.js, implements controlled concurrency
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

## 6. Tool Routing and Execution

### 6.1 Tool Routing

**File**: `src/query.ts` → `runToolUse()` function

When the API returns a `tool_use` block, the system routes to the specific tool via **name matching**:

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

  // 1. Find tool — match by name
  const tool = toolUseContext.options.tools.find(t => t.name === toolName)

  // 2. Tool not found → return error
  if (!tool) {
    yield createUserMessage([{
      type: 'tool_result',
      content: `Error: No such tool available: ${toolName}`,
      is_error: true,
      tool_use_id: toolUse.id,
    }])
    return
  }

  // 3. Check if already interrupted
  if (toolUseContext.abortController.signal.aborted) {
    yield createUserMessage([createToolResultStopMessage(toolUse.id)])
    return
  }

  // 4. Execute permission check and tool call
  for await (const message of checkPermissionsAndCallTool(tool, toolUse.id, ...)) {
    yield message
  }
}
```

### 6.2 Permission Check and Tool Execution

**File**: `src/query.ts` → `checkPermissionsAndCallTool()` function

This is a complete pipeline-style processing flow:

```text
┌──────────────────────┐
│ Receive tool_use block│
└──────────┬───────────┘
           ▼
┌──────────────────────────────────────┐
│ 1. Zod Schema Validation             │
│    tool.inputSchema.safeParse(input)  │
└───┬──────────────────────────┬───────┘
    │ Validation failed         │ Validation passed
    ▼                          ▼
┌──────────────────────┐  ┌──────────────────────────┐
│ Return InputValidation│  │ 2. Input Normalization    │
│ Error (is_error:true) │  │    normalizeToolInput()   │
└──────────────────────┘  └────────────┬─────────────┘
                                       ▼
                          ┌──────────────────────────┐
                          │ 3. Custom Input Validation │
                          │    tool.validateInput?()   │
                          └──┬───────────────────┬───┘
                  Failed     │   Passed/No       │
                  validation │   validation      │
                             ▼                    ▼
               ┌──────────────────────┐  ┌──────────────────┐
               │ Return validation    │  │ 4. Permission     │
               │ error message        │  │    Check          │
               │ (is_error: true)     │  │    canUseTool()   │
               └──────────────────────┘  └──┬──────────┬────┘
                                    Rejected │  Passed  │
                                            ▼          ▼
                              ┌────────────────┐ ┌──────────────────┐
                              │Return permission│ │ 5. Execute Tool  │
                              │rejection message│ │    tool.call()   │
                              │(is_error: true) │ └──┬──────────┬────┘
                              └────────────────┘    │          │
                                          Normal    │ Exception│
                                          result    │          │
                                                    ▼          ▼
                                        ┌─────────────┐ ┌────────────────────┐
                                        │Iterate      │ │ Catch exception    │
                                        │generator    │ │ formatError()      │
                                        │results      │ └────────┬───────────┘
                                        └──┬──────┬───┘          ▼
                               'result'    │      │        ┌─────────────────┐
                                           │      │        │Return error     │
                                           ▼      ▼        │tool_result      │
                              ┌──────────────┐ ┌────────┐  │(is_error: true) │
                              │Build         │ │Build   │  └─────────────────┘
                              │tool_result   │ │progress│
                              │message,      │ │message │
                              │return to API │ │        │
                              └──────────────┘ └────────┘
```

Key code (`src/query.ts:365-495`):

```typescript
async function* checkPermissionsAndCallTool(tool, toolUseID, siblingToolUseIDs, input, context, canUseTool, assistantMessage, shouldSkipPermissionCheck) {

  // ===== Phase 1: Zod Schema Input Type Validation =====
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

  // ===== Phase 2: Input Normalization =====
  const normalizedInput = normalizeToolInput(tool, input)
  // BashTool special handling: remove `cd ${cwd} && ` prefix

  // ===== Phase 3: Tool-level Custom Validation =====
  const isValidCall = await tool.validateInput?.(normalizedInput, context)
  if (isValidCall?.result === false) {
    yield createUserMessage([{
      type: 'tool_result',
      content: isValidCall.message,   // e.g., "Command 'rm' is not allowed for security reasons"
      is_error: true,
      tool_use_id: toolUseID,
    }])
    return
  }

  // ===== Phase 4: Permission Check =====
  const permissionResult = shouldSkipPermissionCheck
    ? { result: true }
    : await canUseTool(tool, normalizedInput, context, assistantMessage)
  if (permissionResult.result === false) {
    yield createUserMessage([{
      type: 'tool_result',
      content: permissionResult.message,  // e.g., REJECT_MESSAGE
      is_error: true,
      tool_use_id: toolUseID,
    }])
    return
  }

  // ===== Phase 5: Execute Tool =====
  try {
    const generator = tool.call(normalizedInput, context, canUseTool)
    for await (const result of generator) {
      switch (result.type) {
        case 'result':
          // Successful result
          yield createUserMessage([{
            type: 'tool_result',
            content: result.resultForAssistant,  // Content returned to API
            tool_use_id: toolUseID,
          }], {
            data: result.data,                   // Raw data (for UI rendering)
            resultForAssistant: result.resultForAssistant,
          })
          return
        case 'progress':
          // Progress information (used by AgentTool)
          yield createProgressMessage(toolUseID, siblingToolUseIDs, result.content, ...)
      }
    }
  } catch (error) {
    // Error handling
    yield createUserMessage([{
      type: 'tool_result',
      content: formatError(error),  // Truncate overly long error messages (>10000 chars)
      is_error: true,
      tool_use_id: toolUseID,
    }])
  }
}
```

### 6.3 Input Normalization

```typescript
export function normalizeToolInput(tool: Tool, input: Record<string, any>): Record<string, any> {
  switch (tool) {
    case BashTool: {
      const { command, timeout } = BashTool.inputSchema.parse(input)
      return {
        command: command.replace(`cd ${getCwd()} && `, ''),  // Remove redundant cd command
        ...(timeout ? { timeout } : {}),
      }
    }
    default:
      return input
  }
}
```

---

## 7. Permission Control System

Claude Code implements a **multi-layered permission system** to ensure dangerous operations require user confirmation.

### 7.1 Permission Check Flow

```text
┌──────────────────────┐
│ canUseTool() called   │
└──────────┬───────────┘
           ▼
    ┌──────────────┐
    │ Interrupted?  │
    └──┬────────┬──┘
    Yes│     No │
       ▼        ▼
┌────────────┐ ┌───────────────────────────┐
│Return      │ │ hasPermissionsToUseTool()  │
│REJECT      │ └─────────────┬─────────────┘
│  _MESSAGE  │               ▼
└────────────┘ ┌─────────────────────────────┐
               │ dangerouslySkipPermissions?  │
               └──┬───────────────────────┬──┘
               Yes│                    No │
                  ▼                       ▼
            ┌──────────┐   ┌───────────────────────────────┐
            │ Allow    │   │ tool.needsPermissions(input)? │
            │ directly │   └──┬────────────────────────┬───┘
            └──────────┘  Not │                    Needs│
                       needed │                        │
                              ▼                        ▼
                        ┌──────────┐     ┌───────────────────────┐
                        │ Allow    │     │ Check saved            │
                        │ directly │     │ permissions            │
                        └──────────┘     └───────────┬───────────┘
                                                     ▼
                                         ┌───────────────────────┐
                                         │ tool === BashTool?     │
                                         └──┬─────────────────┬──┘
                                         Yes│              No │
                                            ▼                 ▼
                             ┌─────────────────────┐ ┌──────────────────────────┐
                             │bashToolHasPermission │ │tool === FileEditTool/     │
                             │Check command prefix  │ │FileWriteTool/             │
                             │matching              │ │NotebookEditTool?          │
                             └──┬──────────┬───────┘ └──┬─────────────────────┬──┘
                         Has   │  No       │         Yes│                  No │
                         perm  │  perm     │            ▼                    ▼
                                │          │  ┌──────────────────┐ ┌──────────────────┐
                                │          │  │Session-level     │ │Check allowedTools │
                                │          │  │permission only   │ │configuration      │
                                │          │  │Not persisted     │ └──┬──────────┬────┘
                                │          │  └────────┬─────────┘Has│    No    │
                                │          │           │       perm  │    perm  │
                                ▼          └─────┬─────┼────────────┘         │
                          ┌──────────┐           │     │                      │
                          │  Allow   │           │     └────────┬─────────────┘
                          └──────────┘           │              ▼
                                ▲          ┌────────────────────────┐
                                │          │   Show permission      │
                                │          │   request UI           │
                                │          └───────────┬────────────┘
                                │                      ▼
                                │            ┌──────────────────┐
                                │            │  User's choice    │
                                │            └──┬──────┬─────┬──┘
                                │           Yes │      │     │ No
                                │               │      │     │
                                │               ▼      │     ▼
                                │    ┌────────────┐    │  ┌────────────────────┐
                                ├────│Allow and   │    │  │Reject and abort    │
                                │    │record      │    │  │all tools           │
                                │    └────────────┘    │  └────────────────────┘
                                │    Yes, don't ask    │
                                │       again          │
                                │                      ▼
                                │       ┌──────────────────────────┐
                                └───────│Allow and save to config  │
                                        │savePermission()          │
                                        └──────────────────────────┘
```

### 7.2 Permission Check Hierarchy

**File**: `src/permissions.ts`

```typescript
export const hasPermissionsToUseTool = async (tool, input, context, _assistantMessage) => {
  // Level 1: Global skip
  if (context.options.dangerouslySkipPermissions) return { result: true }

  // Level 2: Tool declares it doesn't need permissions
  if (!tool.needsPermissions(input)) return { result: true }

  // Level 3: Check by tool type
  const allowedTools = getCurrentProjectConfig().allowedTools ?? []

  switch (tool) {
    case BashTool:
      // Check safe command list + command prefix matching
      return await bashToolHasPermission(tool, command, context, allowedTools)
    case FileEditTool:
    case FileWriteTool:
    case NotebookEditTool:
      // File editing: session-level permission only (in memory)
      return { result: false, message: '...' }
    default:
      // Other tools: check persisted configuration
      if (allowedTools.includes(getPermissionKey(tool, input, null)))
        return { result: true }
      return { result: false, message: '...' }
  }
}
```

### 7.3 BashTool's Special Permission Handling

BashTool has the most complex permission logic:

```typescript
// Safe command whitelist (unconditionally allowed)
const SAFE_COMMANDS = new Set([
  'git status', 'git diff', 'git log', 'git branch',
  'pwd', 'tree', 'date', 'which',
])

// Permission check priority
// 1. Safe command whitelist
// 2. Exact command match: BashTool(git push)
// 3. Command prefix match: BashTool(npm:*)
// 4. Compound commands: check each sub-command individually
// 5. Command injection detection: only allow exact matches
```

### 7.4 Permission Persistence

```typescript
export async function savePermission(tool, input, prefix) {
  // File editing tools: stored in memory only
  if (tool === FileEditTool || tool === FileWriteTool || tool === NotebookEditTool) {
    grantWritePermissionForOriginalDir()  // Mark in memory only
    return
  }
  // Other tools: write to project config file
  const key = getPermissionKey(tool, input, prefix)  // e.g., "BashTool(npm:*)"
  projectConfig.allowedTools.push(key)
  saveCurrentProjectConfig(projectConfig)
}
```

### 7.5 Permission UI Options

**File**: `src/components/permissions/toolUseOptions.ts`

Permission confirmation options shown to users:

```
┌─────────────────────────────────────────────────────────────┐
│  ● Bash (npm test)…                                        │
│                                                             │
│  > Yes                                                      │
│    Yes, and don't ask again for npm commands in /project     │
│    No, and tell Claude what to do differently (esc)          │
└─────────────────────────────────────────────────────────────┘
```

Safety restrictions:
- The "don't ask again" option is not shown for unsafe compound commands
- The "don't ask again" option is not shown when command injection is detected

---

## 8. Tool Result Handling

### 8.1 Result Types and Message Format

After tool execution, results are wrapped in the Anthropic API's `tool_result` format:

```text
                       ┌──────────┐
                       │ Tool     │
                       │ Execution│
                       └────┬─────┘
                            ▼
                     ┌──────────────┐
                     │ Exec Result  │
                     └──┬──┬──┬──┬──┬──┐
                        │  │  │  │  │  │
         ┌──────────────┘  │  │  │  │  └─────────────────┐
         │        ┌────────┘  │  │  └──────────┐         │
         ▼        ▼           ▼  ▼             ▼         ▼
┌──────────┐┌──────────┐┌──────────┐┌───────────┐┌──────────┐┌──────────┐
│ Success   ││Input     ││Custom   ││Permission ││User      ││Runtime   │
│          ││validation││validation││rejected   ││canceled  ││exception │
│          ││failed    ││failed   ││           ││          ││          │
│tool_result││tool_result││tool_result││tool_result││tool_result││tool_result│
│(no       ││is_error   ││is_error   ││is_error   ││is_error   ││is_error  │
│is_error) ││InputValid-││Tool-     ││REJECT_    ││CANCEL_   ││formatError│
│          ││ationError ││specific  ││MESSAGE    ││MESSAGE   ││(error)   │
│          ││           ││error msg ││           ││          ││          │
└─────┬────┘└─────┬────┘└─────┬────┘└─────┬─────┘└─────┬────┘└─────┬────┘
      │           │           │           │            │           │
      └───────────┴───────────┴─────┬─────┴────────────┴───────────┘
                                    ▼
                           ┌─────────────────┐
                           │ Append to        │
                           │ messages         │
                           └────────┬────────┘
                                    ▼
                           ┌─────────────────┐
                           │ Recursively call │
                           │ query            │
                           └─────────────────┘
```

### 8.2 Message Structure

```typescript
// Successful tool result
{
  type: 'user',
  message: {
    role: 'user',
    content: [{
      type: 'tool_result',
      tool_use_id: 'toolu_xxx',
      content: 'File contents...',       // Or ContentBlock[] (e.g., images)
      // Note: is_error is not set on success
    }]
  },
  toolUseResult: {
    data: { /* Tool-specific raw data for UI rendering */ },
    resultForAssistant: '...',       // Content sent to API
  }
}

// Failed tool result
{
  type: 'user',
  message: {
    role: 'user',
    content: [{
      type: 'tool_result',
      tool_use_id: 'toolu_xxx',
      content: 'Error: ...',
      is_error: true,                // ← Marked as error
    }]
  }
}
```

### 8.3 Special Message Constants

```typescript
// src/utils/messages.tsx
export const INTERRUPT_MESSAGE = '[Request interrupted by user]'
export const INTERRUPT_MESSAGE_FOR_TOOL_USE = '[Request interrupted by user for tool use]'
export const CANCEL_MESSAGE = "The user doesn't want to take this action right now..."
export const REJECT_MESSAGE = "The user doesn't want to proceed with this tool use..."
export const NO_RESPONSE_REQUESTED = 'No response requested.'
```

### 8.4 Message Normalization (Before Sending to API)

**File**: `src/utils/messages.tsx` → `normalizeMessagesForAPI()`

Messages need to be normalized before being sent to the API:

```typescript
export function normalizeMessagesForAPI(messages: Message[]): (UserMessage | AssistantMessage)[] {
  // 1. Filter out progress messages (API doesn't need them)
  messages.filter(_ => _.type !== 'progress')

  // 2. Merge consecutive tool_result messages
  //    Multiple tool_results need to be merged into a single user message
  //    (API requires user/assistant messages to alternate)
  .forEach(message => {
    if (isToolResult(message) && isToolResult(lastMessage)) {
      // Merge into previous message
      lastMessage.content = [...lastMessage.content, ...message.content]
    } else {
      result.push(message)
    }
  })
}
```

### 8.5 Error Formatting

```typescript
function formatError(error: unknown): string {
  if (!(error instanceof Error)) return String(error)

  const parts = [error.message]
  if ('stderr' in error) parts.push(error.stderr)
  if ('stdout' in error) parts.push(error.stdout)

  const fullMessage = parts.filter(Boolean).join('\n')

  // Truncate overly long error messages (keep first and last 5000 chars)
  if (fullMessage.length > 10000) {
    return `${fullMessage.slice(0, 5000)}\n\n... [${fullMessage.length - 10000} characters truncated] ...\n\n${fullMessage.slice(-5000)}`
  }
  return fullMessage
}
```

---

## 9. MCP Tool Integration

**File**: `src/services/mcpClient.ts`

MCP (Model Context Protocol) is the mechanism Claude Code uses to support external tool extensions.

### 9.1 MCP Architecture

```text
┌─ MCP Configuration Sources ────────────────────────────────┐
│                                                              │
│  ┌───────────────────────┐                                   │
│  │ Project config         │                                   │
│  │ .claude/settings.json  │──┐                               │
│  └───────────────────────┘  │                                │
│  ┌───────────────────────┐  │   ┌───────────────────────────┐│
│  │ Global config          │──┼──▶│ Merged config              ││
│  │ ~/.claude/settings.json│  │   │ Priority: project > mcprc ││
│  └───────────────────────┘  │   │ > global                   ││
│  ┌───────────────────────┐  │   └─────────────┬─────────────┘│
│  │ mcprc config           │──┘                 │              │
│  │ .mcprc                │                    │              │
│  └───────────────────────┘                    │              │
└───────────────────────────────────────────────┼──────────────┘
                                                ▼
                               ┌────────────────────────────┐
                               │ getClients - Connect to    │
                               │ MCP servers                │
                               └──────┬──────────────┬──────┘
                                      │              │
                                      ▼              ▼
                         ┌─────────────────┐ ┌────────────────┐
                         │StdioClient      │ │SSEClient       │
                         │Transport        │ │Transport       │
                         │(CLI process)    │ │(HTTP SSE)      │
                         └────────┬────────┘ └───────┬────────┘
                                  └──────┬───────────┘
                                         ▼
                                  ┌─────────────┐
                                  │ MCP Client   │
                                  └──────┬──────┘
                                         ▼
                                ┌──────────────────┐
                                │ tools/list       │
                                │ request          │
                                └────────┬─────────┘
                                         ▼
                                ┌──────────────────┐
                                │   getMCPTools    │
                                └────────┬─────────┘
                                         ▼
                         ┌───────────────────────────────┐
                         │ Create Tool object for each    │
                         │ MCP tool                       │
                         │                               │
                         │ ├── Name: mcp__{server}__{tool}│
                         │ ├── call: proxy to callMCPTool()│
                         │ └── schema: inputJSONSchema    │
                         └───────────────────────────────┘
```

### 9.2 MCP Tool Creation

```typescript
export const getMCPTools = memoize(async (): Promise<Tool[]> => {
  const toolsList = await requestAll<ListToolsResult, ...>(
    { method: 'tools/list' },
    ListToolsResultSchema,
    'tools',
  )

  return toolsList.flatMap(({ client, result: { tools } }) =>
    tools.map((tool): Tool => ({
      ...MCPTool,  // Inherit MCPTool's default implementation
      name: 'mcp__' + client.name + '__' + tool.name,  // Naming convention
      async description() { return tool.description ?? '' },
      async prompt() { return tool.description ?? '' },
      inputJSONSchema: tool.inputSchema,  // Use JSON Schema provided by MCP directly
      async *call(args) {
        const data = await callMCPTool({ client, tool: tool.name, args })
        yield { type: 'result', data, resultForAssistant: data }
      },
      userFacingName() { return `${client.name}:${tool.name} (MCP)` },
    })),
  )
})
```

### 9.3 MCP Tool Invocation

```typescript
async function callMCPTool({ client, tool, args }): Promise<ToolResultBlockParam['content']> {
  const result = await client.callTool({ name: tool, arguments: args }, CallToolResultSchema)

  // Error handling
  if ('isError' in result && result.isError) {
    throw Error(`Error calling tool ${tool}: ${result.error}`)
  }

  // Handle different response formats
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

## 10. UI Rendering

### 10.1 Tool Call Message Rendering

**File**: `src/components/messages/AssistantToolUseMessage.tsx`

```typescript
export function AssistantToolUseMessage({ param, tools, inProgressToolUseIDs, ... }) {
  const tool = tools.find(_ => _.name === param.name)
  if (!tool) return null

  // ThinkTool special handling: render as thinking bubble
  if (tool === ThinkTool) {
    return <AssistantThinkingMessage param={{ thinking: thought }} />
  }

  // Generic rendering
  return (
    <Box>
      {shouldShowDot && (isQueued
        ? <Text>{BLACK_CIRCLE}</Text>           // Queued: solid circle
        : <ToolUseLoader isError={...} />)}     // Executing: blinking animation
      <Text bold={!isQueued}>{userFacingToolName}</Text>
      <Text>({tool.renderToolUseMessage(param.input, { verbose })})</Text>
      <Text>…</Text>
      <Cost costUSD={costUSD} durationMs={durationMs} />
    </Box>
  )
}
```

### 10.2 Tool Result Message Rendering

**File**: `src/components/messages/UserToolResultMessage/UserToolResultMessage.tsx`

Dispatches to different components based on result status:

```typescript
export function UserToolResultMessage({ param, message, ... }) {
  // Canceled
  if (param.content === CANCEL_MESSAGE)
    return <UserToolCanceledMessage />

  // Rejected
  if (param.content === REJECT_MESSAGE)
    return <UserToolRejectMessage ... />

  // Error
  if (param.is_error)
    return <UserToolErrorMessage param={param} ... />

  // Success
  return <UserToolSuccessMessage param={param} message={message} ... />
}
```

### 10.3 Tool State Tracking

```typescript
// Unresolved tool calls (has tool_use but no tool_result)
export function getUnresolvedToolUseIDs(messages): Set<string> { ... }

// In-progress tool calls (has progress messages or is the first unresolved one)
export function getInProgressToolUseIDs(messages): Set<string> { ... }

// Errored tool calls (has tool_result with is_error === true)
export function getErroredToolUseMessages(messages): AssistantMessage[] { ... }
```

---

## 11. Key File Index

| File Path | Responsibility |
|---------|------|
| `src/Tool.js` | Tool interface/type definitions (compiled artifact) |
| `src/tools.ts` | Tool registry, `getTools()`, `getAllTools()` |
| `src/query.ts` | **Core**: Agent Loop, tool routing, execution pipeline |
| `src/permissions.ts` | Permission check logic, permission persistence |
| `src/hooks/useCanUseTool.ts` | React Hook: permission check + UI interaction |
| `src/services/claude.ts` | API calls, Tool Schema conversion |
| `src/services/mcpClient.ts` | MCP server connections, MCP tool creation |
| `src/utils/messages.tsx` | Message building, normalization, state tracking |
| `src/components/permissions/toolUseOptions.ts` | Permission confirmation UI options |
| `src/components/messages/AssistantToolUseMessage.tsx` | Tool call rendering |
| `src/components/messages/UserToolResultMessage/` | Tool result rendering (success/failure/cancel/reject) |
| `src/components/ToolUseLoader.tsx` | Tool execution loading animation |
| `src/tools/BashTool/BashTool.tsx` | Bash tool implementation (complex permission example) |
| `src/tools/FileReadTool/FileReadTool.tsx` | File read tool (read-only tool example) |
| `src/tools/AgentTool/AgentTool.tsx` | Sub-Agent tool (progress message example) |
| `src/tools/MCPTool/MCPTool.tsx` | MCP tool base template |

---

## Summary

Claude Code's tool call system has the following core design characteristics:

1. **Recursive async generator-driven Agent Loop**: The `query()` function recursively calls itself to implement multi-round tool calls until the API no longer requests tools
2. **Declarative tool definitions**: Each tool implements the standard interface via `satisfies Tool<In, Out>`, containing all information about schema, permissions, execution, and rendering
3. **Five-phase execution pipeline**: Zod validation → Input normalization → Custom validation → Permission check → Tool execution
4. **Smart concurrency strategy**: Read-only tools execute concurrently (max 10), write operations execute serially
5. **Multi-layered permission control**: Safe command whitelist → Persisted configuration → Command prefix matching → User interactive confirmation
6. **MCP extension mechanism**: Dynamically loads external tools via standard protocol, unified handling with built-in tools
7. **Unified error handling**: All failure paths produce `tool_result` with `is_error: true`, enabling the API to perceive and adjust its strategy
