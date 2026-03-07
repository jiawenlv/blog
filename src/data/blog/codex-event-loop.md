---
title: "Codex 事件循环与任务处理深度解析"
pubDatetime: 2026-02-23T10:00:00Z
description: "深入分析 Codex 的事件循环、消息调度与异步任务处理机制"
tags: ["codex", "event-loop", "source-code-analysis"]
lang: zh
translationKey: "codex-event-loop"
---

# Codex 事件循环与任务处理深度解析

## 一、整体架构概览

Codex 采用 **Rust 核心引擎 + TypeScript SDK 封装** 的混合架构。核心的 Agent 事件循环完全由 Rust 实现，通过异步通道（channel）驱动的 **Submission Queue / Event Queue (SQ/EQ)** 模式进行通信。

```text
┌─────────────────────────────────────────────────────────────────┐
│                          用户层                                  │
│                                                                 │
│  ┌──────────┐         ┌──────────────────────────────┐          │
│  │ 用户输入  │────────▶│ TypeScript SDK / TUI / CLI   │          │
│  └──────────┘         └──────────────┬───────────────┘          │
└──────────────────────────────────────┼──────────────────────────┘
                                       │
┌──────────────────────────────────────┼──────────────────────────┐
│                          通信层       │                           │
│                                      │ Op::UserTurn             │
│                                      ▼                          │
│  ┌────────────────────────┐    ┌─────────────────────────────┐  │
│  │ Event Queue            │    │ Submission Queue             │  │
│  │ 异步通道 tx_evt/rx_evt │    │ 异步通道 tx_sub/rx_sub       │  │
│  └───────────┬────────────┘    └──────────────┬──────────────┘  │
│              │ EventMsg                       │                  │
│              ▼                                │                  │
│  ┌───────────────────────────────┐            │                  │
│  │ TypeScript SDK / TUI / CLI    │            │                  │
│  └───────────────────────────────┘            │                  │
└───────────────────────────────────────────────┼─────────────────┘
                                                │
┌───────────────────────────────────────────────┼─────────────────┐
│                      Rust 核心引擎             │                  │
│                                               ▼                  │
│  ┌──────────────────────────────────────────────────────────┐   │
│  │ submission_loop (主事件分发循环)                           │   │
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
│  ║ run_turn (核心迭代循环) ★                                ║   │
│  └══════════════════════════════════════════════════════════┘   │
│              │                                                   │
│              │ EventMsg                                          │
│              ▼                                                   │
│       ──▶ Event Queue                                           │
└─────────────────────────────────────────────────────────────────┘
```

---

## 二、三层循环架构

Codex 的事件处理由三层嵌套循环构成，每层职责分明：

```text
┌─────────────────────────────────────────────────────────────────┐
│  第1层: submission_loop — 会话级循环                              │
│                                                                 │
│  while let Ok(sub) = rx_sub.recv().await                        │
│  持续监听用户提交，直到 Op::Shutdown                              │
└────────────────────────────┬────────────────────────────────────┘
                             │ 每次用户提交
                             ▼
┌─────────────────────────────────────────────────────────────────┐
│  第2层: run_turn — Turn 级迭代循环                                │
│                                                                 │
│  loop {                                                         │
│    1. 获取 pending input                                        │
│    2. 构建 prompt                                               │
│    3. 调用 run_sampling_request                                 │
│    4. 检查 needs_follow_up                                      │
│  }                                                              │
└────────────────────────────┬────────────────────────────────────┘
                             │ 每次采样请求
                             ▼
┌─────────────────────────────────────────────────────────────────┐
│  第3层: try_run_sampling_request — 流式事件处理循环               │
│                                                                 │
│  loop {                                                         │
│    event = stream.next().await                                  │
│    match event {                                                │
│      OutputItemDone → 处理工具调用/消息                          │
│      OutputTextDelta → 流式文本                                  │
│      Completed → break                                          │
│    }                                                            │
│  }                                                              │
└────────────────────────────┬────────────────────────────────────┘
                             │
                             │ needs_follow_up=true
                             │
                             └────────────────▶ 回到第2层 (run_turn)
```

---

## 三、完整生命周期详解

### 3.1 第一层：submission_loop — 会话级事件分发

**文件**: `codex-rs/core/src/codex.rs:2692-2831`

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
            // ... 其他操作类型
            _ => {}
        }
    }
}
```

**关键职责：**
- 从 `rx_sub` 通道持续接收用户操作（`Submission`）
- 根据操作类型（`Op`）分发到对应的 handler
- 维护 `previous_context` 用于跨 Turn 的状态延续
- 收到 `Op::Shutdown` 时退出循环

**支持的操作类型：**

| 操作 | 用途 |
|------|------|
| `Op::UserTurn` | 发起新一轮对话（推荐） |
| `Op::UserInput` | 传统用户输入（已弃用） |
| `Op::Interrupt` | 中断当前任务 |
| `Op::ExecApproval` | 审批命令执行 |
| `Op::PatchApproval` | 审批文件补丁 |
| `Op::Compact` | 手动压缩上下文 |
| `Op::Undo` | 撤销上次操作 |
| `Op::Shutdown` | 关闭会话 |

### 3.2 任务生成：spawn_task

**文件**: `codex-rs/core/src/tasks/mod.rs:116-178`

当 `submission_loop` 收到 `Op::UserTurn` 后，会通过 handler 最终调用 `Session::spawn_task`：

```rust
pub async fn spawn_task<T: SessionTask>(self: &Arc<Self>, turn_context: Arc<TurnContext>, input: Vec<UserInput>, task: T) {
    // 1. 中止所有现有任务
    self.abort_all_tasks(TurnAbortReason::Replaced).await;

    // 2. 封装任务并创建取消令牌
    let task: Arc<dyn SessionTask> = Arc::new(task);
    let cancellation_token = CancellationToken::new();
    let done = Arc::new(Notify::new());

    // 3. 在后台 tokio 任务中运行
    let handle = tokio::spawn(async move {
        let last_agent_message = task_for_run.run(session_ctx, ctx, input, cancellation_token).await;

        // 4. 任务完成后：刷新 rollout，发送 TurnComplete 事件
        session_ctx.clone_session().flush_rollout().await;
        if !task_cancellation_token.is_cancelled() {
            sess.on_task_finished(ctx_for_finish, last_agent_message).await;
        }
        done_clone.notify_waiters();
    });

    // 5. 注册为活动任务
    self.register_new_active_task(RunningTask { done, handle, task, cancellation_token, ... }).await;
}
```

**关键设计：**
- **排他性**：新任务会先中止所有现有任务（`abort_all_tasks`）
- **取消安全**：使用 `CancellationToken` 层级传播取消信号
- **生命周期管理**：`AbortOnDropHandle` 确保 handle 被 drop 时任务自动中止
- 对于常规用户任务，`T` 就是 `RegularTask`，其 `run` 方法直接调用 `run_turn`

### 3.3 第二层：run_turn — 核心迭代循环

**文件**: `codex-rs/core/src/codex.rs:3700-3962`

这是 Codex Agent 循环的核心。`run_turn` 负责在一个 Turn 内反复调用 LLM 并执行工具，直到任务完成。

```text
                    (run_turn 开始)
                          │
                          ▼
               ┌─────────────────────┐
               │ 发送 TurnStarted 事件│
               └──────────┬──────────┘
                          ▼
                 ┌─────────────────┐
                 │ token 用量      │
                 │ 超过阈值?       │
                 └───┬─────────┬───┘
                 是   │         │ 否
                     ▼         │
          ┌──────────────────┐ │
          │ 执行自动压缩      │ │
          └────────┬─────────┘ │
                   │           │
                   ▼           ▼
               ┌─────────────────────┐
               │ 加载 Skills 和工具   │
               └──────────┬──────────┘
                          ▼
               ┌──────────────────────────┐
               │ 记录用户 prompt 到历史    │
               └──────────┬───────────────┘
                          ▼
               ┌──────────────────────────┐
               │ 注入 Skill items          │
               └──────────┬───────────────┘
                          ▼
  ┌═══════════════════════════════════════════════════════════════┐
  ║                  核心采样循环 (loop)                           ║
  ║                                                               ║
  ║   (循环开始) ◄──────────────────────────────────────────┐     ║
  ║       │                                                 │     ║
  ║       ▼                                                 │     ║
  ║  ┌──────────────────────────────┐                       │     ║
  ║  │ 获取 pending input            │                       │     ║
  ║  │ 用户在运行时追加的输入         │                       │     ║
  ║  └──────────────┬───────────────┘                       │     ║
  ║                 ▼                                       │     ║
  ║  ┌──────────────────────────────┐                       │     ║
  ║  │ 构建采样请求                  │                       │     ║
  ║  │ sampling_request_input =     │                       │     ║
  ║  │ sess.clone_history().for_prompt()                    │     ║
  ║  └──────────────┬───────────────┘                       │     ║
  ║                 ▼                                       │     ║
  ║  ┌──────────────────────────────┐                       │     ║
  ║  │ 调用 run_sampling_request    │                       │     ║
  ║  │ 向 LLM 发送请求并处理流式响应 │                       │     ║
  ║  └──────────────┬───────────────┘                       │     ║
  ║                 ▼                                       │     ║
  ║           ┌──────────┐                                  │     ║
  ║           │ 结果判断  │                                  │     ║
  ║           └──┬──┬──┬──┬──┬───┘                          │     ║
  ║              │  │  │  │  │                              │     ║
  ║   ┌──────────┘  │  │  │  └──────────────┐              │     ║
  ║   │             │  │  │                 │              │     ║
  ║   ▼             │  ▼  │                 ▼              │     ║
  ║ Ok+follow=false │ Ok+follow=true        Err(其他)      │     ║
  ║ ┌────────────┐  │ +token超限            ┌──────────┐   │     ║
  ║ │ 任务完成    │  │ ┌──────────────┐     │ 发送错误  │   │     ║
  ║ │ 触发Hook   │  │ │ 执行自动压缩  │     │ 事件     │   │     ║
  ║ │ break      │  │ │ continue     ├─────┼──────────┼───┘     ║
  ║ └─────┬──────┘  │ └──────────────┘     └────┬─────┘         ║
  ║       │         │                           │               ║
  ║       │         ▼                           │               ║
  ║       │  Ok+follow=true    Err(TurnAborted) │               ║
  ║       │  +token未超限      ┌──────────┐     │               ║
  ║       │  ┌────────────┐   │ 任务被中断 │     │               ║
  ║       │  │ continue   ├───┼──────────┼───┘ │               ║
  ║       │  │ 继续下次采样│   │ break     │     │               ║
  ║       │  └────────────┘   └────┬─────┘     │               ║
  ║       │         │              │           │               ║
  ║       │         │  Err(InvalidImage)       │               ║
  ║       │         │  ┌──────────────┐        │               ║
  ║       │         │  │ 清理无效图片  ├────────┼───▶ (循环开始) ║
  ║       │         │  │ continue 重试 │        │               ║
  ║       │         │  └──────────────┘        │               ║
  ║       │         └──────────────────────────┼───▶ (循环开始) ║
  ║       │                                    │               ║
  └═══════╪════════════════════════════════════╪═══════════════┘
          │                                    │
          ▼                                    ▼
              (返回 last_agent_message)
```

**核心代码逻辑：**

```rust
pub(crate) async fn run_turn(sess, turn_context, input, cancellation_token) -> Option<String> {
    // 发送 TurnStarted
    sess.send_event(&turn_context, EventMsg::TurnStarted(...)).await;

    // 可能先做自动压缩
    if total_usage_tokens >= auto_compact_limit {
        run_auto_compact(&sess, &turn_context).await?;
    }

    // 记录用户输入到对话历史
    sess.record_user_prompt_and_emit_turn_item(...).await;

    let mut last_agent_message: Option<String> = None;
    let mut client_session = sess.services.model_client.new_session();

    // ⭐ 核心迭代循环
    loop {
        // 1. 收集待处理输入（用户可能在运行中追加了新消息）
        let pending_response_items = sess.get_pending_input().await...;

        // 2. 构建完整的对话历史作为 prompt
        let sampling_request_input = sess.clone_history().await.for_prompt();

        // 3. 调用 LLM 并处理响应
        match run_sampling_request(sess, turn_context, ..., sampling_request_input, ...).await {
            Ok(SamplingRequestResult { needs_follow_up, last_agent_message: msg }) => {
                // 4a. token 超限且仍需继续 → 压缩后继续
                if token_limit_reached && needs_follow_up {
                    run_auto_compact(&sess, &turn_context).await?;
                    continue;
                }
                // 4b. 不需要后续处理 → 任务完成！
                if !needs_follow_up {
                    last_agent_message = msg;
                    break;
                }
                // 4c. 需要后续处理（有工具调用结果待处理）→ 继续迭代
                continue;
            }
            Err(CodexErr::TurnAborted) => break,
            Err(e) => { sess.send_event(..., EventMsg::Error(...)).await; break; }
        }
    }

    last_agent_message
}
```

### 3.4 第三层：try_run_sampling_request — 流式事件处理

**文件**: `codex-rs/core/src/codex.rs:4624-4911`

这是与 LLM 交互的最底层。它发起一次模型调用，流式处理响应，将工具调用排入执行队列。

```text
          (try_run_sampling_request)
                    │
                    ▼
     ┌───────────────────────────────┐
     │ client_session.stream(prompt) │
     │ 发起流式 API 请求              │
     └──────────────┬────────────────┘
                    ▼
     ┌───────────────────────────────┐
     │ 初始化 ToolCallRuntime        │
     │ 创建 FuturesOrdered 队列      │
     └──────────────┬────────────────┘
                    ▼
  ┌═════════════════════════════════════════════════════════════┐
  ║                 流式事件处理循环                              ║
  ║                                                             ║
  ║  (等待下一个事件) ◄────────────────────────────────────┐    ║
  ║       │                                                │    ║
  ║       ▼                                                │    ║
  ║  event = stream.next().await                           │    ║
  ║       │                                                │    ║
  ║       ▼                                                │    ║
  ║  ┌──────────┐                                          │    ║
  ║  │ 事件类型  │                                          │    ║
  ║  └──┬───┬───┬───┬───┬───┬──┘                           │    ║
  ║     │   │   │   │   │   │                              │    ║
  ║     │   │   │   │   │   │                              │    ║
  ║     ▼   │   │   │   │   │                              │    ║
  ║  Created │   │   │   │   │                              │    ║
  ║  ────────┼───┼───┼───┼───┼──────────────────────▶ (回) │    ║
  ║          │   │   │   │   │                              │    ║
  ║          ▼   │   │   │   │                              │    ║
  ║  OutputItemAdded  │   │   │                              │    ║
  ║  ┌─────────────────────┐ │   │                           │    ║
  ║  │处理新输出项开始      │ │   │                           │    ║
  ║  │发送 ItemStarted 事件 │ │   │                           │    ║
  ║  └──────────┬──────────┘ │   │                           │    ║
  ║             └────────────┼───┼───────────────────▶ (回)  │    ║
  ║              │           │   │                           │    ║
  ║              ▼           │   │                           │    ║
  ║      OutputTextDelta     │   │                           │    ║
  ║  ┌──────────────────────┐│   │                           │    ║
  ║  │流式文本增量           ││   │                           │    ║
  ║  │AgentMessageContentDelta│   │                           │    ║
  ║  └──────────┬───────────┘│   │                           │    ║
  ║             └────────────┼───┼───────────────────▶ (回)  │    ║
  ║                          │   │                           │    ║
  ║                          ▼   │                           │    ║
  ║            ReasoningSummaryDelta                          │    ║
  ║  ┌──────────────────────────┐│                           │    ║
  ║  │推理内容增量               ││                           │    ║
  ║  │ReasoningContentDelta     ││                           │    ║
  ║  └──────────┬───────────────┘│                           │    ║
  ║             └────────────────┼───────────────────▶ (回)  │    ║
  ║                              │                           │    ║
  ║                              ▼                           │    ║
  ║                      OutputItemDone                      │    ║
  ║               ┌─────────────────────┐                    │    ║
  ║               │handle_output_item_done()                 │    ║
  ║               └──────────┬──────────┘                    │    ║
  ║                          ▼                               │    ║
  ║                  ┌──────────────┐                        │    ║
  ║                  │ 是工具调用?   │                        │    ║
  ║                  └──┬─────┬──┬──┘                        │    ║
  ║                  是 │     │  │ 错误                      │    ║
  ║                     ▼     │  ▼                           │    ║
  ║  ┌─────────────────────┐  │ ┌─────────────────────┐     │    ║
  ║  │记录到历史            │  │ │记录错误到历史        │     │    ║
  ║  │in_flight.push_back  │  │ │needs_follow_up=true │     │    ║
  ║  │needs_follow_up=true │  │ └──────────┬──────────┘     │    ║
  ║  └──────────┬──────────┘  │            │                │    ║
  ║             │             ▼ 否          │                │    ║
  ║             │  ┌─────────────────────┐ │                │    ║
  ║             │  │记录消息到历史        │ │                │    ║
  ║             │  │提取 last_agent_msg  │ │                │    ║
  ║             │  └──────────┬──────────┘ │                │    ║
  ║             └─────────────┴────────────┘────────▶ (回)  │    ║
  ║                                                         │    ║
  ║                       Completed                              ║
  ║            ┌────────────────────────────────┐                ║
  ║            │ 更新 token 统计                 │                ║
  ║            │ 检查 pending input              │                ║
  ║            │ needs_follow_up |= has_pending  │                ║
  ║            └──────────────┬─────────────────┘                ║
  └═══════════════════════════╪══════════════════════════════════┘
                              ▼
               ┌───────────────────────────────┐
               │ drain_in_flight()              │
               │ 等待所有排队的工具调用完成       │
               │ 将工具输出记录到对话历史         │
               └──────────────┬────────────────┘
                              ▼
               ┌───────────────────────────────┐
               │ 发送 TurnDiff 事件             │
               │ （如果有文件变更）              │
               └──────────────┬────────────────┘
                              ▼
                (返回 SamplingRequestResult)
              {needs_follow_up, last_agent_message}
```

**关键数据结构：**

```rust
// 流式事件处理的结果
struct SamplingRequestResult {
    needs_follow_up: bool,           // 是否需要后续采样
    last_agent_message: Option<String>, // 最后的 agent 文本消息
}

// 单个输出项的处理结果
struct OutputItemResult {
    last_agent_message: Option<String>,
    needs_follow_up: bool,
    tool_future: Option<InFlightFuture<'static>>,  // 工具执行的 Future
}
```

---

## 四、needs_follow_up 判定机制 — 任务完成的核心决策

`needs_follow_up` 是 Codex 决定"继续迭代还是结束任务"的核心布尔标志。

```text
  导致 needs_follow_up = true 的场景              导致 needs_follow_up = false 的场景
  ──────────────────────────────────              ───────────────────────────────────

  ┌──────────────────────────────┐               ┌──────────────────────────────┐
  │ 模型返回了工具调用            │               │ 模型只返回纯文本消息          │
  │ (FunctionCall /              │               │ 没有发起工具调用              │
  │  LocalShellCall /            │───┐           └──────────────┬───────────────┘
  │  CustomToolCall)             │   │                          │
  └──────────────────────────────┘   │           ┌──────────────────────────────┐
                                     │           │ 模型返回推理内容 + 文本       │
  ┌──────────────────────────────┐   │           │ 但没有工具调用               │
  │ 工具调用 ID 缺失              │   │           └──────────────┬───────────────┘
  │ (MissingLocalShellCallId)    │───┤                          │
  └──────────────────────────────┘   │                          │
                                     │                          │
  ┌──────────────────────────────┐   │                          │
  │ 工具请求被拒绝/需直接回复     │   │                          │
  │ (RespondToModel)             │───┤                          │
  └──────────────────────────────┘   │                          │
                                     │                          │
  ┌──────────────────────────────┐   │                          │
  │ 存在 pending user input      │   │                          │
  │ (用户在运行中追加了消息)      │───┘                          │
  └──────────────────────────────┘                              │
                                     │                          │
                                     ▼                          ▼
                          ┌──────────────────┐     ┌──────────────────────┐
                          │needs_follow_up   │     │needs_follow_up       │
                          │    = true        │     │    = false           │
                          │ --> 继续迭代      │     │ --> 任务完成          │
                          └──────────────────┘     └──────────────────────┘
```

**判定逻辑详解（`stream_events_utils.rs:46-159`）：**

```rust
async fn handle_output_item_done(ctx, item, previously_active_item) -> Result<OutputItemResult> {
    let mut output = OutputItemResult::default(); // needs_follow_up 默认 false

    match ToolRouter::build_tool_call(session, item).await {
        // 情况1: 模型发起了工具调用
        Ok(Some(call)) => {
            output.needs_follow_up = true;        // ← 必须继续
            output.tool_future = Some(tool_future); // ← 工具待执行
        }
        // 情况2: 普通消息（文本/推理）
        Ok(None) => {
            output.last_agent_message = last_assistant_message_from_item(&item);
            // needs_follow_up 保持 false → 任务可能完成
        }
        // 情况3: 工具调用格式错误
        Err(FunctionCallError::MissingLocalShellCallId) => {
            output.needs_follow_up = true;  // ← 记录错误后重试
        }
        // 情况4: 工具被拒绝/需要直接回复模型
        Err(FunctionCallError::RespondToModel(message)) => {
            output.needs_follow_up = true;  // ← 将拒绝信息反馈给模型
        }
    }
    Ok(output)
}
```

**在 Completed 事件中的额外检查（`codex.rs:4812`）：**

```rust
ResponseEvent::Completed { .. } => {
    // 即使模型没有发工具调用，如果有用户追加的输入，也需要继续
    needs_follow_up |= sess.has_pending_input().await;
    break Ok(SamplingRequestResult { needs_follow_up, last_agent_message });
}
```

**简单总结：当模型的响应中不包含任何工具调用，且没有待处理的用户输入时，Codex 认为任务已完成。**

---

## 五、工具执行机制

### 5.1 工具调用的并行与串行

**文件**: `codex-rs/core/src/tools/parallel.rs`

Codex 使用 `RwLock` 来控制工具的并行/串行执行：

```rust
pub(crate) struct ToolCallRuntime {
    router: Arc<ToolRouter>,
    session: Arc<Session>,
    turn_context: Arc<TurnContext>,
    tracker: SharedTurnDiffTracker,
    parallel_execution: Arc<RwLock<()>>,  // ← 并行控制锁
}

fn handle_tool_call(self, call: ToolCall, cancellation_token: CancellationToken) {
    let supports_parallel = self.router.tool_supports_parallel(&call.tool_name);

    tokio::spawn(async move {
        tokio::select! {
            // 分支1: 取消信号到达 → 返回 aborted 响应
            _ = cancellation_token.cancelled() => {
                Ok(Self::aborted_response(&call, elapsed))
            },
            // 分支2: 正常执行工具
            res = async {
                let _guard = if supports_parallel {
                    Either::Left(lock.read().await)   // 读锁 → 可并行
                } else {
                    Either::Right(lock.write().await) // 写锁 → 独占执行
                };
                router.dispatch_tool_call(session, turn, tracker, call).await
            } => res,
        }
    });
}
```

### 5.2 工具调用路由

**文件**: `codex-rs/core/src/tools/router.rs`

```text
       ┌───────────────────────────┐
       │ 模型输出 ResponseItem      │
       └─────────────┬─────────────┘
                     ▼
       ┌───────────────────────────┐
       │ ToolRouter::build_tool_call()
       └─────────────┬─────────────┘
                     ▼
               ┌──────────┐
               │ 响应类型  │
               └──┬──┬──┬──┬──┘
                  │  │  │  │
    ┌─────────────┘  │  │  └──────────────────────────┐
    │                │  │                              │
    ▼                │  │                              ▼
 FunctionCall        │  │                   Message / Reasoning /
    │                │  │                   其他非工具类型
    ▼                │  │                       │
 ┌──────────┐       │  │                       ▼
 │是MCP工具? │       │  │              ┌─────────────────┐
 └──┬────┬──┘       │  │              │ 返回 None        │
  是│    │否         │  │              │ 不是工具调用     │
    ▼    ▼           │  │              └─────────────────┘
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
  │ 工具执行结果                      │
  └──────────────┬───────────────────┘
                 ▼
  ┌──────────────────────────────────┐
  │ 记录到对话历史                    │
  │ drain_in_flight()                │
  └──────────────────────────────────┘
```

### 5.3 工具结果排队与收集

在 `try_run_sampling_request` 中，工具调用使用 `FuturesOrdered` 管理：

```rust
// 初始化
let mut in_flight: FuturesOrdered<BoxFuture<'static, CodexResult<ResponseInputItem>>> =
    FuturesOrdered::new();

// 流处理中：工具调用入队
if let Some(tool_future) = output_result.tool_future {
    in_flight.push_back(tool_future);  // 保持顺序
}

// 流结束后：等待所有工具完成
drain_in_flight(&mut in_flight, sess, turn_context).await?;
```

**`drain_in_flight` 实现（`codex.rs:4597-4614`）：**

```rust
async fn drain_in_flight(in_flight, sess, turn_context) -> CodexResult<()> {
    while let Some(res) = in_flight.next().await {
        match res {
            Ok(response_input) => {
                // 工具结果记录到对话历史，下次 LLM 调用时可见
                sess.record_conversation_items(&turn_context, &[response_input.into()]).await;
            }
            Err(err) => error_or_panic(format!("in-flight tool future failed: {err}")),
        }
    }
    Ok(())
}
```

---

## 六、完整单次迭代时序图

```text
  用户       submission_loop   spawn_task     run_turn    run_sampling_req   LLM API     工具执行    对话历史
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
   │              │               │              │ 记录用户prompt│              │            │          │
   │              │               │              │─────────────────────────────────────────────────────▶│
   │              │               │              │              │              │            │          │
   │   ┌──────────────────────────────────────────────────────────────────────────────────┐           │
   │   │                         核心迭代循环 (loop)                                       │           │
   │   │          │               │              │              │              │            │          │
   │   │          │               │              │ clone_history│              │            │          │
   │   │          │               │              │ .for_prompt()│              │            │          │
   │   │          │               │              │─────────────────────────────────────────────────────▶│
   │   │          │               │              │◄─────────────────────────────────────────────────────│
   │   │          │               │              │              │              │            │  完整历史 │
   │   │          │               │              │ run_sampling │              │            │          │
   │   │          │               │              │ _request()   │              │            │          │
   │   │          │               │              │─────────────▶│              │            │          │
   │   │          │               │              │              │ stream()     │            │          │
   │   │          │               │              │              │─────────────▶│            │          │
   │   │          │               │              │              │              │            │          │
   │   │          │               │   ┌─ 流式事件循环 ─────────────────────────┐            │          │
   │   │          │               │   │          │              │              │            │          │
   │   │          │               │   │          │  OutputTextDelta            │            │          │
   │   │          │               │   │          │  ("让我帮你...")             │            │          │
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
   │   │          │               │   └──────────────────────────────────────────┘           │          │
   │   │          │               │              │              │              │            │          │
   │   │          │               │              │ drain_in_flight()           │            │          │
   │   │          │               │              │─────────────────────────────────────────▶│          │
   │   │          │               │              │              │              │ 执行 "ls"  │          │
   │   │          │               │              │              │              │───────┐    │          │
   │   │          │               │              │              │              │◄──────┘    │          │
   │   │          │               │              │    FunctionCallOutput       │            │          │
   │   │          │               │              │◄ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ │          │
   │   │          │               │              │ 记录工具结果 │              │            │          │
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
   │   │          │               │              │              │  历史+工具结果│            │          │
   │   │          │               │              │ run_sampling │              │            │          │
   │   │          │               │              │ _request()   │              │            │          │
   │   │          │               │              │─────────────▶│              │            │          │
   │   │          │               │              │              │ stream()     │            │          │
   │   │          │               │              │              │─────────────▶│            │          │
   │   │          │               │   ┌─ 流式事件循环 ─────────────────────────┐            │          │
   │   │          │               │   │          │  OutputTextDelta            │            │          │
   │   │          │               │   │          │  ("根据结果...")             │            │          │
   │   │          │               │   │          │◄─ ─ ─ ─ ─ ─ ─│             │            │          │
   │  AgentMessageContentDelta    │   │          │              │              │            │          │
   │◄ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─│              │              │            │          │
   │   │          │               │   │          │  OutputItemDone(Message)    │            │          │
   │   │          │               │   │          │◄─ ─ ─ ─ ─ ─ ─│             │            │          │
   │   │          │               │   │          │  Completed    │             │            │          │
   │   │          │               │   │          │◄─ ─ ─ ─ ─ ─ ─│             │            │          │
   │   │          │               │   └──────────────────────────────────────────┘           │          │
   │   │          │               │              │              │              │            │          │
   │   │          │               │  SamplingRequestResult      │              │            │          │
   │   │          │               │  {needs_follow_up: false}   │              │            │          │
   │   │          │               │◄─────────────│              │              │            │          │
   │   │          │               │              │              │              │            │          │
   │   │          │               │  [needs_follow_up=false --> break]         │            │          │
   │   └──────────────────────────────────────────────────────────────────────────────────┘           │
   │              │               │              │              │              │            │          │
   │              │               │  触发 AfterAgent Hook       │              │            │          │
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

## 七、特殊机制

### 7.1 自动上下文压缩（Auto Compact）

当 token 使用量超过模型的上下文窗口阈值时，Codex 会自动压缩历史：

```rust
// codex.rs:3903-3908
if token_limit_reached && needs_follow_up {
    if run_auto_compact(&sess, &turn_context).await.is_err() {
        return None;
    }
    continue; // 压缩后继续迭代，不会中断任务
}
```

这确保了长任务不会因为上下文超限而失败。

### 7.2 中断处理（Interrupt）

```text
                                                  超时
                                           ┌──────────────────────────┐
                                           │                          ▼
┌──────────────┐    ┌─────────────────────┐│   ┌──────────────┐   ┌────────────────────┐
│ Op::Interrupt│───▶│cancellation_token   │├──▶│ 等待 100ms    │   │ handle.abort()     │
└──────────────┘    │.cancel()            ││   │ 优雅关闭      │   │ 强制中止            │
                    └─────────────────────┘│   └──────┬───────┘   └─────────┬──────────┘
                                           │     正常结束│                    │
                                           │          ▼                    │
                                           │   ┌──────────────┐            │
                                           │   │ 清理资源      │            │
                                           │   └──────┬───────┘            │
                                           │          │                    │
                                           │          └────────┬───────────┘
                                           │                   ▼
                                           │   ┌───────────────────────────────┐
                                           │   │ 插入 turn_aborted 标记         │
                                           │   │ 到对话历史                      │
                                           │   └──────────────┬────────────────┘
                                           │                  ▼
                                           │   ┌───────────────────────────────┐
                                           │   │ 发送 TurnAborted 事件          │
                                           │   └───────────────────────────────┘
```

中断后，Codex 会向对话历史插入一条指导信息：
> "The user interrupted the previous turn on purpose. If any tools/commands were aborted, they may have partially executed; verify current state before retrying."

这使得 LLM 在下次对话时能感知到之前的中断。

### 7.3 任务完成后的清理

**文件**: `codex-rs/core/src/tasks/mod.rs:187-219`

```rust
pub async fn on_task_finished(self, turn_context, last_agent_message) {
    // 1. 从 active_turn 中移除已完成的任务
    // 2. 取出所有 pending input（如有）
    // 3. 将 pending input 记录到历史
    // 4. 关闭 exec 子进程
    // 5. 发送 TurnComplete 事件
    let event = EventMsg::TurnComplete(TurnCompleteEvent { last_agent_message });
    self.send_event(turn_context.as_ref(), event).await;
}
```

### 7.4 审批工作流

当工具调用需要用户审批时（由 `AskForApproval` 策略控制），流程如下：

```text
                ┌──────────┐
                │ 工具调用  │
                └─────┬────┘
                      ▼
                ┌──────────┐
                │ 审批策略  │
                └──┬──┬──┬─┘
                   │  │  │
         Never     │  │  │ OnRequest
          ┌────────┘  │  └─────────────────────────────┐
          │           │ UnlessTrusted                   │
          │           ▼                                 │
          │    ┌─────────────┐                          │
          │    │ 是受信命令?  │                          │
          │    └──┬───────┬──┘                          │
          │    是 │       │ 否                          │
          │      ▼       ▼                             │
          │      │  ┌─────────────────────────┐        │
          │      │  │ 请求用户审批             │◄───────┘
          │      │  │ ExecApprovalRequest 事件 │
          │      │  └───────────┬─────────────┘
          │      │              ▼
          │      │       ┌───────────┐
          │      │       │ 用户决定   │
          │      │       └──┬─────┬──┘
          │      │  Approve │     │ Deny
          │      │          │     ▼
          │      │          │  ┌───────────────────────┐
          │      │          │  │ 返回拒绝信息           │
          │      │          │  │ needs_follow_up = true │
          │      │          │  │ 让模型知道被拒绝了      │
          │      │          │  └───────────────────────┘
          ▼      ▼          ▼
        ┌──────────────────────┐
        │ 直接执行              │
        └──────────┬───────────┘
                   ▼
        ┌──────────────────────┐
        │ 工具结果              │
        └──────────┬───────────┘
                   ▼
        ┌──────────────────────┐
        │ 记录到历史            │
        └──────────────────────┘
```

---

## 八、关键文件索引

| 功能 | 文件路径 | 关键行号 |
|------|---------|---------|
| **会话级事件循环** | `codex-rs/core/src/codex.rs` | 2692-2831 |
| **Turn 迭代循环** | `codex-rs/core/src/codex.rs` | 3700-3962 |
| **流式采样请求** | `codex-rs/core/src/codex.rs` | 4624-4911 |
| **工具执行结果收集** | `codex-rs/core/src/codex.rs` | 4597-4614 |
| **任务系统 (spawn/abort/finish)** | `codex-rs/core/src/tasks/mod.rs` | 116-296 |
| **常规任务** | `codex-rs/core/src/tasks/regular.rs` | 1-42 |
| **输出项处理与 needs_follow_up** | `codex-rs/core/src/stream_events_utils.rs` | 46-159 |
| **工具并行执行** | `codex-rs/core/src/tools/parallel.rs` | 1-138 |
| **工具路由与分发** | `codex-rs/core/src/tools/router.rs` | 1-191 |
| **Exec 层主循环** | `codex-rs/exec/src/lib.rs` | 489-585 |
| **协议定义 (Op/EventMsg)** | `codex-rs/protocol/src/protocol.rs` | 85-886 |

---

## 九、总结

Codex 的事件循环遵循一个清晰的 **"调用-观察-决策"** 模式：

1. **调用**：将完整对话历史发送给 LLM
2. **观察**：流式接收 LLM 响应，区分"纯文本消息"和"工具调用"
3. **决策**：通过 `needs_follow_up` 标志判断是否需要继续
   - 有工具调用 → 执行工具 → 将结果加入历史 → 回到第 1 步
   - 无工具调用 → 任务完成，退出循环

这就是 ReAct (Reasoning + Acting) 范式的工程实现：LLM 通过反复的 "思考 → 行动 → 观察" 循环来完成复杂任务，而 `needs_follow_up` 就是这个循环的开关——当 LLM 不再需要执行任何工具时，它通过仅返回文本消息来"告诉" Codex 任务已经完成。
