/** Shared KaTeX syntax for Markdown rendering and streaming block projection. */
import katex from "katex"
import type { MarkedExtension, Tokens } from "marked"

// Dollar inline math follows Pandoc-style boundaries so prices and shell variables remain text.
const inlineDollarMathRegex =
  /^\$\$(?!\$)((?:\\.|[^\\\n])*?(?:\\.|[^\\\n$]))\$\$|^\$(?=[^\s$])((?:\\.|[^\\\n$])*?(?:\\\S|[^\s\\$]))\$(?!\w)/
const inlineParenMathRegex = /^\\\(((?:\\.|[^\\\n])*?)\\\)/
const inlineBracketMathRegex = /^\\\[((?:\\.|[^\\\n])*?)\\\]/
const blockMathRegex =
  /^[ \t]{0,3}(?:\$\$(?!\$)((?:\\[^]|(?!\$\$)[^\\])+?)\$\$(?!\$)|\\\[((?:\\(?!\])[^]|[^\\])+?)\\\])[ \t]*(?:\n|$)/

/**
 * Recognizes `$...$`/`\(...\)` inline math and `$$...$$`/`\[...\]` display math.
 * Use the same extension for block splitting and HTML rendering; display bodies
 * can contain newlines and blank lines. Invalid TeX remains visible via KaTeX's
 * non-throwing error output; ordinary Markdown code and escapes stay literal.
 */
export const markdownMath: MarkedExtension = {
  extensions: [
    {
      name: "inlineKatex",
      level: "inline",
      start(src) {
        const index = src.search(/\$|\\[([]/)
        return index === -1 ? undefined : index
      },
      tokenizer(src) {
        const dollar = src.match(inlineDollarMathRegex)
        const paren = src.match(inlineParenMathRegex)
        const bracket = src.match(inlineBracketMathRegex)
        const match = dollar ?? paren ?? bracket
        if (!match) return undefined
        return {
          type: "inlineKatex",
          raw: match[0],
          text: (match[1] ?? match[2]).trim(),
          displayMode: !!bracket || (dollar !== null && dollar[1] !== undefined),
        }
      },
      renderer: renderMath,
    },
    {
      name: "blockKatex",
      level: "block",
      start(src) {
        const match = /(?:^|\n)[ \t]{0,3}(?:\$\$(?!\$)|\\\[)/.exec(src)
        return match ? match.index + (match[0].startsWith("\n") ? 1 : 0) : undefined
      },
      tokenizer(src) {
        const match = src.match(blockMathRegex)
        if (!match) return undefined
        return {
          type: "blockKatex",
          raw: match[0],
          text: (match[1] ?? match[2]).trim(),
          displayMode: true,
        }
      },
      renderer: (token) => renderMath(token) + "\n",
    },
  ],
}

function renderMath(token: Tokens.Generic) {
  return katex.renderToString(typeof token.text === "string" ? token.text : "", {
    displayMode: token.displayMode === true,
    throwOnError: false,
  })
}
