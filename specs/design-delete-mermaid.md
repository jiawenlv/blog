# 移除 Mermaid 功能设计文档

> 目标：移除 rehype-mermaid 及其依赖链（Playwright Chromium），大幅简化构建流程和部署架构。

---

## 1. 为什么要移除

| 维度 | 当前（有 Mermaid） | 移除后 |
|------|-------------------|--------|
| 构建依赖 | 需要 Playwright + Chromium（~500MB） | 纯静态构建，无浏览器依赖 |
| CI 构建时间 | 需额外安装 Chromium + 系统库，约 2-3 分钟 | 省去该步骤 |
| Dockerfile | 需要多阶段构建，builder 阶段安装 Chromium | 可直接在 CI 构建，Dockerfile 只需 Nginx 复制静态文件 |
| ECS 部署 | ECS 上也要装 Bun + Playwright + Chromium | ECS 上只需 Docker + Nginx，无需 Bun |
| 代码复杂度 | 需要 `mermaidPassthrough` Shiki transformer hack | 移除该 transformer |
| 本地开发 | `bun install` 后还需 `bunx playwright install` | `bun install` 即可开发 |

**核心收益：构建链从"需要无头浏览器"降级为"纯 Node/Bun 静态构建"，可以直接在 GitHub Actions 中构建完成，只需把 `dist/` 产物传到 ECS。**

---

## 2. 需要变更的文件

### 2.1 移除文件

| 文件 | 说明 |
|------|------|
| `src/utils/transformers/mermaidPassthrough.js` | Shiki transformer，仅为 mermaid 存在 |

### 2.2 修改文件

#### `package.json`

- 移除依赖：`rehype-mermaid`
- 移除依赖：`playwright`（如果没有其他用途）

```diff
  "dependencies": {
-   "rehype-mermaid": "^3.0.0",
  },
  "devDependencies": {
-   "playwright": "^1.58.2",
  }
```

#### `astro.config.ts`

- 移除 `import rehypeMermaid from "rehype-mermaid"`
- 移除 `import { transformerMermaidPassthrough } from "./src/utils/transformers/mermaidPassthrough"`
- 移除 `rehypePlugins` 中的 `rehypeMermaid` 配置
- 移除 `shikiConfig.transformers` 中的 `transformerMermaidPassthrough()`

```diff
- import rehypeMermaid from "rehype-mermaid";
- import { transformerMermaidPassthrough } from "./src/utils/transformers/mermaidPassthrough";

  markdown: {
    remarkPlugins: [remarkToc, [remarkCollapse, { test: "Table of contents" }]],
-   rehypePlugins: [
-     [
-       rehypeMermaid,
-       {
-         strategy: "inline-svg",
-         mermaidConfig: {
-           theme: "neutral",
-           fontFamily: "inherit",
-         },
-       },
-     ],
-   ],
    shikiConfig: {
      themes: { light: "github-light", dark: "github-dark" },
      defaultColor: false,
      wrap: false,
      transformers: [
-       transformerMermaidPassthrough(),
        transformerFileName({ style: "v2", hideDot: false }),
        transformerNotationHighlight(),
        transformerNotationWordHighlight(),
        transformerNotationDiff({ matchAlgorithm: "v3" }),
      ],
    },
  },
```

#### `src/styles/global.css`

移除 Mermaid 相关的 CSS 规则：

```diff
- .prose svg[id^="mermaid"] {
-   max-width: 100%;
-   height: auto;
-   display: block;
-   margin: 1.5rem auto;
- }
-
- html[data-theme="dark"] .prose svg[id^="mermaid"] {
-   filter: invert(0.85) hue-rotate(180deg);
- }
```

#### `src/data/blog/low-code-platform.mdx`

移除所有 ` ```mermaid ` 代码块。有两种处理方式：

- **方案 A**：删除 mermaid 代码块，不替换（文章仍有文字描述）
- **方案 B**：将 mermaid 图表预渲染为 SVG/PNG 图片，以 `![](./images/xxx.svg)` 引用

建议采用**方案 A**，保持简洁。如果某些图表确实重要，后续可按需手动导出图片。

#### `Dockerfile`

移除 Playwright 安装步骤。由于移除 mermaid 后可以在 CI 中直接构建，Dockerfile 简化为只复制产物：

```dockerfile
FROM nginx:alpine
COPY dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
```

#### `.github/workflows/deploy.yml`

移除 Playwright 安装步骤，简化 ECS 部署（不再需要在 ECS 上构建）：

```yaml
name: Deploy to ECS

on:
  workflow_dispatch:

jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - name: Setup Bun
        uses: oven-sh/setup-bun@v2
        with:
          bun-version: latest

      - name: Install dependencies
        run: bun install

      # 不再需要 Playwright Chromium

      - name: Build
        run: bun run build

      # 构建 Docker 镜像（只含 Nginx + 静态文件）
      - name: Build Docker image
        run: docker build -t my-blog:latest .

      - name: Save Docker image
        run: docker save my-blog:latest | gzip > my-blog.tar.gz

      # 只传输镜像包（不再传整个源码）
      - name: Transfer image to ECS
        uses: appleboy/scp-action@v0.1.7
        with:
          host: ${{ secrets.ECS_HOST }}
          username: deploy
          port: 22852
          key: ${{ secrets.ECS_SSH_KEY }}
          source: "my-blog.tar.gz"
          target: "/opt/my-blog"

      # ECS 上只需 load 镜像并重启容器（不再需要 Bun/Playwright）
      - name: Deploy on ECS
        uses: appleboy/ssh-action@v1
        with:
          host: ${{ secrets.ECS_HOST }}
          username: deploy
          port: 22852
          key: ${{ secrets.ECS_SSH_KEY }}
          script: |
            cd /opt/my-blog

            # 加载镜像
            docker load < my-blog.tar.gz

            # 停止旧容器，启动新容器
            docker stop my-blog 2>/dev/null || true
            docker rm   my-blog 2>/dev/null || true
            docker run -d \
              --name my-blog \
              -p 127.0.0.1:8080:80 \
              --restart unless-stopped \
              my-blog:latest

            # 清理
            rm -f my-blog.tar.gz
            docker image prune -f
```

**关键变化：**

1. CI 中直接构建，不再安装 Playwright
2. 构建 Docker 镜像（仅 Nginx + 静态文件，极小）
3. 传输压缩镜像到 ECS（约 10-20MB，比之前传源码 + ECS 构建快得多）
4. ECS 上只需 `docker load` + 重启容器，**不再需要安装 Bun 和 Playwright**

---

## 3. 新旧部署架构对比

### 旧架构（有 Mermaid）

```
GitHub Actions:
  checkout → bun install → playwright install → build → pagefind
  → scp 源码到 ECS

ECS:
  bun install → playwright install → build → pagefind
  → docker build（含 Playwright） → docker run
```

问题：ECS 上重复了整个构建流程，需要 Bun + Playwright + Chromium。

### 新架构（无 Mermaid）

```
GitHub Actions:
  checkout → bun install → build（含 pagefind）
  → docker build（仅 Nginx + dist/）→ docker save → scp 镜像到 ECS

ECS:
  docker load → docker run
```

ECS 上零构建依赖，只需要 Docker。

---

## 4. 执行步骤

1. 移除 `src/utils/transformers/mermaidPassthrough.js`
2. 修改 `astro.config.ts`（移除 mermaid 相关 import 和配置）
3. 修改 `src/styles/global.css`（移除 mermaid CSS）
4. 修改 `src/data/blog/low-code-platform.mdx`（移除 mermaid 代码块）
5. 修改 `Dockerfile`（简化为只复制产物）
6. 修改 `.github/workflows/deploy.yml`（简化部署流程）
7. 卸载依赖：`bun remove rehype-mermaid playwright`
8. 本地验证：`bun run build && bun run preview`
9. 更新 `specs/design.md`（移除 Mermaid 相关章节，标记为已废弃或更新内容）

---

## 5. 风险与注意事项

| 风险 | 应对 |
|------|------|
| `low-code-platform.mdx` 中的 mermaid 代码块会变成普通代码块显示 | 必须删除或替换为图片 |
| `playwright` 可能被其他用途使用（如 e2e 测试） | 检查是否有其他引用；若无则安全移除 |
| Docker 镜像传输需要 ECS 有足够磁盘空间 | Nginx:alpine + 静态文件，镜像约 10-20MB，无问题 |
| `bun.lock` 会因移除依赖而变化 | 正常行为，提交即可 |
