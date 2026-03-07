# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

Package manager is **bun** (lock file: `bun.lock`).

- `bun run dev` — Start dev server
- `bun run build` — Type-check (`astro check`), build, generate Pagefind index, copy to public
- `bun run preview` — Preview built site
- `bun run format` — Format with Prettier
- `bun run format:check` — Check formatting
- `bun run lint` — ESLint
- `bun run sync` — Regenerate Astro types (run after changing content schemas)

Deployment: Static build (`dist/`) served via Docker + Nginx.

## Architecture

Astro 5 blog based on the AstroPaper theme. Static site generation (SSG) with Tailwind CSS v4 and MDX support.

### i18n (Internationalization)

Dual-language (zh/en) with URL prefix strategy:
- **Chinese (default)**: `/posts`, `/tags`, `/search` — no prefix
- **English**: `/en/posts`, `/en/tags`, `/en/search`

Key files:
- `src/i18n/ui.ts` — Translation dictionary with all UI strings
- `src/i18n/utils.ts` — `getLangFromUrl()`, `useTranslations()`, `getLocalizedPath()`

**Pattern**: Pages under `src/pages/` are thin wrappers passing `lang="zh"`. Pages under `src/pages/en/` pass `lang="en"`. Shared logic lives in `src/components/pages/` (e.g., `IndexPage.astro`, `PostsPage.astro`).

All components accept an optional `lang` prop (defaults to `"zh"`). Use `useTranslations(lang)` to get the `t()` function for UI text.

### Content Collections

Defined in `src/content.config.ts`. Two collections:
- **blog** (`src/data/blog/`) — Posts with `lang`, `translationKey`, `tags`, `featured`, `draft` fields
- **projects** (`src/data/projects/`) — Project showcases with `lang`, `translationKey`

Files prefixed with `_` are excluded by the glob loader. Blog posts require frontmatter with at minimum: `title`, `pubDatetime`, `description`.

Content filtering pipeline: `getCollection("blog")` → `getPostsByLang(posts, lang)` → `getSortedPosts()` (filters drafts/scheduled + sorts by date).

### Search

Pagefind with language isolation via `data-pagefind-filter="lang:{lang}"` on `<main>` elements. PagefindUI initialized with `filters: { lang: [currentLang] }`.

### Key Utilities

- `src/utils/getPath.ts` — Resolves blog post URL paths from collection id/filePath
- `src/utils/getPostsByLang.ts` — Filters posts/projects by language
- `src/utils/getSortedPosts.ts` — Filters drafts + sorts by date
- `src/utils/slugify.ts` — URL slugification

### Layout Hierarchy

`Layout.astro` (html/head/body, SEO, theme) → `Main.astro` (breadcrumb + page title wrapper) or `PostDetails.astro` (full article layout with prev/next, copy buttons, share links).

### Path Alias

`@/*` maps to `./src/*` (configured in tsconfig.json).
