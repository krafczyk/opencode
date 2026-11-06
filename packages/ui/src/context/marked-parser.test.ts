import { expect, test } from "bun:test"
import { createMarkdownParser } from "./marked-parser"

const parser = createMarkdownParser((code, language) => `<pre data-language="${language}">${code}</pre>`)

test("renders links with application attributes", async () => {
  expect(await parser.parse("[OpenCode](https://opencode.ai)")).toBe(
    '<p><a href="https://opencode.ai" class="external-link" target="_blank" rel="noopener noreferrer">OpenCode</a></p>\n',
  )
})

test("renders inline and block math", async () => {
  expect(await parser.parse("\\(x^2\\)")).toContain('<span class="katex">')
  expect(await parser.parse("$$\nx^2\n$$\n")).toContain('<span class="katex-display">')
})

test.each(["Formula: \\(x_1^2\\).", "Formula: $x_1^2$.", "The $x$-axis and ($y$).", "因此$x^2$是正数"])(
  "renders common inline math: %s",
  async (text) => {
    const html = await parser.parse(text)
    expect(html).toContain('class="katex"')
    expect(html).not.toContain("katex-error")
    expect(html).not.toMatch(/<(?:em|strong)>/)
  },
)

test.each([
  "$$x^2 + y^2$$",
  "Before $$x^2$$ after.",
  "$$\nx^2\n+ y^2\n$$",
  "$$\nx^2\n\n+ y^2\n$$",
  "\\[x^2 + y^2\\]",
  "Before \\[x^2\\] after.",
  "\\[\nx^2\n+ y^2\n\\]",
  "\\[\nx^2\n\n+ y^2\n\\]",
  "Before\n\\[\nx^2\n+ y^2\n\\]\nAfter",
  "Before\n$$\nx^2\n+ y^2\n$$\nAfter",
  "  \\[\n\\begin{aligned}\nx &= 1 \\\\\ny &= 2\n\\end{aligned}\n  \\]  \n",
  "$$\r\nx^2\r\n+ y^2\r\n$$\r\n",
  "\\[\\begin{pmatrix}a & b \\\\ c & d\\end{pmatrix}\\]",
  "$$\n\\frac{1}{2} + \\sqrt{x} + \\sum_{i=1}^{n} i\n$$",
])("renders display math without Markdown interpreting its body: %s", async (text) => {
  const html = await parser.parse(text)
  expect(html).toContain('class="katex-display"')
  expect(html).not.toContain("katex-error")
  expect(html).not.toMatch(/<(?:ul|li|em|strong)>/)
})

test.each([
  "It costs $5 and $10.",
  "From $5-$10 a month",
  "It costs $5, originally $10, ranging from $1,000 to $2,000.",
  "Use $HOME and $PATH",
  "Escaped \\$x\\$ and \\\\(x\\\\).",
  "`$x$`, `\\(x\\)`, and `\\[x\\]`",
  "```latex\n$$x^2$$\n\\[x^2\\]\n```",
  "    $$x^2$$\n",
  "[ordinary brackets] and [a link](https://example.com)",
  "$not closed",
  "\\(not closed",
  "\\[not closed",
  "$$\nnot closed",
])("leaves non-math and unfinished delimiters as text or code: %s", async (text) => {
  expect(await parser.parse(text)).not.toContain('class="katex')
})

test("shows invalid TeX as a KaTeX error without losing surrounding prose", async () => {
  const html = await parser.parse("Before\n\n\\[\\frac{\\]\n\nAfter")
  expect(html).toContain("katex-error")
  expect(html).toContain("Before")
  expect(html).toContain("After")
  expect(html).toContain("\\frac{")
})

test("does not render formulas inside code even when the same formula is rendered nearby", async () => {
  const html = await parser.parse("\\(x_1\\) and `\\(x_1\\)`\n\n```latex\n\\[x_1\\]\n```\n\n\\[x_1\\]")
  expect(html.match(/class="katex"/g)).toHaveLength(2)
  expect(html).toContain("<code>\\(x_1\\)</code>")
  expect(html).toContain('<pre data-language="latex">\\[x_1\\]</pre>')
})

test.each(["$$x$$ inline prose\n\n$$y$$", "\\[x\\] inline prose\n\n\\[y\\]"])(
  "does not consume prose between separate display equations: %s",
  async (text) => {
    const html = await parser.parse(text)
    expect(html.match(/class="katex-display"/g)).toHaveLength(2)
    expect(html).toContain(" inline prose</p>")
    expect(html).not.toContain("katex-error")
  },
)

test("uses the configured code highlighter", async () => {
  expect(await parser.parse("```ts\nconst value = 1\n```\n")).toBe('<pre data-language="ts">const value = 1</pre>\n')
})
