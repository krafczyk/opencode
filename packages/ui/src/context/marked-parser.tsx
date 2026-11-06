import { Marked } from "marked"
import markedShiki from "marked-shiki"
import { markdownMath } from "./marked-math"

/**
 * Creates an independent HTML Markdown parser with shared inline/display math.
 * The supplied highlighter receives code and its language and returns HTML,
 * synchronously or asynchronously. Highlighting failures propagate to callers;
 * malformed TeX is displayed rather than thrown. No global parser is modified.
 */
export function createMarkdownParser(highlight: (code: string, language: string) => string | Promise<string>) {
  return new Marked(
    {
      renderer: {
        link({ href, title, text }) {
          const titleAttr = title ? ` title="${title}"` : ""
          return `<a href="${href}"${titleAttr} class="external-link" target="_blank" rel="noopener noreferrer">${text}</a>`
        },
      },
    },
    markdownMath,
    markedShiki({ highlight }),
  )
}
