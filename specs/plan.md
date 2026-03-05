# 实施计划

> 基于 `specs/design.md` 制定，指导逐步完成博客系统搭建

---

## Phase 1：项目初始化

1. **克隆 AstroPaper v5 模板**
   - `bun create astro@latest` 使用 `satnaing/astro-paper` 模板
   - 删除 `pnpm-lock.yaml`，用 `bun install` 安装依赖

2. **安装额外依赖**
   - `rehype-mermaid@^3.0.0` — Mermaid 构建时渲染
   - `playwright` (devDep) + 安装 Chromium — rehype-mermaid 依赖
   - `@astrojs/mdx@^4.3.13` — MDX 支持
   - `@tailwindcss/vite` (devDep，如模板未包含)

3. **验证模板能正常 `bun run dev`**

---

## Phase 2：配置文件修改

4. **修改 `astro.config.mjs`**
   - 添加 `rehype-mermaid` (inline-svg 策略)
   - 确认 Tailwind v4 Vite 插件配置
   - 确认 `mdx()` + `sitemap()` 集成
   - 配置 Shiki 双主题 (github-light / github-dark)

5. **确认 `src/content/config.ts`**
   - 确认使用 Astro 5 Content Layer API (`glob` loader)
   - 确认 schema 字段完整

6. **追加 `src/styles/global.css` 移动端补丁**
   - 代码块横向滚动
   - 表格横向滚动
   - Mermaid SVG 响应式
   - 暗色模式 Mermaid 反色
   - 行内代码 word-break

7. **确认 `package.json` scripts**
   - 确保有 `postbuild: pagefind --site dist`

---

## Phase 3：组件和示例内容

8. **创建 `src/components/Callout.astro`** — 提示框组件
9. **创建 `src/content/blog/hello-world.md`** — 示例 Markdown 文章
10. **创建 `src/content/blog/low-code-platform.mdx`** — 示例 MDX 文章（含 Mermaid 图表 + Callout 组件）
11. **删除模板自带的示例文章**（避免干扰）

---

## Phase 4：CI/CD

12. **创建 `.github/workflows/deploy.yml`**
    - Bun 环境 + Playwright Chromium 安装
    - 构建 + Pagefind 索引 + 部署 GitHub Pages

> Phase 4 与 Phase 3 可并行执行

---

## Phase 5：本地验证

13. **`bun run build`** — 验证构建通过（Mermaid SVG 渲染、Pagefind 索引）
14. **`bun run preview`** — 检查页面正常显示

---

## 依赖关系

```
Phase 1 → Phase 2 → Phase 3 → Phase 5
                  ↘ Phase 4 (与 Phase 3 可并行)
```

---

## 风险点

| 风险 | 应对 |
|------|------|
| AstroPaper 模板已自带部分配置，直接覆盖可能破坏 | 先读取模板原有文件，增量修改而非全量覆盖 |
| Playwright Chromium 安装耗时较长 | 正常现象，耐心等待 |
| 模板版本可能已更新，与文档描述有差异 | 安装后先检查实际文件结构再调整 |
