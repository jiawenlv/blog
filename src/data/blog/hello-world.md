---
author: lvjiawen
pubDatetime: 2025-03-01T09:00:00Z
title: "Hello World: 我的技术博客正式上线"
featured: true
draft: false
tags:
  - "博客"
  - "元"
description: "这是博客的第一篇文章，介绍搭建技术博客的初衷和计划。"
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
