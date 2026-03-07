---
title: "Deep Dive into Codex Tool Call Mechanism"
pubDatetime: 2026-02-24T10:00:00Z
description: "Detailed walkthrough of Codex's complete tool call processing flow based on codex-rs source code"
tags: ["codex", "tool-call", "source-code-analysis"]
lang: en
translationKey: "codex-toolcall"
---

# Deep Dive into Codex Tool Call Mechanism

This document is based on the `codex-rs` (Rust version) source code, providing a detailed walkthrough of Codex's complete tool call processing flow.

## 1. Overall Architecture Overview

Codex's tool call system consists of the following core modules:

```
codex-rs/core/src/
├── tools/
│   ├── spec.rs          # Tool definitions (ToolSpec) & registration
│   ├── registry.rs      # Tool registry & Handler trait
│   ├── router.rs        # Tool router (parse model output → ToolCall)
│   ├── orchestrator.rs  # Orchestrator (approval → sandbox → execution → retry)
│   ├── parallel.rs      # Parallel tool call runtime
│   ├── context.rs       # Tool call context (Invocation/Payload/Output)
│   ├── events.rs        # Tool event emitting (Begin/End notifications to UI)
│   ├── sandboxing.rs    # Approval & sandbox trait definitions
│   └── handlers/        # Concrete Handler implementations for each tool
│       ├── shell.rs
│       ├── apply_patch.rs
│       ├── mcp.rs
│       ├── read_file.rs
│       ├── grep_files.rs
│       ├── list_dir.rs
│       ├── view_image.rs
│       ├── collab.rs
│       ├── dynamic.rs
│       └── ...
├── codex.rs             # Main loop (run_turn / run_sampling_request)
├── stream_events_utils.rs  # Stream event handling (parsing model output items)
├── client.rs            # API client (build request & send)
├── client_common.rs     # ToolSpec enum definitions & Prompt structure
└── function_tool.rs     # FunctionCallError error types
```

## 2. Complete Flow Overview

```text
┌──────────┐
│User Input │
└────┬─────┘
     │
     ▼
┌─────────────────┐
│ run_turn main    │◄──────────────────────────────────────┐
│ loop             │                                        │
└────┬────────────┘                                        │
     │                                                     │
     ▼                                                     │
┌──────────────────┐                                       │
│ Collect MCP tool │                                       │
│ list             │                                       │
└────┬─────────────┘                                       │
     │                                                     │
     ▼                                                     │
┌──────────────────────────────┐                           │
│ ToolRouter::from_config()    │                           │
│ Build ToolRouter             │                           │
└────┬─────────────────────────┘                           │
     │                                                     │
     ▼                                                     │
┌──────────────────────────────┐                           │
│ Build Prompt                 │                           │
│ (with tools: router.specs()) │                           │
└────┬─────────────────────────┘                           │
     │                                                     │
     ▼                                                     │
┌────────────────────────────────────────┐                 │
│ Serialize to JSON                      │                 │
│ create_tools_json_for_responses_api()  │                 │
└────┬───────────────────────────────────┘                 │
     │                                                     │
     ▼                                                     │
┌────────────────────┐                                     │
│ Send request to    │                                     │
│ LLM API            │                                     │
└────┬───────────────┘                                     │
     │                                                     │
     ▼                                                     │
┌──────────────────┐                                       │
│ Stream receive   │                                       │
│ response         │                                       │
└────┬─────────────┘                                       │
     │ OutputItemDone                                      │
     ▼                                                     │
┌──────────────────────────────┐                           │
│ handle_output_item_done()    │                           │
└────┬─────────────────────────┘                           │
     │                                                     │
     ▼                                                     │
┌──────────────────────────────────┐                       │
│ ToolRouter::build_tool_call()    │                       │
│ Is it a tool call?               │                       │
├──────────┬───────────────────────┘                       │
│ Yes      │ No                                            │
▼          ▼                                               │
┌────────────────┐  ┌────────────────┐                     │
│ Create ToolCall│  │ Handle as text │                     │
│                │  │ message        │                     │
└────┬───────────┘  └────────────────┘                     │
     │                                                     │
     ▼                                                     │
┌────────────────────────────────────┐                     │
│ ToolCallRuntime::handle_tool_call()│                     │
└────┬───────────────────────────────┘                     │
     │                                                     │
     ▼                                                     │
┌──────────────────────────┐                               │
│ ToolRegistry::dispatch() │                               │
└────┬─────────────────────┘                               │
     │                                                     │
     ▼                                                     │
┌──────────────┐                                           │
│ Find Handler │                                           │
├──────┬───────┘                                           │
│Found │ Not found                                         │
▼      ▼                                                   │
┌──────────────────────────┐  ┌───────────────────────────┐│
│handler.handle(invocation)│  │Return unsupported tool err││
└────┬─────────────────────┘  └───────────────────────────┘│
     │                                                     │
     ▼                                                     │
┌────────────┐                                             │
│ ToolOutput │                                             │
└────┬───────┘                                             │
     │                                                     │
     ▼                                                     │
┌─────────────────────────────┐                            │
│ into_response()             │                            │
│ Convert to ResponseInputItem│                            │
└────┬────────────────────────┘                            │
     │                                                     │
     ▼                                                     │
┌────────────────┐                                         │
│ Record to      │                                         │
│ session history│                                         │
└────┬───────────┘                                         │
     │                                                     │
     ▼                                                     │
┌──────────────────┐                                       │
│ needs_follow_up? │                                       │
├──────┬───────────┘                                       │
│ Yes  │ No                                                │
│      ▼                                                   │
│  ┌───────────┐                                           │
│  │ Turn ends │                                           │
│  └───────────┘                                           │
└──────────────────────────────────────────────────────────┘
```

## 3. Phase 1: Tool Discovery and Registration

### 3.1 How Tools Are "Discovered"

Codex determines which tools are available by dynamically building the tool list **at the start of each sampling request**. The core entry point is in the `run_sampling_request()` function in `codex.rs`:

```rust
// codex.rs:4112-4121
let router = Arc::new(ToolRouter::from_config(
    &turn_context.tools_config,
    Some(mcp_tools.into_iter()
        .map(|(name, tool)| (name, tool.tool))
        .collect()),
    turn_context.dynamic_tools.as_slice(),
));
```

Tools come from **three sources**:

| Source | Description | Examples |
|--------|-------------|----------|
| **Built-in tools** | Statically configured via `ToolsConfig` | `shell`, `apply_patch`, `read_file`, `view_image`, etc. |
| **MCP tools** | Dynamically fetched from connected MCP Servers | `server_name/tool_name` format |
| **Dynamic tools** | Injected via `DynamicToolSpec` | Custom tools registered at runtime |

### 3.2 ToolSpec Definition

`ToolSpec` is the tool description format sent to the LLM (`client_common.rs:168-186`):

```rust
#[derive(Serialize)]
#[serde(tag = "type")]
pub enum ToolSpec {
    #[serde(rename = "function")]
    Function(ResponsesApiTool),   // Standard function tool (JSON Schema parameters)

    #[serde(rename = "local_shell")]
    LocalShell {},                // Local shell execution

    #[serde(rename = "web_search")]
    WebSearch { external_web_access: Option<bool> },  // Web search

    #[serde(rename = "custom")]
    Freeform(FreeformTool),       // Freeform tool (e.g., apply_patch)
}
```

`ResponsesApiTool` contains `name`, `description`, `strict`, and `parameters` (JSON Schema).

### 3.3 Tool Registration Flow

The `build_specs()` function (`spec.rs:1271-1481`) is the core registration logic:

```text
┌─────────────┐
│ ToolsConfig  │───┐
└──────────────┘   │
┌─────────────┐    │    ┌──────────────┐    ┌─────────────────────────────────┐
│ MCP Tools   │────┼───▶│ build_specs  │───▶│ ToolRegistryBuilder             │
└─────────────┘    │    └──────────────┘    │                                 │
┌──────────────┐   │                        │  ──push_spec──▶                 │
│ Dynamic Tools│───┘                        │    Vec<ConfiguredToolSpec>       │
└──────────────┘                            │    (sent to LLM)                │
                                            │                                 │
                                            │  ──register_handler──▶          │
                                            │    HashMap<String, Handler>     │
                                            │    (local execution)            │
                                            │                                 │
                                            │  ──build──▶                     │
                                            │    (specs, ToolRegistry)        │
                                            └─────────────────────────────────┘
```

The registration process decides which tools to register based on configuration:

```rust
// Shell tool type selection
match &config.shell_type {
    ConfigShellToolType::Default => {
        builder.push_spec(create_shell_tool());
    }
    ConfigShellToolType::UnifiedExec => {
        builder.push_spec(create_exec_command_tool());
        builder.push_spec(create_write_stdin_tool());
        builder.register_handler("exec_command", unified_exec_handler);
        builder.register_handler("write_stdin", unified_exec_handler);
    }
    ConfigShellToolType::Disabled => { /* don't register */ }
    // ...
}

// Conditional registration
if config.memory_tools { builder.push_spec(create_get_memory_tool()); }
if config.collab_tools { /* register spawn_agent, send_input, wait, etc. */ }

// MCP tool conversion & registration
for (name, tool) in mcp_tools {
    let converted = mcp_tool_to_openai_tool(name, tool);
    builder.push_spec(ToolSpec::Function(converted));
    builder.register_handler(name, mcp_handler);
}
```

### 3.4 How ToolsConfig Is Determined

`ToolsConfig` is jointly determined by model information (`ModelInfo`) and feature flags (`Features`) (`spec.rs:45-93`):

```rust
impl ToolsConfig {
    pub fn new(params: &ToolsConfigParams) -> Self {
        let shell_type = if !features.enabled(Feature::ShellTool) {
            ConfigShellToolType::Disabled
        } else if features.enabled(Feature::UnifiedExec) {
            ConfigShellToolType::UnifiedExec
        } else {
            model_info.shell_type  // Determined by the model
        };
        // ...
    }
}
```

## 4. Phase 2: Sending Tool Specs to the LLM

### 4.1 Building the Prompt

Tool specs are passed via the `Prompt` struct (`client_common.rs`):

```rust
let prompt = Prompt {
    input,                              // Conversation history
    tools: router.specs(),              // ← Tool spec list
    parallel_tool_calls: model_supports_parallel,
    base_instructions,                  // System instructions
    personality: turn_context.personality,
    output_schema: ...,
};
```

### 4.2 Serialization to API JSON

`create_tools_json_for_responses_api()` (`spec.rs:1086-1097`) serializes `ToolSpec` into OpenAI Responses API format:

```rust
pub fn create_tools_json_for_responses_api(
    tools: &[ToolSpec],
) -> Result<Vec<serde_json::Value>> {
    tools.iter()
        .map(|tool| serde_json::to_value(tool))
        .collect()
}
```

Example serialized JSON:
```json
{
  "type": "function",
  "name": "shell",
  "description": "Runs a shell command and returns its output.",
  "strict": false,
  "parameters": {
    "type": "object",
    "properties": {
      "command": { "type": "array", "items": { "type": "string" } },
      "workdir": { "type": "string" }
    },
    "required": ["command"],
    "additionalProperties": false
  }
}
```

### 4.3 MCP Tool Schema Adaptation

MCP tool schemas may not be fully compatible with the OpenAI format. The `sanitize_json_schema()` function (`spec.rs:1166-1268`) handles the patching:

- Missing `type` field → inferred from keywords like `properties`/`items`
- `integer` type → normalized to `number`
- Array missing `items` → defaults to `{ "type": "string" }`
- Object missing `properties` → fills with empty object
- JSON Schema boolean shorthand → converted to `{ "type": "string" }`

## 5. Phase 3: LLM Selects and Invokes Tools

**Tool selection is entirely the LLM's responsibility.** Codex sends the tool list along with the user message to the LLM API, and the model autonomously decides whether to call a tool, which tool to call, and what arguments to pass.

Tool calls in the LLM's streaming response are returned via `ResponseEvent::OutputItemDone(ResponseItem)`.

The relevant `ResponseItem` variants are defined in `protocol/src/models.rs`:

```rust
pub enum ResponseItem {
    // Standard function call (from Responses API)
    FunctionCall {
        name: String,       // Tool name
        arguments: String,  // Arguments as JSON string
        call_id: String,    // Call ID (used to match return results)
    },

    // Local shell call (structured output mode)
    LocalShellCall {
        call_id: Option<String>,
        action: LocalShellAction,  // Contains command, working_directory, etc.
    },

    // Custom/freeform tool call (e.g., apply_patch)
    CustomToolCall {
        name: String,
        input: String,      // Plain text input
        call_id: String,
    },
    // ...
}
```

## 6. Phase 4: Parsing Model Output → Building ToolCall

### 6.1 Stream Event Processing Entry Point

`handle_output_item_done()` (`stream_events_utils.rs:46-159`) is the core function for processing model output items:

```rust
pub async fn handle_output_item_done(
    ctx: &mut HandleOutputCtx,
    item: ResponseItem,
    previously_active_item: Option<TurnItem>,
) -> Result<OutputItemResult> {
    match ToolRouter::build_tool_call(ctx.sess.as_ref(), item.clone()).await {
        Ok(Some(call)) => {
            // Record to session history
            ctx.sess.record_conversation_items(&ctx.turn_context, &[item]).await;

            // Execute tool asynchronously
            let tool_future = Box::pin(
                ctx.tool_runtime.clone()
                    .handle_tool_call(call, cancellation_token)
            );
            output.needs_follow_up = true;
            output.tool_future = Some(tool_future);
        }
        Ok(None) => { /* Not a tool call: text message/reasoning */ }
        Err(FunctionCallError::RespondToModel(msg)) => {
            // Errors are also sent back to the model, setting needs_follow_up = true
        }
        Err(FunctionCallError::Fatal(msg)) => {
            return Err(CodexErr::Fatal(msg));
        }
    }
}
```

### 6.2 ToolRouter::build_tool_call()

`router.rs:63-132` is responsible for parsing `ResponseItem` into a unified `ToolCall` structure:

```text
┌──────────────┐
│ ResponseItem │
└──────┬───────┘
       │
       ▼
┌──────────────┐
│  Item type?  │
├──────────────┤
│              │
├─FunctionCall─┼──CustomToolCall───┬──LocalShellCall──┬──Other───────────┐
│              │                   │                  │                  │
▼              │                   ▼                  ▼                  ▼
┌────────────┐ │    ┌──────────────────────┐ ┌────────────────────┐ ┌──────────┐
│Is MCP tool?│ │    │ ToolPayload::Custom  │ │ToolPayload::       │ │Return    │
├────┬───────┘ │    │ {input}              │ │  LocalShell{params}│ │None      │
│Yes │No       │    └──────────┬───────────┘ └─────────┬──────────┘ └──────────┘
▼    ▼         │               │                       │
┌──────────────────────┐  ┌────────────────────────┐   │
│ ToolPayload::Mcp     │  │ ToolPayload::Function  │   │
│ {server, tool,       │  │ {arguments}            │   │
│  raw_arguments}      │  └───────────┬────────────┘   │
└──────────┬───────────┘              │                │
           │                          │                │
           ▼                          ▼                ▼
       ┌──────────────────────────────────────────────────┐
       │ ToolCall { tool_name, call_id, payload }         │
       └──────────────────────────────────────────────────┘
```

MCP tool names follow the `server_name/tool_name` format, parsed via `session.parse_mcp_tool_name()`:

```rust
if let Some((server, tool)) = session.parse_mcp_tool_name(&name).await {
    // MCP tool
    payload = ToolPayload::Mcp { server, tool, raw_arguments }
} else {
    // Built-in function tool
    payload = ToolPayload::Function { arguments }
}
```

## 7. Phase 5: Tool Execution

### 7.1 Parallel Execution Runtime

`ToolCallRuntime` (`parallel.rs`) manages parallel/serial tool execution:

```rust
pub fn handle_tool_call(self, call: ToolCall, cancellation_token: CancellationToken)
    -> impl Future<Output = Result<ResponseInputItem, CodexErr>>
{
    let supports_parallel = self.router.tool_supports_parallel(&call.tool_name);

    tokio::spawn(async move {
        tokio::select! {
            // Supports cancellation
            _ = cancellation_token.cancelled() => {
                Ok(Self::aborted_response(&call, elapsed))
            }
            // Actual execution
            res = async {
                let _guard = if supports_parallel {
                    Either::Left(lock.read().await)   // Read lock: can run in parallel
                } else {
                    Either::Right(lock.write().await)  // Write lock: exclusive
                };
                router.dispatch_tool_call(session, turn, tracker, call).await
            } => res,
        }
    })
}
```

Key design: parallel control via `RwLock` —
- **Tools that support parallelism** (e.g., `read_file`, `grep_files`, `shell`) acquire a read lock and can execute concurrently
- **Tools that don't support parallelism** acquire a write lock for exclusive execution

### 7.2 ToolRegistry::dispatch()

`registry.rs:71-169` is the core dispatch logic for tool execution:

```text
┌───────────────────────┐
│ dispatch(invocation)  │
└──────────┬────────────┘
           │
           ▼
    ┌──────────────┐
    │ Find handler │
    ├──────┬───────┘
    │Not   │Found
    │found │
    ▼      ▼
┌──────────────────────────┐  ┌────────────────┐
│FunctionCallError::       │  │ matches_kind?  │
│  RespondToModel          │  ├──────┬─────────┘
│  'unsupported tool call' │  │No    │Yes
└──────────────────────────┘  │match │
                              ▼      ▼
              ┌─────────────────────────┐  ┌───────────────┐
              │FunctionCallError::Fatal │  │ is_mutating?  │
              │'incompatible payload'   │  ├──────┬────────┘
              └─────────────────────────┘  │ Yes  │ No
                                           ▼      │
                              ┌──────────────────┐│
                              │Wait for           ││
                              │tool_call_gate     ││
                              │(global write gate)││
                              └────────┬─────────┘│
                                       │          │
                                       ▼          ▼
                                  ┌──────────────────────────────┐
                                  │ handler.handle(invocation)   │
                                  └──────────────┬───────────────┘
                                                 │
                                                 ▼
                                  ┌──────────────────────────────┐
                                  │ ToolOutput → ResponseInputItem│
                                  └──────────────────────────────┘
```

#### ToolHandler Trait

Each tool implements the `ToolHandler` trait (`registry.rs:26-48`):

```rust
#[async_trait]
pub trait ToolHandler: Send + Sync {
    fn kind(&self) -> ToolKind;           // Function or Mcp

    async fn is_mutating(&self, invocation: &ToolInvocation) -> bool {
        false  // Read-only by default
    }

    async fn handle(&self, invocation: ToolInvocation)
        -> Result<ToolOutput, FunctionCallError>;
}
```

### 7.3 Detailed Shell Tool Execution Flow (ShellHandler Example)

The shell tool is one of the most complex built-in tools, involving the complete orchestration of approval, sandboxing, and execution:

```text
┌───────────────────────┐
│ ShellHandler::handle() │
└──────────┬────────────┘
           │
           ▼
┌───────────────────┐
│ parse_arguments() │
└────────┬──────────┘
         │
         ▼
┌──────────────────┐
│ Create ExecParams│
└────────┬─────────┘
         │
         ▼
┌──────────────────────────────────┐
│ intercept_apply_patch()?         │
│ Check if intercepted by          │
│ apply_patch                      │
├──────────┬───────────────────────┘
│Intercepted│ Not intercepted
▼          ▼
┌────────────────┐  ┌───────────────────────────────┐
│Return patch    │  │ ToolEmitter::shell()           │
│result          │  │ Send ExecCommandBegin event    │
└────────────────┘  └──────────────┬────────────────┘
                                   │
                                   ▼
                    ┌─────────────────────────────────┐
                    │ Create ExecApprovalRequirement   │
                    │ (exec_policy decision)           │
                    └──────────────┬──────────────────┘
                                   │
                                   ▼
                    ┌─────────────────────────┐
                    │ ToolOrchestrator::run() │
                    └──────────┬──────────────┘
                               │
                               ▼
                    ┌────────────────┐
                    │ Approval check │
                    ├────┬─────┬─────┘
                    │    │     │
              Skip  │    │     │ NeedsApproval
                    │    │     ▼
                    │    │  ┌──────────────────┐
                    │    │  │ Request user     │
                    │    │  │ approval         │
                    │    │  ├────────┬─────────┘
                    │    │  │Approved│Denied
                    ▼    │  ▼       ▼
              ┌──────┐   │       ┌────────────────┐
              │Direct│◄──┘       │ Return         │◄── Forbidden
              │exec  │           │ rejection error│
              └──┬───┘           └────────────────┘
                 │
                 ▼
    ┌──────────────────────────┐
    │ Select sandbox type      │
    │ (SandboxManager)         │
    └──────────┬───────────────┘
               │
               ▼
    ┌──────────────────────────┐
    │ ShellRuntime::run()      │
    │ First execution          │
    ├──────────┬───────────────┘
    │ Success  │ Sandbox denied
    │          ▼
    │   ┌────────────┐
    │   │ Upgradeable?│
    │   ├──────┬─────┘
    │   │ Yes  │ No
    │   ▼      ▼
    │  ┌─────────────────────┐  ┌─────────────────────┐
    │  │ Request approval    │  │ Return sandbox      │
    │  │ again               │  │ denial error        │
    │  │ (retry without      │  └─────────────────────┘
    │  │  sandbox)           │
    │  └────────┬────────────┘
    │  Approved │
    │           ▼
    │  ┌─────────────────────┐
    │  │ Second execution    │
    │  │ (no sandbox)        │
    │  └────────┬────────────┘
    │           │
    ▼           ▼
┌──────────────────────────────────┐
│ Return output                    │
└──────────────┬───────────────────┘
               │
               ▼
┌──────────────────────────────────┐
│ ToolEmitter::finish()            │
│ Send ExecCommandEnd event        │
└──────────────┬───────────────────┘
               │
               ▼
┌──────────────────────────────────┐
│ ToolOutput::Function             │
│ {body, success: Some(true)}      │
└──────────────────────────────────┘
```

### 7.4 Orchestrator (ToolOrchestrator)

`orchestrator.rs` implements the standard flow of "approval → sandbox selection → execution → failure retry":

```rust
pub async fn run<Rq, Out, T>(
    &mut self, tool: &mut T, req: &Rq, ...
) -> Result<Out, ToolError> {
    // 1) Approval
    let requirement = tool.exec_approval_requirement(req);
    match requirement {
        ExecApprovalRequirement::Skip { .. } => { /* skip approval */ }
        ExecApprovalRequirement::Forbidden { reason } => {
            return Err(ToolError::Rejected(reason));
        }
        ExecApprovalRequirement::NeedsApproval { .. } => {
            let decision = tool.start_approval_async(req, ctx).await;
            match decision {
                ReviewDecision::Denied | ReviewDecision::Abort => {
                    return Err(ToolError::Rejected("rejected by user"));
                }
                ReviewDecision::Approved | ReviewDecision::ApprovedForSession => {}
            }
        }
    }

    // 2) First attempt (with sandbox)
    let sandbox = self.sandbox.select_initial(...);
    match tool.run(req, &SandboxAttempt { sandbox, ... }).await {
        Ok(out) => Ok(out),
        Err(SandboxErr::Denied { output }) => {
            // 3) After sandbox denial, request user approval for retry without sandbox
            let decision = tool.start_approval_async(req, ctx).await;
            // 4) Second attempt (without sandbox)
            tool.run(req, &SandboxAttempt { sandbox: None }).await
        }
    }
}
```

### 7.5 Approval Caching Mechanism

`with_cached_approval()` in `sandboxing.rs` implements "approve once, skip for the rest of the session" semantics:

```rust
pub async fn with_cached_approval<K>(
    services: &SessionServices,
    tool_name: &str,
    keys: Vec<K>,     // Approval keys (e.g., file paths, command prefixes)
    fetch: F,         // Actual approval function
) -> ReviewDecision {
    // All keys already approved?
    let already_approved = keys.iter()
        .all(|key| matches!(store.get(key), Some(ReviewDecision::ApprovedForSession)));

    if already_approved {
        return ReviewDecision::ApprovedForSession;
    }

    // Actually request user approval
    let decision = fetch().await;

    // Cache the approval result
    if matches!(decision, ReviewDecision::ApprovedForSession) {
        for key in keys {
            store.put(key, ReviewDecision::ApprovedForSession);
        }
    }
    decision
}
```

## 8. Phase 6: Processing Tool Return Results

### 8.1 ToolOutput Type

After tool execution completes, it returns a `ToolOutput` (`context.rs:58-69`):

```rust
pub enum ToolOutput {
    Function {
        body: FunctionCallOutputBody,  // Text or structured content
        success: Option<bool>,         // Whether successful
    },
    Mcp {
        result: Result<CallToolResult, String>,  // MCP result
    },
}
```

### 8.2 Converting to API Response Format

`ToolOutput::into_response()` (`context.rs:88-118`) converts tool output into `ResponseInputItem` for sending back to the LLM:

```rust
pub fn into_response(self, call_id: &str, payload: &ToolPayload) -> ResponseInputItem {
    match self {
        ToolOutput::Function { body, success } => {
            if matches!(payload, ToolPayload::Custom { .. }) {
                // Freeform tool → CustomToolCallOutput
                ResponseInputItem::CustomToolCallOutput {
                    call_id, output: body.to_text()
                }
            } else {
                // Standard function tool → FunctionCallOutput
                ResponseInputItem::FunctionCallOutput {
                    call_id,
                    output: FunctionCallOutputPayload { body, success },
                }
            }
        }
        ToolOutput::Mcp { result } => {
            // MCP → McpToolCallOutput
            ResponseInputItem::McpToolCallOutput { call_id, result }
        }
    }
}
```

### 8.3 Output Formatting and Truncation

Shell command output is formatted via `format_exec_output_for_model_structured()` (`mod.rs:27-64`):

```json
{
  "output": "...(possibly truncated output)...",
  "metadata": {
    "exit_code": 0,
    "duration_seconds": 1.2
  }
}
```

The truncation strategy is controlled by `TruncationPolicy` to prevent overly long outputs from exhausting the token budget.

## 9. Phase 7: Determining Tool Call Success

### 9.1 Success Criteria

| Tool Type | Success Condition | Corresponding Code |
|-----------|-------------------|-------------------|
| **Shell/Exec tools** | `exit_code == 0` | `events.rs:281-283` |
| **Function tools** | `ToolOutput.success == Some(true)` | `context.rs:82-84` |
| **MCP tools** | `result.is_ok()` | `context.rs:85` |
| **Apply Patch** | patch process exit_code == 0 | `events.rs:197-199` |

### 9.2 Error Handling Paths

```text
┌─────────────────┐
│ handler.handle   │
└────────┬────────┘
         │
         ▼
┌──────────────┐
│  Execution   │
│  result?     │
├──────┬───────┼──────────────────────┐
│      │       │                      │
│Ok    │Err    │                      │Err(Fatal)
│      │(RespondToModel)              │
▼      ▼                              ▼
┌────────────────┐ ┌──────────────────────┐ ┌───────────────┐
│ Normal return  │ │ Error info sent back │ │ Fatal error   │
│ success=true   │ │ to LLM              │ │ Turn          │
│                │ │ (model can try to    │ │ terminates    │
│                │ │  correct)            │ │               │
└───────┬────────┘ └──────────┬───────────┘ └───────────────┘
        │                     │
        ▼                     ▼
┌────────────────────────┐  ┌─────────────────────┐
│ToolOutput →            │  │ failure_response()   │
│  ResponseInputItem     │  │ success=false        │
└───────────┬────────────┘  └──────────┬──────────┘
            │                          │
            └──────────┬───────────────┘
                       │
                       ▼
              ┌────────────────┐
              │ Record to      │
              │ history        │
              └───────┬────────┘
                      │
                      ▼
              ┌──────────────────┐
              │ needs_follow_up? │
              ├──────┬───────────┘
              │true  │false
              ▼      ▼
┌──────────────────────┐  ┌───────────┐
│ Continue Turn loop   │  │ Turn ends │
│ Model sees tool      │  └───────────┘
│ result               │
└──────────────────────┘
```

Key design: **Non-fatal errors are also sent back to the LLM**, giving the model a chance to retry based on the error information:

```rust
// router.rs:159-168
match self.registry.dispatch(invocation).await {
    Ok(response) => Ok(response),
    Err(FunctionCallError::Fatal(msg)) => Err(FunctionCallError::Fatal(msg)),
    Err(err) => {
        // Non-fatal error → build failure response, send back to model
        Ok(Self::failure_response(failure_call_id, payload_outputs_custom, err))
    }
}
```

Failure response format:
```rust
// Standard function tool
ResponseInputItem::FunctionCallOutput {
    call_id,
    output: FunctionCallOutputPayload {
        body: FunctionCallOutputBody::Text(error_message),
        success: Some(false),
    },
}
```

### 9.3 Special Error Handling for Sandbox

Sandbox denials and timeouts have dedicated handling (`events.rs:288-294`):

```rust
Err(ToolError::Codex(CodexErr::Sandbox(SandboxErr::Timeout { output })))
| Err(ToolError::Codex(CodexErr::Sandbox(SandboxErr::Denied { output }))) => {
    let response = emitter.format_exec_output_for_model(&output, ctx);
    (ToolEventStage::Failure(ToolEventFailure::Output(output)),
     Err(FunctionCallError::RespondToModel(response)))
}
```

A hint message is prepended to timeout output:
```
command timed out after 5000 milliseconds
<original output>
```

## 10. Phase 8: Turn Loop and Tool Call Iteration

### 10.1 Main Loop Logic

The core loop of `run_turn()` (`codex.rs:3700-3962`):

```rust
loop {
    // 1. Get pending input
    let pending = sess.get_pending_input().await;

    // 2. Build complete conversation history
    let input = sess.clone_history().await.for_prompt();

    // 3. Execute sampling request
    match run_sampling_request(router, sess, turn_context, input, ...).await {
        Ok(SamplingRequestResult { needs_follow_up, last_agent_message }) => {
            if !needs_follow_up {
                // Model didn't call any tools → Turn ends
                break;
            }
            // Model called tools → tool output added to history → continue loop
            continue;
        }
        Err(CodexErr::TurnAborted) => break,
        Err(e) => { /* error handling */ break; }
    }
}
```

### 10.2 Key Design: needs_follow_up

The `needs_follow_up` flag determines whether the Turn continues:

- `true`: Model called a tool (or there's an error to send back) → tool result added to history → call LLM again
- `false`: Model only output a text message → Turn ends

This forms an **Agent loop**:
```
User input → LLM → tool call → tool result → LLM → tool call → ... → final text reply
```

## 11. Event Notification Mechanism

During tool execution, UI events are emitted to allow the frontend to display status in real time:

```text
  LLM                    Handler                         UI
   │                        │                             │
   │  OutputItemDone        │                             │
   │  (FunctionCall)        │                             │
   │───────────────────────▶│                             │
   │                        │  ExecCommandBegin           │
   │                        │  {call_id, command, cwd}    │
   │                        │────────────────────────────▶│
   │                        │                             │
   │                        │  Approval + Sandbox + Exec  │
   │                        │◄───────────┐                │
   │                        │────────────┘                │
   │                        │                             │
   │                        │  ExecCommandEnd             │
   │                        │  {exit_code, stdout,        │
   │                        │   stderr, duration}         │
   │                        │────────────────────────────▶│
   │                        │                             │
   │  FunctionCallOutput    │                             │
   │  {output, success}     │                             │
   │◄───────────────────────│                             │
   │                        │                             │
```

For the `apply_patch` tool:
```
PatchApplyBegin {changes: {path: FileChange}} → Execution → PatchApplyEnd {success, stdout, stderr}
```

## 12. Built-in Tool Inventory

| Tool Name | Handler | Description | Supports Parallel |
|-----------|---------|-------------|-------------------|
| `shell` | `ShellHandler` | execvp command execution | Yes |
| `shell_command` | `ShellCommandHandler` | User default shell execution | Yes |
| `exec_command` | `UnifiedExecHandler` | PTY interactive execution | Yes |
| `write_stdin` | `UnifiedExecHandler` | Write to PTY session | No |
| `apply_patch` | `ApplyPatchHandler` | Apply code patches | No |
| `read_file` | `ReadFileHandler` | Read file contents | Yes |
| `grep_files` | `GrepFilesHandler` | Regex search files | Yes |
| `list_dir` | `ListDirHandler` | List directory contents | Yes |
| `view_image` | `ViewImageHandler` | View local images | Yes |
| `update_plan` | `PlanHandler` | Update execution plan | No |
| `request_user_input` | `RequestUserInputHandler` | Request user input | No |
| `get_memory` | `GetMemoryHandler` | Retrieve memory data | No |
| `spawn_agent` | `CollabHandler` | Create sub-agent | No |
| `send_input` | `CollabHandler` | Send message to sub-agent | No |
| `wait` | `CollabHandler` | Wait for sub-agent completion | No |
| `close_agent` | `CollabHandler` | Close sub-agent | No |
| `resume_agent` | `CollabHandler` | Resume sub-agent | No |
| `web_search` | (API built-in) | Web search | - |
| `local_shell` | `ShellHandler` | Local shell (alias) | Yes |
| `container.exec` | `ShellHandler` | Container execution (alias) | Yes |
| `*/<mcp_tool>` | `McpHandler` | MCP tools (dynamic) | No |
| `(dynamic)` | `DynamicToolHandler` | Dynamic tools | No |
| `test_sync_tool` | `TestSyncHandler` | Test sync (test only) | Yes |

## 13. Key Design Takeaways

1. **Tool selection is entirely up to the LLM**: Codex only tells the LLM what tools are available (via JSON Schema); the LLM autonomously chooses which to call.

2. **Dynamic tool set**: The tool list is rebuilt for every sampling request, and can include tools dynamically discovered from MCP Servers.

3. **Unified Payload abstraction**: `ToolPayload` unifies Function/Custom/LocalShell/Mcp four invocation styles into a single enum, simplifying downstream processing.

4. **Three-stage orchestration: approval-sandbox-retry**: `ToolOrchestrator` implements a secure command execution flow with support for escalated retry after sandbox denial.

5. **Non-fatal errors are sent back to the model**: Tool execution failures don't directly terminate the Turn; instead, error information is sent back to the LLM, giving the model a chance to correct itself.

6. **Parallel and serial control**: Fine-grained parallel control via `RwLock` — read-only tools can run in parallel while mutating operations are exclusive.

7. **Agent loop**: The Turn loop driven by `needs_follow_up` implements multi-step reasoning in the form of "LLM → tool → LLM → ...".
