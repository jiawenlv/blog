/**
 * Shiki transformer that bypasses syntax highlighting for mermaid code blocks,
 * replacing the HAST with a simple <pre><code class="language-mermaid">
 * structure that rehype-mermaid expects.
 */
export function transformerMermaidPassthrough() {
  let mermaidCode = "";
  return {
    name: "mermaid-passthrough",
    preprocess(code, options) {
      if (options.lang === "mermaid") {
        mermaidCode = code;
      } else {
        mermaidCode = "";
      }
      return code;
    },
    root(root) {
      if (!mermaidCode) return;
      // Replace the entire HAST tree with a clean pre>code structure
      root.children = [
        {
          type: "element",
          tagName: "pre",
          properties: {},
          children: [
            {
              type: "element",
              tagName: "code",
              properties: { className: ["language-mermaid"] },
              children: [{ type: "text", value: mermaidCode }],
            },
          ],
        },
      ];
    },
  };
}
