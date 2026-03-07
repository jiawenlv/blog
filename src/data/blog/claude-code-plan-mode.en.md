---
title: "Deep Dive into Claude Code Plan Mode"
description: "Analysis of Claude Code Plan Mode implementation, comparing v0.2.8 and v2.x evolution"
pubDatetime: 2026-02-18T10:00:00Z
translationKey: "claude-code-plan-mode"
lang: en
tags:
  - claude-code
  - AI
---

# Deep Dive into Claude Code Plan Mode

> Based on analysis of `sources/claude-code` (v0.2.8 source code), with comparisons to the current version (v2.x) Plan Mode

## 1. Overview

Claude Code's "Plan Mode" is a **restricted execution mode** designed to separate "thinking/planning" from "execution/modification." The core idea is: in Plan Mode, Claude can only **explore and analyze** the codebase, output an implementation plan for user review, and only enter the execution phase after receiving user approval.

In v0.2.8, this concept was implemented through **ArchitectTool** (a tool-level prototype). In subsequent v1.x/v2.x versions, it evolved into a complete **system-level Plan Mode**, equipped with dedicated `EnterPlanMode` / `ExitPlanMode` tools.

## 2. Evolution History

```
v0.2.8 (Research Preview)        v1.x+                    v2.x (Current)
┌─────────────────────┐    ┌───────────────────┐    ┌────────────────────────┐
│   ArchitectTool     │    │  Plan Mode v1     │    │   Plan Mode v2         │
│   (Tool-level       │ →  │  (System-level    │ →  │   (Mature system mode) │
│    prototype)       │    │   mode)           │    │   - Auto-suggest entry │
│   - Sub-agent       │    │  - EnterPlanMode  │    │   - Permission         │
│     approach        │    │  - ExitPlanMode   │    │     pre-declaration    │
│   - Manual trigger  │    │  - Tool whitelist │    │   - Task integration   │
│   - Requires CLI    │    │                   │    │                        │
│     flag            │    │                   │    │                        │
└─────────────────────┘    └───────────────────┘    └────────────────────────┘
```

## 3. v0.2.8: ArchitectTool (Plan Mode Prototype)

### 3.1 Overall Architecture

In v0.2.8, Plan functionality was implemented through `ArchitectTool`, an independent **sub-agent tool** (not a system-level mode).

**Key source code locations:**
- `src/tools/ArchitectTool/ArchitectTool.tsx` — Tool implementation
- `src/tools/ArchitectTool/prompt.ts` — System prompt
- `src/tools.ts` — Tool registration and toggles
- `src/utils/config.ts` — Configuration definitions
- `src/entrypoints/cli.tsx` — CLI entry point, `--enable-architect` flag

### 3.2 ArchitectTool Workflow

```text
User              Claude (Main Conversation)  ArchitectTool (Sub-agent)    Claude API
 │                     │                        │                       │
 │  Submit task        │                        │                       │
 │  requirement        │                        │                       │
 │────────────────────▶│                        │                       │
 │                     │ Determines planning    │                       │
 │                     │ is needed              │                       │
 │                     │ Calls ArchitectTool    │                       │
 │                     │  passes {prompt,       │                       │
 │                     │   context}             │                       │
 │                     │───────────────────────▶│                       │
 │                     │                        │ [Uses independent     │
 │                     │                        │  ARCHITECT_SYSTEM_    │
 │                     │                        │  PROMPT]              │
 │                     │                        │ [Limited to FS_       │
 │                     │                        │  EXPLORATION_TOOLS]   │
 │                     │                        │  Queries with         │
 │                     │                        │  restricted toolset   │
 │                     │                        │──────────────────────▶│
 │                     │                        │                       │
 │                     │              ┌─────────┤  Explore codebase     │
 │                     │              │         │  (loop)               │
 │                     │              │         │◀─ Return tool calls ──│
 │                     │              │         │  Execute read-only    │
 │                     │              │         │  tools                │
 │                     │              │         │  (Read/Glob/Grep/Ls)  │
 │                     │              │         │── Submit tool results▶│
 │                     │              └────────▶│                       │
 │                     │                        │                       │
 │                     │                        │◀── Return final plan─│
 │                     │◀── Return plan text ───│                       │
 │◀── Display plan ────│                        │                       │
 │                     │                        │                       │
 │    [User decides whether to proceed]         │                       │
```

### 3.3 Core Implementation Analysis

#### 3.3.1 Tool Definition and Registration

```typescript
// src/tools.ts
export const getTools = memoize(
  async (enableArchitect?: boolean): Promise<Tool[]> => {
    const tools = [...getAllTools(), ...(await getMCPTools())]
    // ArchitectTool is disabled by default, requires explicit enabling
    if (enableArchitect) {
      tools.push(ArchitectTool)
    }
    const isEnabled = await Promise.all(tools.map(tool => tool.isEnabled()))
    return tools.filter((_, i) => isEnabled[i])
  },
)
```

**Two ways to enable:**

1. **CLI flag**: `claude --enable-architect` (or `-ea`)
2. **Project configuration**: Set `enableArchitectTool: true` in `ProjectConfig`

```typescript
// src/entrypoints/cli.tsx (line 384-385)
const [tools, mcpClients] = await Promise.all([
  getTools(enableArchitect ?? getCurrentProjectConfig().enableArchitectTool),
  getClients(),
])
```

#### 3.3.2 Restricted Toolset

ArchitectTool internally only allows file exploration-related tools:

```typescript
// src/tools/ArchitectTool/ArchitectTool.tsx
const FS_EXPLORATION_TOOLS: Tool[] = [
  BashTool,      // Shell commands (can run ls, find, etc.)
  LSTool,        // Directory listing
  FileReadTool,  // File reading
  FileWriteTool, // File writing (⚠️ Note: write tool is included)
  GlobTool,      // File pattern matching
  GrepTool,      // Content search
]
```

> **Note**: `FileWriteTool` is included in the exploration toolset, likely for writing plan files. However, `FileEditTool` is excluded, indicating the design intent is to prevent modifications to existing files.

During tool calls, the whitelist is applied by filtering from currently available tools:

```typescript
// ArchitectTool.tsx (line 67-69)
const allowedTools = (toolUseContext.options.tools ?? []).filter(_ =>
  FS_EXPLORATION_TOOLS.map(_ => _.name).includes(_.name),
)
```

#### 3.3.3 Independent System Prompt

ArchitectTool uses a completely independent system prompt rather than inheriting the main conversation's prompt:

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

**Core constraints are implemented through prompt engineering:**
- Role positioning: Software architect (not programmer)
- Output format: Implementation plan (not code)
- Explicit prohibition: No code writing, no modification tools, no asking whether to execute

#### 3.3.4 Sub-Agent Execution Mechanism

ArchitectTool creates an **independent conversation loop** (sub-agent), isolated from the main conversation:

```typescript
// ArchitectTool.tsx (line 57-93)
async *call({ prompt, context }, toolUseContext, canUseTool) {
    // 1. Build user message
    const content = context
      ? `<context>${context}</context>\n\n${prompt}`
      : prompt
    const messages: Message[] = [createUserMessage(content)]

    // 2. Filter allowed tools
    const allowedTools = (toolUseContext.options.tools ?? []).filter(_ =>
      FS_EXPLORATION_TOOLS.map(_ => _.name).includes(_.name),
    )

    // 3. Start independent query loop
    const lastResponse = await lastX(
      query(
        messages,
        [ARCHITECT_SYSTEM_PROMPT],  // Uses Architect-specific prompt
        await getContext(),
        canUseTool,
        {
          ...toolUseContext,
          options: { ...toolUseContext.options, tools: allowedTools },
        },
      ),
    )

    // 4. Return plan text
    const data = lastResponse.message.content.filter(_ => _.type === 'text')
    yield {
      type: 'result',
      data,
      resultForAssistant: this.renderResultForAssistant(data),
    }
}
```

### 3.4 v0.2.8 Complete Tool Comparison Table

| Tool | Available in Main Conversation | Available in ArchitectTool Sub-agent | Read-only |
|------|------|------|------|
| AgentTool | Yes | No | Yes |
| BashTool | Yes | Yes | No |
| GlobTool | Yes | Yes | Yes |
| GrepTool | Yes | Yes | Yes |
| LSTool | Yes | Yes | Yes |
| FileReadTool | Yes | Yes | Yes |
| **FileEditTool** | Yes | No | No |
| FileWriteTool | Yes | Yes | No |
| NotebookReadTool | Yes | No | Yes |
| NotebookEditTool | Yes | No | No |
| ThinkTool | Yes | No | Yes |
| StickerRequestTool | Yes | No | No |
| ArchitectTool | Yes (requires enabling) | No (no recursion) | Yes |
| MCP Tools | Yes | No | Depends on MCP |

## 4. Current Version (v2.x): System-Level Plan Mode

### 4.1 Architecture Overview

The current version elevates Plan Mode from a "tool-level sub-agent" to a "system-level execution mode," introducing two dedicated tools:

- **`EnterPlanMode`**: Actively request to enter plan mode
- **`ExitPlanMode`**: Complete the plan, submit for user approval

```text
                    ┌─────────────────────────────────┐
                    │       Start Claude Code           │
                    └────────────────┬────────────────┘
                                     ▼
                ┌────────────────────────────────────────┐
                │            Normal Mode                  │
                │  Normal execution                       │
                │  (Read/Write/Edit/Bash...)              │◀─────────────┐
                └──────┬─────────────────────┬───────────┘              │
                       │                     │                          │
          EnterPlanMode│(user approves)      │ Task complete            │
                       ▼                     ▼                          │
                ┌────────────────────────┐  [End]                      │
                │       Plan Mode        │                              │
                │  - Explore code        │                              │
                │   (Read/Glob/Grep/Bash)│                              │
                │  - Write plan files    │                              │
                │  - AskUserQuestion     │──── ExitPlanMode            │
                │   (clarify needs)      │     (user approves) ────────┘
                │                        │──── User rejects plan ──────┘
                └────────────────────────┘
```

### 4.2 Trigger Conditions for Entering Plan Mode

Claude will **proactively suggest** entering Plan Mode in the following scenarios:

1. **New feature implementation** — Requires architectural decisions
2. **Multiple valid approaches** — Requires user selection
3. **Code modifications** — Affects existing behavior
4. **Architectural decisions** — Technology selection
5. **Multi-file changes** — Involves 2-3+ files
6. **Unclear requirements** — Needs exploration before understanding
7. **User preference related** — Multiple possible implementation approaches

**Scenarios where Plan Mode should NOT be entered:**
- Single-line or minor changes (typos, obvious bugs)
- Well-defined single function additions
- Pure research/exploration tasks

### 4.3 Tool Restrictions in Plan Mode

```text
┌─────────────────────────────────┐  ┌──────────────────────────┐  ┌──────────────────────────┐
│   Plan Mode Available Tools     │  │  Plan Mode Disabled [✗]  │  │  Plan Mode Exclusive     │
│                                 │  │                          │  │                          │
│  - Read     File reading        │  │  ✗ Edit     File edit    │  │  ✓ ExitPlanMode          │
│  - Glob     File search         │  │  ✗ Write    File write   │  │    Exit plan mode        │
│  - Grep     Content search      │  │  ✗ NotebookEdit          │  │                          │
│  - Bash     Command execution   │  │           Notebook edit  │  └──────────────────────────┘
│  - WebFetch Web fetch           │  │                          │
│  - WebSearch Web search         │  └──────────────────────────┘
│  - AskUserQuestion User input   │
│  - Task     Sub-agent           │
└─────────────────────────────────┘
```

### 4.4 Complete Plan Mode Workflow

```text
User              Claude Code              Plan File          Claude API
 │                     │                      │                  │
 │  Submit             │                      │                  │
 │  implementation     │                      │                  │
 │  task               │                      │                  │
 │────────────────────▶│                      │                  │
 │                     │ Evaluate task         │                  │
 │                     │ complexity            │                  │
 │                     │                      │                  │
 │          ┌──────────┴──────────┐           │                  │
 │          │ Task needs planning?│           │                  │
 │          └──┬──────────────┬───┘           │                  │
 │         [Yes]              │[No]           │                  │
 │             │              │               │                  │
 │◀─ EnterPlanMode ──────────│               │                  │
 │── Approve entering ──────▶│               │                  │
 │   Plan Mode               │               │                  │
 │             │              │               │                  │
 │             │ [Enter restricted mode: disable Edit/Write/NotebookEdit]
 │             │              │               │                  │
 │             │ ── Plan Mode Exploration Phase ──               │
 │             │  Glob/Grep search codebase   │                  │
 │             │  Read key files              │                  │
 │             │  Bash run analysis commands   │                  │
 │             │              │               │                  │
 │             │  (If requirements unclear)   │                  │
 │◀─ AskUserQuestion ────────│               │                  │
 │   to clarify requirements │               │                  │
 │── Provide clarification ─▶│               │                  │
 │             │              │               │                  │
 │             │  Write implementation plan ─▶│                  │
 │             │              │               │                  │
 │◀─ ExitPlanMode (with permission pre-declaration)             │
 │             │              │               │                  │
 │     ┌───────┴───────┐      │               │                  │
 │     │ User approves? │      │               │                  │
 │     └──┬─────────┬──┘      │               │                  │
 │    [Approve]  [Reject]     │               │                  │
 │        │          │        │               │                  │
 │        │ [Restore normal mode]             │                  │
 │        │ ── Execution Phase ──             │                  │
 │        │ Edit/Write implement changes      │                  │
 │        │ Bash run tests    │               │                  │
 │        │          │        │               │                  │
 │        │    Rejection or modification      │                  │
 │────────│──▶ feedback       │               │                  │
 │        │    Adjust plan    │               │                  │
 │        │          │        │  Direct       │                  │
 │        │          │        │  execution    │                  │
 │        │          │        │ (skip Plan    │                  │
 │        │          │        │  Mode)        │                  │
```

### 4.5 ExitPlanMode Permission Pre-Declaration Mechanism

`ExitPlanMode` supports an `allowedPrompts` parameter, allowing pre-declaration of permissions needed during the execution phase:

```typescript
// ExitPlanMode parameter structure
{
  allowedPrompts: [
    { tool: "Bash", prompt: "run tests" },
    { tool: "Bash", prompt: "install dependencies" }
  ]
}
```

This solves a key UX problem: **avoiding frequent permission confirmation prompts during the execution phase**. Users authorize all needed operations at once when approving the plan.

### 4.6 Plan Agent in the Task Tool

The current version's Task tool also provides a dedicated **Plan sub-agent type**:

```
Task(subagent_type="Plan")
```

This Plan sub-agent has the following characteristics:
- Role: Software architect
- Available tools: All tools except Task, ExitPlanMode, Edit, Write, NotebookEdit
- Output: Step-by-step implementation plan, identifies key files, considers architectural trade-offs

## 5. Architecture Comparison Analysis

### 5.1 v0.2.8 vs Current Version

```text
┌─────────────────────────────────────────────────┐
│            v0.2.8 ArchitectTool                  │
│                                                  │
│  ┌────────┐  Tool call  ┌──────────────────────┐│
│  │  Main  │────────────▶│ ArchitectTool        ││
│  │ convo  │◀────────────│  sub-agent           ││
│  └────────┘ Return plan │  (independent loop)  ││
│                         │                      ││
│                         │──▶ Claude API        ││
│                         │                      ││
│                         │···▶ FS_EXPLORATION_  ││
│                         │     TOOLS (restricted ││
│                         │     toolset)          ││
│                         └──────────────────────┘│
└─────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────┐
│              v2.x Plan Mode                      │
│                                                  │
│  ┌─────────────┐  EnterPlanMode  ┌───────────┐  │
│  │   Main      │──────────────▶│  Main      │  │
│  │   convo     │◀──────────────│  convo     │  │
│  │ Normal Mode │  ExitPlanMode  │ Plan Mode  │  │
│  └──────┬──────┘                │···▶ Tool   │  │
│         │                       │  restriction│  │
│         │  Read plan            │  layer      │  │
│         │       ┌──────────┐   │  (disable   │  │
│         └──────▶│ Plan file │◀──│ Edit/Write)│  │
│                 └──────────┘   └───────────┘  │
└─────────────────────────────────────────────────┘
```

| Dimension | v0.2.8 ArchitectTool | v2.x Plan Mode |
|------|---------------------|----------------|
| **Implementation level** | Tool-level (sub-agent) | System-level (mode switching) |
| **Context** | Independent conversation (cannot see main conversation history) | Shares main conversation context |
| **Trigger method** | Claude autonomously decides to call | Claude suggests + user approves |
| **Activation** | Requires `--enable-architect` flag or config | Available by default |
| **System prompt** | Uses independent ARCHITECT_SYSTEM_PROMPT | Main prompt + Plan Mode supplementary constraints |
| **Tool restriction** | Filtered via `allowedTools` | Controlled via system-level tool availability |
| **Write capability** | Yes (includes FileWriteTool) | No (plan files written via special mechanism) |
| **User interaction** | No intermediate interaction | Supports AskUserQuestion |
| **Permission pre-declaration** | No | Yes (allowedPrompts) |
| **Plan storage** | Only in messages | Written to independent plan file |
| **Plan approval** | No formal approval process | ExitPlanMode triggers approval |

### 5.2 Key Architectural Differences

#### Context Isolation vs Context Sharing

```text
┌─────────────────────────────────────┐  ┌─────────────────────────────────────┐
│   v0.2.8 - Context Isolation        │  │    v2.x - Context Sharing           │
│                                     │  │                                     │
│  ┌──────────────┐                   │  │  ┌──────────────┐                   │
│  │ Main convo   │                   │  │  │ Main convo   │                   │
│  │ context      │                   │  │  │ context      │                   │
│  │ 100+ messages│──▶ ArchitectTool  │  │  │ 100+ messages│◀──▶ Plan Mode    │
│  └──────────────┘                   │  │  └──────────────┘     (full access) │
│         ▲              │            │  │                       (remembers    │
│         ╳              ▼            │  │                        prior        │
│    (invisible)  ┌──────────────┐    │  │                        discussion)  │
│                 │ Sub-agent    │    │  └─────────────────────────────────────┘
│                 │ context      │    │
│                 │ Only prompt+ │    │
│                 │ context      │    │
│                 └──────────────┘    │
└─────────────────────────────────────┘
```

The isolation design in v0.2.8 means the ArchitectTool sub-agent **cannot leverage understanding accumulated from previous conversations**, starting from scratch each time. The v2.x shared context mode allows Plan Mode to fully utilize conversation history.

#### Tool Restriction Implementation

v0.2.8 implements tool restrictions through **runtime filtering**:

```typescript
// v0.2.8: Filter inside sub-agent
const allowedTools = (toolUseContext.options.tools ?? []).filter(_ =>
  FS_EXPLORATION_TOOLS.map(_ => _.name).includes(_.name),
)
```

v2.x implements through **system-level tool declarations**, directly removing unavailable tools from the tool list so the model never "sees" disabled tools.

## 6. Integration of the Underlying Query Loop with Plan Mode

### 6.1 Core Query Loop (`src/query.ts`)

Whether in Normal Mode or Plan Mode, the underlying query loop remains consistent:

```text
┌──────────┐
│ User msg │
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
┌──────────────────────────────┐◀─── Recursive query call ◀──┐
│ querySonnet - Call Claude API │                              │
└────┬─────────────────────────┘                              │
     ▼                                                        │
  ┌──────────┐                                                │
  │ Response │                                                │
  │ type?    │                                                │
  └──┬────┬──┘                                                │
     │    │                                                   │
 [text] [tool_use]                                            │
     │    │                                                   │
     │    ▼                                                   │
     │  ┌──────────┐                                          │
     │  │ Tool     │                                          │
     │  │ type?    │                                          │
     │  └──┬────┬──┘                                          │
     │     │    │                                             │
     │ [read-only] [mutation]                                 │
     │     │    │                                             │
     │     ▼    ▼                                             │
     │  ┌──────┐ ┌──────┐                                    │
     │  │Concur│ │Serial│                                    │
     │  │rent  │ │exec  │                                    │
     │  │exec  │ │      │                                    │
     │  └──┬───┘ └──┬───┘                                    │
     │     └───┬────┘                                        │
     │         ▼                                             │
     │  ┌────────────────────┐                               │
     │  │ Permission check   │                               │
     │  │ canUseTool         │                               │
     │  └──┬──────────┬──────┘                               │
     │  [allow]    [deny]                                    │
     │     │          │                                      │
     │     ▼          ▼                                      │
     │  ┌──────┐  ┌────────┐                                 │
     │  │Exec  │  │Return  │                                 │
     │  │tool  │  │error   │                                 │
     │  └──┬───┘  └──┬─────┘                                 │
     │     └────┬────┘                                       │
     │          ▼                                            │
     │   ┌──────────────┐                                    │
     │   │ Collect tool  │────────────────────────────────────┘
     │   │ results       │
     │   └──────────────┘
     ▼
┌────────┐
│  End   │
└────────┘
```

**Plan Mode differences occur at steps C and G:**
- **Step C**: The system prompt has Plan Mode constraints appended
- **Step G**: Mutation tools (Edit/Write/NotebookEdit) don't exist in the tool list during Plan Mode

### 6.2 Tool Execution Permission Double Check

```text
┌──────────────┐
│ Tool call    │
│ request      │
└──────┬───────┘
       ▼
┌─────────────────┐
│ inputSchema     │
│ validation      │
└──┬───────────┬──┘
 [invalid]   [valid]
   │           │
   ▼           ▼
┌────────────────────────┐  ┌────────────────────┐
│ Return InputValidation │  │ normalizeToolInput  │
│ Error                  │  └────────┬───────────┘
└────────────────────────┘           ▼
                            ┌──────────────────┐
                            │ tool.validateInput│
                            └──┬────────────┬──┘
                           [fail]        [pass]
                              │              │
                              ▼              ▼
                      ┌────────────┐   ┌──────────────┐
                      │ Return     │   │ Plan Mode?   │
                      │ validation │   └──┬────────┬──┘
                      │ error      │      │        │
                      └────────────┘      │        │
                              [yes+mutation] [no/read-only]
                                          │        │
                                          ▼        ▼
                               ┌────────────┐ ┌──────────────────┐
                               │ Tool not in│ │canUseTool        │
                               │ list       │ │permission check  │
                               │ Return "No │ └──┬───────────┬──┘
                               │ such tool" │ [allow]    [deny]
                               └────────────┘    │            │
                                                 ▼            ▼
                                          ┌───────────┐ ┌──────────┐
                                          │tool.call  │ │Return    │
                                          │execute    │ │permission│
                                          └─────┬─────┘ │denied   │
                                                ▼       └──────────┘
                                          ┌──────────┐
                                          │ Return   │
                                          │ result   │
                                          └──────────┘
```

## 7. Design Philosophy and Trade-offs

### 7.1 Why Plan Mode?

| Problem | How Plan Mode Solves It |
|------|-------------------|
| Claude modifies code directly, user cannot pre-review | Forces plan output before execution |
| Side effects of mutation tools are irreversible | Mutation tools disabled in Plan Mode |
| Wrong direction on complex tasks wastes many tokens | Align direction early, reduce rework |
| User cannot control Claude's scope of action | Pre-declare permissions via allowedPrompts |

### 7.2 Key Improvements from ArchitectTool to Plan Mode

1. **Context preservation**: No longer creates independent sub-agent; plan is based on full conversation understanding
2. **User participation**: Introduces `AskUserQuestion`, supporting bidirectional interaction during plan formulation
3. **Plan persistence**: Plans written to independent files, not just in message streams
4. **Approval process**: `ExitPlanMode` provides a formal approval mechanism
5. **Permission pre-declaration**: `allowedPrompts` reduces interruptions during execution phase
6. **Available by default**: No longer requires CLI flags or configuration switches

### 7.3 Architectural Trade-offs

```
Safety ←────────────────────────────────────→ Efficiency
  │                                              │
  │  Plan Mode                                   │
  │  ✓ Prevents accidental modifications         │
  │  ✓ User approval                             │
  │  ✗ More interaction rounds                   │
  │  ✗ Consumes more tokens                      │
  │                                              │
  │                    Normal Mode               │
  │                    ✓ Fast execution           │
  │                    ✓ Fewer interactions       │
  │                    ✗ May go wrong direction   │
  │                    ✗ Risk of irreversible     │
  │                      modifications           │
```

## 8. Summary

Claude Code's Plan Mode has evolved from a **tool-level prototype** to a **system-level feature**:

- **v0.2.8**: `ArchitectTool` served as an optional sub-agent tool, implementing "plan only, don't execute" through an independent system prompt and restricted toolset. Required manual enabling; context was isolated from the main conversation.
- **v2.x**: Plan Mode became a first-class citizen, implementing mode switching through `EnterPlanMode`/`ExitPlanMode` tool pairs, sharing main conversation context, supporting user interaction and permission pre-declaration, and providing a complete plan approval workflow.

The core design principle has remained unchanged: **Separate cognition (thinking) from action (acting), giving users the opportunity to review and approve implementation plans before changes occur.**
