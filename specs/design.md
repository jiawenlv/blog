# Tech Blog 系统设计文档 v2

> 指导 Claude Code 从零完成博客系统搭建
> 技术栈：Bun 1.3+ + TypeScript + MDX + Astro 5.18 + AstroPaper 5 + rehype-mermaid 3
> CI/CD：GitHub Actions（免费 tier）+ GitHub Pages

---

## 目录

1. [项目概述](#1-项目概述)
2. [技术栈版本表](#2-技术栈版本表)
3. [AstroPaper v5 重要变更说明](#3-astropaper-v5-重要变更说明)
4. [项目初始化](#4-项目初始化)
5. [目录结构](#5-目录结构)
6. [核心配置文件](#6-核心配置文件)
7. [内容层设计](#7-内容层设计)
8. [Mermaid 集成](#8-mermaid-集成)
9. [示例内容文件](#9-示例内容文件)
10. [移动端适配补丁](#10-移动端适配补丁)
11. [GitHub Actions CI/CD](#11-github-actions-cicd)
12. [执行步骤清单](#12-执行步骤清单)

---

## 1. 项目概述

### 目标

搭建一个面向技术读者的个人博客，支持：

- MDX 内容（可在文章中嵌入 Astro 组件）
- Mermaid 图表（构建时渲染为 SVG，首屏零 JS）
- 代码语法高亮（Shiki，构建时渲染）
- 亮/暗模式切换
- 全文搜索（Pagefind，AstroPaper v5 内置）
- RSS Feed
- SEO 友好（Open Graph、sitemap）
- 首屏极快（Lighthouse Performance ≥ 95）

### 设计原则

- **内容优先**：排版清晰，专注阅读体验
- **零运行时 JS**：文章页默认无 JS，交互组件按需 hydrate
- **构建时渲染**：Mermaid、代码高亮均在构建时完成

---

## 2. 技术栈版本表

| 层级 | 技术 | 版本 | 说明 |
|------|------|------|------|
| Runtime | **Bun** | 1.3.10 | 包管理 + 开发服务器 + 构建 |
| 框架 | **Astro** | 5.18.0 | SSG，Islands Architecture |
| 主题 | **AstroPaper** | 5.0 | 简约博客主题（2025-03-08 发布） |
| 内容 | **@astrojs/mdx** | 4.3.13 | MDX 支持（Astro 5 必须用 v4+） |
| Sitemap | **@astrojs/sitemap** | 3.7.0 | 自动生成 sitemap |
| 样式 | **Tailwind CSS** | v4 | AstroPaper v5 内置，配置在 CSS 中 |
| Tailwind 集成 | **@tailwindcss/vite** | latest | v5 用 Vite 插件，不再用 @astrojs/tailwind |
| 代码高亮 | **Shiki** | 内置于 Astro | 构建时高亮 |
| 图表 | **rehype-mermaid** | 3.0.0 | Mermaid 构建时 SVG |
| 无头渲染 | **Playwright** | latest | rehype-mermaid 依赖 |
| 搜索 | **Pagefind** | latest | AstroPaper v5 内置，全文索引 |
| CI/CD | **GitHub Actions** | - | 自动构建 + 部署 |
| 托管 | **GitHub Pages** | - | 免费静态托管 |

---

## 3. AstroPaper v5 重要变更说明

> ⚠️ 与 v4 有 Breaking Changes，Claude Code 必须按 v5 方式实现

### 3.1 Tailwind 配置方式变更

**v4 以前：** 使用 `tailwind.config.js` 文件 + `@astrojs/tailwind` 集成

**v5 起：** 
- `tailwind.config.js` 已移除，**不要创建该文件**
- 改用 `@tailwindcss/vite` Vite 插件
- 所有主题变量和自定义样式直接写在 CSS 文件中：
  - `src/styles/global.css` — 全局样式 + CSS 变量（颜色主题等）
  - `src/styles/typography.css` — 排版相关样式（v5 新增）

v5 的颜色系统只有 5 个 CSS 变量：

```css
html[data-theme="light"] {
  --background: #fdfdfd;
  --foreground: #282728;
  --accent: #006cac;
  --muted: #e6e6e6;
  --border: #ece9e9;
}
html[data-theme="dark"] {
  --background: #212737;
  --foreground: #eaedf3;
  --accent: #ff6b35;
  --muted: #2a3347;
  --border: #2e3a4e;
}
```

### 3.2 搜索方案变更

**v4：** React + Fuse.js（只搜标题/描述）

**v5：** 移除 React 依赖，改为 **Pagefind**，全文索引。**不需要安装 React。**

### 3.3 Import Alias 变更

**v4：** `@components/Foo`
**v5：** `@/components/Foo`（多了斜杠）

所有 import 语句均使用 v5 格式（`@/`）。

### 3.4 Astro 5 Content Layer API

`src/content/config.ts` 中定义 collection 的方式变了：

```ts
// v4 旧方式（legacy，仍可用但不推荐）
const blog = defineCollection({ type: "content", schema: ... })

// v5 新方式（Content Layer API）
const blog = defineCollection({ loader: glob({ ... }), schema: ... })
```

同时，文章对象的属性也变了：
- `post.slug` → `post.id`
- `post.render()` → `import { render } from "astro:content"; render(post)`

---

## 4. 项目初始化

### 4.1 克隆 AstroPaper v5 模板

```bash
# 使用官方模板（bun 兼容）
bun create astro@latest my-tech-blog -- --template satnaing/astro-paper

cd my-tech-blog

# AstroPaper 默认用 pnpm，切换为 bun：删除 pnpm-lock.yaml（如有）
rm -f pnpm-lock.yaml

# 用 bun 安装依赖
bun install
```

### 4.2 安装额外依赖

```bash
# rehype-mermaid v3 + Playwright 无头渲染
bun add rehype-mermaid@^3.0.0
bun add -D playwright
bunx playwright install --with-deps chromium

# 确认 @astrojs/mdx 是 v4（Astro 5 兼容版本）
bun add @astrojs/mdx@^4.3.13

# Tailwind v4 Vite 插件（如模板已包含则跳过）
bun add -D @tailwindcss/vite
```

### 4.3 验证本地运行

```bash
bun run dev
# 访问 http://localhost:4321
```

---

## 5. 目录结构

```
my-tech-blog/
├── .github/
│   └── workflows/
│       └── deploy.yml                  # GitHub Actions 部署配置
├── public/
│   └── favicon.svg
├── src/
│   ├── assets/
│   ├── components/
│   │   └── Callout.astro               # 自定义 MDX 组件：提示框
│   ├── content/
│   │   ├── config.ts                   # Content Collections Schema
│   │   └── blog/
│   │       ├── hello-world.md          # 示例 Markdown 文章
│   │       └── low-code-platform.mdx   # 示例 MDX 文章（含 Mermaid）
│   ├── layouts/                        # AstroPaper 提供，可扩展
│   ├── pages/
│   └── styles/
│       ├── global.css                  # 全局样式（Tailwind v4 配置入口）
│       └── typography.css              # 排版样式（v5 新增）
├── astro.config.mjs                    # Astro 核心配置
├── tsconfig.json
└── package.json
```

> ⚠️ **v5 无 `tailwind.config.js`**，不要创建该文件。

---

## 6. 核心配置文件

### 6.1 `astro.config.mjs`

```js
// astro.config.mjs
import { defineConfig } from "astro/config";
import tailwindcss from "@tailwindcss/vite";
import mdx from "@astrojs/mdx";
import sitemap from "@astrojs/sitemap";
import rehypeMermaid from "rehype-mermaid";

export default defineConfig({
  site: "https://<YOUR_GITHUB_USERNAME>.github.io",
  // 部署到子路径时开启（根域名则删除）
  // base: "/<YOUR_REPO_NAME>",

  integrations: [
    mdx(),
    sitemap(),
    // 注意：不再使用 tailwind() 集成，改用 Vite 插件
  ],

  // Tailwind v4 通过 Vite 插件集成（AstroPaper v5 的方式）
  vite: {
    plugins: [tailwindcss()],
  },

  markdown: {
    // rehype-mermaid v3：构建时将 mermaid 代码块渲染为内联 SVG
    rehypePlugins: [
      [
        rehypeMermaid,
        {
          strategy: "inline-svg",
          mermaidConfig: {
            theme: "neutral",
            fontFamily: "inherit",
          },
        },
      ],
    ],
    shikiConfig: {
      themes: {
        light: "github-light",
        dark:  "github-dark",
      },
      wrap: false,
    },
  },
});
```

### 6.2 `src/content/config.ts`

使用 Astro 5 新的 Content Layer API：

```ts
// src/content/config.ts
import { defineCollection, z } from "astro:content";
import { glob } from "astro/loaders";

const blog = defineCollection({
  loader: glob({ pattern: "**/*.{md,mdx}", base: "./src/content/blog" }),
  schema: ({ image }) =>
    z.object({
      author: z.string().default("Author"),
      pubDatetime: z.date(),
      modDatetime: z.date().optional(),
      title: z.string(),
      featured: z.boolean().default(false),
      draft: z.boolean().default(false),
      tags: z.array(z.string()).default(["others"]),
      ogImage: image().optional(),
      description: z.string(),
      canonicalURL: z.string().optional(),
    }),
});

export const collections = { blog };
```

> 如果 AstroPaper 模板已提供 `config.ts`，优先保留模板版本，确认字段完整性即可。

### 6.3 `src/styles/global.css`

在 AstroPaper v5 原有的 `global.css` **末尾追加**以下移动端补丁：

```css
/* ============================================================
   以下内容追加到 AstroPaper v5 原有 global.css 末尾
   ============================================================ */

/* 代码块移动端横向滚动 */
pre {
  overflow-x: auto;
  max-width: 100%;
  -webkit-overflow-scrolling: touch;
}

/* 表格移动端横向滚动 */
.prose table {
  display: block;
  overflow-x: auto;
  -webkit-overflow-scrolling: touch;
}

/* Mermaid SVG 响应式 */
.prose svg[id^="mermaid"] {
  max-width: 100%;
  height: auto;
  display: block;
  margin: 1.5rem auto;
}

/* 暗色模式 Mermaid 可读性增强 */
/* 注意 v5 用 html[data-theme="dark"]，不是 @media prefers-color-scheme */
html[data-theme="dark"] .prose svg[id^="mermaid"] {
  filter: invert(0.85) hue-rotate(180deg);
}

/* 行内代码移动端处理 */
.prose code:not(pre code) {
  word-break: break-word;
}
```

### 6.4 `package.json` scripts

确认 scripts 包含 postbuild：

```json
{
  "scripts": {
    "dev": "astro dev",
    "build": "astro build",
    "preview": "astro preview",
    "sync": "astro sync",
    "postbuild": "pagefind --site dist"
  }
}
```

---

## 7. 内容层设计

### 7.1 Frontmatter 规范

```yaml
---
author: 你的名字
pubDatetime: 2025-03-01T10:00:00Z
title: 文章标题
featured: false
draft: false
tags:
  - tag1
  - tag2
description: 文章摘要（建议 80-160 字符）
---
```

### 7.2 Astro 5 中获取文章的正确方式

```ts
// ✅ Astro 5 正确写法
import { getCollection, render } from "astro:content";

const posts = await getCollection("blog", ({ data }) => !data.draft);

// 渲染单篇（在 [id].astro 页面中）
const { Content } = await render(post);

// 获取文章 URL slug
const slug = post.id; // 不再是 post.slug
```

---

## 8. Mermaid 集成

### 8.1 工作原理

```
构建时流程：
.md / .mdx 文件
  → Astro 解析 Markdown
  → rehype-mermaid v3 拦截 ```mermaid 代码块
  → 启动 Playwright Chromium 无头渲染
  → 输出内联 SVG
  → 写入静态 HTML（浏览器侧零 JS）
```

### 8.2 使用方式

````markdown
```mermaid
graph TD
  A[元数据层] --> B[Schema 同步层]
  B --> C[运行时层]
```
````

### 8.3 CI 必须加 `--with-deps`

`--with-deps` 会同时安装 Playwright 所需的系统库，在 GitHub Actions 的 Ubuntu runner 上是必须的。

---

## 9. 示例内容文件

### 9.1 `src/content/blog/hello-world.md`

```markdown
---
author: 你的名字
pubDatetime: 2025-03-01T09:00:00Z
title: Hello World：我的技术博客正式上线
featured: true
draft: false
tags:
  - 博客
  - 元
description: 这是博客的第一篇文章，介绍搭建技术博客的初衷和计划。
---

## 为什么写博客

费曼学习法的核心是"输出倒逼输入"。把思考写出来，是检验自己是否真正理解的最好方式。

## 这个博客会写什么

主要集中在以下几个方向：

- **低代码平台架构**：元数据驱动设计、Schema 同步、运行时执行引擎
- **前端工程化**：Bun、Vite、打包优化
- **系统设计**：分布式、数据库、API 设计原则
- **思维框架**：第一性原理、二阶思维在技术决策中的应用

## 技术栈

本博客使用 Astro 5.18 + AstroPaper v5 主题 + Bun 1.3 构建，部署在 GitHub Pages。

```typescript
// 类型安全的元数据驱动字段定义
interface FieldMeta {
  key: string;
  type: "text" | "number" | "date" | "relation";
  required: boolean;
  defaultValue?: unknown;
}
```

下一篇文章我会深入探讨低代码平台的三层架构设计。
```

---

### 9.2 `src/content/blog/low-code-platform.mdx`

```mdx
---
author: 你的名字
pubDatetime: 2025-03-05T10:00:00Z
title: 低代码平台三层架构设计
featured: true
draft: false
tags:
  - 低代码
  - 架构
  - TypeScript
description: 深入解析低代码平台的元数据层、Schema 同步层、运行时层三层架构，以及各层的职责边界与设计原则。
---

import Callout from "@/components/Callout.astro";

## 背景

构建一个低代码平台，核心挑战是如何让**用户的可视化配置**最终落地为**可靠的数据模型和执行逻辑**。

我们将整个系统拆解为三层：

```mermaid
graph TD
  subgraph 用户层
    A[可视化配置 UI]
    B[表单 / 流程设计器]
  end

  subgraph 元数据层
    C[模型定义 ModelMeta]
    D[字段定义 FieldMeta]
    E[关系定义 RelationMeta]
  end

  subgraph Schema同步层
    F[Diff 引擎]
    G[Migration 生成器]
    H[版本管理]
  end

  subgraph 运行时层
    I[动态表单渲染]
    J[数据 CRUD 引擎]
    K[权限过滤器]
  end

  A --> C
  B --> C
  C --> F
  F --> G
  G --> H
  H --> I
  H --> J
  H --> K
```

## 元数据层（Metadata Layer）

这一层负责**描述业务实体的结构**，是整个系统的单一数据源（Single Source of Truth）。

```typescript
interface ModelMeta {
  id: string;
  name: string;
  displayName: string;
  fields: FieldMeta[];
  relations: RelationMeta[];
  version: number;
}

interface FieldMeta {
  key: string;
  type: FieldType;
  required: boolean;
  unique: boolean;
  defaultValue?: unknown;
  validations?: Validation[];
}

type FieldType =
  | "text"
  | "number"
  | "boolean"
  | "date"
  | "json"
  | "relation";
```

<Callout type="tip">
  元数据层的变更必须是**不可变的（immutable）**：每次修改生成新版本快照，
  而非覆盖原有记录。这保证了回滚能力和审计追踪。
</Callout>

## Schema 同步层（Schema Sync Layer）

元数据变更后，需要将逻辑结构同步到物理数据库。核心是 **Diff 算法**：

```mermaid
sequenceDiagram
  participant UI as 设计器 UI
  participant Meta as 元数据层
  participant Diff as Diff 引擎
  participant DB as 数据库

  UI->>Meta: 保存模型变更
  Meta->>Diff: 提交新版本 Meta
  Diff->>Diff: 与上一版本 Diff
  Diff->>DB: 生成 ALTER TABLE / CREATE TABLE
  DB-->>Meta: 确认同步完成
  Meta-->>UI: 返回新版本号
```

### Diff 引擎的边界情况

<Callout type="warning">
  以下操作需要特别处理，避免数据丢失：

  - **字段重命名**：系统无法区分"删除旧字段 + 新增字段"与"重命名"，
    需要引入 `fieldId` 作为稳定标识符
  - **类型变更**：`text → number` 等破坏性变更需要用户显式确认
  - **必填字段新增**：历史记录的默认值填充策略必须明确
</Callout>

## 运行时层（Runtime Layer）

```mermaid
graph LR
  subgraph 输入
    M[ModelMeta v3]
    U[用户操作]
  end

  subgraph 运行时引擎
    R[表单渲染器]
    V[校验器]
    P[权限过滤]
    C[CRUD 执行器]
  end

  subgraph 输出
    HTML[渲染 HTML]
    SQL[执行 SQL]
  end

  M --> R
  M --> V
  M --> P
  U --> V
  V --> C
  P --> C
  R --> HTML
  C --> SQL
```

## 设计原则总结

| 层级 | 核心职责 | 关键约束 |
|------|----------|----------|
| 元数据层 | 描述结构 | 不可变，有版本 |
| Schema 同步层 | 结构落地 | 幂等，可回滚 |
| 运行时层 | 执行逻辑 | 无硬编码，纯消费 |

这三层之间的依赖是**单向的**：元数据层 → Schema 同步层 → 运行时层。
任何反向依赖都是架构腐化的信号。
```

---

### 9.3 `src/components/Callout.astro`

```astro
---
interface Props {
  type?: "tip" | "warning" | "danger" | "info";
}

const { type = "info" } = Astro.props;

const styles = {
  tip:     { border: "border-green-400",  bg: "bg-green-50 dark:bg-green-950",   icon: "💡", label: "提示" },
  warning: { border: "border-yellow-400", bg: "bg-yellow-50 dark:bg-yellow-950", icon: "⚠️", label: "注意" },
  danger:  { border: "border-red-400",    bg: "bg-red-50 dark:bg-red-950",        icon: "🚨", label: "危险" },
  info:    { border: "border-blue-400",   bg: "bg-blue-50 dark:bg-blue-950",      icon: "ℹ️", label: "说明" },
};

const s = styles[type];
---

<div class={`my-4 rounded-lg border-l-4 p-4 ${s.bg} ${s.border}`}>
  <p class="mb-1 text-sm font-semibold">
    {s.icon} {s.label}
  </p>
  <div class="prose-p:my-1 text-sm">
    <slot />
  </div>
</div>
```

---

## 10. 移动端适配补丁

### 10.1 AstroPaper v5 已解决的问题

- 响应式导航（汉堡菜单）✅
- 文章列表自适应布局 ✅
- 暗色模式主题切换 ✅

### 10.2 技术博客特有的移动端问题

已通过第 6.3 节 `global.css` 补丁解决：

| 问题 | 解决方式 |
|------|----------|
| 代码块撑破布局 | `pre { overflow-x: auto }` |
| 表格溢出 | `table { display: block; overflow-x: auto }` |
| Mermaid SVG 超出屏幕 | `svg { max-width: 100%; height: auto }` |
| 暗色模式 Mermaid 不可读 | `html[data-theme="dark"] svg { filter: invert }` |

### 10.3 验证检查列表

Claude Code 完成构建后，验证以下场景（375px 宽度）：

- [ ] 首页文章列表正常显示
- [ ] 文章页代码块可横向滚动，不破坏布局
- [ ] 表格可横向滚动
- [ ] Mermaid 图表不超出屏幕
- [ ] 导航栏可展开/收起
- [ ] 暗色模式下 Mermaid 可读

---

## 11. GitHub Actions CI/CD

### 11.1 免费额度

- **公开仓库**：完全免费，无使用时间限制 ✅
- **私有仓库**：每月 2000 分钟，博客构建约 3-5 分钟/次

### 11.2 `.github/workflows/deploy.yml`

```yaml
name: Deploy Blog to GitHub Pages

on:
  push:
    branches:
      - main
  workflow_dispatch:

permissions:
  contents: read
  pages: write
  id-token: write

concurrency:
  group: "pages"
  cancel-in-progress: false

jobs:
  build:
    name: Build
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Setup Bun
        uses: oven-sh/setup-bun@v2
        with:
          bun-version: latest

      - name: Install dependencies
        run: bun install

      # rehype-mermaid v3 依赖 Playwright Chromium
      # --with-deps 安装 Ubuntu 系统级依赖（必须）
      - name: Install Playwright Chromium
        run: bunx playwright install --with-deps chromium

      - name: Setup Pages
        id: pages
        uses: actions/configure-pages@v5

      - name: Build with Astro
        run: bun run build
        env:
          SITE: ${{ steps.pages.outputs.origin }}

      # 显式运行 Pagefind（postbuild 应已覆盖，双保险）
      - name: Generate Pagefind search index
        run: bunx pagefind --site dist

      - name: Upload artifact
        uses: actions/upload-pages-artifact@v3
        with:
          path: ./dist

  deploy:
    name: Deploy
    needs: build
    runs-on: ubuntu-latest
    environment:
      name: github-pages
      url: ${{ steps.deployment.outputs.page_url }}
    steps:
      - name: Deploy to GitHub Pages
        id: deployment
        uses: actions/deploy-pages@v4
```

### 11.3 GitHub 仓库手动配置步骤

以下步骤需要人工操作：

1. 创建 GitHub 仓库（推荐公开）
2. 进入 `Settings → Pages`
3. **Source** 选择 `GitHub Actions`
4. 推送代码到 `main` 分支

### 11.4 自定义域名（可选）

在 `public/CNAME` 写入：

```
blog.yourdomain.com
```

`astro.config.mjs` 中 `site` 改为自定义域名，删除 `base` 字段。

---

## 12. 执行步骤清单

### Phase 1：项目初始化

```bash
bun create astro@latest my-tech-blog -- --template satnaing/astro-paper
cd my-tech-blog
rm -f pnpm-lock.yaml
bun install

bun add rehype-mermaid@^3.0.0
bun add -D playwright
bunx playwright install --with-deps chromium
bun add @astrojs/mdx@^4.3.13
bun add -D @tailwindcss/vite
```

### Phase 2：配置文件

- [ ] `astro.config.mjs` —— rehype-mermaid + Tailwind v4 Vite 插件
- [ ] `src/content/config.ts` —— Astro 5 Content Layer API
- [ ] `src/styles/global.css` —— 追加移动端补丁
- [ ] `package.json` —— 确认 postbuild script

### Phase 3：组件和示例内容

- [ ] `src/components/Callout.astro`
- [ ] `src/content/blog/hello-world.md`
- [ ] `src/content/blog/low-code-platform.mdx`

### Phase 4：CI/CD

- [ ] `.github/workflows/deploy.yml`

### Phase 5：本地验证

```bash
bun run build   # 触发 Playwright + Mermaid + Pagefind
bun run preview

# 验证：
# http://localhost:4321
# http://localhost:4321/posts/hello-world
# http://localhost:4321/posts/low-code-platform
```

---

## 附：常见问题排查

| 问题 | 原因 | 解决 |
|------|------|------|
| `tailwind.config.js` 报错 | v5 已移除该文件 | 删除该文件，配置移至 `global.css` |
| `@astrojs/tailwind` 报错 | v5 不用该集成 | 改用 `@tailwindcss/vite` Vite 插件 |
| Mermaid 图表不渲染 | Playwright 未安装 | `bunx playwright install --with-deps chromium` |
| CI 构建中 Mermaid 失败 | 缺少系统依赖 | workflow 中必须加 `--with-deps` |
| 部署后样式丢失 | `base` 路径错误 | 确认 `base` 与仓库名一致（或用自定义域名删除 `base`） |
| 搜索无结果 | Pagefind 未运行 | 检查 `postbuild` script；CI 中显式运行 `bunx pagefind --site dist` |
| 暗色 Mermaid 不可读 | CSS 选择器不对 | v5 用 `html[data-theme="dark"]`，不是 `@media` |
| `post.render()` 报错 | Astro 5 API 变更 | 改为 `import { render } from "astro:content"; render(post)` |
| `post.slug` 报错 | Content Layer 变更 | 改为 `post.id` |
| React import 报错 | v5 移除了 React | 移除所有 React 相关依赖和 import |