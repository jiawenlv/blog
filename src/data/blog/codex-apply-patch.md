---
title: "Codex apply_patch 工具深度解析"
pubDatetime: 2026-02-22T10:00:00Z
description: "深入分析 OpenAI Codex 的 apply_patch 文件编辑工具实现原理"
tags: ["codex", "apply-patch", "source-code-analysis"]
lang: zh
translationKey: "codex-apply-patch"
---

# Codex apply_patch 工具深度解析

## 目录

1. [概述](#概述)
2. [补丁格式与使用方式](#补丁格式与使用方式)
3. [代码结构](#代码结构)
4. [核心实现原理](#核心实现原理)
5. [apply_patch_tool_instructions.md 的作用](#apply_patch_tool_instructionsmd-的作用)
6. [与 Codex 其他部分的集成](#与-codex-其他部分的集成)
7. [测试体系](#测试体系)
8. [关键设计决策](#关键设计决策)

---

## 概述

`apply_patch` 是 Codex 中专为 AI 代理设计的文件修改工具，以独立 Rust crate (`codex-apply-patch`) 的形式存在。它定义了一套简洁的、面向文件操作的 diff 格式，使 LLM 能够安全、精确地修改代码文件。

**核心特性：**
- 自定义补丁格式（不是标准 unified diff），更易于 LLM 生成
- 支持 Add / Delete / Update / Move 四种文件操作
- 模糊行匹配（容忍空白差异和 Unicode 标点符号差异）
- 可作为独立 CLI 工具运行，也可内嵌到 Codex 引擎中
- 通过 `tree-sitter` 解析 bash heredoc，兼容多种 LLM 输出风格

**文件位置：**
```
codex-rs/
└── apply-patch/                          # 独立 crate
    ├── Cargo.toml
    ├── apply_patch_tool_instructions.md  # 给 LLM 看的工具说明文档
    └── src/
        ├── lib.rs                        # 公开 API 和核心逻辑（1066 行）
        ├── main.rs                       # 独立 CLI 入口
        ├── parser.rs                     # 补丁格式解析器（764 行）
        ├── invocation.rs                 # Shell 脚本/heredoc 提取（814 行）
        ├── seek_sequence.rs              # 模糊行匹配（152 行）
        └── standalone_executable.rs      # CLI 执行逻辑
```

---

## 补丁格式与使用方式

### 基本结构

```
*** Begin Patch
[ 一个或多个文件操作 ]
*** End Patch
```

### 三种操作头

| 操作头 | 含义 |
|--------|------|
| `*** Add File: <path>` | 创建新文件，后跟以 `+` 开头的内容行 |
| `*** Delete File: <path>` | 删除现有文件，后面没有内容 |
| `*** Update File: <path>` | 就地修改文件，可选地跟 `*** Move to: <new_path>` 做重命名 |

### Hunk 格式（用于 Update File）

```
@@ [可选的上下文标识，如函数名、类名]
 context_line   (空格前缀 = 上下文行，原样保留)
-old_line       (减号前缀 = 要删除的行)
+new_line       (加号前缀 = 要添加的行)
*** End of File (可选，标记该 chunk 位于文件末尾)
```

### 完整示例

```
*** Begin Patch
*** Add File: hello.txt
+Hello world
*** Update File: src/app.py
*** Move to: src/main.py
@@ def greet():
-print("Hi")
+print("Hello, world!")
*** Delete File: obsolete.txt
*** End Patch
```

### 调用方式

**直接参数方式（标准）：**
```shell
apply_patch "*** Begin Patch\n*** Add File: hello.txt\n+Hello, world!\n*** End Patch\n"
```

**Heredoc 方式（LLM 兼容）：**
```shell
apply_patch <<'EOF'
*** Begin Patch
*** Add File: hello.txt
+Hello, world!
*** End Patch
EOF
```

**带工作目录（在 Codex 内部）：**
```shell
cd /some/dir && apply_patch <<'EOF'
...
EOF
```

### 重要约束

- 路径必须是**相对路径**，不允许绝对路径
- Add File 的每行内容必须以 `+` 开头
- 默认建议提供 3 行前后上下文，保证 hunk 定位准确
- 当 3 行上下文不足以唯一定位时，使用多个 `@@` 语句层层缩小范围

---

## 代码结构

### 模块划分

```text
                    ┌──────────────────────┐
                    │  lib.rs - 公开 API   │
                    └──────────┬───────────┘
            ┌─────────┬───────┼────────┬──────────────┐
            ▼         ▼       ▼        ▼              ▼
  ┌─────────────┐ ┌────────────────┐ ┌──────────────┐ ┌─────────────────────┐
  │ parser.rs   │ │seek_sequence.rs│ │invocation.rs │ │standalone_executable│
  │   解析器    │ │  模糊匹配      │ │ Shell 提取   │ │     .rs - CLI       │
  └──────┬──────┘ └──────┬─────────┘ └──────┬───────┘ └─────────────────────┘
         │               │                  │
         │ Hunk 枚举     │ seek_sequence()  │ MaybeApplyPatch
         │ UpdateFileChunk│                 │ MaybeApplyPatchVerified
         │               │                  │
         └───────────────┴──────────────────┘
                         │
                         ▼
              ┌──────────────────────┐
              │  lib.rs - 公开 API   │
              └──────────────────────┘
```

### 核心数据结构

```rust
// 解析后的补丁，包含原始字符串和解析出的 hunks
pub struct ApplyPatchArgs {
    pub patch: String,
    pub hunks: Vec<Hunk>,
    pub workdir: Option<String>,
}

// 三种文件操作
pub enum Hunk {
    AddFile { path: PathBuf, contents: String },
    DeleteFile { path: PathBuf },
    UpdateFile {
        path: PathBuf,
        move_path: Option<PathBuf>,
        chunks: Vec<UpdateFileChunk>,
    },
}

// Update 操作中的一个变更块
pub struct UpdateFileChunk {
    pub change_context: Option<String>, // @@ 后面的上下文字符串
    pub old_lines: Vec<String>,         // 要被替换的行
    pub new_lines: Vec<String>,         // 替换后的新行
    pub is_end_of_file: bool,           // 是否位于文件末尾
}

// 验证后的操作结果（包含绝对路径）
pub struct ApplyPatchAction {
    changes: HashMap<PathBuf, ApplyPatchFileChange>,
    pub patch: String,  // 规范化后的 patch 字符串（无 heredoc 包装）
    pub cwd: PathBuf,   // 解析路径时使用的工作目录
}

// 单个文件的变更类型
pub enum ApplyPatchFileChange {
    Add { content: String },
    Delete { content: String },
    Update {
        unified_diff: String,
        move_path: Option<PathBuf>,
        new_content: String,
    },
}
```

### 公开 API

```rust
// 解析补丁字符串（不触碰文件系统）
pub fn parse_patch(patch: &str) -> Result<ApplyPatchArgs, ParseError>

// 解析并应用补丁到文件系统
pub fn apply_patch(
    patch: &str,
    stdout: &mut impl Write,
    stderr: &mut impl Write,
) -> Result<(), ApplyPatchError>

// 从已解析的 hunks 应用补丁
pub fn apply_hunks(hunks: &[Hunk], stdout: &mut impl Write, stderr: &mut impl Write)
    -> Result<(), ApplyPatchError>

// 将 UpdateFile 操作转换为 unified diff 格式（用于协议层）
pub fn unified_diff_from_chunks(path: &Path, chunks: &[UpdateFileChunk])
    -> Result<ApplyPatchFileUpdate, ApplyPatchError>

// 从 argv 解析并验证 apply_patch 调用（会验证文件存在性、转换为绝对路径）
pub fn maybe_parse_apply_patch_verified(argv: &[String], cwd: &Path)
    -> MaybeApplyPatchVerified

// 内嵌在 lib.rs 中的工具说明文档（供 Codex 注入到 LLM 上下文）
pub const APPLY_PATCH_TOOL_INSTRUCTIONS: &str = include_str!("../apply_patch_tool_instructions.md");
```

---

## 核心实现原理

### 解析流程（parser.rs）

```text
  ┌──────────────┐
  │ patch 字符串 │
  └──────┬───────┘
         ▼
  ┌──────────────────────┐
  │ 检查边界:            │
  │ *** Begin Patch      │
  │ *** End Patch        │
  └──────┬───────┬───────┘
         │       │
    成功 │       │ 严格模式失败
         │       ▼
         │  ┌─────────────────────┐
         │  │ 宽松模式:           │
         │  │ 检测 heredoc 包装   │
         │  │ <<'EOF'...EOF       │
         │  └──────────┬──────────┘
         │             │ 成功
         │             ▼
         │  ┌─────────────────────┐
         │  │ 剥离 heredoc 包装   │
         │  └──────────┬──────────┘
         │             │
         ▼             ▼
  ┌──────────────────────┐
  │   逐行解析 Hunks     │
  └──┬─────────┬─────────┤
     │         │         │
     ▼         ▼         ▼
┌──────────┐ ┌────────────┐ ┌──────────────────┐
│*** Add   │ │*** Delete  │ │*** Update File:  │
│File:     │ │File:       │ │可选 Move to      │
│读取所有  │ │仅记录路径  │ │解析多个 chunks   │
│+line     │ │            │ │                  │
└──────────┘ └────────────┘ └────────┬─────────┘
                                     ▼
                            ┌──────────────────┐
                            │解析               │
                            │UpdateFileChunk:  │
                            │@@ [context]      │
                            │ space/+/- 行     │
                            └────────┬─────────┘
                                     ▼
                            ┌──────────────────────────┐
                            │ UpdateFileChunk           │
                            │ {change_context,          │
                            │  old_lines, new_lines,    │
                            │  is_end_of_file}          │
                            └──────────────────────────┘
```

**两种解析模式：**
- **Strict（严格）**：要求 patch 字符串直接以 `*** Begin Patch` 开头
- **Lenient（宽松，当前默认）**：兼容 GPT-4.1 的 heredoc 包装方式，自动剥离 `<<'EOF'...EOF`

### 应用补丁流程（lib.rs）

```text
  ┌──────────────────────────┐
  │ apply_patch(patch_str)   │
  └────────────┬─────────────┘
               ▼
  ┌──────────────────────────┐
  │ parse_patch()            │
  └────────────┬─────────────┘
               ▼
  ┌──────────────────────────┐
  │ apply_hunks(hunks)       │
  └────────────┬─────────────┘
               ▼
        ┌──────────────┐
        │遍历每个 Hunk │
        └──┬─────┬─────┤
           │     │     │
  AddFile  │     │     │ UpdateFile
           ▼     │     ▼
  ┌──────────┐   │  ┌───────────────────────────────┐
  │创建父目录│   │  │derive_new_contents_from_chunks│
  │fs::write │   │  └──────────────┬────────────────┘
  └────┬─────┘   │                 ▼
       │         │  ┌───────────────────────────────┐
       │         │  │fs::read_to_string() 读取原文件│
       │         │  └──────────────┬────────────────┘
       │         │                 ▼
       │         │  ┌───────────────────────────────┐
       │  Delete │  │compute_replacements()         │
       │  File   │  │计算替换位置                    │
       │         │  └──────────────┬────────────────┘
       │         │                 ▼
       │         ▼  ┌───────────────────────────────┐
       │  ┌────────┐│apply_replacements() 应用替换  │
       │  │fs::    ││                               │
       │  │remove_ │└──────────────┬────────────────┘
       │  │file()  │               ▼
       │  └───┬────┘       ┌──────────────┐
       │      │            │有 move_path? │
       │      │            └──┬────────┬──┘
       │      │          Yes  │        │ No
       │      │               ▼        ▼
       │      │     ┌───────────┐ ┌──────────┐
       │      │     │写入新路径 │ │覆写原路径│
       │      │     │删除旧路径 │ │          │
       │      │     └─────┬─────┘ └────┬─────┘
       │      │           │            │
       └──────┴───────────┴────────────┘
                          │
                          ▼
              ┌───────────────────┐
              │ print_summary()   │
              └─────────┬─────────┘
                        ▼
  ┌──────────────────────────────────────────┐
  │ stdout: Success. Updated the following   │
  │ files: A/M/D <path>                      │
  └──────────────────────────────────────────┘
```

### 行定位算法（seek_sequence.rs）

`seek_sequence()` 是补丁应用的核心，负责在原文件中找到 `old_lines` 的位置。采用**四级降级匹配**策略：

```text
                       成功
  ┌───────────────┐ ──────────────────────────────────────────┐
  │old_lines 模式 │                                          │
  └───────┬───────┘                                          │
          ▼                 成功                              │
  ┌─────────────────┐ ───────────────────────────────────┐   │
  │Pass 1: 精确匹配 │                                    │   │
  │字节级完全相同   │                                    │   │
  └───────┬─────────┘                                    │   │
          │ 失败            成功                          │   │
          ▼                                              │   │
  ┌─────────────────┐ ──────────────────────────────┐    │   │
  │Pass 2: rstrip   │                               │    │   │
  │忽略尾部空白     │                               │    │   │
  └───────┬─────────┘                               │    │   │
          │ 失败            成功                     ▼    ▼   ▼
          ▼                                 ┌────────────────────────┐
  ┌─────────────────┐ ────────────────────▶ │ 返回 Some(start_idx)  │
  │Pass 3: trim     │                       └────────────────────────┘
  │忽略首尾空白     │
  └───────┬─────────┘
          │ 失败            成功
          ▼                  │
  ┌─────────────────────┐    │      ┌────────────────────────┐
  │Pass 4: Unicode 规范化│───┘      │                        │
  │破折号/引号/空格统一  │─────────▶│ 返回 None ──▶ 报错     │
  └─────────────────────┘  失败     └────────────────────────┘
```

**Unicode 规范化映射（Pass 4）：**

| 原字符 | 规范化为 | 说明 |
|--------|---------|------|
| `–` `—` `‐` `‑` `‒` `−` | `-` | 各种破折号/连字符 |
| `'` `'` `‚` `‛` | `'` | 花单引号 |
| `"` `"` `„` `‟` | `"` | 花双引号 |
| `\u{00A0}` `\u{2002}`…`\u{3000}` | ` ` | 各种非标准空格 |

这使得用 ASCII 写的补丁能正确应用到含有排版字符的源文件（如 Markdown 文档）。

### invocation.rs：从 Shell 调用中提取补丁

当 Codex 接收到 LLM 的 shell 工具调用时，`argv` 可能是多种形式。`invocation.rs` 负责识别并提取补丁内容：

```text
  ┌─────────────────────┐
  │ argv: Vec<String>   │
  └──────────┬──────────┘
             ▼
  ┌──────────────────────────────┐
  │ argv[0] == 'apply_patch'    │
  │ 且 argv 长度 == 2?          │
  └─────┬──────────────┬────────┘
    Yes │              │ No
        ▼              ▼
  ┌───────────────┐  ┌──────────────────────────┐
  │argv[1] 就是   │  │argv = [shell, flag,      │
  │patch 字符串   │  │script]                   │
  │直接解析       │  │bash/zsh/sh + -c/-lc?     │
  └───────┬───────┘  └─────┬──────────┬─────────┘
          │           Yes  │          │ No
          │                │          ▼
          │                │  ┌──────────────────┐
          │                │  │PowerShell / cmd? │
          │                │  └────┬────────┬────┘
          │                │  Yes  │        │ No
          │                │       │        ▼
          │                ▼       ▼  ┌──────────────┐
          │  ┌──────────────────────┐ │NotApplyPatch │
          │  │用 tree-sitter 解析   │ └──────────────┘
          │  │bash/shell 脚本       │
          │  │提取 heredoc 内容     │
          │  │和 cd 工作目录        │
          │  └──────────┬───────────┘
          │             ▼
          │  ┌──────────────────────────────┐
          │  │tree-sitter-bash 解析:        │
          │  │识别 apply_patch 命令         │
          │  │提取 heredoc body             │
          │  │提取可能的 cd 路径            │
          │  └──────────┬───────────────────┘
          │             │
          ▼             ▼
  ┌─────────────────────────────────────────┐
  │ MaybeApplyPatch::Body(ApplyPatchArgs)   │
  └─────────────────────────────────────────┘
```

**支持的 shell 识别：**
- Unix：`bash -c`, `bash -lc`, `zsh -c`, `sh -c`
- PowerShell：`pwsh -Command`, `powershell -Command`（支持 `-NoProfile` 跳过标志）
- Cmd：`cmd /c`

**tree-sitter 的作用：** 用 Bash AST 精确定位 heredoc，避免用正则表达式解析嵌套 shell 语法的不可靠性。识别的命令名包括 `apply_patch` 和 `applypatch` 两种形式。

---

## apply_patch_tool_instructions.md 的作用

### 文件位置

```
codex-rs/apply-patch/apply_patch_tool_instructions.md
```

### 双重用途

这个文件既是**面向人类开发者的文档**，也是**直接注入到 LLM 上下文的工具说明**。

**在代码中的引用方式：**

```rust
// lib.rs 第 26 行
pub const APPLY_PATCH_TOOL_INSTRUCTIONS: &str =
    include_str!("../apply_patch_tool_instructions.md");
```

`include_str!` 在编译时将文件内容嵌入为常量字符串，零运行时开销。

### 如何被注入到 LLM

```text
┌─────────────────────────────────┐    ┌────────────────────────────────────────┐
│apply_patch_tool_instructions.md │───▶│ APPLY_PATCH_TOOL_INSTRUCTIONS          │
└─────────────────────────────────┘    │ 编译时嵌入为 &'static str             │
         include_str!()                └───────────────────┬────────────────────┘
                                                           ▼
                                       ┌────────────────────────────────────────┐
                                       │ codex-core 引用此常量                  │
                                       └───────────────────┬────────────────────┘
                                                           ▼
                                       ┌────────────────────────────────────────┐
                                       │ 构建 apply_patch 工具定义              │
                                       │（作为 system prompt 或 tool            │
                                       │  description）                         │
                                       └───────────────────┬────────────────────┘
                                                           ▼
                                       ┌────────────────────────────────────────┐
                                       │ LLM 接收工具说明                       │
                                       │ 知道如何生成合法的 patch 格式          │
                                       └───────────────────┬────────────────────┘
                                                           ▼
                                       ┌────────────────────────────────────────┐
                                       │ LLM 输出 apply_patch 调用             │
                                       └───────────────────┬────────────────────┘
                                                           ▼
                                       ┌────────────────────────────────────────┐
                                       │ invocation.rs 解析提取                 │
                                       └───────────────────┬────────────────────┘
                                                           ▼
                                       ┌────────────────────────────────────────┐
                                       │ parser.rs 验证格式                     │
                                       └───────────────────┬────────────────────┘
                                                           ▼
                                       ┌────────────────────────────────────────┐
                                       │ lib.rs 应用到文件系统                  │
                                       └────────────────────────────────────────┘
```

### 文档内容结构

| 章节 | 内容 |
|------|------|
| 工具介绍 | `apply_patch` 命令的基本说明 |
| 文件操作头 | Add/Delete/Update 三种操作格式 |
| Hunk 上下文规则 | 默认 3 行上下文，`@@` 缩小范围 |
| 完整 EBNF 语法 | Lark 格式的形式化文法定义 |
| 综合示例 | 同时包含 Add/Update/Delete 的完整 patch |
| 重要提醒 | 约束条件（相对路径、`+` 前缀等） |
| 调用示例 | shell 工具调用的 JSON 格式 |

### 与 crate 的交互关系

```
apply_patch_tool_instructions.md
      │
      │  include_str!()（编译时）
      ▼
APPLY_PATCH_TOOL_INSTRUCTIONS: &'static str（lib.rs）
      │
      │  pub 暴露给外部 crate
      ▼
codex-core / codex-exec 引用此常量
      │
      │  注入到系统提示词
      ▼
LLM 按文档格式生成 patch
      │
      │  LLM 输出的 argv
      ▼
invocation.rs::maybe_parse_apply_patch()
      │
      │  提取 patch 字符串
      ▼
parser.rs::parse_patch()
      │
      │  解析为 ApplyPatchArgs
      ▼
lib.rs::apply_patch() / apply_hunks()
      │
      │  应用到文件系统
      ▼
文件变更完成
```

---

## 与 Codex 其他部分的集成

### 整体集成架构

```text
  ┌────────────────────────────┐
  │ LLM 输出 apply_patch 调用 │
  └─────────────┬──────────────┘
                │
                ▼
  ╔══════════════════════════════════════════════════════════════╗
  ║  codex-core                                                 ║
  ║                                                             ║
  ║  ┌──────────────────────────────────┐                       ║
  ║  │ tools/handlers/apply_patch.rs    │                       ║
  ║  │ ApplyPatchHandler                │──────────────┐        ║
  ║  └───────────┬──────────────────────┘              │        ║
  ║              │                                     ▼        ║
  ║              │                     ┌──────────────────────┐ ║
  ║              │                     │ apply_patch.rs       │ ║
  ║              │                     │ assess_patch_safety()│ ║
  ║              │                     └───┬──────┬───────┬───┘ ║
  ║              │              AutoApprove│      │       │     ║
  ║              │                         │AskUser│ Reject│     ║
  ║              │                         ▼      ▼       ▼     ║
  ║              │            ┌────────────────┐ ┌───────────┐  ║
  ║              │            │tools/runtimes/ │ │返回错误   │  ║
  ║              │            │apply_patch.rs  │ │给 LLM     │  ║
  ║              │            │ApplyPatchRuntime│ └───────────┘  ║
  ║              │            └──┬─────────┬───┘                ║
  ║              │               │         │                    ║
  ║              │               │  ┌──────────────────────┐    ║
  ║              │               │  │apply_patch.rs        │    ║
  ║              │               │  │convert_apply_patch_  │    ║
  ║              │               │  │to_protocol()         │    ║
  ║              │               │  └──────────────────────┘    ║
  ╚══════════════╪═══════════════╪══════════════════════════════╝
                 │               │
                 ▼               │  构建命令
  ╔══════════════════════════╗   │  --codex-run-as-apply-patch
  ║ codex-apply-patch crate  ║   │
  ║                          ║   │
  ║ ┌──────────────────────┐ ║   │
  ║ │invocation.rs         │ ║   │
  ║ │maybe_parse_apply_    │ ║   │
  ║ │patch_verified()      │ ║   │
  ║ └──────────┬───────────┘ ║   │
  ║            ▼             ║   │
  ║ ┌──────────────────────┐ ║   │
  ║ │parser.rs             │ ║   │
  ║ │parse_patch()         │ ║   │
  ║ └──────────────────────┘ ║   │
  ║                          ║   │
  ║ ┌──────────────────────┐ ║   │
  ║ │lib.rs                │◀╬───┘
  ║ │apply_patch()         │ ║
  ║ └──────────┬───────────┘ ║
  ╚════════════╪═════════════╝
               │
               ▼                 ╔═══════════════════════════╗
  ╔════════════╪═════════════╗   ║                           ║
  ║ codex-exec │             ║   ║   ┌───────────────────┐   ║
  ║ ┌──────────┴───────────┐ ║   ║   │  文件系统变更     │   ║
  ║ │src/lib.rs            │ ║──▶║   └───────────────────┘   ║
  ║ │检测 CODEX_APPLY_     │ ║   ║                           ║
  ║ │PATCH_ARG1            │ ║   ╚═══════════════════════════╝
  ║ │自运行模式            │ ║
  ║ └──────────────────────┘ ║
  ╚══════════════════════════╝
```

### 1. 工具处理器（tools/handlers/apply_patch.rs）

入口点，接收 LLM 的工具调用：

```rust
pub struct ApplyPatchHandler;

impl ToolHandler for ApplyPatchHandler {
    async fn handle(&self, invocation: ToolInvocation) -> Result<ToolOutput, FunctionCallError> {
        // 1. 从 ToolPayload 提取 patch 输入
        //    支持 Function 格式（参数字段）和 Custom 格式（自由文本）
        // 2. 调用 maybe_parse_apply_patch_verified() 重新解析和验证
        // 3. 调用 apply_patch::apply_patch() 进行安全评估
        // 4a. 立即执行 → 返回成功结果
        // 4b. 委托执行 → 创建 ApplyPatchRuntime 并通过编排器运行
    }
}
```

### 2. 安全评估（core/src/apply_patch.rs）

```rust
pub(crate) async fn apply_patch(
    turn_context: &TurnContext,
    action: ApplyPatchAction,
) -> InternalApplyPatchInvocation {
    match assess_patch_safety(
        &action,
        turn_context.approval_policy,
        &turn_context.sandbox_policy,
        &turn_context.cwd,
        turn_context.windows_sandbox_level,
    ) {
        SafetyCheck::AutoApprove { .. } => {
            // 自动批准 → 委托给 exec（不需要沙箱绕过）
            InternalApplyPatchInvocation::DelegateToExec(ApplyPatchExec {
                exec_approval_requirement: ExecApprovalRequirement::Skip { .. },
                ..
            })
        }
        SafetyCheck::AskUser => {
            // 需要用户批准 → 委托给编排器的审批流程
            InternalApplyPatchInvocation::DelegateToExec(ApplyPatchExec {
                exec_approval_requirement: ExecApprovalRequirement::NeedsApproval { .. },
                ..
            })
        }
        SafetyCheck::Reject { reason } => {
            // 拒绝 → 返回错误给模型
            InternalApplyPatchInvocation::Output(Err(...))
        }
    }
}
```

### 3. 运行时执行（tools/runtimes/apply_patch.rs）

```rust
// 关键：self-invocation 模式
// codex 可执行文件通过特殊参数将自己作为 apply_patch 工具运行
fn build_command_spec(req: &ApplyPatchRequest) -> Result<CommandSpec, ToolError> {
    Ok(CommandSpec {
        program: current_exe(),  // codex 本身
        args: vec![
            CODEX_APPLY_PATCH_ARG1.to_string(),  // "--codex-run-as-apply-patch"
            req.action.patch.clone(),              // patch 内容
        ],
        cwd: req.action.cwd.clone(),
        // 最小化环境：只有空 HashMap，确保确定性
        env: HashMap::new(),
        sandbox_permissions: SandboxPermissions::UseDefault,
        ..
    })
}
```

**逐文件批准缓存：** `ApplyPatchRuntime` 实现了 `Approvable` trait，通过 `approval_keys`（文件路径列表）缓存用户对每个文件的批准决定，避免重复询问。

### 4. 协议转换（core/src/apply_patch.rs）

将内部 `ApplyPatchFileChange` 转换为对外的 `protocol::FileChange`：

```rust
pub(crate) fn convert_apply_patch_to_protocol(
    action: &ApplyPatchAction,
) -> HashMap<PathBuf, FileChange> {
    // ApplyPatchFileChange::Add    → FileChange::Add { content }
    // ApplyPatchFileChange::Delete → FileChange::Delete { content }
    // ApplyPatchFileChange::Update → FileChange::Update { unified_diff, move_path }
}
```

### 5. Self-Invocation 模式（codex-exec）

```text
  ApplyPatchRuntime              codex-exec 进程                文件系统
        │                              │                          │
        │  启动 codex                  │                          │
        │  --codex-run-as-apply-patch  │                          │
        │  "<patch>"                   │                          │
        │─────────────────────────────▶│                          │
        │                              │                          │
        │                     检测到特殊参数                      │
        │                              │                          │
        │                   apply_patch::main()                   │
        │                              │                          │
        │                              │  解析 patch              │
        │                              │  应用文件变更            │
        │                              │─────────────────────────▶│
        │                              │                          │
        │  stdout: "Success. Updated   │                          │
        │  the following files:        │                          │
        │  M foo.py"                   │                          │
        │◀─────────────────────────────│                          │
        │                              │                          │
   解析输出                            │                          │
   构建 ExecToolCallOutput             │                          │
        │                              │                          │
```

`CODEX_APPLY_PATCH_ARG1 = "--codex-run-as-apply-patch"` 是 codex 可执行文件的自运行触发开关。当检测到此参数时，codex 进入 apply_patch 模式，而不是正常的 AI 代理模式。

---

## 测试体系

### 测试层次

```
apply-patch/tests/
├── all.rs                      # 测试入口
└── suite/
    ├── cli.rs                  # CLI 集成测试
    ├── scenarios.rs            # 场景测试框架
    └── fixtures/scenarios/     # 22+ 个测试场景
        ├── 001_add_file/
        │   ├── input/          # 初始文件（空目录或预置文件）
        │   ├── patch.txt       # 要应用的 patch
        │   └── expected/       # 预期最终状态
        ├── 002_multiple_operations/
        ├── ...
        └── 022_update_file_end_of_file_marker/
```

### 测试类型一览

#### 单元测试（lib.rs 内联）

| 测试名 | 验证内容 |
|--------|---------|
| `test_add_file_hunk_creates_file_with_contents` | AddFile 操作、stdout 格式 |
| `test_delete_file_hunk_removes_file` | DeleteFile 操作 |
| `test_update_file_hunk_modifies_content` | UpdateFile 基本替换 |
| `test_update_file_hunk_can_move_file` | Move to 重命名 |
| `test_multiple_update_chunks_apply_to_single_file` | 多 chunk 合并 |
| `test_update_file_hunk_interleaved_changes` | 非相邻位置的多处修改 |
| `test_pure_addition_chunk_followed_by_removal` | 纯添加 + 删除组合 |
| `test_update_line_with_unicode_dash` | Unicode 规范化匹配 |
| `test_unified_diff` | unified diff 生成 |
| `test_unified_diff_first_line_replacement` | 首行替换 |
| `test_unified_diff_last_line_replacement` | 末行替换 |
| `test_unified_diff_insert_at_eof` | EOF 处插入 |
| `test_unified_diff_interleaved_changes` | 多处变更 diff |
| `test_apply_patch_fails_on_write_error` | I/O 错误处理 |

#### 解析器测试（parser.rs 内联）

| 测试名 | 验证内容 |
|--------|---------|
| `test_parse_patch` | 各种有效/无效 patch 格式 |
| `test_parse_patch_lenient` | heredoc 宽松解析 |
| `test_parse_one_hunk` | hunk 解析错误处理 |
| `test_update_file_chunk` | UpdateFileChunk 各边界情况 |

#### 场景测试（tests/fixtures/scenarios/）

每个场景目录结构：
```
001_add_file/
├── input/         # 可以为空，表示全新创建
├── patch.txt      # 待应用的 patch
└── expected/      # 期望的最终文件系统状态
```

测试框架（`scenarios.rs`）：
1. 将 `input/` 复制到临时目录
2. 应用 `patch.txt`
3. 递归比较临时目录与 `expected/` 的内容

**典型场景列表：**

| 场景 | 测试重点 |
|------|---------|
| `001_add_file` | 基本文件创建 |
| `002_multiple_operations` | 一个 patch 中的多个操作 |
| `003_multiple_chunks` | 一个文件中多个 hunk |
| `004_move_to_new_directory` | 移动到新目录（自动创建目录） |
| `006_rejects_missing_context` | 上下文行不存在时报错 |
| `008_rejects_empty_update_hunk` | 空 Update hunk 报错 |
| `009_requires_existing_file_for_update` | 更新不存在的文件报错 |
| `011_add_overwrites_existing_file` | Add File 覆盖已有文件 |
| `012_delete_directory_fails` | 删除目录而非文件时报错 |
| `013_rejects_invalid_hunk_header` | 非法 hunk 头格式 |
| `014_update_file_appends_trailing_newline` | 自动补全文件末尾换行 |
| `015_failure_after_partial_success_leaves_changes` | 部分成功后失败的文件状态 |
| `016_pure_addition_update_chunk` | 纯添加的 Update chunk |
| `017-020` | 各种空白处理情况 |
| `021_update_file_deletion_only` | 只删除行的 Update |
| `022_update_file_end_of_file_marker` | `*** End of File` 标记 |

#### CLI 测试（tests/suite/cli.rs）

通过 `assert_cmd` 以子进程方式测试 `apply_patch` 可执行文件：

```rust
// 通过命令行参数传递 patch
Command::cargo_bin("apply_patch")?
    .arg(patch_string)
    .assert()
    .success();

// 通过 stdin 传递 patch
Command::cargo_bin("apply_patch")?
    .write_stdin(patch_string)
    .assert()
    .success();
```

#### 执行集成测试（exec/tests/suite/apply_patch.rs）

测试完整的端到端流程：

```rust
// 验证 codex-exec 的 self-invocation 模式
Command::new(cargo_bin("codex-exec")?)
    .arg(CODEX_APPLY_PATCH_ARG1)
    .arg(patch)
    .assert()
    .success();
```

---

## 关键设计决策

### 1. 自定义补丁格式而非 unified diff

**原因：** 标准 unified diff 对 LLM 来说容易出错（行号计算、hunk header `@@ -l,s +l,s @@` 格式复杂）。自定义格式更简单：
- 用 `*** Add/Delete/Update File` 明确意图
- 用上下文行定位，不依赖行号
- `@@` 支持语义上下文（如函数名），比行号更稳健

### 2. 宽松解析（Lenient Mode）

**原因：** GPT-4.1 倾向于用 heredoc 方式生成 apply_patch 调用，这与 `local_shell` 工具的 `execvpe` 执行方式冲突。宽松模式自动剥离 heredoc 包装，保持兼容性。

### 3. 多级模糊匹配

**原因：** LLM 生成的补丁可能与文件实际内容存在细微差异（空白、Unicode 标点）。四级降级匹配策略平衡了准确性和容错性，与 `git apply` 的行为对齐。

### 4. Self-Invocation 执行模式

**原因：** 为了在沙箱中安全运行文件操作，`apply_patch` 通过 `codex --codex-run-as-apply-patch` 的形式作为子进程执行。这样：
- 沙箱策略可以限制子进程权限
- 主进程不直接操作文件系统（可由用户审批）
- 最小化环境（空 `env`）确保执行确定性

### 5. tree-sitter 解析 Shell 脚本

**原因：** 用正则表达式解析嵌套 bash heredoc 极易出错。tree-sitter 提供了完整的 AST，可以精确识别 heredoc body 和 cd 命令，支持各种复杂的 shell 脚本变体。

### 6. unified_diff_from_chunks() 的存在意义

`apply_patch` 的内部格式（上下文行）与标准 unified diff 不同。`unified_diff_from_chunks()` 将内部格式转换为标准 unified diff，供：
- 协议层（`FileChange::Update { unified_diff }`）
- TUI 的差异展示
- 日志和审计记录
