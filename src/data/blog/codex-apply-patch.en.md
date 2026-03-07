---
title: "Deep Dive into Codex apply_patch Tool"
description: "In-depth analysis of OpenAI Codex's apply_patch file editing tool implementation"
pubDatetime: 2026-02-22T10:00:00Z
tags:
  - AI
  - codex
  - rust
  - source-code-analysis
lang: en
translationKey: "codex-apply-patch"
---

# Deep Dive into Codex apply_patch Tool

## Table of Contents

1. [Overview](#overview)
2. [Patch Format and Usage](#patch-format-and-usage)
3. [Code Structure](#code-structure)
4. [Core Implementation Principles](#core-implementation-principles)
5. [Role of apply_patch_tool_instructions.md](#role-of-apply_patch_tool_instructionsmd)
6. [Integration with Other Codex Components](#integration-with-other-codex-components)
7. [Testing Framework](#testing-framework)
8. [Key Design Decisions](#key-design-decisions)

---

## Overview

`apply_patch` is a file modification tool in Codex specifically designed for AI agents, existing as a standalone Rust crate (`codex-apply-patch`). It defines a concise, file-operation-oriented diff format that enables LLMs to safely and precisely modify code files.

**Core Features:**
- Custom patch format (not standard unified diff), easier for LLMs to generate
- Supports four file operations: Add / Delete / Update / Move
- Fuzzy line matching (tolerates whitespace and Unicode punctuation differences)
- Can run as a standalone CLI tool or be embedded in the Codex engine
- Parses bash heredocs via `tree-sitter`, compatible with various LLM output styles

**File Location:**
```
codex-rs/
└── apply-patch/                          # Standalone crate
    ├── Cargo.toml
    ├── apply_patch_tool_instructions.md  # Tool instructions for the LLM
    └── src/
        ├── lib.rs                        # Public API and core logic (1066 lines)
        ├── main.rs                       # Standalone CLI entry point
        ├── parser.rs                     # Patch format parser (764 lines)
        ├── invocation.rs                 # Shell script/heredoc extraction (814 lines)
        ├── seek_sequence.rs              # Fuzzy line matching (152 lines)
        └── standalone_executable.rs      # CLI execution logic
```

---

## Patch Format and Usage

### Basic Structure

```
*** Begin Patch
[ one or more file operations ]
*** End Patch
```

### Three Operation Headers

| Header | Meaning |
|--------|---------|
| `*** Add File: <path>` | Create a new file, followed by content lines prefixed with `+` |
| `*** Delete File: <path>` | Delete an existing file, no content follows |
| `*** Update File: <path>` | Modify a file in place, optionally followed by `*** Move to: <new_path>` for renaming |

### Hunk Format (for Update File)

```
@@ [optional context identifier, e.g., function name, class name]
 context_line   (space prefix = context line, kept as-is)
-old_line       (minus prefix = line to delete)
+new_line       (plus prefix = line to add)
*** End of File (optional, marks that this chunk is at the end of file)
```

### Complete Example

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

### Invocation Methods

**Direct argument method (standard):**
```shell
apply_patch "*** Begin Patch\n*** Add File: hello.txt\n+Hello, world!\n*** End Patch\n"
```

**Heredoc method (LLM compatible):**
```shell
apply_patch <<'EOF'
*** Begin Patch
*** Add File: hello.txt
+Hello, world!
*** End Patch
EOF
```

**With working directory (inside Codex):**
```shell
cd /some/dir && apply_patch <<'EOF'
...
EOF
```

### Important Constraints

- Paths must be **relative paths**, absolute paths are not allowed
- Each content line of Add File must start with `+`
- It is recommended to provide 3 lines of context before and after to ensure accurate hunk positioning
- When 3 lines of context are insufficient for unique positioning, use multiple `@@` statements to progressively narrow the scope

---

## Code Structure

### Module Organization

```text
                    ┌──────────────────────┐
                    │  lib.rs - Public API  │
                    └──────────┬───────────┘
            ┌─────────┬───────┼────────┬──────────────┐
            ▼         ▼       ▼        ▼              ▼
  ┌─────────────┐ ┌────────────────┐ ┌──────────────┐ ┌─────────────────────┐
  │ parser.rs   │ │seek_sequence.rs│ │invocation.rs │ │standalone_executable│
  │   Parser    │ │ Fuzzy Matching │ │Shell Extract │ │     .rs - CLI       │
  └──────┬──────┘ └──────┬─────────┘ └──────┬───────┘ └─────────────────────┘
         │               │                  │
         │ Hunk enum     │ seek_sequence()  │ MaybeApplyPatch
         │ UpdateFileChunk│                 │ MaybeApplyPatchVerified
         │               │                  │
         └───────────────┴──────────────────┘
                         │
                         ▼
              ┌──────────────────────┐
              │  lib.rs - Public API  │
              └──────────────────────┘
```

### Core Data Structures

```rust
// Parsed patch containing the raw string and parsed hunks
pub struct ApplyPatchArgs {
    pub patch: String,
    pub hunks: Vec<Hunk>,
    pub workdir: Option<String>,
}

// Three file operations
pub enum Hunk {
    AddFile { path: PathBuf, contents: String },
    DeleteFile { path: PathBuf },
    UpdateFile {
        path: PathBuf,
        move_path: Option<PathBuf>,
        chunks: Vec<UpdateFileChunk>,
    },
}

// A single change block in an Update operation
pub struct UpdateFileChunk {
    pub change_context: Option<String>, // Context string after @@
    pub old_lines: Vec<String>,         // Lines to be replaced
    pub new_lines: Vec<String>,         // New lines after replacement
    pub is_end_of_file: bool,           // Whether it's at the end of file
}

// Validated operation result (with absolute paths)
pub struct ApplyPatchAction {
    changes: HashMap<PathBuf, ApplyPatchFileChange>,
    pub patch: String,  // Normalized patch string (without heredoc wrapping)
    pub cwd: PathBuf,   // Working directory used for path resolution
}

// Change type for a single file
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

### Public API

```rust
// Parse a patch string (does not touch the filesystem)
pub fn parse_patch(patch: &str) -> Result<ApplyPatchArgs, ParseError>

// Parse and apply a patch to the filesystem
pub fn apply_patch(
    patch: &str,
    stdout: &mut impl Write,
    stderr: &mut impl Write,
) -> Result<(), ApplyPatchError>

// Apply a patch from already-parsed hunks
pub fn apply_hunks(hunks: &[Hunk], stdout: &mut impl Write, stderr: &mut impl Write)
    -> Result<(), ApplyPatchError>

// Convert UpdateFile operations to unified diff format (for the protocol layer)
pub fn unified_diff_from_chunks(path: &Path, chunks: &[UpdateFileChunk])
    -> Result<ApplyPatchFileUpdate, ApplyPatchError>

// Parse and validate an apply_patch invocation from argv (validates file existence, converts to absolute paths)
pub fn maybe_parse_apply_patch_verified(argv: &[String], cwd: &Path)
    -> MaybeApplyPatchVerified

// Tool instructions embedded in lib.rs (injected into LLM context by Codex)
pub const APPLY_PATCH_TOOL_INSTRUCTIONS: &str = include_str!("../apply_patch_tool_instructions.md");
```

---

## Core Implementation Principles

### Parsing Flow (parser.rs)

```text
  ┌──────────────┐
  │ patch string │
  └──────┬───────┘
         ▼
  ┌──────────────────────┐
  │ Check boundaries:    │
  │ *** Begin Patch      │
  │ *** End Patch        │
  └──────┬───────┬───────┘
         │       │
    OK   │       │ Strict mode fails
         │       ▼
         │  ┌─────────────────────┐
         │  │ Lenient mode:       │
         │  │ Detect heredoc      │
         │  │ wrapping            │
         │  │ <<'EOF'...EOF       │
         │  └──────────┬──────────┘
         │             │ OK
         │             ▼
         │  ┌─────────────────────┐
         │  │ Strip heredoc       │
         │  │ wrapping            │
         │  └──────────┬──────────┘
         │             │
         ▼             ▼
  ┌──────────────────────┐
  │  Parse Hunks line    │
  │  by line             │
  └──┬─────────┬─────────┤
     │         │         │
     ▼         ▼         ▼
┌──────────┐ ┌────────────┐ ┌──────────────────┐
│*** Add   │ │*** Delete  │ │*** Update File:  │
│File:     │ │File:       │ │Optional Move to  │
│Read all  │ │Record path │ │Parse multiple    │
│+line     │ │only        │ │chunks            │
└──────────┘ └────────────┘ └────────┬─────────┘
                                     ▼
                            ┌──────────────────┐
                            │Parse              │
                            │UpdateFileChunk:  │
                            │@@ [context]      │
                            │ space/+/- lines  │
                            └────────┬─────────┘
                                     ▼
                            ┌──────────────────────────┐
                            │ UpdateFileChunk           │
                            │ {change_context,          │
                            │  old_lines, new_lines,    │
                            │  is_end_of_file}          │
                            └──────────────────────────┘
```

**Two parsing modes:**
- **Strict**: Requires the patch string to start directly with `*** Begin Patch`
- **Lenient (current default)**: Compatible with GPT-4.1's heredoc wrapping style, automatically strips `<<'EOF'...EOF`

### Patch Application Flow (lib.rs)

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
        │Iterate Hunks │
        └──┬─────┬─────┤
           │     │     │
  AddFile  │     │     │ UpdateFile
           ▼     │     ▼
  ┌──────────┐   │  ┌───────────────────────────────┐
  │Create    │   │  │derive_new_contents_from_chunks│
  │parent    │   │  └──────────────┬────────────────┘
  │dirs      │   │                 ▼
  │fs::write │   │  ┌───────────────────────────────┐
  └────┬─────┘   │  │fs::read_to_string() read file │
       │         │  └──────────────┬────────────────┘
       │         │                 ▼
       │         │  ┌───────────────────────────────┐
       │  Delete │  │compute_replacements()         │
       │  File   │  │Calculate replacement positions│
       │         │  └──────────────┬────────────────┘
       │         │                 ▼
       │         ▼  ┌───────────────────────────────┐
       │  ┌────────┐│apply_replacements()           │
       │  │fs::    ││Apply replacements             │
       │  │remove_ │└──────────────┬────────────────┘
       │  │file()  │               ▼
       │  └───┬────┘       ┌──────────────┐
       │      │            │Has move_path?│
       │      │            └──┬────────┬──┘
       │      │          Yes  │        │ No
       │      │               ▼        ▼
       │      │     ┌───────────┐ ┌──────────┐
       │      │     │Write to   │ │Overwrite │
       │      │     │new path   │ │original  │
       │      │     │Delete old │ │path      │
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

### Line Positioning Algorithm (seek_sequence.rs)

`seek_sequence()` is the core of patch application, responsible for finding the position of `old_lines` in the original file. It uses a **four-level fallback matching** strategy:

```text
                       Success
  ┌───────────────┐ ──────────────────────────────────────────┐
  │old_lines      │                                          │
  │pattern        │                                          │
  └───────┬───────┘                                          │
          ▼                 Success                          │
  ┌─────────────────┐ ───────────────────────────────────┐   │
  │Pass 1: Exact    │                                    │   │
  │match            │                                    │   │
  │Byte-level equal │                                    │   │
  └───────┬─────────┘                                    │   │
          │ Fail          Success                        │   │
          ▼                                              │   │
  ┌─────────────────┐ ──────────────────────────────┐    │   │
  │Pass 2: rstrip   │                               │    │   │
  │Ignore trailing  │                               │    │   │
  │whitespace       │                               │    │   │
  └───────┬─────────┘                               │    │   │
          │ Fail          Success                   ▼    ▼   ▼
          ▼                                 ┌────────────────────────┐
  ┌─────────────────┐ ────────────────────▶ │ Return Some(start_idx)│
  │Pass 3: trim     │                       └────────────────────────┘
  │Ignore leading & │
  │trailing space   │
  └───────┬─────────┘
          │ Fail          Success
          ▼                  │
  ┌─────────────────────┐    │      ┌────────────────────────┐
  │Pass 4: Unicode      │───┘      │                        │
  │normalization        │─────────▶│ Return None ──▶ Error  │
  │Unify dashes/quotes/ │  Fail    └────────────────────────┘
  │spaces               │
  └─────────────────────┘
```

**Unicode Normalization Mappings (Pass 4):**

| Original Character | Normalized To | Description |
|---------------------|--------------|-------------|
| `–` `—` `‐` `‑` `‒` `−` | `-` | Various dashes/hyphens |
| `'` `'` `‚` `‛` | `'` | Curly single quotes |
| `"` `"` `„` `‟` | `"` | Curly double quotes |
| `\u{00A0}` `\u{2002}`…`\u{3000}` | ` ` | Various non-standard spaces |

This allows patches written with ASCII to be correctly applied to source files containing typographic characters (e.g., Markdown documents).

### invocation.rs: Extracting Patches from Shell Invocations

When Codex receives the LLM's shell tool call, the `argv` may come in various forms. `invocation.rs` is responsible for identifying and extracting the patch content:

```text
  ┌─────────────────────┐
  │ argv: Vec<String>   │
  └──────────┬──────────┘
             ▼
  ┌──────────────────────────────┐
  │ argv[0] == 'apply_patch'    │
  │ and argv length == 2?       │
  └─────┬──────────────┬────────┘
    Yes │              │ No
        ▼              ▼
  ┌───────────────┐  ┌──────────────────────────┐
  │argv[1] is the │  │argv = [shell, flag,      │
  │patch string   │  │script]                   │
  │Parse directly │  │bash/zsh/sh + -c/-lc?     │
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
          │  │Parse with tree-sitter│ └──────────────┘
          │  │bash/shell script    │
          │  │Extract heredoc      │
          │  │content and cd       │
          │  │working directory    │
          │  └──────────┬───────────┘
          │             ▼
          │  ┌──────────────────────────────┐
          │  │tree-sitter-bash parse:       │
          │  │Identify apply_patch command  │
          │  │Extract heredoc body          │
          │  │Extract possible cd path      │
          │  └──────────┬───────────────────┘
          │             │
          ▼             ▼
  ┌─────────────────────────────────────────┐
  │ MaybeApplyPatch::Body(ApplyPatchArgs)   │
  └─────────────────────────────────────────┘
```

**Supported shell detection:**
- Unix: `bash -c`, `bash -lc`, `zsh -c`, `sh -c`
- PowerShell: `pwsh -Command`, `powershell -Command` (supports `-NoProfile` skip flag)
- Cmd: `cmd /c`

**Role of tree-sitter:** Uses Bash AST to precisely locate heredocs, avoiding the unreliability of parsing nested shell syntax with regular expressions. Recognized command names include both `apply_patch` and `applypatch` forms.

---

## Role of apply_patch_tool_instructions.md

### File Location

```
codex-rs/apply-patch/apply_patch_tool_instructions.md
```

### Dual Purpose

This file serves as both **documentation for human developers** and **tool instructions directly injected into the LLM context**.

**How it's referenced in code:**

```rust
// lib.rs line 26
pub const APPLY_PATCH_TOOL_INSTRUCTIONS: &str =
    include_str!("../apply_patch_tool_instructions.md");
```

`include_str!` embeds the file contents as a constant string at compile time, with zero runtime overhead.

### How It Gets Injected into the LLM

```text
┌─────────────────────────────────┐    ┌────────────────────────────────────────┐
│apply_patch_tool_instructions.md │───▶│ APPLY_PATCH_TOOL_INSTRUCTIONS          │
└─────────────────────────────────┘    │ Embedded as &'static str at compile    │
         include_str!()                │ time                                   │
                                       └───────────────────┬────────────────────┘
                                                           ▼
                                       ┌────────────────────────────────────────┐
                                       │ Referenced by codex-core               │
                                       └───────────────────┬────────────────────┘
                                                           ▼
                                       ┌────────────────────────────────────────┐
                                       │ Build apply_patch tool definition      │
                                       │ (as system prompt or tool              │
                                       │  description)                         │
                                       └───────────────────┬────────────────────┘
                                                           ▼
                                       ┌────────────────────────────────────────┐
                                       │ LLM receives tool instructions         │
                                       │ Knows how to generate valid patch      │
                                       │ format                                │
                                       └───────────────────┬────────────────────┘
                                                           ▼
                                       ┌────────────────────────────────────────┐
                                       │ LLM outputs apply_patch invocation    │
                                       └───────────────────┬────────────────────┘
                                                           ▼
                                       ┌────────────────────────────────────────┐
                                       │ invocation.rs parses and extracts      │
                                       └───────────────────┬────────────────────┘
                                                           ▼
                                       ┌────────────────────────────────────────┐
                                       │ parser.rs validates format             │
                                       └───────────────────┬────────────────────┘
                                                           ▼
                                       ┌────────────────────────────────────────┐
                                       │ lib.rs applies to filesystem           │
                                       └────────────────────────────────────────┘
```

### Document Content Structure

| Section | Content |
|---------|---------|
| Tool Introduction | Basic description of the `apply_patch` command |
| File Operation Headers | Add/Delete/Update three operation formats |
| Hunk Context Rules | Default 3 lines of context, `@@` to narrow scope |
| Complete EBNF Grammar | Formal grammar definition in Lark format |
| Comprehensive Example | Complete patch including Add/Update/Delete |
| Important Notes | Constraints (relative paths, `+` prefix, etc.) |
| Invocation Example | JSON format for shell tool invocation |

### Interaction with the Crate

```
apply_patch_tool_instructions.md
      │
      │  include_str!() (compile time)
      ▼
APPLY_PATCH_TOOL_INSTRUCTIONS: &'static str (lib.rs)
      │
      │  pub exposed to external crates
      ▼
codex-core / codex-exec references this constant
      │
      │  Injected into system prompt
      ▼
LLM generates patches following the documented format
      │
      │  LLM output argv
      ▼
invocation.rs::maybe_parse_apply_patch()
      │
      │  Extract patch string
      ▼
parser.rs::parse_patch()
      │
      │  Parse into ApplyPatchArgs
      ▼
lib.rs::apply_patch() / apply_hunks()
      │
      │  Apply to filesystem
      ▼
File changes complete
```

---

## Integration with Other Codex Components

### Overall Integration Architecture

```text
  ┌────────────────────────────┐
  │ LLM outputs apply_patch   │
  │ invocation                 │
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
  ║              │            │tools/runtimes/ │ │Return err │  ║
  ║              │            │apply_patch.rs  │ │to LLM     │  ║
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
                 ▼               │  Build command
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
  ║ ┌──────────┴───────────┐ ║   ║   │  Filesystem       │   ║
  ║ │src/lib.rs            │ ║──▶║   │  changes          │   ║
  ║ │Detect CODEX_APPLY_   │ ║   ║   └───────────────────┘   ║
  ║ │PATCH_ARG1            │ ║   ║                           ║
  ║ │Self-run mode         │ ║   ╚═══════════════════════════╝
  ║ └──────────────────────┘ ║
  ╚══════════════════════════╝
```

### 1. Tool Handler (tools/handlers/apply_patch.rs)

Entry point that receives the LLM's tool call:

```rust
pub struct ApplyPatchHandler;

impl ToolHandler for ApplyPatchHandler {
    async fn handle(&self, invocation: ToolInvocation) -> Result<ToolOutput, FunctionCallError> {
        // 1. Extract patch input from ToolPayload
        //    Supports Function format (argument field) and Custom format (free text)
        // 2. Call maybe_parse_apply_patch_verified() to re-parse and validate
        // 3. Call apply_patch::apply_patch() for safety assessment
        // 4a. Immediate execution → return success result
        // 4b. Delegated execution → create ApplyPatchRuntime and run through orchestrator
    }
}
```

### 2. Safety Assessment (core/src/apply_patch.rs)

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
            // Auto-approve → delegate to exec (no sandbox bypass needed)
            InternalApplyPatchInvocation::DelegateToExec(ApplyPatchExec {
                exec_approval_requirement: ExecApprovalRequirement::Skip { .. },
                ..
            })
        }
        SafetyCheck::AskUser => {
            // Needs user approval → delegate to orchestrator's approval flow
            InternalApplyPatchInvocation::DelegateToExec(ApplyPatchExec {
                exec_approval_requirement: ExecApprovalRequirement::NeedsApproval { .. },
                ..
            })
        }
        SafetyCheck::Reject { reason } => {
            // Reject → return error to model
            InternalApplyPatchInvocation::Output(Err(...))
        }
    }
}
```

### 3. Runtime Execution (tools/runtimes/apply_patch.rs)

```rust
// Key: self-invocation mode
// The codex executable runs itself as the apply_patch tool via a special argument
fn build_command_spec(req: &ApplyPatchRequest) -> Result<CommandSpec, ToolError> {
    Ok(CommandSpec {
        program: current_exe(),  // codex itself
        args: vec![
            CODEX_APPLY_PATCH_ARG1.to_string(),  // "--codex-run-as-apply-patch"
            req.action.patch.clone(),              // patch content
        ],
        cwd: req.action.cwd.clone(),
        // Minimal environment: only an empty HashMap, ensuring determinism
        env: HashMap::new(),
        sandbox_permissions: SandboxPermissions::UseDefault,
        ..
    })
}
```

**Per-file approval caching:** `ApplyPatchRuntime` implements the `Approvable` trait, caching user approval decisions for each file path via `approval_keys` to avoid repeated prompts.

### 4. Protocol Conversion (core/src/apply_patch.rs)

Converts internal `ApplyPatchFileChange` to the external `protocol::FileChange`:

```rust
pub(crate) fn convert_apply_patch_to_protocol(
    action: &ApplyPatchAction,
) -> HashMap<PathBuf, FileChange> {
    // ApplyPatchFileChange::Add    → FileChange::Add { content }
    // ApplyPatchFileChange::Delete → FileChange::Delete { content }
    // ApplyPatchFileChange::Update → FileChange::Update { unified_diff, move_path }
}
```

### 5. Self-Invocation Mode (codex-exec)

```text
  ApplyPatchRuntime              codex-exec process              Filesystem
        │                              │                          │
        │  Launch codex                │                          │
        │  --codex-run-as-apply-patch  │                          │
        │  "<patch>"                   │                          │
        │─────────────────────────────▶│                          │
        │                              │                          │
        │                     Special argument detected           │
        │                              │                          │
        │                   apply_patch::main()                   │
        │                              │                          │
        │                              │  Parse patch             │
        │                              │  Apply file changes      │
        │                              │─────────────────────────▶│
        │                              │                          │
        │  stdout: "Success. Updated   │                          │
        │  the following files:        │                          │
        │  M foo.py"                   │                          │
        │◀─────────────────────────────│                          │
        │                              │                          │
   Parse output                        │                          │
   Build ExecToolCallOutput            │                          │
        │                              │                          │
```

`CODEX_APPLY_PATCH_ARG1 = "--codex-run-as-apply-patch"` is the self-run trigger switch for the codex executable. When this argument is detected, codex enters apply_patch mode instead of the normal AI agent mode.

---

## Testing Framework

### Test Hierarchy

```
apply-patch/tests/
├── all.rs                      # Test entry point
└── suite/
    ├── cli.rs                  # CLI integration tests
    ├── scenarios.rs            # Scenario test framework
    └── fixtures/scenarios/     # 22+ test scenarios
        ├── 001_add_file/
        │   ├── input/          # Initial files (empty dir or preset files)
        │   ├── patch.txt       # Patch to apply
        │   └── expected/       # Expected final state
        ├── 002_multiple_operations/
        ├── ...
        └── 022_update_file_end_of_file_marker/
```

### Test Type Overview

#### Unit Tests (inline in lib.rs)

| Test Name | Verification |
|-----------|-------------|
| `test_add_file_hunk_creates_file_with_contents` | AddFile operation, stdout format |
| `test_delete_file_hunk_removes_file` | DeleteFile operation |
| `test_update_file_hunk_modifies_content` | UpdateFile basic replacement |
| `test_update_file_hunk_can_move_file` | Move to rename |
| `test_multiple_update_chunks_apply_to_single_file` | Multi-chunk merge |
| `test_update_file_hunk_interleaved_changes` | Multiple changes at non-adjacent positions |
| `test_pure_addition_chunk_followed_by_removal` | Pure addition + deletion combo |
| `test_update_line_with_unicode_dash` | Unicode normalization matching |
| `test_unified_diff` | Unified diff generation |
| `test_unified_diff_first_line_replacement` | First line replacement |
| `test_unified_diff_last_line_replacement` | Last line replacement |
| `test_unified_diff_insert_at_eof` | Insert at EOF |
| `test_unified_diff_interleaved_changes` | Multi-location change diff |
| `test_apply_patch_fails_on_write_error` | I/O error handling |

#### Parser Tests (inline in parser.rs)

| Test Name | Verification |
|-----------|-------------|
| `test_parse_patch` | Various valid/invalid patch formats |
| `test_parse_patch_lenient` | Heredoc lenient parsing |
| `test_parse_one_hunk` | Hunk parsing error handling |
| `test_update_file_chunk` | UpdateFileChunk edge cases |

#### Scenario Tests (tests/fixtures/scenarios/)

Each scenario directory structure:
```
001_add_file/
├── input/         # Can be empty, indicating fresh creation
├── patch.txt      # Patch to apply
└── expected/      # Expected final filesystem state
```

Test framework (`scenarios.rs`):
1. Copy `input/` to a temporary directory
2. Apply `patch.txt`
3. Recursively compare the temp directory with `expected/` contents

**Typical scenario list:**

| Scenario | Test Focus |
|----------|-----------|
| `001_add_file` | Basic file creation |
| `002_multiple_operations` | Multiple operations in one patch |
| `003_multiple_chunks` | Multiple hunks in one file |
| `004_move_to_new_directory` | Move to new directory (auto-create directory) |
| `006_rejects_missing_context` | Error when context lines don't exist |
| `008_rejects_empty_update_hunk` | Error on empty Update hunk |
| `009_requires_existing_file_for_update` | Error updating non-existent file |
| `011_add_overwrites_existing_file` | Add File overwrites existing file |
| `012_delete_directory_fails` | Error when deleting directory instead of file |
| `013_rejects_invalid_hunk_header` | Invalid hunk header format |
| `014_update_file_appends_trailing_newline` | Auto-append trailing newline |
| `015_failure_after_partial_success_leaves_changes` | File state after partial success then failure |
| `016_pure_addition_update_chunk` | Pure addition Update chunk |
| `017-020` | Various whitespace handling cases |
| `021_update_file_deletion_only` | Delete-only Update |
| `022_update_file_end_of_file_marker` | `*** End of File` marker |

#### CLI Tests (tests/suite/cli.rs)

Tests the `apply_patch` executable as a subprocess via `assert_cmd`:

```rust
// Pass patch via command-line argument
Command::cargo_bin("apply_patch")?
    .arg(patch_string)
    .assert()
    .success();

// Pass patch via stdin
Command::cargo_bin("apply_patch")?
    .write_stdin(patch_string)
    .assert()
    .success();
```

#### Execution Integration Tests (exec/tests/suite/apply_patch.rs)

Tests the complete end-to-end flow:

```rust
// Verify codex-exec's self-invocation mode
Command::new(cargo_bin("codex-exec")?)
    .arg(CODEX_APPLY_PATCH_ARG1)
    .arg(patch)
    .assert()
    .success();
```

---

## Key Design Decisions

### 1. Custom Patch Format Instead of Unified Diff

**Reason:** Standard unified diff is error-prone for LLMs (line number calculation, complex hunk header `@@ -l,s +l,s @@` format). The custom format is simpler:
- Uses `*** Add/Delete/Update File` to clearly express intent
- Uses context lines for positioning, no dependency on line numbers
- `@@` supports semantic context (e.g., function names), more robust than line numbers

### 2. Lenient Parsing (Lenient Mode)

**Reason:** GPT-4.1 tends to generate apply_patch invocations with heredoc wrapping, which conflicts with the `local_shell` tool's `execvpe` execution approach. Lenient mode automatically strips heredoc wrapping to maintain compatibility.

### 3. Multi-Level Fuzzy Matching

**Reason:** LLM-generated patches may have subtle differences from the actual file content (whitespace, Unicode punctuation). The four-level fallback matching strategy balances accuracy and fault tolerance, aligning with `git apply` behavior.

### 4. Self-Invocation Execution Mode

**Reason:** To safely run file operations within a sandbox, `apply_patch` executes as a subprocess via `codex --codex-run-as-apply-patch`. This way:
- Sandbox policies can restrict subprocess permissions
- The main process doesn't directly manipulate the filesystem (can be user-approved)
- Minimal environment (empty `env`) ensures execution determinism

### 5. tree-sitter for Shell Script Parsing

**Reason:** Parsing nested bash heredocs with regular expressions is extremely error-prone. tree-sitter provides a complete AST that can precisely identify heredoc bodies and cd commands, supporting various complex shell script variants.

### 6. Purpose of unified_diff_from_chunks()

`apply_patch`'s internal format (context lines) differs from standard unified diff. `unified_diff_from_chunks()` converts the internal format to standard unified diff for:
- The protocol layer (`FileChange::Update { unified_diff }`)
- TUI diff display
- Logging and audit records
