# 博客国际化 (i18n) 设计文档

## 1. 概述

为博客添加中英文双语支持，包括：
- UI 界面文本的中英文切换
- 博客内容的中英文版本
- 在主题切换按钮旁添加语言切换按钮

## 2. 技术方案

### 2.1 路由策略

采用 **URL 前缀** 方案，利用 Astro 内置的 i18n 路由支持：

- 中文（默认语言）：`/posts`、`/tags`、`/search`
- 英文：`/en/posts`、`/en/tags`、`/en/search`

**选择理由**：
- Astro 5 原生支持 `i18n` 路由配置，无需额外依赖
- URL 前缀对 SEO 友好，搜索引擎可独立索引各语言版本
- 用户可直接通过 URL 分享特定语言版本

### 2.2 Astro 配置变更

```ts
// astro.config.ts
export default defineConfig({
  i18n: {
    defaultLocale: "zh",
    locales: ["zh", "en"],
    routing: {
      prefixDefaultLocale: false, // 中文不带前缀
    },
  },
  // ... 其他配置不变
});
```

### 2.3 UI 翻译层

新建 `src/i18n/` 目录，管理界面文本翻译：

```
src/i18n/
  ui.ts          # 翻译字典
  utils.ts       # 工具函数（getLangFromUrl, useTranslations）
```

#### `src/i18n/ui.ts`

```ts
export const languages = {
  zh: "中文",
  en: "EN",
} as const;

export type Lang = keyof typeof languages;
export const defaultLang: Lang = "zh";

export const ui = {
  en: {
    // Site meta
    "site.title": "AstroPaper",
    "site.desc": "A minimal, responsive and SEO-friendly Astro blog theme.",

    // Navigation
    "nav.posts": "Posts",
    "nav.tags": "Tags",
    "nav.projects": "Projects",
    "nav.archives": "Archives",
    "nav.search": "Search",
    "nav.skipToContent": "Skip to content",
    "nav.openMenu": "Open Menu",
    "nav.closeMenu": "Close Menu",

    // Index / Hero
    "hero.title": "Mingalaba",
    "hero.description": "AstroPaper is a minimal, responsive, accessible and SEO-friendly Astro blog theme.",
    "section.featured": "Featured",
    "section.recentPosts": "Recent Posts",
    "link.allPosts": "All Posts",
    "link.socialLinks": "Social Links:",

    // Search
    "search.title": "Search",
    "search.placeholder": "Search any article ...",
    "search.devWarning": "DEV mode Warning! You need to build the project at least once to see the search results during development.",

    // 404
    "404.title": "Page Not Found",
    "404.backHome": "Go back home",

    // Footer
    "footer.copyright": "Copyright",
    "footer.allRights": "All rights reserved.",

    // Pagination
    "pagination.prev": "Prev",
    "pagination.next": "Next",
    "pagination.nav": "Pagination Navigation",
    "pagination.gotoPrev": "Goto Previous Page",
    "pagination.gotoNext": "Goto Next Page",

    // Post detail
    "post.editPage": "Edit page",
    "post.shareOn": "Share this post on:",
    "post.prevPost": "Previous Post",
    "post.nextPost": "Next Post",
    "post.codeCopy": "Copy",
    "post.codeCopied": "Copied",

    // Back buttons
    "back.goBack": "Go back",
    "back.toTop": "Back To Top",

    // Datetime
    "datetime.updated": "Updated:",
    "datetime.format": "D MMM, YYYY",

    // Archives
    "archives.title": "Archives",
    "archives.desc": "All the articles I've archived.",
    "archives.months": "January,February,March,April,May,June,July,August,September,October,November,December",

    // Tags
    "tags.title": "Tags",
    "tags.desc": "All the tags used in posts.",

    // Projects
    "projects.title": "Projects",
    "projects.desc": "A collection of my open source projects.",
    "projects.github": "GitHub",

    // Breadcrumb
    "breadcrumb.home": "Home",
    "breadcrumb.postsPage": "Posts (page {page})",
    "breadcrumb.tagPage": "(page {page})",
  },
  zh: {
    // Site meta
    "site.title": "AstroPaper",
    "site.desc": "一个极简、响应式且 SEO 友好的 Astro 博客主题。",

    // Navigation
    "nav.posts": "文章",
    "nav.tags": "标签",
    "nav.projects": "项目",
    "nav.archives": "归档",
    "nav.search": "搜索",
    "nav.skipToContent": "跳转到内容",
    "nav.openMenu": "打开菜单",
    "nav.closeMenu": "关闭菜单",

    // Index / Hero
    "hero.title": "你好",
    "hero.description": "AstroPaper 是一个极简、响应式、无障碍且 SEO 友好的 Astro 博客主题。",
    "section.featured": "精选文章",
    "section.recentPosts": "最新文章",
    "link.allPosts": "所有文章",
    "link.socialLinks": "社交链接：",

    // Search
    "search.title": "搜索",
    "search.placeholder": "搜索文章...",
    "search.devWarning": "开发模式提示！需要至少构建一次项目才能在开发环境中看到搜索结果。",

    // 404
    "404.title": "页面未找到",
    "404.backHome": "返回首页",

    // Footer
    "footer.copyright": "版权所有",
    "footer.allRights": "保留所有权利。",

    // Pagination
    "pagination.prev": "上一页",
    "pagination.next": "下一页",
    "pagination.nav": "分页导航",
    "pagination.gotoPrev": "前往上一页",
    "pagination.gotoNext": "前往下一页",

    // Post detail
    "post.editPage": "编辑页面",
    "post.shareOn": "分享到：",
    "post.prevPost": "上一篇",
    "post.nextPost": "下一篇",
    "post.codeCopy": "复制",
    "post.codeCopied": "已复制",

    // Back buttons
    "back.goBack": "返回",
    "back.toTop": "回到顶部",

    // Datetime
    "datetime.updated": "更新于：",
    "datetime.format": "YYYY年M月D日",

    // Archives
    "archives.title": "归档",
    "archives.desc": "所有已归档的文章。",
    "archives.months": "一月,二月,三月,四月,五月,六月,七月,八月,九月,十月,十一月,十二月",

    // Tags
    "tags.title": "标签",
    "tags.desc": "文章中使用的所有标签。",

    // Projects
    "projects.title": "项目",
    "projects.desc": "我的开源项目集合。",
    "projects.github": "GitHub",

    // Breadcrumb
    "breadcrumb.home": "首页",
    "breadcrumb.postsPage": "文章（第 {page} 页）",
    "breadcrumb.tagPage": "（第 {page} 页）",
  },
} as const;
```

#### `src/i18n/utils.ts`

```ts
import { ui, defaultLang, type Lang } from "./ui";

export function getLangFromUrl(url: URL): Lang {
  const [, lang] = url.pathname.split("/");
  if (lang in ui) return lang as Lang;
  return defaultLang;
}

export function useTranslations(lang: Lang) {
  return function t(key: keyof (typeof ui)[typeof defaultLang]): string {
    return ui[lang][key] || ui[defaultLang][key];
  };
}

export function getLocalizedPath(path: string, lang: Lang): string {
  if (lang === defaultLang) return path;
  return `/${lang}${path}`;
}
```

## 3. 博客内容的双语支持

### 3.1 内容组织方式

在 frontmatter 中新增 `lang` 字段，并使用 `translationKey` 关联中英文版本：

```
src/data/blog/
  hello-world.md            # 中文版（当前已有，默认 lang: zh）
  hello-world.en.md         # 英文版（新增，lang: en）
  low-code-platform.mdx     # 中文版
  low-code-platform.en.mdx  # 英文版
```

### 3.2 Content Schema 变更

```ts
// src/content.config.ts
const blog = defineCollection({
  schema: ({ image }) =>
    z.object({
      // ... 现有字段保留
      lang: z.enum(["zh", "en"]).default("zh"),
      translationKey: z.string().optional(), // 关联翻译版本的唯一标识
    }),
});

const projects = defineCollection({
  schema: () =>
    z.object({
      // ... 现有字段保留
      lang: z.enum(["zh", "en"]).default("zh"),
      translationKey: z.string().optional(),
    }),
});
```

### 3.3 内容过滤逻辑

根据当前语言过滤文章：

```ts
// src/utils/getPostsByLang.ts
export function getPostsByLang(posts: CollectionEntry<"blog">[], lang: Lang) {
  return posts.filter(post => (post.data.lang ?? "zh") === lang);
}
```

在各页面获取文章时，先按语言过滤，再执行排序、分页等逻辑。

## 4. 页面路由结构

### 4.1 文件结构变更

使用 Astro 的动态路由，为中文路由创建 `src/pages/zh/` 镜像目录：

```
src/pages/
  index.astro                    # 中文首页（默认）
  404.astro
  search.astro
  posts/[...page].astro
  posts/[...slug]/index.astro
  tags/index.astro
  tags/[tag]/[...page].astro
  archives/index.astro
  projects/index.astro
  projects/[slug].astro
  rss.xml.ts
  en/
    index.astro                  # 英文首页
    search.astro
    posts/[...page].astro
    posts/[...slug]/index.astro
    tags/index.astro
    tags/[tag]/[...page].astro
    archives/index.astro
    projects/index.astro
    projects/[slug].astro
    rss.xml.ts
```

**注意**：`en/` 下的页面文件可以很薄，仅传递 `lang="en"` 给共享组件/布局，避免大量代码重复。

### 4.2 共享页面模板方案

提取公共逻辑到可复用组件中，`en/` 页面仅做薄包装：

```astro
---
// src/pages/en/index.astro
import IndexPage from "@/components/pages/IndexPage.astro";
---
<IndexPage lang="en" />
```

```astro
---
// src/components/pages/IndexPage.astro
const { lang = "zh" } = Astro.props;
const t = useTranslations(lang);
// ... 获取对应语言的文章并渲染
---
```

### 4.3 搜索的语言隔离

搜索结果只展示当前语言的内容。利用 Pagefind 的 `data-pagefind-filter` 实现过滤：

#### 索引标记

在文章详情页的内容容器上添加语言过滤标记：

```astro
<!-- src/layouts/PostDetails.astro -->
<article data-pagefind-filter="lang:{lang}">
  <!-- 文章内容 -->
</article>
```

同样，在其他可被索引的页面上也添加：

```astro
<!-- 所有页面的 <main> 标签 -->
<main data-pagefind-filter="lang:{lang}">
```

#### 搜索时过滤

初始化 PagefindUI 时，根据当前页面语言传入过滤条件：

```ts
// search.astro 中的 PagefindUI 初始化
const lang = getLangFromUrl(new URL(window.location.href));

const search = new PagefindUI({
  element: "#pagefind-search",
  showImages: false,
  showSubResults: true,
  showEmptyFilters: false,
  filters: {
    lang: [lang], // 只搜索当前语言的内容
  },
  // ... 其他配置
});
```

#### 注意事项

- `data-pagefind-filter` 是 Pagefind 原生支持的过滤机制，构建时自动索引
- 过滤条件在 PagefindUI 初始化时设定，用户无感知
- 中英文搜索页各自独立（`/search` 和 `/en/search`），过滤逻辑通过 `getLangFromUrl` 自动确定

## 5. 语言切换按钮

### 5.1 设计要求

- 位置：紧挨主题切换按钮（在其左侧或右侧）
- 样式：与主题切换按钮保持一致的尺寸和交互风格
- 显示：简洁文字按钮，显示 `EN` / `中` 切换
- 行为：点击后跳转到当前页面的对应语言版本

### 5.2 实现方案

在 `Header.astro` 中主题切换按钮旁新增语言切换按钮：

```astro
<!-- 语言切换按钮 -->
<li class="col-span-1 flex items-center justify-center">
  <a
    href={getLocalizedPath(pathname, targetLang)}
    class="focus-outline relative size-12 p-4 text-sm font-medium sm:size-8 hover:text-accent"
    title={targetLang === "zh" ? "切换到中文" : "Switch to English"}
    aria-label={targetLang === "zh" ? "切换到中文" : "Switch to English"}
  >
    {targetLang === "zh" ? "中" : "EN"}
  </a>
</li>
```

其中 `targetLang` 根据当前页面语言取反：
- 当前中文页 -> 按钮显示 `EN`，点击跳转英文版
- 当前英文页 -> 按钮显示 `中`，点击跳转中文版

### 5.3 语言偏好持久化

用 `localStorage` 记录用户语言偏好，下次访问时自动跳转：

```ts
// src/scripts/lang.ts
const LANG_KEY = "preferred-lang";

export function savePreferredLang(lang: string) {
  localStorage.setItem(LANG_KEY, lang);
}

export function getPreferredLang(): string | null {
  return localStorage.getItem(LANG_KEY);
}
```

首页添加自动重定向逻辑（仅首次访问时生效，使用 `sessionStorage` 标记避免循环）。

## 6. SEO 处理

### 6.1 `<html lang>` 标签

`Layout.astro` 中根据当前语言动态设置：

```astro
<html lang={lang}>
```

### 6.2 `hreflang` 替代链接

在 `<head>` 中添加 `hreflang` 标签，帮助搜索引擎识别多语言关系：

```astro
<link rel="alternate" hreflang="en" href={getLocalizedPath(currentPath, "en")} />
<link rel="alternate" hreflang="zh" href={getLocalizedPath(currentPath, "zh")} />
<link rel="alternate" hreflang="x-default" href={currentPath} />
```

### 6.3 Sitemap

Astro sitemap 集成自动支持 i18n 路由，无需额外配置。

### 6.4 RSS

为每种语言生成独立 RSS feed：
- `/rss.xml` - 中文（默认）
- `/en/rss.xml` - 英文

## 7. 实施计划

### Step 1: i18n 基础设施

**目标**：搭建翻译框架，让后续步骤可以使用 `t()` 函数。

| # | 任务 | 文件 | 说明 |
|---|------|------|------|
| 1.1 | 创建翻译字典 | `src/i18n/ui.ts`（新建） | 包含完整的中英文键值对（见 2.3 节） |
| 1.2 | 创建工具函数 | `src/i18n/utils.ts`（新建） | `getLangFromUrl`、`useTranslations`、`getLocalizedPath` |
| 1.3 | Astro i18n 配置 | `astro.config.ts` | 添加 `i18n: { defaultLocale: "zh", locales: ["zh", "en"], routing: { prefixDefaultLocale: false } }` |
| 1.4 | 修改 SITE 配置 | `src/config.ts` | 移除静态 `lang` 字段，`title`/`desc` 保留为默认值（具体语言文本由 `t()` 提供） |

**验证**：项目正常启动，无报错。

---

### Step 2: Layout 层国际化

**目标**：让 Layout 能接收 `lang` 参数，输出正确的 HTML lang 和 SEO 标签。

| # | 任务 | 文件 | 说明 |
|---|------|------|------|
| 2.1 | Layout 接收 lang prop | `src/layouts/Layout.astro` | Props 新增 `lang?: Lang`，默认 `"zh"` |
| 2.2 | 动态 `<html lang>` | `src/layouts/Layout.astro` | `<html lang={lang}>` 替代原来的 `SITE.lang` |
| 2.3 | 添加 hreflang 标签 | `src/layouts/Layout.astro` | `<head>` 中添加 `<link rel="alternate" hreflang="..." />` |
| 2.4 | OG/Meta 按语言输出 | `src/layouts/Layout.astro` | `<title>`、`description` 等使用 `t("site.title")` |
| 2.5 | RSS link 按语言输出 | `src/layouts/Layout.astro` | 中文指向 `/rss.xml`，英文指向 `/en/rss.xml` |

**验证**：查看页面源码，`<html lang="zh">`、hreflang 标签正确输出。

---

### Step 3: 内容集合支持双语

**目标**：blog 和 projects 集合支持 `lang` 字段，能按语言过滤内容。

| # | 任务 | 文件 | 说明 |
|---|------|------|------|
| 3.1 | Schema 添加 lang 字段 | `src/content.config.ts` | blog 和 projects 均添加 `lang: z.enum(["zh", "en"]).default("zh")` 和 `translationKey` |
| 3.2 | 创建语言过滤函数 | `src/utils/getPostsByLang.ts`（新建） | `getPostsByLang(posts, lang)` 和 `getProjectsByLang(projects, lang)` |
| 3.3 | 更新现有文章 frontmatter | `src/data/blog/*.md` | 现有中文文章添加 `lang: zh`（或依赖默认值） |
| 3.4 | 更新现有项目 frontmatter | `src/data/projects/*.md` | 同上 |

**验证**：`astro sync` 无报错，过滤函数单元逻辑正确。

---

### Step 4: Header 与语言切换按钮

**目标**：Header 导航文本国际化，添加语言切换按钮。

| # | 任务 | 文件 | 说明 |
|---|------|------|------|
| 4.1 | Header 接收 lang prop | `src/components/Header.astro` | 新增 `lang` prop，用 `t()` 替换所有硬编码文本 |
| 4.2 | 导航文本国际化 | `src/components/Header.astro` | `"Posts"` -> `t("nav.posts")`，`"Tags"` -> `t("nav.tags")` 等 |
| 4.3 | 导航链接路径适配 | `src/components/Header.astro` | 链接使用 `getLocalizedPath("/posts", lang)` |
| 4.4 | aria-label 国际化 | `src/components/Header.astro` | `"Skip to content"` / `"Open Menu"` / `"Close Menu"` |
| 4.5 | 添加语言切换按钮 | `src/components/Header.astro` | 在主题切换按钮旁添加，显示 `EN` 或 `中` |
| 4.6 | 语言偏好持久化 | `src/scripts/lang.ts`（新建） | 点击切换时保存到 `localStorage` |

**验证**：中文页面显示中文导航 + `EN` 按钮，点击跳转到 `/en/...`。

---

### Step 5: 公共组件国际化

**目标**：所有公共组件支持 `lang` prop，硬编码文本替换为 `t()` 调用。

| # | 任务 | 文件 | 硬编码文本 |
|---|------|------|-----------|
| 5.1 | Footer | `src/components/Footer.astro` | `"Copyright"` / `"All rights reserved."` |
| 5.2 | Breadcrumb | `src/components/Breadcrumb.astro` | `"Home"` / `"Posts (page X)"` / `"(page X)"`；跳过 `/en` 前缀段 |
| 5.3 | Pagination | `src/components/Pagination.astro` | `"Prev"` / `"Next"` / aria-label |
| 5.4 | BackButton | `src/components/BackButton.astro` | `"Go back"` |
| 5.5 | BackToTopButton | `src/components/BackToTopButton.astro` | `"Back To Top"` |
| 5.6 | Datetime | `src/components/Datetime.astro` | `"Updated:"` / 日期格式 `"D MMM, YYYY"` vs `"YYYY年M月D日"` |
| 5.7 | EditPost | `src/components/EditPost.astro` | `"Edit page"` |
| 5.8 | ShareLinks | `src/components/ShareLinks.astro` | `"Share this post on:"` |
| 5.9 | Tag | `src/components/Tag.astro` | 链接路径适配 `/en/tags/` 前缀 |

**验证**：各组件在中英文模式下文本和链接均正确。

---

### Step 6: PostDetails 国际化

**目标**：文章详情页的所有 UI 文本和客户端脚本国际化。

| # | 任务 | 文件 | 说明 |
|---|------|------|------|
| 6.1 | 接收 lang prop | `src/layouts/PostDetails.astro` | 新增 `lang` prop，传递给子组件 |
| 6.2 | 上/下一篇文本 | `src/layouts/PostDetails.astro` | `"Previous Post"` / `"Next Post"` -> `t()` |
| 6.3 | 代码复制按钮 | `src/layouts/PostDetails.astro` | inline script 中的 `"Copy"` / `"Copied"` 通过 `data-copy-label` / `data-copied-label` 属性传入 |
| 6.4 | Pagefind 过滤标记 | `src/layouts/PostDetails.astro` | `<main>` 添加 `data-pagefind-filter="lang:{lang}"` |
| 6.5 | 上/下一篇链接路径 | `src/layouts/PostDetails.astro` | 链接使用 `getLocalizedPath(path, lang)` |

**验证**：文章页中英文切换正常，Copy 按钮显示对应语言文本。

---

### Step 7: 页面路由拆分

**目标**：提取页面逻辑到共享组件，创建 `/en` 路由。

| # | 任务 | 说明 |
|---|------|------|
| 7.1 | 提取 IndexPage | 从 `src/pages/index.astro` 提取到 `src/components/pages/IndexPage.astro` |
| 7.2 | 提取 SearchPage | 从 `src/pages/search.astro` 提取到 `src/components/pages/SearchPage.astro` |
| 7.3 | 提取 TagsPage | 从 `src/pages/tags/index.astro` 提取 |
| 7.4 | 提取 TagPostsPage | 从 `src/pages/tags/[tag]/[...page].astro` 提取 |
| 7.5 | 提取 ArchivesPage | 从 `src/pages/archives/index.astro` 提取（含月份名称国际化） |
| 7.6 | 提取 PostsPage | 从 `src/pages/posts/[...page].astro` 提取 |
| 7.7 | 提取 PostDetailPage | 从 `src/pages/posts/[...slug]/index.astro` 提取 |
| 7.8 | 提取 ProjectsPage | 从 `src/pages/projects/index.astro` 提取 |
| 7.9 | 提取 ProjectDetailPage | 从 `src/pages/projects/[slug].astro` 提取 |
| 7.10 | 修改 404 页面 | `src/pages/404.astro` 国际化（404 只需一个文件，根据 URL 判断语言） |
| 7.11 | 原页面改为薄包装 | 各 `src/pages/*.astro` 改为 `<XxxPage lang="zh" />` |
| 7.12 | 创建 en 路由目录 | 创建 `src/pages/en/` 及全部子路由，每个文件仅传 `lang="en"` |

**每个共享组件的职责**：
- 接收 `lang` prop
- 调用 `useTranslations(lang)` 获取 `t()`
- 调用 `getPostsByLang(posts, lang)` 过滤内容
- 使用 `getLocalizedPath(path, lang)` 生成链接

**验证**：`/posts` 显示中文文章，`/en/posts` 显示英文文章，所有导航链接正确。

---

### Step 8: 搜索国际化

**目标**：搜索只返回当前语言的内容。

| # | 任务 | 文件 | 说明 |
|---|------|------|------|
| 8.1 | Pagefind 语言标记 | `src/layouts/PostDetails.astro` + 各页面 | `data-pagefind-filter="lang:zh"` / `"lang:en"` |
| 8.2 | SearchPage 过滤 | `src/components/pages/SearchPage.astro` | PagefindUI 初始化时传入 `filters: { lang: [currentLang] }` |
| 8.3 | DEV 警告国际化 | `src/components/pages/SearchPage.astro` | 使用翻译后的提示文本 |

**验证**：build 后 `/search` 只搜到中文内容，`/en/search` 只搜到英文内容。

---

### Step 9: RSS 双语

**目标**：中英文各自独立的 RSS feed。

| # | 任务 | 文件 | 说明 |
|---|------|------|------|
| 9.1 | 提取 RSS 生成逻辑 | `src/pages/rss.xml.ts` | 提取为可接收 `lang` 参数的函数 |
| 9.2 | 中文 RSS | `src/pages/rss.xml.ts` | 过滤 `lang: "zh"` 的文章 |
| 9.3 | 英文 RSS | `src/pages/en/rss.xml.ts`（新建） | 过滤 `lang: "en"` 的文章 |

**验证**：`/rss.xml` 只含中文文章，`/en/rss.xml` 只含英文文章。

---

### Step 10: 内容创建与测试

**目标**：创建英文版博客内容，全面测试。

| # | 任务 | 说明 |
|---|------|------|
| 10.1 | 创建英文版博客文章 | 为现有文章创建 `.en.md` 版本，设置 `lang: en` 和 `translationKey` |
| 10.2 | 创建英文版项目内容 | 同上 |
| 10.3 | 全面功能测试 | 逐页检查中英文切换、链接跳转、面包屑、搜索、RSS |
| 10.4 | SEO 验证 | 检查所有页面的 `<html lang>`、hreflang 标签、OG 标签 |
| 10.5 | 构建测试 | `pnpm build` 确保无报错，输出目录结构正确 |

---

### 依赖关系

```
Step 1 (基础设施)
  |
  v
Step 2 (Layout)  +  Step 3 (内容集合)    -- 可并行
  |                    |
  v                    v
Step 4 (Header/语言切换)  +  Step 5 (公共组件)  +  Step 6 (PostDetails)  -- 可并行
  |                           |                       |
  +---------------------------+-----------------------+
  |
  v
Step 7 (页面路由拆分)
  |
  v
Step 8 (搜索)  +  Step 9 (RSS)  -- 可并行
  |                |
  +----------------+
  |
  v
Step 10 (内容创建与测试)
```

## 8. 影响范围

### 需要修改的文件
| 文件 | 变更内容 |
|------|----------|
| `astro.config.ts` | 添加 i18n 配置 |
| `src/config.ts` | 移除 `lang` 字段（改为动态）；`SITE.title`/`SITE.desc` 按语言提供 |
| `src/content.config.ts` | blog 和 projects 集合均添加 `lang`、`translationKey` 字段 |
| `src/layouts/Layout.astro` | 动态 `lang`、`hreflang` 标签、OG/Meta 信息按语言输出 |
| `src/layouts/PostDetails.astro` | 上一篇/下一篇、复制按钮、分享文本国际化；`data-pagefind-filter` 标记 |
| `src/components/Header.astro` | 添加语言切换按钮；导航文本、aria-label、Skip to content 国际化 |
| `src/components/Footer.astro` | `"Copyright"` / `"All rights reserved."` 国际化 |
| `src/components/Breadcrumb.astro` | `"Home"`、`"Posts (page X)"`、`"(page X)"` 国际化；路径需适配 `/en` 前缀 |
| `src/components/Pagination.astro` | `"Prev"` / `"Next"` 及 aria-label 国际化 |
| `src/components/EditPost.astro` | `"Edit page"` 国际化 |
| `src/components/ShareLinks.astro` | `"Share this post on:"` 国际化 |
| `src/components/BackButton.astro` | `"Go back"` 国际化 |
| `src/components/BackToTopButton.astro` | `"Back To Top"` 国际化 |
| `src/components/Datetime.astro` | `"Updated:"` 国际化；日期格式按语言切换（`"D MMM, YYYY"` vs `"YYYY年M月D日"`） |
| `src/components/Tag.astro` | Tag 链接路径需适配 `/en/tags/` 前缀 |
| `src/pages/index.astro` | 提取共享组件 |
| `src/pages/search.astro` | 提取共享组件；DEV 模式警告文本国际化；Pagefind 语言过滤 |
| `src/pages/404.astro` | `"Page Not Found"` / `"Go back home"` 国际化 |
| `src/pages/tags/index.astro` | `"Tags"` / `"All the tags used in posts."` 国际化 |
| `src/pages/archives/index.astro` | `"Archives"` / 描述文本 / 月份名称数组国际化 |
| `src/pages/projects/index.astro` | `"Projects"` / 描述文本国际化；按语言过滤项目 |
| `src/pages/projects/[slug].astro` | `"GitHub"` 链接文本国际化 |
| `src/pages/rss.xml.ts` | title/description 按语言输出；按语言过滤文章 |
| 所有 `src/pages/` 路由页面 | 提取共享逻辑，传递 `lang` 参数 |

### 新增文件
| 文件 | 用途 |
|------|------|
| `src/i18n/ui.ts` | 翻译字典（完整中英文键值对） |
| `src/i18n/utils.ts` | i18n 工具函数（`getLangFromUrl`、`useTranslations`、`getLocalizedPath`） |
| `src/scripts/lang.ts` | 语言偏好持久化 |
| `src/utils/getPostsByLang.ts` | 按语言过滤文章/项目 |
| `src/components/pages/*.astro` | 共享页面组件（Index、Search、Tags、Archives、Projects、404） |
| `src/pages/en/**/*.astro` | 英文路由页面（含 `rss.xml.ts`） |

## 9. 注意事项

- **Pagefind 搜索**：搜索只返回当前语言的内容，具体方案见第 4.3 节
- **OG Image 生成**：动态 OG 图需支持中文字体渲染，当前使用 satori，需确保加载中文字体
- **向后兼容**：中文作为默认语言不带前缀，现有中文内容 URL 保持不变，不影响已有的外链和 SEO 排名
- **日期格式**：中文使用 `"YYYY年M月D日"`，英文使用 `"D MMM, YYYY"`，通过翻译字典中的 `datetime.format` 控制
- **代码块按钮**：`PostDetails.astro` 中的 `"Copy"` / `"Copied"` 是 inline script 生成的，需通过 `data-*` 属性或全局变量将翻译传入客户端脚本
- **Tag 路径**：`Tag.astro` 中的链接 `/tags/${tag}/` 需根据当前语言加前缀，变为 `/en/tags/${tag}/`
- **面包屑路径解析**：`Breadcrumb.astro` 的 `pathname.split("/")` 逻辑需跳过 `/en` 前缀段，避免面包屑中出现 "en" 层级
- **projects 集合**：与 blog 集合同样需要 `lang` 字段和按语言过滤逻辑
