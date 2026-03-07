export const languages = {
  zh: "中文",
  en: "EN",
} as const;

export type Lang = keyof typeof languages;
export const defaultLang: Lang = "zh";

export const ui = {
  en: {
    // Site meta
    "site.title": "Jiawen's Page",
    "site.desc": "A programmer who wants to learn everything.",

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
    "hero.title": "Hi there",
    "hero.description":
      "A curious programmer who wants to learn everything. Striving to grow a little every day — reading books, embracing life, and exploring the endless possibilities of technology.",
    "section.featured": "Featured",
    "section.recentPosts": "Recent Posts",
    "link.allPosts": "All Posts",
    "link.socialLinks": "Social Links:",

    // Search
    "search.title": "Search",
    "search.placeholder": "Search any article ...",
    "search.devWarning":
      "DEV mode Warning! You need to build the project at least once to see the search results during development.",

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
    "post.toc": "Table of Contents",

    // Back buttons
    "back.goBack": "Go back",
    "back.toTop": "Back To Top",

    // Datetime
    "datetime.updated": "Updated:",
    "datetime.format": "D MMM, YYYY",

    // Archives
    "archives.title": "Archives",
    "archives.desc": "All the articles I've archived.",
    "archives.months":
      "January,February,March,April,May,June,July,August,September,October,November,December",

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

    // Posts page
    "posts.title": "Posts",
    "posts.desc": "All the articles I've posted.",
  },
  zh: {
    // Site meta
    "site.title": "嘉文的博客",
    "site.desc": "我是一个什么都想学的程序员。",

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
    "hero.description":
      "一个什么都想学的程序员。希望每天进步一点点，爱读书，爱生活，爱折腾技术，在代码与文字之间探索无限可能。",
    "section.featured": "精选文章",
    "section.recentPosts": "最新文章",
    "link.allPosts": "所有文章",
    "link.socialLinks": "社交链接：",

    // Search
    "search.title": "搜索",
    "search.placeholder": "搜索文章...",
    "search.devWarning":
      "开发模式提示！需要至少构建一次项目才能在开发环境中看到搜索结果。",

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
    "post.toc": "目录",

    // Back buttons
    "back.goBack": "返回",
    "back.toTop": "回到顶部",

    // Datetime
    "datetime.updated": "更新于：",
    "datetime.format": "YYYY年M月D日",

    // Archives
    "archives.title": "归档",
    "archives.desc": "所有已归档的文章。",
    "archives.months":
      "一月,二月,三月,四月,五月,六月,七月,八月,九月,十月,十一月,十二月",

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

    // Posts page
    "posts.title": "文章",
    "posts.desc": "我发布的所有文章。",
  },
} as const;
