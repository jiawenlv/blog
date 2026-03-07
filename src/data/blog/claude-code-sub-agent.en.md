---
title: "Deep Dive into Claude Code Sub-Agent Mechanism"
description: "In-depth analysis of Claude Code's sub-agent architecture and implementation"
pubDatetime: 2026-02-19T10:00:00Z
translationKey: "claude-code-sub-agent"
lang: en
tags:
  - claude-code
  - AI
---

# Deep Dive into Claude Code Sub-Agent Mechanism

> Based on source code version 0.2.8 analysis

## 1. Overview

Claude Code **supports Sub-Agents**. Its Sub-Agent system is implemented through `AgentTool` (user-visible name "Task"), which essentially launches an **independent, stateless mini-Agent** within the main Agent's tool call loop to execute subtasks. Additionally, there is an experimental `ArchitectTool` that also adopts a similar Sub-Agent pattern.

### Core Design Philosophy

- **Single-level nesting**: Sub-Agents cannot recurse (cannot create their own Sub-Agents)
- **Read-only by default**: Sub-Agents can only use read-only tools by default, cannot modify files
- **Stateless**: Each invocation is independent, messages cannot be appended
- **Concurrency-friendly**: Supports launching multiple Sub-Agents in parallel

## 2. Architecture Overview

```text
                        ┌──────────┐
                        │ User     │
                        │ Input    │
                        └────┬─────┘
                             │
                             ▼
                    ┌─────────────────┐
                    │   Main Agent    │
                    │  (query loop)   │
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
   │ Sub-Agent Execution  │   │ Architect Execution          │
   │ Environment       ▼  │   │ Environment ▼                │
   │          ┌────────────┴┐ │  ┌────────────────┐          │
   │          │Independent  │ │  │Independent     │          │
   │          │query loop   │ │  │query loop      │          │
   │          └──────┬─────┘  │  └───────┬────────┘          │
   │                 │ calls  │          │ calls             │
   │                 ▼        │          ▼                    │
   │         ┌──────────────┐ │  ┌────────────────┐          │
   │         │ Read-only    │ │  │ FS Exploration │          │
   │         │ toolset      │ │  │ toolset        │          │
   │         ├──────────────┤ │  ├────────────────┤          │
   │         │ Glob         │ │  │ Bash           │          │
   │         │ Grep         │ │  │ Glob           │          │
   │         │ FileRead/View│ │  │ Grep           │          │
   │         │ LS           │ │  │ FileRead       │          │
   │         │ NotebookRead │ │  │ FileWrite      │          │
   │         │ Think        │ │  │ LS             │          │
   │         └──────────────┘ │  └────────────────┘          │
   └──────────────────────────┘  └───────────────────────────┘
                       │              │
      Final text       │              │ Final text
      result           ▼              ▼ result
                 ┌──────────┐  ┌───────────────┐
                 │ AgentTool │  │ ArchitectTool │
                 └─────┬────┘  └──────┬────────┘
                       │              │
          tool_result  │              │ tool_result
                       ▼              ▼
                    ┌─────────────────┐
                    │   Main Agent    │
                    └─────────────────┘
```

## 3. Key File Index

| File | Purpose |
|------|------|
| `src/tools/AgentTool/AgentTool.tsx` | Sub-Agent core implementation (creation, execution, result return) |
| `src/tools/AgentTool/prompt.ts` | Sub-Agent tool filtering + system prompt generation |
| `src/tools/AgentTool/constants.ts` | Tool name constant `dispatch_agent` |
| `src/tools/ArchitectTool/ArchitectTool.tsx` | Architect Sub-Agent implementation |
| `src/query.ts` | Agent core execution loop (shared by main Agent and Sub-Agent) |
| `src/context.ts` | Context collection (directory structure, git status, README, etc.) |
| `src/tools.ts` | Tool registry, `getReadOnlyTools()` filters read-only tools |
| `src/constants/prompts.ts` | Sub-Agent system prompt (`getAgentPrompt()`) |
| `src/utils/generators.ts` | Concurrent execution utility (`all()` function) |
| `src/services/claude.ts` | Claude API calls (`querySonnet`, `formatSystemPromptWithContext`) |

## 4. Sub-Agent Creation Flow

### 4.1 Trigger Method

The main Agent (Claude) automatically creates a Sub-Agent when it decides to call the `dispatch_agent` tool during conversation.

```typescript
// src/tools/AgentTool/AgentTool.tsx:32-34
const inputSchema = z.object({
  prompt: z.string().describe('The task for the agent to perform'),
})
```

The Sub-Agent input is very simple: **only a single `prompt` field**, with the main Agent constructing the task description on its own.

### 4.2 Detailed Creation Steps

```text
  Main Agent       AgentTool.call()       Claude API        Read-only Tools
    │                    │                    │                  │
    │ Call dispatch_     │                    │                  │
    │ agent(prompt)      │                    │                  │
    │───────────────────▶│                    │                  │
    │                    │                    │                  │
    │                    │ 1. createUserMessage(prompt)          │
    │                    │ 2. getAgentTools() get toolset        │
    │                    │                    │                  │
    │◁ ─ ─ ─ ─ ─ ─ ─ ─ ─│ yield progress("Initializing...")    │
    │                    │                    │                  │
    │                    │──┐ Parallel context │                  │
    │                    │  │ fetching:        │                  │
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
    │                    │  Assistant response │                  │
    │                    │  (may contain       │                  │
    │                    │   tool_use)         │                  │
    │                    │                    │                  │
    │                    │ ┌─── Tool call loop ──────────────┐  │
    │                    │ │                   │               │  │
    │                    │ │ Execute tools     │               │  │
    │                    │ │ (Glob/Grep/       │               │  │
    │                    │ │  FileRead/...)    │               │  │
    │                    │─┼──────────────────────────────────▶│  │
    │                    │ │                   │               │  │
    │                    │◁┼───────────────────────────────────│  │
    │                    │ │  Tool results     │               │  │
    │◁ ─ ─ ─ ─ ─ ─ ─ ─ ─│ │ yield progress   │               │  │
    │                    │ │                   │               │  │
    │                    │ │ Continue query    │               │  │
    │                    │ │ (append messages) │               │  │
    │                    │─┼─────────────────▶│               │  │
    │                    │ │                   │               │  │
    │                    │◁┼──────────────────│               │  │
    │                    │ │  Next response    │               │  │
    │                    │ └───────────────────────────────────┘  │
    │                    │                    │                  │
    │                    │◁───────────────────│                  │
    │                    │  Final text         │                  │
    │                    │  response           │                  │
    │                    │  (no tool_use)      │                  │
    │                    │                    │                  │
    │◁───────────────────│                    │                  │
    │  yield result      │                    │                  │
    │  (final text)      │                    │                  │
    │                    │                    │                  │
```

Core code (`AgentTool.tsx:45-184`):

```typescript
async *call({ prompt }, { abortController, options, readFileTimestamps }) {
  const messages: MessageType[] = [createUserMessage(prompt)]
  const tools = await getAgentTools(dangerouslySkipPermissions)

  // 1. Immediately send initialization message to UI
  yield { type: 'progress', content: createAssistantMessage('Initializing…'), ... }

  // 2. Fetch all context in parallel
  const [agentPrompt, context, slowAndCapableModel, maxThinkingTokens] =
    await Promise.all([
      getAgentPrompt(),
      getContext(),
      getSlowAndCapableModel(),
      getMaxThinkingTokens(messages),
    ])

  // 3. Start independent query loop
  for await (const message of query(messages, agentPrompt, context, ...)) {
    messages.push(message)
    // Log to independent sidechain
    overwriteLog(getMessagesPath(..., getSidechainNumber()), ...)
    // Stream progress to parent Agent
    yield { type: 'progress', content: ..., normalizedMessages, tools }
  }

  // 4. Extract final text result to return to main Agent
  const data = lastMessage.message.content.filter(_ => _.type === 'text')
  yield { type: 'result', data, resultForAssistant: this.renderResultForAssistant(data) }
}
```

## 5. Sub-Agent Context

### 5.1 Context Composition

The Sub-Agent's context consists of two parts: **system prompt** + **project context**.

#### System Prompt (`getAgentPrompt()`)

```typescript
// src/constants/prompts.ts:144-154
export async function getAgentPrompt(): Promise<string[]> {
  return [
    `You are an agent for Claude Code...
     Notes:
     1. IMPORTANT: You should be concise, direct, and to the point...
     2. When relevant, share file names and code snippets...
     3. Any file paths you return in your final response MUST be absolute...`,
    `${await getEnvInfo()}`,  // Working directory, platform, date, model, etc.
  ]
}
```

Note: The Sub-Agent has **its own independent system prompt**, different from the main Agent. It is required to be concise and direct because results will be serialized back to the main Agent.

#### Project Context (`getContext()`)

```typescript
// src/context.ts:157-180
export const getContext = memoize(async () => {
  return {
    ...projectConfig.context,      // User-defined context
    directoryStructure,            // Project directory structure snapshot
    gitStatus,                     // Git branch/status/recent commits
    codeStyle,                     // Code style
    claudeFiles,                   // CLAUDE.md file path list
    readme,                        // README.md content
  }
})
```

Context is injected into the system prompt via `formatSystemPromptWithContext()`:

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

### 5.2 Context Passing Diagram

```text
  ┌─────────────────────────────┐          ┌─────────────────────────────┐
  │    Main Agent Context       │          │     Sub-Agent Context       │
  │                             │          │                             │
  │  ┌───────────────────────┐  │          │  ┌───────────────────────┐  │
  │  │ Main system prompt    │──┼── Not   ──▶│ Agent-specific system  │  │
  │  │ (full version)        │  │  shared    │ prompt (compact        │  │
  │  └───────────────────────┘  │          │  │ version)              │  │
  │                             │          │  └───────────────────────┘  │
  │  ┌───────────────────────┐  │ getContext│  ┌───────────────────────┐  │
  │  │ Project context       │──┼─ cached ──▶│ Project context        │  │
  │  │                       │  │  shared    │ (shared with main      │  │
  │  └───────────────────────┘  │          │  │  Agent)               │  │
  │                             │          │  └───────────────────────┘  │
  │  ┌───────────────────────┐  │          │  ┌───────────────────────┐  │
  │  │ Full conversation     │──┼── Not   ──▶│ Contains only prompt   │  │
  │  │ history               │  │  shared    │ (no conversation       │  │
  │  └───────────────────────┘  │          │  │  history)             │  │
  │                             │          │  └───────────────────────┘  │
  └─────────────────────────────┘          └─────────────────────────────┘
```

**Key differences:**

| Dimension | Main Agent | Sub-Agent |
|------|----------|-----------|
| System prompt | Full version (includes all tool descriptions, behavior rules) | Compact version (only basic instructions + environment info) |
| Project context | `getContext()` result | Same (shared via `memoize` cache) |
| Conversation history | Full user conversation history | **Contains only the prompt as a single message** |
| CLAUDE.md | Injected via project context | Same |

### 5.3 Important: Sub-Agent Does Not Inherit Main Agent's Conversation History

This is a core design decision. The Sub-Agent's message list starts from scratch, with only:

```typescript
const messages: MessageType[] = [createUserMessage(prompt)]
```

Therefore, the main Agent needs to provide sufficient context information in the `prompt` to enable the Sub-Agent to complete the task independently. The system prompt (`prompt.ts:34`) also explicitly states this:

> "Each agent invocation is stateless. You will not be able to send additional messages to the agent... Therefore, your prompt should contain a highly detailed task description."

## 6. Tools Available to Sub-Agents

### 6.1 Tool Filtering Logic

```typescript
// src/tools/AgentTool/prompt.ts:11-18
export async function getAgentTools(dangerouslySkipPermissions: boolean): Promise<Tool[]> {
  // No recursive agents, yet..
  return (
    await (dangerouslySkipPermissions ? getTools() : getReadOnlyTools())
  ).filter(_ => _.name !== AgentTool.name)  // Filter out self to prevent recursion
}
```

### 6.2 Default Mode (Read-only)

| Tool | Internal Name | Function |
|------|----------|------|
| Glob | `Glob` | File pattern search |
| Grep | `Grep` | Text content search |
| FileRead (View) | `View` | Read file contents |
| LS | `LS` | List directory |
| NotebookRead | `NotebookRead` | Read Jupyter Notebook |
| Think | `Think` | Internal thinking (no external side effects) |

### 6.3 Dangerous Mode (`dangerouslySkipPermissions`)

When `--dangerously-skip-permissions` is enabled, Sub-Agents can access all tools (except `AgentTool` itself), including Bash, FileEdit, FileWrite, and other write tools.

### 6.4 Recursion Prevention

```typescript
.filter(_ => _.name !== AgentTool.name)  // Explicitly remove self
```

The comment `"No recursive agents, yet.."` indicates this is an intentional limitation that may be relaxed in the future.

## 7. Communication Between Main Agent and Sub-Agent

### 7.1 Main Agent to Sub-Agent (Input)

Passed through the `prompt` parameter, which is a plain text string. The main Agent needs to describe:
- The specific task to execute
- Keywords or files to search for
- Expected return information format

### 7.2 Sub-Agent to Main Agent (Output)

The Sub-Agent communicates with the main Agent through two message types:

#### Progress Messages (Intermediate Progress)

```typescript
yield {
  type: 'progress',
  content: AssistantMessage,          // Current Claude response
  normalizedMessages: NormalizedMessage[],  // Normalized message history
  tools: Tool[],                      // Available tool list
}
```

Progress messages are used for **real-time UI display** and are not passed back to the main Agent's message history.

#### Result Messages (Final Result)

```typescript
// AgentTool.tsx:177-184
const data = lastMessage.message.content.filter(_ => _.type === 'text')
yield {
  type: 'result',
  data,                                    // TextBlock[] raw text blocks
  resultForAssistant: this.renderResultForAssistant(data),  // Serialized text
  normalizedMessages,
  tools,
}
```

This result is ultimately converted to a `tool_result` message by `query.ts`:

```typescript
// query.ts:449-461
yield createUserMessage([{
  type: 'tool_result',
  content: result.resultForAssistant,  // Sub-Agent's final text
  tool_use_id: toolUseID,
}])
```

### 7.3 Complete Information Flow Diagram

```text
  User            Main Agent        Sub-Agent        Claude API        Read-only Tools
   │                │                  │                │                │
   │ "Find all      │                  │                │                │
   │  config-related │                  │                │                │
   │  files"         │                  │                │                │
   │───────────────▶│                  │                │                │
   │                │                  │                │                │
   │                │ Decides to use   │                │                │
   │                │ dispatch_agent   │                │                │
   │                │                  │                │                │
   │                │ ═══════ Sub-Agent Lifecycle Start ═══════         │
   │                │                  │                │                │
   │                │ dispatch_agent({ │                │                │
   │                │  prompt: "Search │                │                │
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
   │                │                  │  Match results  │                │
   │                │◁ ─ ─ ─ ─ ─ ─ ─ ─│ progress        │                │
   │                │                  │ (UI display)    │                │
   │                │                  │                │                │
   │                │                  │ query([prompt,  │                │
   │                │                  │  grep results], │                │
   │                │                  │  ...)           │                │
   │                │                  │───────────────▶│                │
   │                │                  │◁───────────────│                │
   │                │                  │ tool_use:       │                │
   │                │                  │ FileRead        │                │
   │                │                  │ ("config.ts")   │                │
   │                │                  │                │                │
   │                │                  │ FileRead("config.ts")           │
   │                │                  │───────────────────────────────▶│
   │                │                  │◁──────────────────────────────│
   │                │                  │  File contents  │                │
   │                │◁ ─ ─ ─ ─ ─ ─ ─ ─│ progress        │                │
   │                │                  │ (UI display)    │                │
   │                │                  │                │                │
   │                │                  │ query([prompt,  │                │
   │                │                  │  grep results,  │                │
   │                │                  │  file contents],│                │
   │                │                  │  ...)           │                │
   │                │                  │───────────────▶│                │
   │                │                  │◁───────────────│                │
   │                │                  │  Final text     │                │
   │                │                  │  summary        │                │
   │                │                  │                │                │
   │                │ ═══════ Sub-Agent Lifecycle End ═══════            │
   │                │                  │                │                │
   │                │◁─────────────────│                │                │
   │                │ result: "Found   │                │                │
   │                │ the following    │                │                │
   │                │ config files..." │                │                │
   │                │                  │                │                │
   │                │ Received         │                │                │
   │                │ tool_result      │                │                │
   │                │ Continue         │                │                │
   │                │ processing       │                │                │
   │                │                  │                │                │
   │◁───────────────│                  │                │                │
   │ "Based on the  │                  │                │                │
   │  search results,│                  │                │                │
   │  the project    │                  │                │                │
   │  has these      │                  │                │                │
   │  config files.."│                  │                │                │
   │                │                  │                │                │
```

## 8. Concurrent Execution Mechanism

### 8.1 Multi Sub-Agent Concurrency

The main Agent can call multiple `dispatch_agent` instances **simultaneously in a single message**, and they will be executed concurrently:

```typescript
// query.ts:184-201 - When all tools are read-only, use concurrent execution
if (toolUseMessages.every(msg =>
  toolUseContext.options.tools.find(t => t.name === msg.name)?.isReadOnly()
)) {
  yield* runToolsConcurrently(toolUseMessages, ...)  // Concurrent
} else {
  yield* runToolsSerially(toolUseMessages, ...)      // Serial
}
```

Since `AgentTool.isReadOnly()` returns `true`, multiple Sub-Agents are always executed concurrently.

### 8.2 Concurrency Limit

```typescript
// query.ts:68
const MAX_TOOL_USE_CONCURRENCY = 10  // Maximum 10 simultaneous
```

### 8.3 Concurrency Implementation (Generator Racing)

```typescript
// utils/generators.ts:22-62
export async function* all<A>(
  generators: AsyncGenerator<A, void>[],
  concurrencyCap = Infinity,
): AsyncGenerator<A, void> {
  // Maintains an active pool of size concurrencyCap
  // Uses Promise.race to wait for the first to complete
  // Replenishes from waiting queue as one completes
  // Results yielded in completion order (input order not guaranteed)
}
```

## 9. ArchitectTool: Another Type of Sub-Agent

Besides `AgentTool`, the codebase also contains an `ArchitectTool`, which is also a Sub-Agent pattern but with the following differences:

| Comparison | AgentTool | ArchitectTool |
|--------|-----------|---------------|
| Internal name | `dispatch_agent` | `Architect` |
| User-visible name | Task | Architect |
| Enabled by default | Yes | **No** (requires configuration to enable) |
| Input parameters | `prompt` | `prompt` + `context` (optional) |
| Available tools | Read-only toolset | FS exploration toolset (includes Bash, FileWrite) |
| System prompt | Generic Agent prompt | Architect-specific prompt |
| Streaming progress | Yes (yield progress) | No (waits for completion before returning) |
| Implementation | Async generator + streaming | `lastX()` waits for final result |

```typescript
// ArchitectTool.tsx:20-27
const FS_EXPLORATION_TOOLS: Tool[] = [
  BashTool, LSTool, FileReadTool, FileWriteTool, GlobTool, GrepTool,
]

// ArchitectTool.tsx:71
const lastResponse = await lastX(query(...))  // Directly waits for final result
```

## 10. Logging System

Sub-Agent messages are logged to independent **sidechain** logs to avoid mixing with the main Agent's logs:

```typescript
// AgentTool.tsx:80-82
const getSidechainNumber = memoize(() =>
  getNextAvailableLogSidechainNumber(messageLogName, forkNumber),
)

// AgentTool.tsx:107-112
overwriteLog(
  getMessagesPath(messageLogName, forkNumber, getSidechainNumber()),
  messages.filter(_ => _.type !== 'progress'),  // Don't log progress messages
)
```

## 11. Design Summary

### Advantages

1. **Safety**: Read-only by default, Sub-Agents cannot modify files, reducing risk
2. **Simplicity**: Stateless design avoids complex session management
3. **Efficiency**: Supports concurrent execution of multiple Sub-Agents, improving search efficiency
4. **Isolation**: Independent log sidechains don't pollute the main conversation

### Limitations

1. **Single-level nesting**: Sub-Agents cannot recursively create their own Sub-Agents
2. **No conversation history**: Sub-Agents cannot perceive the main Agent's conversation context
3. **Stateless**: Cannot append instructions to an already running Sub-Agent
4. **Read-only by default**: Cannot perform write operations (for safety reasons)

### Comparison with Latest Claude Code Version

See Section 12 below for a detailed comparison analysis.

---

## 12. v0.2.8 vs Latest Version Sub-Agent System Comparison

> The following comparison is based on the actual Task tool specifications of the latest Claude Code version (2025-2026 iteration), compared against the v0.2.8 source code.

### 12.1 Overall Evolution Direction

The v0.2.8 Sub-Agent was a **prototype-level implementation** -- single type, read-only, stateless, non-recoverable. The latest version has evolved into a **complete multi-type Agent dispatch framework**, supporting specialized division of labor, background execution, session recovery, model selection, and other enterprise-grade features.

```text
  ┌──────────────────────────────────────────────────────────────────┐
  │                   v0.2.8 - Monolithic Agent                      │
  │                                                                  │
  │                      ┌──────────┐                                │
  │                      │ Main     │                                │
  │                      │ Agent    │                                │
  │                      └──┬────┬──┘                                │
  │       dispatch_agent    │    │  Architect                        │
  │       (prompt as only   │    │  (experimental, disabled          │
  │        parameter)       │    │   by default)                     │
  │                         ▼    ▼                                   │
  │           ┌──────────────┐  ┌─────────────────┐                  │
  │           │ Generic      │  │ Architect Agent │                  │
  │           │ Sub-Agent    │  └─────────────────┘                  │
  │           │ (read-only   │                                       │
  │           │  tools)      │                                       │
  │           └──────────────┘                                       │
  └──────────────────────────────────────────────────────────────────┘

  ┌──────────────────────────────────────────────────────────────────┐
  │           Latest Version - Multi-type Agent Dispatch Framework   │
  │                                                                  │
  │                      ┌──────────┐                                │
  │                      │ Main     │                                │
  │                      │ Agent    │                                │
  │                      └────┬─────┘                                │
  │                           │ subagent_type                        │
  │                           ▼                                      │
  │                    ┌─────────────┐                                │
  │                    │ Agent       │                                │
  │                    │ Router      │                                │
  │                    └──┬──┬──┬──┬─┘                                │
  │          ┌────────────┘  │  │  └─────────────┐                   │
  │          │     ┌─────────┘  └──────┐         │                   │
  │          ▼     ▼                   ▼         ▼                   │
  │  ┌────────┐ ┌─────────┐    ┌────────┐ ┌───────────────┐         │
  │  │ Bash   │ │ Explore │    │ Plan   │ │general-purpose│         │
  │  │ Agent  │ │ Agent   │    │ Agent  │ │ All-around    │         │
  │  │ Command│ │ Code    │    │ Archi- │ │ Agent         │         │
  │  │ exec   │ │ explor- │    │ tecture│ └───────┬───────┘         │
  │  │ expert │ │ ation   │    │ design │         │                  │
  │  └───┬────┘ │ expert  │    └────────┘         │                  │
  │      :      └───┬─────┘                       │                  │
  │      : run_in_  : resume:     model: haiku/   │                  │
  │      : back-    : agentId     sonnet/opus     │                  │
  │      : ground   :             ................▶│                  │
  │      ▼          ▼                                                │
  │  ┌────────┐ ┌──────────┐     More types:                        │
  │  │ Back-  │ │ Session  │     -- claude-code-guide (doc helper)  │
  │  │ ground │ │ recovery │     -- statusline-setup (config expert)│
  │  │ exec   │ └──────────┘     -- workflow-dsl-generator          │
  │  └────────┘                     (DSL generator)                 │
  └──────────────────────────────────────────────────────────────────┘
```

### 12.2 Parameter Comparison

| Parameter | v0.2.8 | Latest Version | Change Description |
|------|--------|--------|----------|
| `prompt` | Only parameter | Retained | Task description |
| `description` | None | **New** | 3-5 word short summary for UI display |
| `subagent_type` | None | **New** | Specifies Agent type (core improvement) |
| `model` | Fixed Opus | **New** | Optional `sonnet`/`opus`/`haiku`, supports model selection by task complexity |
| `max_turns` | Unlimited | **New** | Limits maximum turns, prevents Agent infinite loops |
| `run_in_background` | Not supported | **New** | Background execution, doesn't block main Agent |
| `resume` | Not supported | **New** | Resume previous Agent session via agentId |

### 12.3 Agent Type System (The Most Critical Improvement)

v0.2.8 had only one generic `dispatch_agent`, using the same toolset and prompt for all tasks. The latest version introduces **specialized Agent types**, each with independent toolsets and behavioral specifications:

| Agent Type | Responsibility | Available Tools | Special Capabilities |
|------------|------|----------|----------|
| **Bash** | Command execution (git, npm, etc.) | Bash | Focused on terminal operations |
| **Explore** | Quick code exploration | All except Task/Edit/Write/NotebookEdit | Supports thoroughness levels: quick/medium/very thorough |
| **Plan** | Architecture design and implementation planning | All except Task/Edit/Write/NotebookEdit | Returns step-by-step plans, considers architectural trade-offs |
| **general-purpose** | Complex multi-step tasks | All tools (`*`) | Most versatile, can read and write |
| **claude-code-guide** | Claude Code usage guide | Glob/Grep/Read/WebFetch/WebSearch | Focused on documentation and knowledge retrieval |
| **statusline-setup** | Status bar configuration | Read/Edit | Only modifies configuration files |
| **workflow-dsl-generator** | Workflow DSL generation | Write/Edit | Focused on DSL file generation |

Comparison with v0.2.8:

```
v0.2.8:  dispatch_agent → [read-only toolset] → can only search and read
Latest:  Task(Bash)     → [Bash]              → focused on command execution
         Task(Explore)  → [search+read]       → focused on code exploration
                                                 (similar to old version but more refined)
         Task(Plan)     → [search+read]       → focused on architecture design
                                                 (replaces ArchitectTool)
         Task(general)  → [all tools]         → can modify files!
                                                 (breaks old version's read-only limit)
```

### 12.4 Background Execution Capability

**v0.2.8:** Sub-Agents always block the main Agent, must wait for completion to continue.

**Latest version:** Supports `run_in_background: true`:

```
Main Agent initiates Task(run_in_background=true)
    │
    ├─→ Sub-Agent runs independently in background
    │       ↓
    │   Results written to output_file
    │
    ├─→ Main Agent continues other work (not blocked)
    │
    └─→ Later reads output_file with Read tool to get results
```

This means the main Agent can launch multiple background tasks simultaneously while continuing to interact with the user, greatly improving parallel efficiency.

### 12.5 Session Recovery Capability

**v0.2.8:** Each invocation is completely stateless -- "Each agent invocation is stateless."

**Latest version:** Supports resuming previous Agents via `resume: agentId`:

```
First call: Task(prompt="Analyze auth module") → agentId: "abc123"
    ↓
Agent returns initial results
    ↓
Second call: Task(resume="abc123", prompt="Continue deep analysis of OAuth part")
    ↓
Agent continues work with full previous context
```

This solves the fundamental limitation in v0.2.8 where Sub-Agents could not receive additional instructions. Agents can now complete complex tasks progressively across multiple invocations.

### 12.6 Context Inheritance Improvements

**v0.2.8:** Sub-Agents could not see the main Agent's conversation history at all, only the prompt.

**Latest version:** Some Agent types are marked as "access to current context," able to see the full conversation history:

> "Agents with 'access to current context' can see the full conversation history before the tool call. When using these agents, you can write concise prompts that reference earlier context (e.g., 'investigate the error discussed above') instead of repeating information."

This is a major improvement -- the main Agent no longer needs to redundantly copy all context into the prompt.

### 12.7 Model Selection

**v0.2.8:** Fixed to `getSlowAndCapableModel()` (Opus level).

**Latest version:** Supports model selection by task complexity:

| Model | Use Case | Cost/Latency |
|------|----------|-----------|
| `haiku` | Quick, simple tasks | Lowest |
| `sonnet` | Medium complexity | Medium |
| `opus` | Complex reasoning tasks | Highest |

> "Prefer haiku for quick, straightforward tasks to minimize cost and latency."

### 12.8 Evolution of Usage Strategies

**v0.2.8 usage guidance (prompt.ts):**
- Use for keyword searches ("config", "logger")
- Don't use for exact file path lookups
- Don't use for exact class definition searches
- Can run multiple concurrently

**Latest version usage guidance:**
- Fine-grained Agent type matching (Explore for exploration, Bash for commands, Plan for planning)
- Use Glob/Grep directly for simple searches, don't start an Agent (avoid overuse)
- Background execution for long-running tasks
- Resume previous Agents rather than creating new ones
- Some Agent types recommend **proactive use**, not requiring explicit user request

### 12.9 Complete Evolution Comparison Table

```text
       v0.2.8 Limitations                     Latest Version Improvements
  ┌─────────────────────┐                ┌──────────────────────────────┐
  │                     │                │                              │
  │  Single type        │── Evolved ───▶│  7+ Agent types              │
  │                     │                │                              │
  │  Read-only tools    │── Evolved ───▶│  Tools assigned by type      │
  │                     │                │  (general-purpose can write) │
  │                     │                │                              │
  │  Completely         │── Evolved ───▶│  Recoverable sessions        │
  │  stateless          │                │  (resume agentId)            │
  │                     │                │                              │
  │  Synchronous        │── Evolved ───▶│  Background execution        │
  │  blocking           │                │  support                     │
  │                     │                │  (run_in_background)         │
  │                     │                │                              │
  │  Fixed model        │── Evolved ───▶│  Dynamic model selection     │
  │                     │                │  (haiku/sonnet/opus)         │
  │                     │                │                              │
  │  No context         │── Evolved ───▶│  Some types can inherit      │
  │  inheritance        │                │  main Agent conversation     │
  │                     │                │  history                     │
  │                     │                │                              │
  │  Single-level       │── Unchanged ─▶│  Still single-level          │
  │  nesting            │                │  nesting                     │
  │                     │                │                              │
  └─────────────────────┘                └──────────────────────────────┘
```

### 12.10 Unchanged Design Decisions

Despite numerous improvements, the following core designs remain consistent across both versions:

1. **Single-level nesting**: Sub-Agents still cannot create their own Sub-Agents (the v0.2.8 comment "No recursive agents, yet.." has not been relaxed to this day)
2. **Tool call mechanism**: The underlying mechanism is still the Claude API's tool_use mechanism
3. **Result serialization**: Sub-Agent final output is still serialized as `tool_result` returned to the main Agent
4. **Concurrent execution**: Multiple Sub-Agents can still be launched concurrently
5. **Results not directly visible to user**: Sub-Agent return results are not directly visible to users; the main Agent needs to relay them

### 12.11 Summary

From v0.2.8 to the latest version, Claude Code's Sub-Agent system has undergone a qualitative transformation from a **"generic read-only search assistant"** to a **"specialized multi-type Agent dispatch framework."** The three most critical improvements are:

1. **Specialized division of labor** (`subagent_type`) -- Different tasks use different types of Agents, with tools and prompts optimized for each purpose
2. **Stateful recovery** (`resume`) -- Breaks the stateless limitation, Agents can maintain memory across invocations
3. **Background execution** (`run_in_background`) -- From synchronous blocking to asynchronous non-blocking, greatly improving parallel capability
