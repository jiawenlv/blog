---
title: "Deep Dive into Claude Code Event Loop and Task Processing"
pubDatetime: 2026-02-17T10:00:00Z
description: "In-depth analysis of Claude Code's event loop, stream processing, and task scheduling mechanisms"
tags: ["claude-code", "event-loop", "source-code-analysis"]
lang: en
translationKey: "claude-code-event-loop"
---

# Deep Dive into Claude Code Event Loop and Task Processing

> Based on claude-code v0.2.8 source code analysis

## I. Overview: Recursive Async Generator-Driven Agent Loop

The core architecture of Claude Code is a **recursive async generator**. Unlike traditional `while` loops, it uses `yield*` to recursively call itself for continuous iteration. The overall approach is very clear:

> User input → Construct messages → Call API → Check for tool_use → Execute tools → Append tool results to messages → **Recursively call itself** → Until the API response contains no tool_use

**The core decision logic is just one thing**: whether the API response contains a `tool_use` type content block. If yes, continue iterating; if no, the task is complete.

---

## II. Overall Architecture Flow Diagram

```text
┌──────────┐
│User Input│
└────┬─────┘
     ▼
┌──────────────────┐
│PromptInput.onSubmit│
└────┬─────────────┘
     ▼
┌──────────────────────┐
│ Input type judgment    │
│ processUserInput      │
└──┬───────┬────────┬──┘
   │       │        │
   ▼       ▼        ▼
Bash cmd  Slash cmd  Normal Prompt
   │       │        │
   ▼       ▼        ▼
┌────────────────┐  ┌─────────────────┐
│BashTool.call   │  │createUserMessage │
│Direct execution│  └────┬────────────┘
└────┬───────────┘       │
     │                   ▼
     │            ┌──────────────┐
     │            │ REPL.onQuery  │
     │            └────┬─────────┘
     │                 ▼
     │            ┌───────────────────────┐
     │            │ Prepare system params  │
     │            │ systemPrompt/context/  │
     │            │ model                  │
     │            └────┬──────────────────┘
     │                 ▼
     │         ┌──────────────────────────┐
     │         │ query() — Core Agent Loop │ ◄─────────────────────┐
     │         └────┬─────────────────────┘                        │
     │              ▼                                              │
     │         ┌───────────────────┐                               │
     │         │ Call Claude API    │                               │
     │         │ querySonnet        │                               │
     │         └────┬──────────────┘                               │
     │              ▼                                              │
     │         ┌──────────────────────┐                            │
     │         │ Was API call          │                            │
     │         │ interrupted?          │                            │
     │         └──┬──────────────┬───┘                             │
     │         Yes│              │ No                               │
     │            ▼              ▼                                  │
     │    ┌───────────────┐ ┌──────────────────┐                   │
     │    │yield interrupt │ │yield assistantMsg │                   │
     │    │message         │ └────┬─────────────┘                   │
     │    │return          │      ▼                                 │
     │    └───┬───────────┘ ┌───────────────────────┐               │
     │        │            │ Does response contain   │               │
     │        │            │ tool_use blocks?        │               │
     │        │            └──┬──────────────┬─────┘               │
     │        │            No │              │ Yes                  │
     │        │               ▼              ▼                     │
     │        │     ┌────────────────┐ ┌───────────────────────┐   │
     │        │     │Task complete,  │ │Are all tools read-only?│   │
     │        │     │return          │ └──┬──────────────┬─────┘   │
     │        │     └───┬────────────┘ Yes│              │ No      │
     │        │         │                 ▼              ▼         │
     │        │         │  ┌──────────────────┐ ┌──────────────┐   │
     │        │         │  │runToolsConcurrently│ │runToolsSerially│ │
     │        │         │  │Concurrent, max 10 │ │Serial exec    │  │
     │        │         │  └────┬─────────────┘ └────┬─────────┘   │
     │        │         │       └───────┬────────────┘             │
     │        │         │               ▼                          │
     │        │         │       ┌──────────────────┐               │
     │        │         │       │ yield tool results│               │
     │        │         │       └────┬─────────────┘               │
     │        │         │            ▼                             │
     │        │         │  ┌──────────────────────────┐            │
     │        │         │  │Was execution interrupted? │            │
     │        │         │  └──┬──────────────────┬────┘            │
     │        │         │  Yes│                  │ No              │
     │        │         │     ▼                  ▼                 │
     │        │         │ ┌──────────────┐ ┌─────────────────────┐ │
     │        │         │ │yield interrupt│ │Recursive query()    ├─┘
     │        │         │ │message       │ │messages += assistant│
     │        │         │ │return         │ │+ toolResults        │
     │        │         │ └──┬───────────┘ └─────────────────────┘
     │        │         │    │
     ▼        ▼         ▼    ▼
┌──────────────────────────────────────┐
│ REPL: setIsLoading(false)            │
│ Wait for next user input             │
└──────────────────────────────────────┘
```

---

## III. Entry Point: How User Messages Enter the System

### 3.1 CLI Startup (`src/entrypoints/cli.tsx`)

The program has two execution modes:

**Non-interactive mode** (`--print` / `-p` argument): calls the `ask()` function for one-shot processing

```typescript
// cli.tsx
const { resultText: response } = await ask({
  commands, hasPermissionsToUseTool, prompt: inputPrompt, tools, ...
})
console.log(response)
process.exit(0)
```

**Interactive mode**: renders the React (Ink) REPL component

```typescript
render(
  <REPL commands={commands} initialPrompt={inputPrompt} tools={tools} ... />,
  renderContext,
)
```

### 3.2 User Input Processing (`src/utils/messages.tsx` — `processUserInput`)

After the user enters text in the `PromptInput` component, `processUserInput` categorizes and processes it:

```typescript
export async function processUserInput(input, mode, setToolJSX, context, pastedImage) {
  // 1. Bash mode → Execute command directly, bypassing the Agent loop
  if (mode === 'bash') {
    const { data } = await lastX(BashTool.call({ command: input }, context))
    return [userMessage, createAssistantMessage(`<bash-stdout>...</bash-stdout>`)]
  }

  // 2. Slash command → Execute the corresponding command
  if (input.startsWith('/')) {
    return getMessagesForSlashCommand(commandName, args, ...)
  }

  // 3. Normal prompt → Wrap as UserMessage, send to Agent loop
  return [createUserMessage(input)]
}
```

### 3.3 REPL's onQuery Method (`src/screens/REPL.tsx`)

When the last message returned by `processUserInput` is of user type, the REPL starts the Agent loop:

```typescript
async function onQuery(newMessages, abortController) {
  setMessages(oldMessages => [...oldMessages, ...newMessages])

  const lastMessage = newMessages[newMessages.length - 1]!

  // If it's an assistant message (local result from bash/command), end directly
  if (lastMessage.type === 'assistant') {
    setIsLoading(false)
    return
  }

  // Prepare system parameters
  const [systemPrompt, context, model, maxThinkingTokens] = await Promise.all([
    getSystemPrompt(), getContext(), getSlowAndCapableModel(), getMaxThinkingTokens(...)
  ])

  // ★ Enter the core Agent loop
  for await (const message of query(
    [...messages, lastMessage], systemPrompt, context, canUseTool,
    { options: { commands, tools, ... }, abortController, ... },
  )) {
    setMessages(oldMessages => [...oldMessages, message])  // Real-time UI updates
  }
  setIsLoading(false)
}
```

---

## IV. Core Agent Loop: The `query()` Function

> File: `src/query.ts`, this is **the most critical function in the entire system**.

```typescript
export async function* query(
  messages: Message[],
  systemPrompt: string[],
  context: { [k: string]: string },
  canUseTool: CanUseToolFn,
  toolUseContext: ToolUseContext,
  getBinaryFeedbackResponse?: (...) => Promise<BinaryFeedbackResult>,
): AsyncGenerator<Message, void> {

  // ===== Step 1: Format system prompt =====
  const fullSystemPrompt = formatSystemPromptWithContext(systemPrompt, context)

  // ===== Step 2: Call Claude API =====
  function getAssistantResponse() {
    return querySonnet(
      normalizeMessagesForAPI(messages),  // Filter progress messages, merge tool_result
      fullSystemPrompt,
      toolUseContext.options.maxThinkingTokens,
      toolUseContext.options.tools,
      toolUseContext.abortController.signal,
      { model: toolUseContext.options.slowAndCapableModel, ... },
    )
  }

  const result = await queryWithBinaryFeedback(toolUseContext, getAssistantResponse, ...)

  // ===== Stop condition 1: User interrupted (during API call) =====
  if (result.message === null) {
    yield createAssistantMessage(INTERRUPT_MESSAGE)
    return
  }

  const assistantMessage = result.message
  yield assistantMessage  // Send assistant reply to caller (REPL renders in real-time)

  // ===== Step 3: Check for tool_use =====
  // Note: code comments say stop_reason === 'tool_use' is unreliable, so check content directly
  const toolUseMessages = assistantMessage.message.content.filter(
    _ => _.type === 'tool_use',
  )

  // ===== Stop condition 2: No tool_use, task complete =====
  if (!toolUseMessages.length) {
    return
  }

  // ===== Step 4: Execute tools =====
  const toolResults: UserMessage[] = []

  if (toolUseMessages.every(msg =>
    toolUseContext.options.tools.find(t => t.name === msg.name)?.isReadOnly()
  )) {
    // All read-only tools → concurrent execution (max 10)
    for await (const message of runToolsConcurrently(toolUseMessages, ...)) {
      yield message
      if (message.type === 'user') toolResults.push(message)
    }
  } else {
    // Contains write tools → serial execution
    for await (const message of runToolsSerially(toolUseMessages, ...)) {
      yield message
      if (message.type === 'user') toolResults.push(message)
    }
  }

  // ===== Stop condition 3: User interrupted during tool execution =====
  if (toolUseContext.abortController.signal.aborted) {
    yield createAssistantMessage(INTERRUPT_MESSAGE_FOR_TOOL_USE)
    return
  }

  // ===== Step 5: Recurse! Append messages and continue next round =====
  const orderedToolResults = toolResults.sort(/* by original order */)

  yield* await query(
    [...messages, assistantMessage, ...orderedToolResults],
    systemPrompt, context, canUseTool, toolUseContext, getBinaryFeedbackResponse,
  )
}
```

### Key Design Decisions

| Design Decision | Explanation |
|----------------|-------------|
| **Recursion instead of while loop** | Recursively calls itself via `yield*`, appending new messages to the `messages` array each time |
| **AsyncGenerator** | Allows the caller (REPL) to receive messages incrementally, enabling real-time UI updates |
| **Not relying on stop_reason** | Source code comments explicitly state `stop_reason === 'tool_use'` is unreliable, so it directly checks whether content contains tool_use blocks |
| **Concurrent vs Serial** | Only executes concurrently when **all** requested tools are read-only; otherwise all execute serially |

---

## V. Stop Conditions Summary

The Agent loop has exactly **3 stop conditions**:

```text
┌─────────────────────────┐          ┌─────────────────────────────────────┐
│ Stop Condition 1         │          │ yield INTERRUPT_MESSAGE             │
│ User interrupted API call│────────▶│ return                              │
└─────────────────────────┘          └─────────────────────────────────────┘

┌─────────────────────────┐          ┌─────────────────────────────────────┐
│ Stop Condition 2         │          │ Direct return                       │
│ API response has no      │────────▶│ Task complete                       │
│ tool_use                 │          │                                     │
└─────────────────────────┘          └─────────────────────────────────────┘

┌─────────────────────────┐          ┌─────────────────────────────────────┐
│ Stop Condition 3         │          │ yield INTERRUPT_MESSAGE_FOR_TOOL_USE│
│ Interrupted during tool  │────────▶│ return                              │
│ execution                │          │                                     │
└─────────────────────────┘          └─────────────────────────────────────┘
```

| Stop Condition | Trigger Location | Trigger Scenario |
|---------------|-----------------|------------------|
| **User interrupt (API phase)** | `query.ts:159-162` | `abortController` is aborted before API returns |
| **No tool_use (core)** | `query.ts:176-178` | API response content has no blocks with `type === 'tool_use'` |
| **User interrupt (tool execution phase)** | `query.ts:218-221` | `abortController` is aborted during tool execution |

**Core concept**: The Claude model itself decides whether it still needs to call tools. When the model believes the task is complete, it returns a text-only reply (without tool_use), and the loop naturally terminates. When the model believes it needs more information or actions, it includes tool_use in its reply, and the loop continues.

---

## VI. Tool Execution Pipeline

### 6.1 Complete Execution Flow

```text
┌──────────────────────────────┐
│ API response contains         │
│ tool_use blocks               │
└──────────┬───────────────────┘
           ▼
    ┌─────────────┐
    │  runToolUse  │
    └──────┬──────┘
           ▼
    ┌──────────────────┐
    │ Does tool exist?  │
    └──┬───────────┬───┘
    No │           │ Yes
       ▼           ▼
┌──────────────┐ ┌──────────────────┐
│Return         │ │ Already aborted? │
│is_error:      │ └──┬───────────┬───┘
│'No such tool'│ Yes│           │ No
└──────────────┘    ▼           ▼
          ┌─────────────┐ ┌─────────────────────────────┐
          │Return stop  │ │checkPermissionsAndCallTool   │
          │message      │ └──────────┬────────────────────┘
          └─────────────┘            ▼
                          ┌──────────────────────────┐
                          │ (1) Zod Schema validation  │
                          │ inputSchema.safeParse     │
                          └──┬──────────────────┬────┘
                          Fail│                  │Pass
                             ▼                  ▼
                  ┌────────────────────┐ ┌────────────────────────┐
                  │Return              │ │ (2) Tool custom         │
                  │InputValidationError│ │ validation              │
                  └────────────────────┘ │ tool.validateInput     │
                                         └──┬────────────────┬───┘
                                         Fail│                │Pass
                                            ▼                ▼
                                 ┌──────────────┐ ┌────────────────────┐
                                 │Return         │ │ (3) Permission      │
                                 │validation     │ │ check               │
                                 │error          │ │ canUseTool         │
                                 └──────────────┘ └──┬────────────┬───┘
                                                  Deny│            │Pass
                                                     ▼            ▼
                                          ┌────────────────┐ ┌──────────────────┐
                                          │Return permission│ │ (4) Execute tool  │
                                          │denied message  │ │ tool.call()      │
                                          └────────────────┘ └────┬─────────────┘
                                                                  ▼
                                                          ┌──────────────┐
                                                          │ Result type? │
                                                  ┌───────┼──────┬───────┘
                                                  │       │      │
                                            result │ progress│  error│
                                                  ▼       ▼      ▼
                                    ┌─────────────────┐ ┌────────────┐ ┌──────────────┐
                                    │Create tool_result│ │Create      │ │Catch error,  │
                                    │message, feed back│ │progress    │ │return        │
                                    │to next API call  │ │message,    │ │is_error      │
                                    │                  │ │UI only     │ └──────────────┘
                                    └─────────────────┘ └────────────┘
```

### 6.2 Four-Layer Validation Mechanism

Tools go through four layers of checking before actual execution:

```typescript
// ① Zod Schema validation — check input types
const isValidInput = tool.inputSchema.safeParse(input)

// ② Tool custom validation — e.g., FileEditTool checks if file exists, if old_string is unique
const isValidCall = await tool.validateInput?.(normalizedInput, context)

// ③ Permission check — may show UI for user confirmation
const permissionResult = await canUseTool(tool, normalizedInput, context, assistantMessage)

// ④ Actual execution
const generator = tool.call(normalizedInput, context, canUseTool)
```

Each layer failure returns a `tool_result` with `is_error: true`, letting the model know the tool call failed so it can adjust its strategy.

### 6.3 Concurrent Tool Executor (`src/utils/generators.ts`)

Read-only tools can execute concurrently, using `Promise.race` for scheduling:

```typescript
export async function* all<A>(
  generators: AsyncGenerator<A, void>[],
  concurrencyCap = Infinity,  // Default MAX_TOOL_USE_CONCURRENCY = 10
): AsyncGenerator<A, void> {
  const waiting = [...generators]
  const promises = new Set<Promise<QueuedGenerator<A>>>()

  // Start initial batch
  while (promises.size < concurrencyCap && waiting.length > 0) {
    promises.add(next(waiting.shift()!))
  }

  // Consume completed results one by one via Promise.race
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

### 6.4 Dual-Channel Design for Tool Results

Each tool's return value contains data for two channels:

- **`resultForAssistant`**: Text/content blocks sent to the Claude API, serving as context for the model's next reasoning round
- **`data`**: Structured data sent to the UI layer for rendering

```typescript
yield createUserMessage(
  [{ type: 'tool_result', content: result.resultForAssistant, tool_use_id: toolUseID }],
  { data: result.data, resultForAssistant: result.resultForAssistant },
)
```

---

## VII. API Call Layer (`src/services/claude.ts`)

### 7.1 Call Chain

```text
┌───────┐    ┌────────────┐    ┌─────────┐    ┌────────────────────────────┐
│ query │──▶│ querySonnet │──▶│ withVCR  │──▶│querySonnetWithPromptCaching │
└───────┘    └────────────┘    │ Test     │    └──────────┬─────────────────┘
                               │ record   │               │
                               │ layer    │               │
                               └─────────┘                │
                                                          ▼
┌────────────┐    ┌───────────────────┐    ┌──────────────────────────────────┐
│ Calculate  │◀──│ handleMessageStream│◀──│ anthropic.beta.messages.stream   │
│ cost       │    │ Consume stream    │    │ Streaming API request            │
│addToTotal  │    │                   │    │                                  │
│Cost        │    └───────────────────┘    └──────────────┬───────────────────┘
└────────────┘                                           │
                                                ┌─────────┴──────────┐
                                                │ withRetry retry     │
                                                │ layer               │
                                                └────────────────────┘
```

### 7.2 Streaming Request

```typescript
async function querySonnetWithPromptCaching(...) {
  const anthropic = await getAnthropicClient(options.model)

  // Build tool schemas
  const toolSchemas = await Promise.all(
    tools.map(async _ => ({
      name: _.name,
      description: await _.prompt({...}),               // Tool's complete usage instructions
      input_schema: zodToJsonSchema(_.inputSchema),      // Zod → JSON Schema
    }))
  )

  // Send streaming request
  response = await withRetry(async attempt => {
    const s = anthropic.beta.messages.stream({
      model: options.model,
      max_tokens: Math.max(maxThinkingTokens + 1, getMaxTokensForModel(options.model)),
      messages: addCacheBreakpoints(messages),           // Prompt Caching
      temperature: 1,                                     // Increase diversity for binary feedback
      system, tools: toolSchemas,
    }, { signal })
    return handleMessageStream(s)
  })
}
```

### 7.3 Retry Mechanism

Maximum 10 retries (100 in SWE_BENCH mode), exponential backoff, max delay 32 seconds:

```typescript
function getRetryDelay(attempt, retryAfterHeader) {
  if (retryAfterHeader) return parseInt(retryAfterHeader) * 1000
  return Math.min(500 * Math.pow(2, attempt - 1), 32000)
}
```

### 7.4 Prompt Caching

Adds `cache_control: { type: 'ephemeral' }` markers to the last 3 messages, leveraging Anthropic's prompt caching feature to reduce repeated token billing.

---

## VIII. Sub-Agent (AgentTool) — Nested Agent Loop

`AgentTool` (`src/tools/AgentTool/AgentTool.tsx`) is a special tool that **internally also calls `query()`**, forming a nested Agent loop:

```text
┌────────────────────────┐
│ Main Agent loop query() │
└──────────┬─────────────┘
           ▼
┌──────────────────────────────┐
│ API response contains         │
│ tool_use: AgentTool          │
└──────────┬───────────────────┘
           ▼
┌──────────────────────────────┐
│ AgentTool.call()             │
└──────────┬───────────────────┘
           ▼
┌──────────────────────────────┐
│ Create independent message   │
│ history                      │
│ messages = [userMessage]     │
└──────────┬───────────────────┘
           ▼
┌──────────────────────────────┐
│ Sub query() loop             │
│ (Independent Agent loop)     │
└──────────┬───────────────────┘
           ▼
┌──────────────────────────────┐
│ Each message from sub-loop   │
│ reported as progress         │
└──────────┬───────────────────┘
           ▼
┌──────────────────────────────┐
│ Sub-loop complete            │
└──────────┬───────────────────┘
           ▼
┌──────────────────────────────┐
│ Return final text result     │
│ to main Agent loop           │
└──────────┬───────────────────┘
           ▼
┌──────────────────────────────┐
│ Main loop continues          │
│ recursive query()            │
└──────────────────────────────┘
```

```typescript
export const AgentTool = {
  async *call({ prompt }, { abortController, options, readFileTimestamps }) {
    const messages = [createUserMessage(prompt)]
    const tools = await getAgentTools(dangerouslySkipPermissions)  // Restricted tool subset

    // ★ Nested call to query()
    for await (const message of query(
      messages, agentPrompt, context, hasPermissionsToUseTool,
      { abortController, options: { tools, commands: [], ... }, ... },
    )) {
      messages.push(message)
      // Each tool_use is reported as progress to the parent layer
      yield { type: 'progress', content: ..., normalizedMessages, tools }
    }

    // Final result is the last assistant message text from the sub-conversation
    yield { type: 'result', data, resultForAssistant: ... }
  },
}
```

Key constraints:
- **Does not support recursive agents** (AgentTool itself is filtered from the sub-agent's tool list)
- In non-`dangerouslySkipPermissions` mode, **only read-only tools are provided**
- Each sub-agent call is **completely stateless**, retaining no cross-call context

---

## IX. Permission System: Three-Layer Defense

```text
┌─────────────────────────────────┐
│ tool.needsPermissions(input)    │
└──┬──────────────────────────┬───┘
   │ Not needed               │ Needed
   │                          ▼
   │              ┌──────────────────────────┐
   │              │hasPermissionsToUseTool()  │
   │              └──┬───────────────────┬───┘
   │     Has perms   │                   │ No perms
   │                 │                   ▼
   │                 │     ┌────────────────────────┐
   │                 │     │ UI shows confirmation   │
   │                 │     │ dialog                  │
   │                 │     │ useCanUseTool hook      │
   │                 │     └──┬─────────────────┬───┘
   │                 │  Allow │                 │Deny
   ▼                 ▼        ▼                 ▼
┌──────────────┐  ┌──────────────────┐  ┌─────────────────────┐
│ Execute       │  │ Save perms +     │  │abort all tool calls  │
│ directly      │  │ execute          │  │Return error message  │
│              │  │                  │  │to model              │
└──────────────┘  └──────────────────┘  └─────────────────────┘
```

**Layer 1: Tool self-judgment** (`tool.needsPermissions`)
- `ThinkTool` / `AgentTool`: always returns `false` (no permissions needed)
- `BashTool`: always returns `true` (always checks)
- File operation tools: check if target path is within authorized directories

**Layer 2: Configuration check** (`hasPermissionsToUseTool` in `permissions.ts`)
- Checks the `allowedTools` list in project configuration
- BashTool has dedicated logic: safe command whitelist, prefix matching, compound command splitting

**Layer 3: UI confirmation** (`useCanUseTool` hook)
- When the first two layers don't pass, shows the `PermissionRequest` component for the user to choose Allow / Deny
- When the user denies, it `abort`s the entire `abortController`, terminating all parallel tools

---

## X. Complete Task Execution Trace

Taking user input `"fix the bug in auth.ts"` as an example:

```
User inputs "fix the bug in auth.ts"
  │
  ▼ PromptInput.onSubmit()
  │ processUserInput("fix the bug in auth.ts", "prompt", ...)
  │ → returns [createUserMessage("fix the bug in auth.ts")]
  │
  ▼ REPL.onQuery([userMessage], abortController)
  │ setMessages([...old, userMessage])
  │ Prepare: getSystemPrompt(), getContext(), getSlowAndCapableModel()
  │
  ▼ query(messages=[userMessage], ...)              ← 1st call
  │
  │ querySonnet() → Claude API streaming request
  │ → assistantMessage: {
  │     content: [
  │       text("Let me look at the auth.ts file..."),
  │       tool_use(Grep, { pattern: "auth", path: "." })
  │     ]
  │   }
  │
  │ yield assistantMessage → UI displays text + Grep tool call
  │
  │ Detected tool_use → don't stop
  │ GrepTool.isReadOnly() === true → concurrent execution
  │
  │ checkPermissionsAndCallTool(GrepTool, ...)
  │   ├── Zod validation → OK
  │   ├── GrepTool.needsPermissions → false (already has read perms)
  │   └── GrepTool.call() → { type: 'result', resultForAssistant: "Found in line 42..." }
  │
  │ yield tool_result_message
  │
  ▼ yield* query([userMsg, assistantMsg, toolResult], ...)   ← 2nd call (recursive)
  │
  │ querySonnet() → Claude API (with full history)
  │ → assistantMessage2: {
  │     content: [
  │       text("I found the bug. Let me fix it."),
  │       tool_use(Edit, { file_path: "auth.ts", old_string: "...", new_string: "..." })
  │     ]
  │   }
  │
  │ yield assistantMessage2 → UI displays analysis result + Edit tool call
  │
  │ Detected tool_use → don't stop
  │ Edit.isReadOnly() === false → serial execution
  │
  │ checkPermissionsAndCallTool(FileEditTool, ...)
  │   ├── Zod validation → OK
  │   ├── validateInput → check file exists, old_string unique match → OK
  │   ├── canUseTool → needs permission → UI shows confirmation dialog
  │   ├── User clicks "Allow"
  │   └── FileEditTool.call() → modify file → { type: 'result', ... }
  │
  │ yield tool_result_message
  │
  ▼ yield* query([...all messages...], ...)              ← 3rd call (recursive)
  │
  │ querySonnet() → Claude API
  │ → assistantMessage3: {
  │     content: [
  │       text("Done. I've fixed the authentication bug in auth.ts. The issue was...")
  │     ]
  │   }
  │
  │ yield assistantMessage3 → UI displays final result
  │
  │ ★ No tool_use → return! Recursion ends, task complete
  │
  ▼
REPL: setIsLoading(false) → Show input box, wait for next user input
```

---

## XI. Message Types and State Management

### 11.1 Three Message Types

```typescript
type Message = UserMessage | AssistantMessage | ProgressMessage
```

| Type | Description | Sent to API? |
|------|-------------|--------------|
| `UserMessage` | User input + tool results (`tool_result`) | Yes |
| `AssistantMessage` | Claude's reply (including tool_use) | Yes |
| `ProgressMessage` | Sub-agent intermediate progress | **No** (UI display only) |

### 11.2 Message Normalization

`normalizeMessagesForAPI()` performs the following before sending to the API:
1. **Filters** `progress` type messages
2. **Merges** consecutive `tool_result` user messages into the same user message

### 11.3 Conversation State Management

- The REPL component's `useState<MessageType[]>(messages)` is the **single source of truth**
- Persisted to disk log files via the `useLogMessages` hook
- Exposed to external modules (such as the command system) via `setMessagesGetter/Setter`

---

## XII. Tool Inventory

| Tool Name | API Name | Read-Only | Needs Perms | Description |
|-----------|----------|-----------|-------------|-------------|
| BashTool | `Bash` | No | Yes | Execute commands via persistent Shell |
| FileReadTool | `View` | Yes | By directory | Read file contents |
| FileEditTool | `Edit` | No | By directory | Precise string replacement editing |
| FileWriteTool | `Replace` | No | By directory | Overwrite file |
| GlobTool | `Glob` | Yes | By directory | File pattern matching search |
| GrepTool | `Grep` | Yes | By directory | File content regex search |
| LSTool | `LS` | Yes | By directory | List directory contents |
| AgentTool | `dispatch_agent` | Yes* | No | Launch sub-Agent (nested loop) |
| ThinkTool | `Think` | Yes | No | Record thinking process |
| ArchitectTool | `Architect` | Yes | No | Architecture design sub-Agent |
| NotebookReadTool | — | Yes | By directory | Read Jupyter notebook |
| NotebookEditTool | — | No | By directory | Edit Jupyter notebook |
| MCPTool | `mcp__*` | No | Yes | Dynamically loaded external MCP tools |

---

## XIII. Key Design Patterns Summary

### 13.1 Why Recursion Instead of a While Loop?

Recursion + `yield*` allows messages at each level to naturally propagate upward to the caller through the generator. A while loop could achieve the same effect, but the recursive approach is more concise in code — each recursive call inherently carries the semantics of "append new messages to history."

### 13.2 Model Self-Determines Completion

Claude Code has no external "task completion detector." **The model itself is the judge** — when the model believes:
- It has gathered sufficient information
- It has completed the required code modifications
- It can provide a final response

It returns a pure text reply (without tool_use), and the loop naturally terminates.

### 13.3 Error Self-Recovery

Any error during tool execution is caught and fed back to the model as a `tool_result` with `is_error: true`. Upon receiving the error, the model can:
- Retry with different parameters
- Use other tools
- Adjust its strategy

This forms a natural "error → feedback → adjustment" loop.

### 13.4 Human-in-the-Loop

Through the permission system, users can intervene before critical operations:
- **Allow**: Tool continues execution
- **Deny**: Abort all tools, model receives denial message and replans

---

## XIV. Key Source File Index

| File | Core Functionality |
|------|-------------------|
| `src/query.ts` | **Core Agent loop**: recursive async generator |
| `src/services/claude.ts` | API call layer: streaming requests, retry, cost calculation |
| `src/screens/REPL.tsx` | Interactive UI main component: manages message state, calls `query()` |
| `src/components/PromptInput.tsx` | User input component: handles input dispatch |
| `src/utils/messages.tsx` | Message processing: create, normalize, `processUserInput` |
| `src/tools.ts` | Tool registry |
| `src/tools/AgentTool/AgentTool.tsx` | Sub-Agent tool (nested loop) |
| `src/hooks/useCanUseTool.ts` | Permission check hook |
| `src/permissions.ts` | Permission policies |
| `src/utils/generators.ts` | `all()` concurrent generator executor |
| `src/utils/ask.tsx` | Non-interactive mode entry |
| `src/entrypoints/cli.tsx` | CLI entry |
| `src/constants/prompts.ts` | System prompts |
