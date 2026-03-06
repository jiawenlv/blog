# 实施计划

> 基于 `specs/design.md` v3 制定，指导逐步完成博客系统搭建
> 部署目标：阿里云 ECS + Docker + Nginx

---

## 已完成

### Phase 1：项目初始化 ✅

- [x] 克隆 AstroPaper v5 模板，Bun 安装依赖
- [x] 安装 rehype-mermaid、playwright、@astrojs/mdx、@tailwindcss/vite
- [x] 验证 `bun run dev` 正常运行

### Phase 2：配置文件修改 ✅

- [x] `astro.config.ts` — rehype-mermaid (inline-svg)、Shiki 双主题、mdx() + sitemap()
- [x] `src/content.config.ts` — Astro 5 Content Layer API (glob loader)，支持 .md/.mdx
- [x] `src/styles/global.css` — 追加移动端补丁（代码块/表格滚动、Mermaid 响应式、暗色反色）
- [x] `package.json` — build script 包含 pagefind

### Phase 3：组件和示例内容 ✅

- [x] `src/components/Callout.astro` — 提示框组件 (tip/warning/danger/info)
- [x] `src/data/blog/hello-world.md` — 示例 Markdown 文章
- [x] `src/data/blog/low-code-platform.mdx` — 示例 MDX 文章（含 Mermaid + Callout）

### Phase 4（旧）：GitHub Pages CI/CD ✅ → 待替换

- [x] `.github/workflows/deploy.yml` — 当前为 GitHub Pages 部署，需替换为 ECS 部署

### Mermaid 修复 ✅

- [x] `src/utils/transformers/mermaidPassthrough.js` — Shiki transformer 绕过 mermaid 代码块
- [x] Mermaid 中文标签使用双引号包裹

---

## 待完成

### Phase 5：ECS 部署文件

- [ ] 创建 `Dockerfile` — 多阶段构建（Bun 构建 + Nginx:alpine 托管静态文件）
- [ ] 创建 `nginx.conf` — 容器内 Nginx 配置（SPA 路由、`/_astro/` 永久缓存、gzip）
- [ ] 替换 `.github/workflows/deploy.yml` — 改为 ECS 部署流程：
  - Bun + Playwright 构建
  - SCP 源码到 ECS
  - SSH 在 ECS 上构建 Docker 镜像并启动容器

### Phase 6：ECS 初始化（人工操作，一次性）

- [ ] ECS 安装 Docker + Nginx + certbot
- [ ] 创建项目目录 `/opt/my-blog`
- [ ] 生成 SSH 部署密钥，公钥加入 authorized_keys
- [ ] 配置宿主机 Nginx 反向代理（127.0.0.1:8080 → 博客容器）
- [ ] 申请 HTTPS 证书（域名 DNS 解析到 ECS 后）

### Phase 7：GitHub Secrets（人工操作）

- [ ] 添加 `ECS_HOST` — ECS 公网 IP
- [ ] 添加 `ECS_USER` — SSH 登录用户名
- [ ] 添加 `ECS_SSH_KEY` — SSH 私钥

### Phase 8：验证部署

- [ ] 本地 `bun run build` + `bun run preview` 验证
- [ ] `git push` 触发 GitHub Actions
- [ ] 确认 ECS 上容器运行正常
- [ ] 确认 HTTPS 访问正常

---

## 依赖关系

```
Phase 1~4 (已完成)
       ↓
Phase 5 (部署文件) → Phase 8 (验证)
       ↓
Phase 6 (ECS 初始化，人工) → Phase 7 (GitHub Secrets，人工) → Phase 8
```

Phase 5 可立即执行；Phase 6、7 为人工操作，与 Phase 5 可并行。

---

## 风险点

| 风险 | 应对 |
|------|------|
| ECS 上 Playwright Chromium 安装耗时且占磁盘 | 正常现象，首次构建较慢，后续有缓存 |
| Docker 构建产物较大（~500MB，含 Playwright） | 在 ECS 本地构建而非传镜像，利用 Docker 层缓存 |
| 域名备案未完成无法申请 HTTPS | 先用 HTTP 验证，备案完成后再跑 certbot |
