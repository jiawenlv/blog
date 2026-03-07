---
title: "Codex 工具调用机制深度解析"
pubDatetime: 2026-02-24T10:00:00Z
description: "基于 codex-rs 源码，详细梳理 Codex 处理工具调用的完整流程"
tags: ["codex", "tool-call", "source-code-analysis"]
lang: zh
translationKey: "codex-toolcall"
---

# Codex 工具调用机制深度解析

本文档基于 `codex-rs` (Rust 版本) 源码，详细梳理 Codex 处理工具调用的完整流程。

## 一、总体架构概览

Codex 的工具调用系统由以下核心模块组成：

```
codex-rs/core/src/
├── tools/
│   ├── spec.rs          # 工具定义（ToolSpec）与注册
│   ├── registry.rs      # 工具注册表 & Handler trait
│   ├── router.rs        # 工具路由（解析模型输出 → ToolCall）
│   ├── orchestrator.rs  # 编排器（审批 → 沙箱 → 执行 → 重试）
│   ├── parallel.rs      # 并行工具调用运行时
│   ├── context.rs       # 工具调用上下文（Invocation/Payload/Output）
│   ├── events.rs        # 工具事件发射（Begin/End 通知 UI）
│   ├── sandboxing.rs    # 审批 & 沙箱 trait 定义
│   └── handlers/        # 各工具的具体 Handler 实现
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
├── codex.rs             # 主循环（run_turn / run_sampling_request）
├── stream_events_utils.rs  # 流事件处理（解析模型输出项）
├── client.rs            # API 客户端（构建请求 & 发送）
├── client_common.rs     # ToolSpec 枚举定义 & Prompt 结构
└── function_tool.rs     # FunctionCallError 错误类型
```

## 二、完整流程总览

```text
┌──────────┐
│ 用户输入  │
└────┬─────┘
     │
     ▼
┌─────────────────┐
│ run_turn 主循环  │◄──────────────────────────────────────┐
└────┬────────────┘                                        │
     │                                                     │
     ▼                                                     │
┌──────────────────┐                                       │
│ 收集 MCP 工具列表 │                                       │
└────┬─────────────┘                                       │
     │                                                     │
     ▼                                                     │
┌──────────────────────────────┐                           │
│ ToolRouter::from_config()    │                           │
│ 构建 ToolRouter              │                           │
└────┬─────────────────────────┘                           │
     │                                                     │
     ▼                                                     │
┌──────────────────────────────┐                           │
│ 构建 Prompt                  │                           │
│ (含 tools: router.specs())   │                           │
└────┬─────────────────────────┘                           │
     │                                                     │
     ▼                                                     │
┌────────────────────────────────────────┐                 │
│ 序列化为 JSON                          │                 │
│ create_tools_json_for_responses_api()  │                 │
└────┬───────────────────────────────────┘                 │
     │                                                     │
     ▼                                                     │
┌────────────────────┐                                     │
│ 发送请求到 LLM API │                                     │
└────┬───────────────┘                                     │
     │                                                     │
     ▼                                                     │
┌──────────────────┐                                       │
│ 流式接收响应      │                                       │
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
│ 是否为工具调用?                   │                       │
├──────────┬───────────────────────┘                       │
│ 是       │ 否                                            │
▼          ▼                                               │
┌────────────────┐  ┌────────────────┐                     │
│ 创建 ToolCall  │  │ 处理为文本消息  │                     │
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
│ 查找 Handler │                                           │
├──────┬───────┘                                           │
│找到  │ 未找到                                             │
▼      ▼                                                   │
┌──────────────────────────┐  ┌───────────────────────────┐│
│handler.handle(invocation)│  │返回 unsupported tool 错误 ││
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
│ 转为 ResponseInputItem     │                            │
└────┬────────────────────────┘                            │
     │                                                     │
     ▼                                                     │
┌────────────────┐                                         │
│ 记录到会话历史  │                                         │
└────┬───────────┘                                         │
     │                                                     │
     ▼                                                     │
┌──────────────────┐                                       │
│ needs_follow_up? │                                       │
├──────┬───────────┘                                       │
│ 是   │ 否                                                │
│      ▼                                                   │
│  ┌───────────┐                                           │
│  │ Turn 结束 │                                           │
│  └───────────┘                                           │
└──────────────────────────────────────────────────────────┘
```

## 三、阶段一：工具发现与注册

### 3.1 工具如何被"发现"

Codex 知道有哪些工具可用，是在**每次 sampling request 开始时**动态构建的。核心入口在 `codex.rs` 的 `run_sampling_request()` 函数中：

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

工具来源有**三类**：

| 来源 | 说明 | 示例 |
|------|------|------|
| **内置工具** | 根据 `ToolsConfig` 静态配置 | `shell`, `apply_patch`, `read_file`, `view_image` 等 |
| **MCP 工具** | 从已连接的 MCP Server 动态获取 | `server_name/tool_name` 格式 |
| **动态工具** | 通过 `DynamicToolSpec` 注入 | 运行时注册的自定义工具 |

### 3.2 ToolSpec 定义

`ToolSpec` 是发送给 LLM 的工具描述格式（`client_common.rs:168-186`）：

```rust
#[derive(Serialize)]
#[serde(tag = "type")]
pub enum ToolSpec {
    #[serde(rename = "function")]
    Function(ResponsesApiTool),   // 标准函数工具（JSON Schema 参数）

    #[serde(rename = "local_shell")]
    LocalShell {},                // 本地 Shell 执行

    #[serde(rename = "web_search")]
    WebSearch { external_web_access: Option<bool> },  // 网页搜索

    #[serde(rename = "custom")]
    Freeform(FreeformTool),       // 自由格式工具（如 apply_patch）
}
```

其中 `ResponsesApiTool` 包含 `name`、`description`、`strict` 和 `parameters`（JSON Schema）。

### 3.3 工具注册流程

`build_specs()` 函数（`spec.rs:1271-1481`）是核心注册逻辑：

```text
┌─────────────┐
│ ToolsConfig  │───┐
└──────────────┘   │
┌─────────────┐    │    ┌──────────────┐    ┌─────────────────────────────────┐
│ MCP Tools   │────┼───▶│ build_specs  │───▶│ ToolRegistryBuilder             │
└─────────────┘    │    └──────────────┘    │                                 │
┌──────────────┐   │                        │  ──push_spec──▶                 │
│ Dynamic Tools│───┘                        │    Vec<ConfiguredToolSpec>       │
└──────────────┘                            │    (发送给 LLM)                 │
                                            │                                 │
                                            │  ──register_handler──▶          │
                                            │    HashMap<String, Handler>     │
                                            │    (本地执行)                    │
                                            │                                 │
                                            │  ──build──▶                     │
                                            │    (specs, ToolRegistry)        │
                                            └─────────────────────────────────┘
```

注册过程根据配置条件决定注册哪些工具：

```rust
// Shell 工具类型选择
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
    ConfigShellToolType::Disabled => { /* 不注册 */ }
    // ...
}

// 条件性注册
if config.memory_tools { builder.push_spec(create_get_memory_tool()); }
if config.collab_tools { /* 注册 spawn_agent, send_input, wait 等 */ }

// MCP 工具转换 & 注册
for (name, tool) in mcp_tools {
    let converted = mcp_tool_to_openai_tool(name, tool);
    builder.push_spec(ToolSpec::Function(converted));
    builder.register_handler(name, mcp_handler);
}
```

### 3.4 ToolsConfig 如何决定

`ToolsConfig` 由模型信息 (`ModelInfo`) 和功能特性标志 (`Features`) 共同决定（`spec.rs:45-93`）：

```rust
impl ToolsConfig {
    pub fn new(params: &ToolsConfigParams) -> Self {
        let shell_type = if !features.enabled(Feature::ShellTool) {
            ConfigShellToolType::Disabled
        } else if features.enabled(Feature::UnifiedExec) {
            ConfigShellToolType::UnifiedExec
        } else {
            model_info.shell_type  // 由模型决定
        };
        // ...
    }
}
```

## 四、阶段二：工具规格发送给 LLM

### 4.1 构建 Prompt

工具规格通过 `Prompt` 结构体（`client_common.rs`）传递：

```rust
let prompt = Prompt {
    input,                              // 对话历史
    tools: router.specs(),              // ← 工具规格列表
    parallel_tool_calls: model_supports_parallel,
    base_instructions,                  // 系统指令
    personality: turn_context.personality,
    output_schema: ...,
};
```

### 4.2 序列化为 API JSON

`create_tools_json_for_responses_api()`（`spec.rs:1086-1097`）将 `ToolSpec` 序列化为 OpenAI Responses API 格式：

```rust
pub fn create_tools_json_for_responses_api(
    tools: &[ToolSpec],
) -> Result<Vec<serde_json::Value>> {
    tools.iter()
        .map(|tool| serde_json::to_value(tool))
        .collect()
}
```

序列化后的 JSON 示例：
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

### 4.3 MCP 工具 Schema 适配

MCP 工具的 Schema 可能与 OpenAI 格式不完全兼容，`sanitize_json_schema()` 函数（`spec.rs:1166-1268`）负责修补：

- 缺少 `type` 字段 → 根据 `properties`/`items` 等关键字推断
- `integer` 类型 → 规范化为 `number`
- 数组缺少 `items` → 默认 `{ "type": "string" }`
- 对象缺少 `properties` → 填充空对象
- JSON Schema 布尔简写 → 转为 `{ "type": "string" }`

## 五、阶段三：LLM 选择并调用工具

**工具选择完全由 LLM 负责。** Codex 将工具列表连同用户消息发送给 LLM API，模型自主决定是否调用工具、调用哪个工具、传什么参数。

LLM 返回的流式事件中，工具调用通过 `ResponseEvent::OutputItemDone(ResponseItem)` 传回。

相关的 `ResponseItem` 变体定义（`protocol/src/models.rs`）：

```rust
pub enum ResponseItem {
    // 标准函数调用（来自 Responses API）
    FunctionCall {
        name: String,       // 工具名称
        arguments: String,  // JSON 字符串形式的参数
        call_id: String,    // 调用 ID（用于匹配返回结果）
    },

    // 本地 Shell 调用（structured output 模式）
    LocalShellCall {
        call_id: Option<String>,
        action: LocalShellAction,  // 包含 command, working_directory 等
    },

    // 自定义/自由格式工具调用（如 apply_patch）
    CustomToolCall {
        name: String,
        input: String,      // 纯文本输入
        call_id: String,
    },
    // ...
}
```

## 六、阶段四：解析模型输出 → 构建 ToolCall

### 6.1 流事件处理入口

`handle_output_item_done()`（`stream_events_utils.rs:46-159`）是处理模型输出项的核心：

```rust
pub async fn handle_output_item_done(
    ctx: &mut HandleOutputCtx,
    item: ResponseItem,
    previously_active_item: Option<TurnItem>,
) -> Result<OutputItemResult> {
    match ToolRouter::build_tool_call(ctx.sess.as_ref(), item.clone()).await {
        Ok(Some(call)) => {
            // 记录到会话历史
            ctx.sess.record_conversation_items(&ctx.turn_context, &[item]).await;

            // 异步执行工具
            let tool_future = Box::pin(
                ctx.tool_runtime.clone()
                    .handle_tool_call(call, cancellation_token)
            );
            output.needs_follow_up = true;
            output.tool_future = Some(tool_future);
        }
        Ok(None) => { /* 非工具调用：文本消息/推理 */ }
        Err(FunctionCallError::RespondToModel(msg)) => {
            // 错误也回传给模型，设 needs_follow_up = true
        }
        Err(FunctionCallError::Fatal(msg)) => {
            return Err(CodexErr::Fatal(msg));
        }
    }
}
```

### 6.2 ToolRouter::build_tool_call()

`router.rs:63-132` 负责将 `ResponseItem` 解析为统一的 `ToolCall` 结构：

```text
┌──────────────┐
│ ResponseItem │
└──────┬───────┘
       │
       ▼
┌──────────────┐
│  item 类型?  │
├──────────────┤
│              │
├─FunctionCall─┼──CustomToolCall───┬──LocalShellCall──┬──其他──────────┐
│              │                   │                  │                │
▼              │                   ▼                  ▼                ▼
┌────────────┐ │    ┌──────────────────────┐ ┌────────────────────┐ ┌──────────┐
│是 MCP 工具?│ │    │ ToolPayload::Custom  │ │ToolPayload::       │ │返回 None │
├────┬───────┘ │    │ {input}              │ │  LocalShell{params}│ └──────────┘
│是  │否       │    └──────────┬───────────┘ └─────────┬──────────┘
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

MCP 工具名称格式为 `server_name/tool_name`，通过 `session.parse_mcp_tool_name()` 解析：

```rust
if let Some((server, tool)) = session.parse_mcp_tool_name(&name).await {
    // MCP 工具
    payload = ToolPayload::Mcp { server, tool, raw_arguments }
} else {
    // 内置函数工具
    payload = ToolPayload::Function { arguments }
}
```

## 七、阶段五：工具执行

### 7.1 并行执行运行时

`ToolCallRuntime`（`parallel.rs`）管理工具的并行/串行执行：

```rust
pub fn handle_tool_call(self, call: ToolCall, cancellation_token: CancellationToken)
    -> impl Future<Output = Result<ResponseInputItem, CodexErr>>
{
    let supports_parallel = self.router.tool_supports_parallel(&call.tool_name);

    tokio::spawn(async move {
        tokio::select! {
            // 支持取消
            _ = cancellation_token.cancelled() => {
                Ok(Self::aborted_response(&call, elapsed))
            }
            // 实际执行
            res = async {
                let _guard = if supports_parallel {
                    Either::Left(lock.read().await)   // 读锁：可并行
                } else {
                    Either::Right(lock.write().await)  // 写锁：互斥
                };
                router.dispatch_tool_call(session, turn, tracker, call).await
            } => res,
        }
    })
}
```

关键设计：通过 `RwLock` 实现并行控制——
- **支持并行的工具**（如 `read_file`, `grep_files`, `shell`）取读锁，可同时执行
- **不支持并行的工具**取写锁，独占执行

### 7.2 ToolRegistry::dispatch()

`registry.rs:71-169` 是工具执行的核心分发逻辑：

```text
┌───────────────────────┐
│ dispatch(invocation)  │
└──────────┬────────────┘
           │
           ▼
    ┌──────────────┐
    │ 查找 handler │
    ├──────┬───────┘
    │未找到│找到
    │      │
    ▼      ▼
┌──────────────────────────┐  ┌────────────────┐
│FunctionCallError::       │  │ matches_kind?  │
│  RespondToModel          │  ├──────┬─────────┘
│  'unsupported tool call' │  │不匹配│匹配
└──────────────────────────┘  │      │
                              ▼      ▼
              ┌─────────────────────────┐  ┌───────────────┐
              │FunctionCallError::Fatal │  │ is_mutating?  │
              │'incompatible payload'   │  ├──────┬────────┘
              └─────────────────────────┘  │ 是   │ 否
                                           ▼      │
                              ┌──────────────────┐│
                              │等待 tool_call_gate││
                              │(全局写入门控)     ││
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

#### ToolHandler trait

每个工具都实现了 `ToolHandler` trait（`registry.rs:26-48`）：

```rust
#[async_trait]
pub trait ToolHandler: Send + Sync {
    fn kind(&self) -> ToolKind;           // Function 或 Mcp

    async fn is_mutating(&self, invocation: &ToolInvocation) -> bool {
        false  // 默认只读
    }

    async fn handle(&self, invocation: ToolInvocation)
        -> Result<ToolOutput, FunctionCallError>;
}
```

### 7.3 Shell 工具执行详细流程（以 ShellHandler 为例）

Shell 工具是最复杂的内置工具之一，涉及审批、沙箱、执行的完整编排：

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
│ 创建 ExecParams  │
└────────┬─────────┘
         │
         ▼
┌──────────────────────────────────┐
│ intercept_apply_patch()?         │
│ 检查是否为 apply_patch 拦截      │
├──────────┬───────────────────────┘
│ 被拦截   │ 未拦截
▼          ▼
┌────────────────┐  ┌───────────────────────────────┐
│返回 patch 结果 │  │ ToolEmitter::shell()           │
└────────────────┘  │ 发送 ExecCommandBegin 事件     │
                    └──────────────┬────────────────┘
                                   │
                                   ▼
                    ┌─────────────────────────────────┐
                    │ 创建 ExecApprovalRequirement     │
                    │ (exec_policy 判定)               │
                    └──────────────┬──────────────────┘
                                   │
                                   ▼
                    ┌─────────────────────────┐
                    │ ToolOrchestrator::run() │
                    └──────────┬──────────────┘
                               │
                               ▼
                    ┌────────────────┐
                    │   审批检查      │
                    ├────┬─────┬─────┘
                    │    │     │
              Skip  │    │     │ NeedsApproval
                    │    │     ▼
                    │    │  ┌──────────────────┐
                    │    │  │ 请求用户审批      │
                    │    │  ├────────┬─────────┘
                    │    │  │Approved│Denied
                    ▼    │  ▼       ▼
              ┌──────┐   │       ┌────────────────┐
              │直接  │◄──┘       │ 返回拒绝错误    │◄── Forbidden
              │执行  │           └────────────────┘
              └──┬───┘
                 │
                 ▼
    ┌──────────────────────────┐
    │ 选择沙箱类型              │
    │ (SandboxManager)         │
    └──────────┬───────────────┘
               │
               ▼
    ┌──────────────────────────┐
    │ ShellRuntime::run()      │
    │ 第一次执行               │
    ├──────────┬───────────────┘
    │ 成功     │ 沙箱拒绝
    │          ▼
    │   ┌────────────┐
    │   │ 可升级?     │
    │   ├──────┬─────┘
    │   │ 是   │ 否
    │   ▼      ▼
    │  ┌─────────────────────┐  ┌─────────────────────┐
    │  │ 再次请求审批         │  │ 返回沙箱拒绝错误    │
    │  │ (无沙箱重试)         │  └─────────────────────┘
    │  └────────┬────────────┘
    │     批准  │
    │           ▼
    │  ┌─────────────────────┐
    │  │ 第二次执行 (无沙箱)  │
    │  └────────┬────────────┘
    │           │
    ▼           ▼
┌──────────────────────────────────┐
│ 返回输出                         │
└──────────────┬───────────────────┘
               │
               ▼
┌──────────────────────────────────┐
│ ToolEmitter::finish()            │
│ 发送 ExecCommandEnd 事件         │
└──────────────┬───────────────────┘
               │
               ▼
┌──────────────────────────────────┐
│ ToolOutput::Function             │
│ {body, success: Some(true)}      │
└──────────────────────────────────┘
```

### 7.4 编排器（ToolOrchestrator）

`orchestrator.rs` 实现了 "审批 → 沙箱选择 → 执行 → 失败重试" 的标准流程：

```rust
pub async fn run<Rq, Out, T>(
    &mut self, tool: &mut T, req: &Rq, ...
) -> Result<Out, ToolError> {
    // 1) 审批
    let requirement = tool.exec_approval_requirement(req);
    match requirement {
        ExecApprovalRequirement::Skip { .. } => { /* 跳过审批 */ }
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

    // 2) 第一次尝试（带沙箱）
    let sandbox = self.sandbox.select_initial(...);
    match tool.run(req, &SandboxAttempt { sandbox, ... }).await {
        Ok(out) => Ok(out),
        Err(SandboxErr::Denied { output }) => {
            // 3) 沙箱拒绝后，请求用户审批无沙箱重试
            let decision = tool.start_approval_async(req, ctx).await;
            // 4) 第二次尝试（无沙箱）
            tool.run(req, &SandboxAttempt { sandbox: None }).await
        }
    }
}
```

### 7.5 审批缓存机制

`sandboxing.rs` 中的 `with_cached_approval()` 实现了 "审批一次，会话内免重复" 的语义：

```rust
pub async fn with_cached_approval<K>(
    services: &SessionServices,
    tool_name: &str,
    keys: Vec<K>,     // 审批键（如文件路径、命令前缀）
    fetch: F,         // 实际审批函数
) -> ReviewDecision {
    // 所有键都已被批准？
    let already_approved = keys.iter()
        .all(|key| matches!(store.get(key), Some(ReviewDecision::ApprovedForSession)));

    if already_approved {
        return ReviewDecision::ApprovedForSession;
    }

    // 实际请求用户审批
    let decision = fetch().await;

    // 缓存审批结果
    if matches!(decision, ReviewDecision::ApprovedForSession) {
        for key in keys {
            store.put(key, ReviewDecision::ApprovedForSession);
        }
    }
    decision
}
```

## 八、阶段六：处理工具返回结果

### 8.1 ToolOutput 类型

工具执行完成后返回 `ToolOutput`（`context.rs:58-69`）：

```rust
pub enum ToolOutput {
    Function {
        body: FunctionCallOutputBody,  // 文本或结构化内容
        success: Option<bool>,         // 是否成功
    },
    Mcp {
        result: Result<CallToolResult, String>,  // MCP 结果
    },
}
```

### 8.2 转换为 API 响应格式

`ToolOutput::into_response()`（`context.rs:88-118`）将工具输出转为 `ResponseInputItem`，以便送回 LLM：

```rust
pub fn into_response(self, call_id: &str, payload: &ToolPayload) -> ResponseInputItem {
    match self {
        ToolOutput::Function { body, success } => {
            if matches!(payload, ToolPayload::Custom { .. }) {
                // 自由格式工具 → CustomToolCallOutput
                ResponseInputItem::CustomToolCallOutput {
                    call_id, output: body.to_text()
                }
            } else {
                // 标准函数工具 → FunctionCallOutput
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

### 8.3 输出格式化与截断

Shell 命令的输出通过 `format_exec_output_for_model_structured()`（`mod.rs:27-64`）格式化：

```json
{
  "output": "...(可能被截断的输出)...",
  "metadata": {
    "exit_code": 0,
    "duration_seconds": 1.2
  }
}
```

截断策略由 `TruncationPolicy` 控制，防止超长输出耗尽 token 预算。

## 九、阶段七：判定工具调用是否成功

### 9.1 成功判定标准

| 工具类型 | 成功条件 | 对应代码 |
|----------|----------|----------|
| **Shell/Exec 工具** | `exit_code == 0` | `events.rs:281-283` |
| **Function 工具** | `ToolOutput.success == Some(true)` | `context.rs:82-84` |
| **MCP 工具** | `result.is_ok()` | `context.rs:85` |
| **Apply Patch** | patch 进程 exit_code == 0 | `events.rs:197-199` |

### 9.2 错误处理路径

```text
┌─────────────────┐
│ handler.handle   │
└────────┬────────┘
         │
         ▼
┌──────────────┐
│  执行结果?    │
├──────┬───────┼──────────────────────┐
│      │       │                      │
│Ok    │Err    │                      │Err(Fatal)
│      │(RespondToModel)              │
▼      ▼                              ▼
┌────────────────┐ ┌──────────────────────┐ ┌───────────────┐
│ 正常返回       │ │ 错误信息回传给 LLM    │ │ 致命错误      │
│ success=true   │ │ (模型可尝试修正)      │ │ Turn 终止     │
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
              │ 记录到历史      │
              └───────┬────────┘
                      │
                      ▼
              ┌──────────────────┐
              │ needs_follow_up? │
              ├──────┬───────────┘
              │true  │false
              ▼      ▼
┌──────────────────────┐  ┌───────────┐
│ 继续 Turn 循环       │  │ Turn 结束 │
│ 模型看到工具结果     │  └───────────┘
└──────────────────────┘
```

关键设计：**非致命错误也会回传给 LLM**，让模型有机会基于错误信息重新尝试：

```rust
// router.rs:159-168
match self.registry.dispatch(invocation).await {
    Ok(response) => Ok(response),
    Err(FunctionCallError::Fatal(msg)) => Err(FunctionCallError::Fatal(msg)),
    Err(err) => {
        // 非致命错误 → 构建失败响应，回传给模型
        Ok(Self::failure_response(failure_call_id, payload_outputs_custom, err))
    }
}
```

失败响应格式：
```rust
// 标准函数工具
ResponseInputItem::FunctionCallOutput {
    call_id,
    output: FunctionCallOutputPayload {
        body: FunctionCallOutputBody::Text(error_message),
        success: Some(false),
    },
}
```

### 9.3 沙箱相关的特殊错误处理

沙箱拒绝和超时有专门的处理（`events.rs:288-294`）：

```rust
Err(ToolError::Codex(CodexErr::Sandbox(SandboxErr::Timeout { output })))
| Err(ToolError::Codex(CodexErr::Sandbox(SandboxErr::Denied { output }))) => {
    let response = emitter.format_exec_output_for_model(&output, ctx);
    (ToolEventStage::Failure(ToolEventFailure::Output(output)),
     Err(FunctionCallError::RespondToModel(response)))
}
```

超时输出前会添加提示信息：
```
command timed out after 5000 milliseconds
<原始输出>
```

## 十、阶段八：Turn 循环与工具调用迭代

### 10.1 主循环逻辑

`run_turn()`（`codex.rs:3700-3962`）的核心循环：

```rust
loop {
    // 1. 获取待处理输入
    let pending = sess.get_pending_input().await;

    // 2. 构建完整对话历史
    let input = sess.clone_history().await.for_prompt();

    // 3. 执行 sampling request
    match run_sampling_request(router, sess, turn_context, input, ...).await {
        Ok(SamplingRequestResult { needs_follow_up, last_agent_message }) => {
            if !needs_follow_up {
                // 模型没有调用工具 → Turn 结束
                break;
            }
            // 模型调用了工具 → 工具输出已加入历史 → 继续循环
            continue;
        }
        Err(CodexErr::TurnAborted) => break,
        Err(e) => { /* 错误处理 */ break; }
    }
}
```

### 10.2 关键设计：needs_follow_up

`needs_follow_up` 标志决定 Turn 是否继续：

- `true`：模型调用了工具（或有错误需要回传） → 工具结果加入历史 → 再次调用 LLM
- `false`：模型只输出了文本消息 → Turn 结束

这形成了一个 **Agent 循环**：
```
用户输入 → LLM → 工具调用 → 工具结果 → LLM → 工具调用 → ... → 最终文本回复
```

## 十一、事件通知机制

工具执行过程中会发射 UI 事件，让前端实时展示状态：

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
   │                        │  审批 + 沙箱 + 执行          │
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

对于 `apply_patch` 工具：
```
PatchApplyBegin {changes: {path: FileChange}} → 执行 → PatchApplyEnd {success, stdout, stderr}
```

## 十二、内置工具清单

| 工具名 | Handler | 说明 | 支持并行 |
|--------|---------|------|---------|
| `shell` | `ShellHandler` | execvp 执行命令 | 是 |
| `shell_command` | `ShellCommandHandler` | 用户默认 shell 执行 | 是 |
| `exec_command` | `UnifiedExecHandler` | PTY 交互式执行 | 是 |
| `write_stdin` | `UnifiedExecHandler` | 向 PTY 会话写入 | 否 |
| `apply_patch` | `ApplyPatchHandler` | 应用代码补丁 | 否 |
| `read_file` | `ReadFileHandler` | 读取文件内容 | 是 |
| `grep_files` | `GrepFilesHandler` | 正则搜索文件 | 是 |
| `list_dir` | `ListDirHandler` | 列出目录内容 | 是 |
| `view_image` | `ViewImageHandler` | 查看本地图片 | 是 |
| `update_plan` | `PlanHandler` | 更新执行计划 | 否 |
| `request_user_input` | `RequestUserInputHandler` | 请求用户输入 | 否 |
| `get_memory` | `GetMemoryHandler` | 获取记忆数据 | 否 |
| `spawn_agent` | `CollabHandler` | 创建子 Agent | 否 |
| `send_input` | `CollabHandler` | 向子 Agent 发消息 | 否 |
| `wait` | `CollabHandler` | 等待子 Agent 完成 | 否 |
| `close_agent` | `CollabHandler` | 关闭子 Agent | 否 |
| `resume_agent` | `CollabHandler` | 恢复子 Agent | 否 |
| `web_search` | (API 内置) | 网页搜索 | - |
| `local_shell` | `ShellHandler` | 本地 Shell (别名) | 是 |
| `container.exec` | `ShellHandler` | 容器执行 (别名) | 是 |
| `*/<mcp_tool>` | `McpHandler` | MCP 工具 (动态) | 否 |
| `(dynamic)` | `DynamicToolHandler` | 动态工具 | 否 |
| `test_sync_tool` | `TestSyncHandler` | 测试同步 (仅测试) | 是 |

## 十三、关键设计总结

1. **工具选择由 LLM 全权决定**：Codex 只负责告诉 LLM 有哪些工具可用（通过 JSON Schema），由 LLM 自主选择调用。

2. **动态工具集**：每次 sampling request 都会重新构建工具列表，可以包含从 MCP Server 动态发现的工具。

3. **统一的 Payload 抽象**：`ToolPayload` 将 Function/Custom/LocalShell/Mcp 四种调用方式统一为一个枚举，简化下游处理。

4. **审批-沙箱-重试三段式编排**：`ToolOrchestrator` 实现了安全的命令执行流程，支持沙箱拒绝后的升级重试。

5. **非致命错误回传模型**：工具执行失败不会直接终止 Turn，而是将错误信息回传给 LLM，让模型有机会修正。

6. **并行与串行控制**：通过 `RwLock` 实现细粒度的并行控制，只读工具可并行，可变操作互斥。

7. **Agent 循环**：`needs_follow_up` 驱动的 Turn 循环实现了 "LLM → 工具 → LLM → ..." 的多步推理。
