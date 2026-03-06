# ---- 构建阶段 ----
FROM oven/bun:1.3 AS builder

WORKDIR /app

# 先复制依赖文件，利用 Docker 层缓存
COPY package.json bun.lock* ./
RUN bun install

# 安装 Playwright Chromium（rehype-mermaid 依赖）
RUN bunx playwright install --with-deps chromium

# 复制源码并构建
COPY . .
RUN bun run build

# ---- 运行阶段：只保留静态文件 ----
FROM nginx:alpine
COPY --from=builder /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
