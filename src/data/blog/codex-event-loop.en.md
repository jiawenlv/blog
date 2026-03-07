---
title: "Deep Dive into Codex Event Loop and Task Processing"
pubDatetime: 2026-02-23T10:00:00Z
description: "In-depth analysis of Codex's event loop, message dispatch, and async task processing"
tags: ["codex", "event-loop", "source-code-analysis"]
lang: en
translationKey: "codex-event-loop"
---

# Deep Dive into Codex Event Loop and Task Processing

## 1. Overall Architecture Overview

Codex adopts a **Rust Core Engine + TypeScript SDK Wrapper** hybrid architecture. The core Agent event loop is entirely implemented in Rust, communicating through an async channel-driven **Submission Queue / Event Queue (SQ/EQ)** pattern.

```text
┌─────────────────────────────────────────────────────────────────┐
│                         User Layer                               │
│                                                                 │
│  ┌──────────┐         ┌──────────────────────────────┐          │
│  │User Input │────────▶│ TypeScript SDK / TUI / CLI   │          │
│  └──────────┘         └──────────────┬───────────────┘          │
└──────────────────────────────────────┼──────────────────────────┘
                                       │
┌──────────────────────────────────────┼──────────────────────────┐
│                 Communication Layer   │                           │
│                                      │ Op::UserTurn             │
│                                      ▼                          │
│  ┌────────────────────────┐    ┌─────────────────────────────┐  │
│  │ Event Queue            │    │ Submission Queue             │  │
│  │ async channel          │    │ async channel                │  │
│  │ tx_evt/rx_evt          │    │ tx_sub/rx_sub                │  │
│  └───────────┬────────────┘    └──────────────┬──────────────┘  │
│              │ EventMsg                       │                  │
│              ▼                                │                  │
│  ┌───────────────────────────────┐            │                  │
│  │ TypeScript SDK / TUI / CLI    │            │                  │
│  └───────────────────────────────┘            │                  │
└───────────────────────────────────────────────┼─────────────────┘
                                                │
┌───────────────────────────────────────────────┼─────────────────┐
│                    Rust Core Engine            │                  │
│                                               ▼                  │
│  ┌──────────────────────────────────────────────────────────┐   │
│  │ submission_loop (main event dispatch loop)                │   │
│  └────────────────────────┬─────────────────────────────────┘   │
│                           ▼                                      │
│  ┌──────────────────────────────────────────────────────────┐   │
│  │ handlers::user_input_or_turn                              │   │
│  └────────────────────────┬─────────────────────────────────┘   │
│                           ▼                                      │
│  ┌──────────────────────────────────────────────────────────┐   │
│  │ Session::spawn_task                                       │   │
│  └────────────────────────┬─────────────────────────────────┘   │
│                           ▼                                      │
│  ┌──────────────────────────────────────────────────────────┐   │
│  │ RegularTask::run                                          │   │
│  └────────────────────────┬─────────────────────────────────┘   │
│                           ▼                                      │
│  ┌══════════════════════════════════════════════════════════┐   │
│  ║ run_turn (core iteration loop) ★                         ║   │
│  └══════════════════════════════════════════════════════════┘   │
│              │                                                   │
│              │ EventMsg                                          │
│              ▼                                                   │
│       ──▶ Event Queue                                           │
└─────────────────────────────────────────────────────────────────┘
```

---

## 2. Three-Layer Loop Architecture

Codex's event processing consists of three nested loops, each with distinct responsibilities:

```text
┌─────────────────────────────────────────────────────────────────┐
│  Layer 1: submission_loop — Session-level loop                   │
│                                                                 │
│  while let Ok(sub) = rx_sub.recv().await                        │
│  Continuously listens for user submissions until Op::Shutdown    │
└────────────────────────────┬────────────────────────────────────┘
                             │ Each user submission
                             ▼
┌─────────────────────────────────────────────────────────────────┐
│  Layer 2: run_turn — Turn-level iteration loop                   │
│                                                                 │
│  loop {                                                         │
│    1. Get pending input                                         │
│    2. Build prompt                                              │
│    3. Call run_sampling_request                                  │
│    4. Check needs_follow_up                                     │
│  }                                                              │
└────────────────────────────┬────────────────────────────────────┘
                             │ Each sampling request
                             ▼
┌─────────────────────────────────────────────────────────────────┐
│  Layer 3: try_run_sampling_request — Streaming event processing  │
│                                                                 │
│  loop {                                                         │
│    event = stream.next().await                                  │
│    match event {                                                │
│      OutputItemDone → Handle tool call/message                  │
│      OutputTextDelta → Streaming text                           │
│      Completed → break                                          │
│    }                                                            │
│  }                                                              │
└────────────────────────────┬────────────────────────────────────┘
                             │
                             │ needs_follow_up=true
                             │
                             └────────────────▶ Back to Layer 2 (run_turn)
```

---

## 3. Complete Lifecycle Walkthrough

### 3.1 Layer 1: submission_loop — Session-Level Event Dispatch

**File**: `codex-rs/core/src/codex.rs:2692-2831`

```rust
async fn submission_loop(sess: Arc<Session>, config: Arc<Config>, rx_sub: Receiver<Submission>) {
    let mut previous_context: Option<Arc<TurnContext>> = Some(sess.new_default_turn().await);

    while let Ok(sub) = rx_sub.recv().await {
        match sub.op.clone() {
            Op::UserInput { .. } | Op::UserTurn { .. } => {
                handlers::user_input_or_turn(&sess, sub.id, sub.op, &mut previous_context).await;
            }
            Op::Interrupt => handlers::interrupt(&sess).await,
            Op::Shutdown => {
                if handlers::shutdown(&sess, sub.id).await { break; }
            }
            Op::ExecApproval { id, decision } => handlers::exec_approval(&sess, id, decision).await,
            Op::PatchApproval { id, decision } => handlers::patch_approval(&sess, id, decision).await,
            // ... other operation types
            _ => {}
        }
    }
}
```

**Key Responsibilities:**
- Continuously receives user operations (`Submission`) from the `rx_sub` channel
- Dispatches to the corresponding handler based on operation type (`Op`)
- Maintains `previous_context` for state continuity across Turns
- Exits the loop upon receiving `Op::Shutdown`

**Supported Operation Types:**

| Operation | Purpose |
|-----------|---------|
| `Op::UserTurn` | Initiate a new conversation turn (recommended) |
| `Op::UserInput` | Legacy user input (deprecated) |
| `Op::Interrupt` | Interrupt the current task |
| `Op::ExecApproval` | Approve command execution |
| `Op::PatchApproval` | Approve file patches |
| `Op::Compact` | Manually compact context |
| `Op::Undo` | Undo last operation |
| `Op::Shutdown` | Close the session |

### 3.2 Task Spawning: spawn_task

**File**: `codex-rs/core/src/tasks/mod.rs:116-178`

When `submission_loop` receives `Op::UserTurn`, it ultimately calls `Session::spawn_task` through the handler:

```rust
pub async fn spawn_task<T: SessionTask>(self: &Arc<Self>, turn_context: Arc<TurnContext>, input: Vec<UserInput>, task: T) {
    // 1. Abort all existing tasks
    self.abort_all_tasks(TurnAbortReason::Replaced).await;

    // 2. Wrap the task and create a cancellation token
    let task: Arc<dyn SessionTask> = Arc::new(task);
    let cancellation_token = CancellationToken::new();
    let done = Arc::new(Notify::new());

    // 3. Run in a background tokio task
    let handle = tokio::spawn(async move {
        let last_agent_message = task_for_run.run(session_ctx, ctx, input, cancellation_token).await;

        // 4. After task completion: flush rollout, send TurnComplete event
        session_ctx.clone_session().flush_rollout().await;
        if !task_cancellation_token.is_cancelled() {
            sess.on_task_finished(ctx_for_finish, last_agent_message).await;
        }
        done_clone.notify_waiters();
    });

    // 5. Register as active task
    self.register_new_active_task(RunningTask { done, handle, task, cancellation_token, ... }).await;
}
```

**Key Design Decisions:**
- **Exclusivity**: New tasks abort all existing tasks first (`abort_all_tasks`)
- **Cancellation Safety**: Uses `CancellationToken` for hierarchical cancellation signal propagation
- **Lifecycle Management**: `AbortOnDropHandle` ensures tasks are automatically aborted when the handle is dropped
- For regular user tasks, `T` is `RegularTask`, whose `run` method directly calls `run_turn`

### 3.3 Layer 2: run_turn — Core Iteration Loop

**File**: `codex-rs/core/src/codex.rs:3700-3962`

This is the core of the Codex Agent loop. `run_turn` repeatedly calls the LLM and executes tools within a single Turn until the task is complete.

```text
                    (run_turn starts)
                          │
                          ▼
               ┌─────────────────────┐
               │ Send TurnStarted    │
               │ event               │
               └──────────┬──────────┘
                          ▼
                 ┌─────────────────┐
                 │ Token usage     │
                 │ exceeds         │
                 │ threshold?      │
                 └───┬─────────┬───┘
                 Yes  │         │ No
                     ▼         │
          ┌──────────────────┐ │
          │ Run auto compact  │ │
          └────────┬─────────┘ │
                   │           │
                   ▼           ▼
               ┌─────────────────────┐
               │ Load Skills & tools  │
               └──────────┬──────────┘
                          ▼
               ┌──────────────────────────┐
               │ Record user prompt       │
               │ to history               │
               └──────────┬───────────────┘
                          ▼
               ┌──────────────────────────┐
               │ Inject Skill items       │
               └──────────┬───────────────┘
                          ▼
  ┌═══════════════════════════════════════════════════════════════┐
  ║                  Core Sampling Loop (loop)                    ║
  ║                                                               ║
  ║   (loop start) ◄──────────────────────────────────────────┐  ║
  ║       │                                                    │  ║
  ║       ▼                                                    │  ║
  ║  ┌──────────────────────────────┐                          │  ║
  ║  │ Get pending input            │                          │  ║
  ║  │ (user may have appended      │                          │  ║
  ║  │  input during execution)     │                          │  ║
  ║  └──────────────┬───────────────┘                          │  ║
  ║                 ▼                                          │  ║
  ║  ┌──────────────────────────────┐                          │  ║
  ║  │ Build sampling request       │                          │  ║
  ║  │ sampling_request_input =     │                          │  ║
  ║  │ sess.clone_history().for_prompt()                       │  ║
  ║  └──────────────┬───────────────┘                          │  ║
  ║                 ▼                                          │  ║
  ║  ┌──────────────────────────────┐                          │  ║
  ║  │ Call run_sampling_request    │                          │  ║
  ║  │ Send request to LLM and     │                          │  ║
  ║  │ process streaming response   │                          │  ║
  ║  └──────────────┬───────────────┘                          │  ║
  ║                 ▼                                          │  ║
  ║           ┌──────────┐                                     │  ║
  ║           │ Result   │                                     │  ║
  ║           │ check    │                                     │  ║
  ║           └──┬──┬──┬──┬──┬───┘                             │  ║
  ║              │  │  │  │  │                                 │  ║
  ║   ┌──────────┘  │  │  │  └──────────────┐                 │  ║
  ║   │             │  │  │                 │                 │  ║
  ║   ▼             │  ▼  │                 ▼                 │  ║
  ║ Ok+follow=false │ Ok+follow=true        Err(other)        │  ║
  ║ ┌────────────┐  │ +token exceeded      ┌──────────┐      │  ║
  ║ │ Task done   │  │ ┌──────────────┐     │ Send     │      │  ║
  ║ │ Trigger Hook│  │ │ Run auto     │     │ error    │      │  ║
  ║ │ break      │  │ │ compact      │     │ event    │      │  ║
  ║ └─────┬──────┘  │ │ continue     ├─────┼──────────┼──────┘  ║
  ║       │         │ └──────────────┘     └────┬─────┘          ║
  ║       │         │                           │                ║
  ║       │         ▼                           │                ║
  ║       │  Ok+follow=true    Err(TurnAborted) │                ║
  ║       │  +token not exceeded               │                ║
  ║       │  ┌────────────┐   ┌──────────┐     │                ║
  ║       │  │ continue   ├───┼──────────┼───┘ │                ║
  ║       │  │ Next       │   │Task      │     │                ║
  ║       │  │ sampling   │   │interrupted│     │                ║
  ║       │  └────────────┘   │ break     │     │                ║
  ║       │         │         └────┬─────┘     │                ║
  ║       │         │              │           │                ║
  ║       │         │  Err(InvalidImage)       │                ║
  ║       │         │  ┌──────────────┐        │                ║
  ║       │         │  │ Clean up     ├────────┼───▶ (loop start)║
  ║       │         │  │ invalid image│        │                ║
  ║       │         │  │ continue     │        │                ║
  ║       │         │  └──────────────┘        │                ║
  ║       │         └──────────────────────────┼───▶ (loop start)║
  ║       │                                    │                ║
  └═══════╪════════════════════════════════════╪════════════════┘
          │                                    │
          ▼                                    ▼
              (return last_agent_message)
```

**Core Code Logic:**

```rust
pub(crate) async fn run_turn(sess, turn_context, input, cancellation_token) -> Option<String> {
    // Send TurnStarted
    sess.send_event(&turn_context, EventMsg::TurnStarted(...)).await;

    // Possibly run auto compact first
    if total_usage_tokens >= auto_compact_limit {
        run_auto_compact(&sess, &turn_context).await?;
    }

    // Record user input to conversation history
    sess.record_user_prompt_and_emit_turn_item(...).await;

    let mut last_agent_message: Option<String> = None;
    let mut client_session = sess.services.model_client.new_session();

    // ⭐ Core iteration loop
    loop {
        // 1. Collect pending input (user may have appended new messages during execution)
        let pending_response_items = sess.get_pending_input().await...;

        // 2. Build complete conversation history as prompt
        let sampling_request_input = sess.clone_history().await.for_prompt();

        // 3. Call LLM and process response
        match run_sampling_request(sess, turn_context, ..., sampling_request_input, ...).await {
            Ok(SamplingRequestResult { needs_follow_up, last_agent_message: msg }) => {
                // 4a. Token limit reached but still need to continue → compact and continue
                if token_limit_reached && needs_follow_up {
                    run_auto_compact(&sess, &turn_context).await?;
                    continue;
                }
                // 4b. No follow-up needed → task complete!
                if !needs_follow_up {
                    last_agent_message = msg;
                    break;
                }
                // 4c. Follow-up needed (tool call results pending) → continue iterating
                continue;
            }
            Err(CodexErr::TurnAborted) => break,
            Err(e) => { sess.send_event(..., EventMsg::Error(...)).await; break; }
        }
    }

    last_agent_message
}
```

### 3.4 Layer 3: try_run_sampling_request — Streaming Event Processing

**File**: `codex-rs/core/src/codex.rs:4624-4911`

This is the lowest layer of LLM interaction. It initiates a single model call, processes the streaming response, and queues tool calls for execution.

```text
          (try_run_sampling_request)
                    │
                    ▼
     ┌───────────────────────────────┐
     │ client_session.stream(prompt) │
     │ Initiate streaming API request│
     └──────────────┬────────────────┘
                    ▼
     ┌───────────────────────────────┐
     │ Initialize ToolCallRuntime    │
     │ Create FuturesOrdered queue   │
     └──────────────┬────────────────┘
                    ▼
  ┌═════════════════════════════════════════════════════════════┐
  ║              Streaming Event Processing Loop                ║
  ║                                                             ║
  ║  (await next event) ◄────────────────────────────────┐     ║
  ║       │                                               │     ║
  ║       ▼                                               │     ║
  ║  event = stream.next().await                          │     ║
  ║       │                                               │     ║
  ║       ▼                                               │     ║
  ║  ┌──────────┐                                         │     ║
  ║  │Event type│                                         │     ║
  ║  └──┬───┬───┬───┬───┬───┬──┘                          │     ║
  ║     │   │   │   │   │   │                             │     ║
  ║     │   │   │   │   │   │                             │     ║
  ║     ▼   │   │   │   │   │                             │     ║
  ║  Created │   │   │   │   │                             │     ║
  ║  ────────┼───┼───┼───┼───┼──────────────────────▶(back)│     ║
  ║          │   │   │   │   │                             │     ║
  ║          ▼   │   │   │   │                             │     ║
  ║  OutputItemAdded  │   │   │                             │     ║
  ║  ┌─────────────────────┐ │   │                          │     ║
  ║  │Handle new output item│ │   │                          │     ║
  ║  │Send ItemStarted event│ │   │                          │     ║
  ║  └──────────┬──────────┘ │   │                          │     ║
  ║             └────────────┼───┼──────────────────▶(back) │     ║
  ║              │           │   │                          │     ║
  ║              ▼           │   │                          │     ║
  ║      OutputTextDelta     │   │                          │     ║
  ║  ┌──────────────────────┐│   │                          │     ║
  ║  │Streaming text delta   ││   │                          │     ║
  ║  │AgentMessageContentDelta│   │                          │     ║
  ║  └──────────┬───────────┘│   │                          │     ║
  ║             └────────────┼───┼──────────────────▶(back) │     ║
  ║                          │   │                          │     ║
  ║                          ▼   │                          │     ║
  ║            ReasoningSummaryDelta                         │     ║
  ║  ┌──────────────────────────┐│                          │     ║
  ║  │Reasoning content delta    ││                          │     ║
  ║  │ReasoningContentDelta     ││                          │     ║
  ║  └──────────┬───────────────┘│                          │     ║
  ║             └────────────────┼──────────────────▶(back) │     ║
  ║                              │                          │     ║
  ║                              ▼                          │     ║
  ║                      OutputItemDone                     │     ║
  ║               ┌─────────────────────┐                   │     ║
  ║               │handle_output_item_done()                │     ║
  ║               └──────────┬──────────┘                   │     ║
  ║                          ▼                              │     ║
  ║                  ┌──────────────┐                       │     ║
  ║                  │ Tool call?   │                       │     ║
  ║                  └──┬─────┬──┬──┘                       │     ║
  ║                Yes  │     │  │ Error                    │     ║
  ║                     ▼     │  ▼                          │     ║
  ║  ┌─────────────────────┐  │ ┌─────────────────────┐    │     ║
  ║  │Record to history     │  │ │Record error to       │    │     ║
  ║  │in_flight.push_back   │  │ │history               │    │     ║
  ║  │needs_follow_up=true  │  │ │needs_follow_up=true  │    │     ║
  ║  └──────────┬──────────┘  │ └──────────┬──────────┘    │     ║
  ║             │             ▼ No         │               │     ║
  ║             │  ┌─────────────────────┐ │               │     ║
  ║             │  │Record message to    │ │               │     ║
  ║             │  │history              │ │               │     ║
  ║             │  │Extract last_agent_msg│ │               │     ║
  ║             │  └──────────┬──────────┘ │               │     ║
  ║             └─────────────┴────────────┘───────▶(back) │     ║
  ║                                                        │     ║
  ║                       Completed                             ║
  ║            ┌────────────────────────────────┐               ║
  ║            │ Update token statistics         │               ║
  ║            │ Check pending input             │               ║
  ║            │ needs_follow_up |= has_pending  │               ║
  ║            └──────────────┬─────────────────┘               ║
  └═══════════════════════════╪═════════════════════════════════┘
                              ▼
               ┌───────────────────────────────┐
               │ drain_in_flight()              │
               │ Wait for all queued tool calls │
               │ to complete                    │
               │ Record tool output to          │
               │ conversation history           │
               └──────────────┬────────────────┘
                              ▼
               ┌───────────────────────────────┐
               │ Send TurnDiff event            │
               │ (if there are file changes)    │
               └──────────────┬────────────────┘
                              ▼
                (return SamplingRequestResult)
              {needs_follow_up, last_agent_message}
```

**Key Data Structures:**

```rust
// Result of streaming event processing
struct SamplingRequestResult {
    needs_follow_up: bool,              // Whether follow-up sampling is needed
    last_agent_message: Option<String>, // Last agent text message
}

// Result of processing a single output item
struct OutputItemResult {
    last_agent_message: Option<String>,
    needs_follow_up: bool,
    tool_future: Option<InFlightFuture<'static>>,  // Future for tool execution
}
```

---

## 4. needs_follow_up Decision Mechanism — The Core Task Completion Decision

`needs_follow_up` is the core boolean flag that determines whether Codex should "continue iterating or end the task."

```text
  Scenarios causing needs_follow_up = true    Scenarios causing needs_follow_up = false
  ──────────────────────────────────────      ─────────────────────────────────────────

  ┌──────────────────────────────┐           ┌──────────────────────────────┐
  │ Model returned a tool call   │           │ Model only returned plain    │
  │ (FunctionCall /              │           │ text message                 │
  │  LocalShellCall /            │───┐       │ No tool calls initiated      │
  │  CustomToolCall)             │   │       └──────────────┬───────────────┘
  └──────────────────────────────┘   │                      │
                                     │       ┌──────────────────────────────┐
  ┌──────────────────────────────┐   │       │ Model returned reasoning     │
  │ Tool call ID missing         │   │       │ content + text               │
  │ (MissingLocalShellCallId)    │───┤       │ But no tool calls            │
  └──────────────────────────────┘   │       └──────────────┬───────────────┘
                                     │                      │
  ┌──────────────────────────────┐   │                      │
  │ Tool request rejected /      │   │                      │
  │ needs direct reply           │───┤                      │
  │ (RespondToModel)             │   │                      │
  └──────────────────────────────┘   │                      │
                                     │                      │
  ┌──────────────────────────────┐   │                      │
  │ Pending user input exists    │   │                      │
  │ (user appended messages      │───┘                      │
  │  during execution)           │                          │
  └──────────────────────────────┘                          │
                                     │                      │
                                     ▼                      ▼
                          ┌──────────────────┐  ┌──────────────────────┐
                          │needs_follow_up   │  │needs_follow_up       │
                          │    = true        │  │    = false           │
                          │ --> continue     │  │ --> task complete    │
                          │     iterating    │  │                      │
                          └──────────────────┘  └──────────────────────┘
```

**Detailed Decision Logic (`stream_events_utils.rs:46-159`):**

```rust
async fn handle_output_item_done(ctx, item, previously_active_item) -> Result<OutputItemResult> {
    let mut output = OutputItemResult::default(); // needs_follow_up defaults to false

    match ToolRouter::build_tool_call(session, item).await {
        // Case 1: Model initiated a tool call
        Ok(Some(call)) => {
            output.needs_follow_up = true;        // ← must continue
            output.tool_future = Some(tool_future); // ← tool pending execution
        }
        // Case 2: Regular message (text/reasoning)
        Ok(None) => {
            output.last_agent_message = last_assistant_message_from_item(&item);
            // needs_follow_up stays false → task may complete
        }
        // Case 3: Tool call format error
        Err(FunctionCallError::MissingLocalShellCallId) => {
            output.needs_follow_up = true;  // ← record error and retry
        }
        // Case 4: Tool rejected / needs direct reply to model
        Err(FunctionCallError::RespondToModel(message)) => {
            output.needs_follow_up = true;  // ← feed rejection info back to model
        }
    }
    Ok(output)
}
```

**Additional Check in the Completed Event (`codex.rs:4812`):**

```rust
ResponseEvent::Completed { .. } => {
    // Even if the model didn't make tool calls, if there's pending user input, we need to continue
    needs_follow_up |= sess.has_pending_input().await;
    break Ok(SamplingRequestResult { needs_follow_up, last_agent_message });
}
```

**In summary: Codex considers a task complete when the model's response contains no tool calls and there is no pending user input.**

---

## 5. Tool Execution Mechanism

### 5.1 Parallel vs Serial Tool Execution

**File**: `codex-rs/core/src/tools/parallel.rs`

Codex uses `RwLock` to control parallel/serial tool execution:

```rust
pub(crate) struct ToolCallRuntime {
    router: Arc<ToolRouter>,
    session: Arc<Session>,
    turn_context: Arc<TurnContext>,
    tracker: SharedTurnDiffTracker,
    parallel_execution: Arc<RwLock<()>>,  // ← parallel control lock
}

fn handle_tool_call(self, call: ToolCall, cancellation_token: CancellationToken) {
    let supports_parallel = self.router.tool_supports_parallel(&call.tool_name);

    tokio::spawn(async move {
        tokio::select! {
            // Branch 1: Cancellation signal received → return aborted response
            _ = cancellation_token.cancelled() => {
                Ok(Self::aborted_response(&call, elapsed))
            },
            // Branch 2: Normal tool execution
            res = async {
                let _guard = if supports_parallel {
                    Either::Left(lock.read().await)   // Read lock → can run in parallel
                } else {
                    Either::Right(lock.write().await) // Write lock → exclusive execution
                };
                router.dispatch_tool_call(session, turn, tracker, call).await
            } => res,
        }
    });
}
```

### 5.2 Tool Call Routing

**File**: `codex-rs/core/src/tools/router.rs`

```text
       ┌───────────────────────────┐
       │ Model output ResponseItem  │
       └─────────────┬─────────────┘
                     ▼
       ┌───────────────────────────┐
       │ ToolRouter::build_tool_call()
       └─────────────┬─────────────┘
                     ▼
               ┌──────────┐
               │Response  │
               │type      │
               └──┬──┬──┬──┬──┘
                  │  │  │  │
    ┌─────────────┘  │  │  └──────────────────────────┐
    │                │  │                              │
    ▼                │  │                              ▼
 FunctionCall        │  │                   Message / Reasoning /
    │                │  │                   Other non-tool types
    ▼                │  │                       │
 ┌──────────┐       │  │                       ▼
 │Is MCP    │       │  │              ┌─────────────────┐
 │tool?     │       │  │              │ Return None      │
 └──┬────┬──┘       │  │              │ Not a tool call  │
 Yes│    │No        │  │              └─────────────────┘
    ▼    ▼           │  │
 ┌─────────────┐ ┌──────────────┐
 │ToolPayload  │ │ToolPayload   │      ▼                ▼
 │::Mcp        │ │::Function    │ CustomToolCall    LocalShellCall
 │{server,     │ │{arguments}   │      │                │
 │ tool, args} │ └──────┬───────┘      ▼                ▼
 └──────┬──────┘        │       ┌──────────────┐ ┌───────────────┐
        │               │       │ToolPayload   │ │ToolPayload    │
        │               │       │::Custom      │ │::LocalShell   │
        │               │       │{input}       │ │{command,      │
        │               │       └──────┬───────┘ │ workdir,      │
        │               │              │         │ timeout}      │
        │               │              │         └──────┬────────┘
        └───────┬───────┴──────────────┴────────────────┘
                ▼
  ┌──────────────────────────────────┐
  │ ToolCallRuntime::handle_tool_call()
  └──────────────┬───────────────────┘
                 ▼
  ┌──────────────────────────────────┐
  │ registry.dispatch(invocation)    │
  └──────────────┬───────────────────┘
                 ▼
  ┌──────────────────────────────────┐
  │ ResponseInputItem               │
  │ Tool execution result            │
  └──────────────┬───────────────────┘
                 ▼
  ┌──────────────────────────────────┐
  │ Record to conversation history   │
  │ drain_in_flight()                │
  └──────────────────────────────────┘
```

### 5.3 Tool Result Queuing and Collection

In `try_run_sampling_request`, tool calls are managed using `FuturesOrdered`:

```rust
// Initialization
let mut in_flight: FuturesOrdered<BoxFuture<'static, CodexResult<ResponseInputItem>>> =
    FuturesOrdered::new();

// During stream processing: queue tool calls
if let Some(tool_future) = output_result.tool_future {
    in_flight.push_back(tool_future);  // Maintain order
}

// After stream ends: wait for all tools to complete
drain_in_flight(&mut in_flight, sess, turn_context).await?;
```

**`drain_in_flight` Implementation (`codex.rs:4597-4614`):**

```rust
async fn drain_in_flight(in_flight, sess, turn_context) -> CodexResult<()> {
    while let Some(res) = in_flight.next().await {
        match res {
            Ok(response_input) => {
                // Tool results are recorded to conversation history, visible in next LLM call
                sess.record_conversation_items(&turn_context, &[response_input.into()]).await;
            }
            Err(err) => error_or_panic(format!("in-flight tool future failed: {err}")),
        }
    }
    Ok(())
}
```

---

## 6. Complete Single Iteration Sequence Diagram

```text
  User      submission_loop   spawn_task     run_turn    run_sampling_req   LLM API     Tool Exec   Conv History
   │              │               │              │              │              │            │          │
   │ Op::UserTurn │               │              │              │              │            │          │
   │  { prompt }  │               │              │              │              │            │          │
   │─────────────▶│               │              │              │              │            │          │
   │              │ user_input_   │              │              │              │            │          │
   │              │ or_turn()     │              │              │              │            │          │
   │              │──────────────▶│              │              │              │            │          │
   │              │               │ abort_all()  │              │              │            │          │
   │              │               │──────┐       │              │              │            │          │
   │              │               │◄─────┘       │              │              │            │          │
   │              │               │ tokio::spawn │              │              │            │          │
   │              │               │─────────────▶│              │              │            │          │
   │              │               │              │ Record user  │              │            │          │
   │              │               │              │ prompt       │              │            │          │
   │              │               │              │─────────────────────────────────────────────────────▶│
   │              │               │              │              │              │            │          │
   │   ┌──────────────────────────────────────────────────────────────────────────────────┐           │
   │   │                         Core Iteration Loop (loop)                                │           │
   │   │          │               │              │              │              │            │          │
   │   │          │               │              │ clone_history│              │            │          │
   │   │          │               │              │ .for_prompt()│              │            │          │
   │   │          │               │              │─────────────────────────────────────────────────────▶│
   │   │          │               │              │◄─────────────────────────────────────────────────────│
   │   │          │               │              │              │              │            │  Full    │
   │   │          │               │              │              │              │            │  history │
   │   │          │               │              │ run_sampling │              │            │          │
   │   │          │               │              │ _request()   │              │            │          │
   │   │          │               │              │─────────────▶│              │            │          │
   │   │          │               │              │              │ stream()     │            │          │
   │   │          │               │              │              │─────────────▶│            │          │
   │   │          │               │              │              │              │            │          │
   │   │          │               │   ┌─ Streaming event loop ──────────────────┐          │          │
   │   │          │               │   │          │              │              │            │          │
   │   │          │               │   │          │  OutputTextDelta            │            │          │
   │   │          │               │   │          │  ("Let me help you...")     │            │          │
   │   │          │               │   │          │◄─ ─ ─ ─ ─ ─ ─│             │            │          │
   │  AgentMessageContentDelta    │   │          │              │              │            │          │
   │◄ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─│              │              │            │          │
   │   │          │               │   │          │              │              │            │          │
   │   │          │               │   │          │  OutputItemDone(FunctionCall│            │          │
   │   │          │               │   │          │  {name:"shell", args:"ls"})│            │          │
   │   │          │               │   │          │◄─ ─ ─ ─ ─ ─ ─│             │            │          │
   │   │          │               │   │          │ build_tool_call()           │            │          │
   │   │          │               │   │          │ in_flight.push_back()       │            │          │
   │   │          │               │   │          │ needs_follow_up = true      │            │          │
   │   │          │               │   │          │              │              │            │          │
   │   │          │               │   │          │  Completed{token_usage}     │            │          │
   │   │          │               │   │          │◄─ ─ ─ ─ ─ ─ ─│             │            │          │
   │   │          │               │   └────────────────────────────────────────┘            │          │
   │   │          │               │              │              │              │            │          │
   │   │          │               │              │ drain_in_flight()           │            │          │
   │   │          │               │              │─────────────────────────────────────────▶│          │
   │   │          │               │              │              │              │ Exec "ls"  │          │
   │   │          │               │              │              │              │───────┐    │          │
   │   │          │               │              │              │              │◄──────┘    │          │
   │   │          │               │              │    FunctionCallOutput       │            │          │
   │   │          │               │              │◄ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ │          │
   │   │          │               │              │ Record tool  │              │            │          │
   │   │          │               │              │ result       │              │            │          │
   │   │          │               │              │─────────────────────────────────────────────────────▶│
   │   │          │               │              │              │              │            │          │
   │   │          │               │  SamplingRequestResult      │              │            │          │
   │   │          │               │  {needs_follow_up: true}    │              │            │          │
   │   │          │               │◄─────────────│              │              │            │          │
   │   │          │               │              │              │              │            │          │
   │   │          │               │  [needs_follow_up=true --> continue]       │            │          │
   │   │          │               │              │              │              │            │          │
   │   │          │               │              │ clone_history│              │            │          │
   │   │          │               │              │─────────────────────────────────────────────────────▶│
   │   │          │               │              │◄─────────────────────────────────────────────────────│
   │   │          │               │              │              │  History +   │            │          │
   │   │          │               │              │              │  tool results│            │          │
   │   │          │               │              │ run_sampling │              │            │          │
   │   │          │               │              │ _request()   │              │            │          │
   │   │          │               │              │─────────────▶│              │            │          │
   │   │          │               │              │              │ stream()     │            │          │
   │   │          │               │              │              │─────────────▶│            │          │
   │   │          │               │   ┌─ Streaming event loop ──────────────────┐          │          │
   │   │          │               │   │          │  OutputTextDelta            │            │          │
   │   │          │               │   │          │  ("Based on the results...") │            │          │
   │   │          │               │   │          │◄─ ─ ─ ─ ─ ─ ─│             │            │          │
   │  AgentMessageContentDelta    │   │          │              │              │            │          │
   │◄ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─│              │              │            │          │
   │   │          │               │   │          │  OutputItemDone(Message)    │            │          │
   │   │          │               │   │          │◄─ ─ ─ ─ ─ ─ ─│             │            │          │
   │   │          │               │   │          │  Completed    │             │            │          │
   │   │          │               │   │          │◄─ ─ ─ ─ ─ ─ ─│             │            │          │
   │   │          │               │   └────────────────────────────────────────┘            │          │
   │   │          │               │              │              │              │            │          │
   │   │          │               │  SamplingRequestResult      │              │            │          │
   │   │          │               │  {needs_follow_up: false}   │              │            │          │
   │   │          │               │◄─────────────│              │              │            │          │
   │   │          │               │              │              │              │            │          │
   │   │          │               │  [needs_follow_up=false --> break]         │            │          │
   │   └──────────────────────────────────────────────────────────────────────────────────┘           │
   │              │               │              │              │              │            │          │
   │              │               │  Trigger AfterAgent Hook    │              │            │          │
   │              │               │              │──┐           │              │            │          │
   │              │               │              │◄─┘           │              │            │          │
   │              │               │ last_agent_  │              │              │            │          │
   │              │               │ message      │              │              │            │          │
   │              │               │◄─────────────│              │              │            │          │
   │ EventMsg::TurnComplete       │              │              │              │            │          │
   │◄─────────────────────────────│              │              │              │            │          │
   │              │               │              │              │              │            │          │
```

---

## 7. Special Mechanisms

### 7.1 Auto Context Compaction

When token usage exceeds the model's context window threshold, Codex automatically compacts the history:

```rust
// codex.rs:3903-3908
if token_limit_reached && needs_follow_up {
    if run_auto_compact(&sess, &turn_context).await.is_err() {
        return None;
    }
    continue; // Continue iterating after compaction, without interrupting the task
}
```

This ensures that long-running tasks don't fail due to context overflow.

### 7.2 Interrupt Handling

```text
                                                  Timeout
                                           ┌──────────────────────────┐
                                           │                          ▼
┌──────────────┐    ┌─────────────────────┐│   ┌──────────────┐   ┌────────────────────┐
│ Op::Interrupt│───▶│cancellation_token   │├──▶│ Wait 100ms    │   │ handle.abort()     │
└──────────────┘    │.cancel()            ││   │ Graceful      │   │ Force abort        │
                    └─────────────────────┘│   │ shutdown      │   └─────────┬──────────┘
                                           │   └──────┬───────┘              │
                                           │   Normal  │                     │
                                           │   exit    │                     │
                                           │          ▼                     │
                                           │   ┌──────────────┐             │
                                           │   │ Clean up     │             │
                                           │   │ resources    │             │
                                           │   └──────┬───────┘             │
                                           │          │                     │
                                           │          └────────┬────────────┘
                                           │                   ▼
                                           │   ┌───────────────────────────────┐
                                           │   │ Insert turn_aborted marker    │
                                           │   │ into conversation history     │
                                           │   └──────────────┬────────────────┘
                                           │                  ▼
                                           │   ┌───────────────────────────────┐
                                           │   │ Send TurnAborted event        │
                                           │   └───────────────────────────────┘
```

After an interrupt, Codex inserts a guidance message into the conversation history:
> "The user interrupted the previous turn on purpose. If any tools/commands were aborted, they may have partially executed; verify current state before retrying."

This allows the LLM to be aware of the previous interruption in subsequent conversations.

### 7.3 Post-Task Cleanup

**File**: `codex-rs/core/src/tasks/mod.rs:187-219`

```rust
pub async fn on_task_finished(self, turn_context, last_agent_message) {
    // 1. Remove the completed task from active_turn
    // 2. Extract all pending input (if any)
    // 3. Record pending input to history
    // 4. Close exec subprocesses
    // 5. Send TurnComplete event
    let event = EventMsg::TurnComplete(TurnCompleteEvent { last_agent_message });
    self.send_event(turn_context.as_ref(), event).await;
}
```

### 7.4 Approval Workflow

When a tool call requires user approval (controlled by the `AskForApproval` policy), the flow is as follows:

```text
                ┌──────────┐
                │ Tool call │
                └─────┬────┘
                      ▼
                ┌──────────┐
                │ Approval │
                │ policy   │
                └──┬──┬──┬─┘
                   │  │  │
         Never     │  │  │ OnRequest
          ┌────────┘  │  └─────────────────────────────┐
          │           │ UnlessTrusted                   │
          │           ▼                                 │
          │    ┌─────────────┐                          │
          │    │Is trusted   │                          │
          │    │command?     │                          │
          │    └──┬───────┬──┘                          │
          │   Yes │       │ No                          │
          │      ▼       ▼                             │
          │      │  ┌─────────────────────────┐        │
          │      │  │ Request user approval    │◄───────┘
          │      │  │ ExecApprovalRequest event│
          │      │  └───────────┬─────────────┘
          │      │              ▼
          │      │       ┌───────────┐
          │      │       │ User      │
          │      │       │ decision  │
          │      │       └──┬─────┬──┘
          │      │  Approve │     │ Deny
          │      │          │     ▼
          │      │          │  ┌───────────────────────┐
          │      │          │  │ Return rejection info  │
          │      │          │  │ needs_follow_up = true │
          │      │          │  │ Let model know it was  │
          │      │          │  │ rejected               │
          │      │          │  └───────────────────────┘
          ▼      ▼          ▼
        ┌──────────────────────┐
        │ Execute directly     │
        └──────────┬───────────┘
                   ▼
        ┌──────────────────────┐
        │ Tool result          │
        └──────────┬───────────┘
                   ▼
        ┌──────────────────────┐
        │ Record to history    │
        └──────────────────────┘
```

---

## 8. Key File Index

| Function | File Path | Key Lines |
|----------|-----------|-----------|
| **Session-level event loop** | `codex-rs/core/src/codex.rs` | 2692-2831 |
| **Turn iteration loop** | `codex-rs/core/src/codex.rs` | 3700-3962 |
| **Streaming sampling request** | `codex-rs/core/src/codex.rs` | 4624-4911 |
| **Tool execution result collection** | `codex-rs/core/src/codex.rs` | 4597-4614 |
| **Task system (spawn/abort/finish)** | `codex-rs/core/src/tasks/mod.rs` | 116-296 |
| **Regular task** | `codex-rs/core/src/tasks/regular.rs` | 1-42 |
| **Output item handling & needs_follow_up** | `codex-rs/core/src/stream_events_utils.rs` | 46-159 |
| **Tool parallel execution** | `codex-rs/core/src/tools/parallel.rs` | 1-138 |
| **Tool routing & dispatch** | `codex-rs/core/src/tools/router.rs` | 1-191 |
| **Exec layer main loop** | `codex-rs/exec/src/lib.rs` | 489-585 |
| **Protocol definitions (Op/EventMsg)** | `codex-rs/protocol/src/protocol.rs` | 85-886 |

---

## 9. Summary

Codex's event loop follows a clear **"Call - Observe - Decide"** pattern:

1. **Call**: Send complete conversation history to the LLM
2. **Observe**: Stream-receive the LLM response, distinguishing between "plain text messages" and "tool calls"
3. **Decide**: Determine whether to continue via the `needs_follow_up` flag
   - Has tool calls → execute tools → add results to history → go back to step 1
   - No tool calls → task complete, exit loop

This is the engineering implementation of the ReAct (Reasoning + Acting) paradigm: the LLM completes complex tasks through repeated "Think → Act → Observe" cycles, and `needs_follow_up` is the switch for this loop — when the LLM no longer needs to execute any tools, it "tells" Codex the task is complete by only returning a text message.
