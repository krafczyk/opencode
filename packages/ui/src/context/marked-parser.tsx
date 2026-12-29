import { codeToHtml, isSupportedLanguage } from "@pierre/highlights"
import katex from "katex"
import { Renderer, type MarkedExtension, type Tokens } from "marked"
import { createMarkdownBase } from "./marked-base"
import { OpenCodeTheme } from "./highlight-theme"

/**
 * Creates the HTML parser for Markdown, including dollar and TeX parenthesis/bracket math.
 * `render` wraps generated HTML: `block` marks code blocks, `display` marks display math.
 * Invalid math stays visible as KaTeX error output; unsupported math fences remain code.
 */
export function createMarkdownParser(
  render: (html: string, block: boolean, display?: boolean) => string = (html) => html,
) {
  return createMarkdownBase().use(
    mathExtension((token) => render(renderMath(token), false, token.displayMode === true)),
    codeExtension(render),
  )
}

const decoder = new TextDecoder()

// The class keeps the fence's own language, even one without a lexer, so the viewer can label it and render Mermaid.
function codeExtension(render: (html: string, block: boolean, display?: boolean) => string): MarkedExtension {
  const base = new Renderer()

  return {
    renderer: {
      checkbox(token) {
        return render(base.checkbox(token), false)
      },
      code(token) {
        // A math fence is a display formula, placed like one; a fence KaTeX cannot parse, such as one cut off
        // mid-formula, stays highlighted code.
        const formula = isMathFence(token.lang) && token.text.trim() ? renderFenceMath(token.text) : undefined

        if (formula !== undefined) return render(formula, false, true) + "\n"
        const language = (token.lang?.match(/^\S*/)?.[0] ?? "").toLowerCase().replace(/[^\w#+.-]/g, "") || "text"

        const html = decoder.decode(
          codeToHtml(token.text, { lang: isSupportedLanguage(language) ? language : "text", theme: OpenCodeTheme }),
        )

        return render(html.replace("<code>", `<code class="language-${language}">`), true) + "\n"
      },
    },
  }
}

// `$$...$$` renders as display math anywhere in a line.
// `$...$` follows Pandoc's boundaries so prices and shell variables stay text: the opening `$` needs a non-space
// after it, the closing `$` needs a non-space before it and no letter, digit, or underscore after it.
// Neither form spans a newline, and `$...$` cannot contain an unescaped `$`, so a failed `$...$` attempt stops at
// the next `$` and a failed `$$...$$` attempt stops at the end of the line.
const inlineDollarMathRegex =
  /\$\$(?!\$)((?:\\.|[^\\\n])*?(?:\\.|[^\\\n$]))\$\$|\$(?=[^\s$])((?:\\.|[^\\\n$])*?(?:\\\S|[^\s\\$]))\$(?!\w)/y

const inlineTexMathRegex = /^\\(?:\(((?:\\.|[^\\\n])*?)\\\)|\[((?:\\.|[^\\\n])*?)\\\])/

const blockMathRegex =
  /^(?:(\${1,2})\n((?:\\[^]|[^\\])+?)\n\1| {0,3}\\\[((?:\\(?!\])[^]|[^\\])+?)\\\][ \t]*)(?:\n|$)/

function bracketMathStart(src: string) {
  // Marked retries start hints per paragraph; stop at its blank line rather than scanning every remaining paragraph.
  const match = /(?:^|\n)(?:[ \t]*\n| {0,3}(\\\[))/.exec(src)

  return match?.[1] ? match.index + (match[0].startsWith("\n") ? 1 : 0) : undefined
}

const mathFenceLanguages = new Set(["latex", "math"])

/** Whether a fence's info string names display math, as ```` ```latex ```` and ```` ```math ```` do in the TUI. */
export function isMathFence(lang: string | undefined) {
  return mathFenceLanguages.has(lang?.match(/^\S*/)?.[0].toLowerCase() ?? "")
}

const katexLimits = { trust: false, maxSize: 10, maxExpand: 1000 }

function renderFenceMath(source: string) {
  try {
    return katex.renderToString(source, { ...katexLimits, throwOnError: true, displayMode: true })
  } catch {
    return undefined
  }
}

function renderMath(token: Tokens.Generic) {
  return katex.renderToString(token.text, { ...katexLimits, throwOnError: false, displayMode: token.displayMode })
}

function mathExtension(render: (token: Tokens.Generic) => string): MarkedExtension {
  return {
    tokenizer: {
      lheading(src) {
        // Marked tries setext headings before extension start hints; do not let an equation's `=` consume its opener.
        const heading = this.rules.block.lheading.exec(src)

        if (!heading) return
        const start = bracketMathStart(heading[1])

        if (start !== undefined && blockMathRegex.test(src.slice(start))) return

        return false
      },
    },
    extensions: [
      {
        name: "inlineDollarKatex",
        level: "inline",
        // marked calls `start` again for every text token with the rest of the paragraph, so it must not try the
        // regex at each `$`; a `$` that fails the tokenizer just stays in the merged text.
        start(src) {
          const index = src.indexOf("$")

          if (index === -1) return

          return index
        },
        tokenizer(src) {
          inlineDollarMathRegex.lastIndex = 0
          const match = inlineDollarMathRegex.exec(src)

          if (!match) return

          return {
            type: "inlineDollarKatex",
            raw: match[0],
            text: (match[1] ?? match[2]).trim(),
            displayMode: match[1] !== undefined,
          }
        },
        renderer: render,
      },
      {
        name: "inlineTexKatex",
        level: "inline",
        start(src) {
          const index = src.search(/\\[([]/)

          if (index === -1) return

          return index
        },
        tokenizer(src) {
          const match = src.match(inlineTexMathRegex)

          if (!match) return

          return {
            type: "inlineTexKatex",
            raw: match[0],
            text: (match[1] ?? match[2]).trim(),
            displayMode: match[2] !== undefined,
          }
        },
        renderer: render,
      },
      {
        name: "blockKatex",
        level: "block",
        start: bracketMathStart,
        tokenizer(src) {
          const match = src.match(blockMathRegex)

          if (!match) return

          return {
            type: "blockKatex",
            raw: match[0],
            text: (match[2] ?? match[3]).trim(),
            displayMode: match[1] !== "$",
          }
        },
        renderer: (token) => render(token) + "\n",
      },
    ],
  }
}

/** Markdown math tokenization and KaTeX HTML rendering, shared with consumers that extend the base parser. */
export const markdownMath = mathExtension(renderMath)
