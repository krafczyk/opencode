# Web UI mathematics

The MkChad V1 web UI renders KaTeX mathematics using these common delimiters:

| Style   | Delimiters                                 |
| ------- | ------------------------------------------ |
| Inline  | `\(x_1^2\)` or `$x_1^2$`                   |
| Display | `\[x_1^2 + x_2^2\]` or `$$x_1^2 + x_2^2$$` |

Display equations can span multiple lines, including blank lines and lines
beginning with `+`. They stay together during streaming, after the response
finishes, and when reopening a conversation. For example, both `\[`/`\]` and
`$$` can enclose this equation:

```latex
\[
T_{\mathrm{transfer}} =
N_{\mathrm{commands}}\,d_{\mathrm{command}}
+ B_{\mathrm{transferred}}\,d_{\mathrm{byte}}.
\]
```

KaTeX supports fractions, matrices, aligned equations, and its other
[supported TeX commands](https://katex.org/docs/supported.html); it does not
execute full LaTeX documents or load arbitrary packages. Invalid TeX stays
visible as an error instead of preventing the rest of the response from rendering.

Code spans and code fences remain literal. Ordinary prices such as `$5 and $10`
and shell variables such as `$HOME` stay text; escape a literal dollar sign as
`\$`. Single-dollar inline math must not start or end with whitespace, and its
closing dollar must not be immediately followed by an ASCII letter, digit, or
underscore. Plain square brackets alone are ordinary Markdown.

## Backport

This is a semantic backport of the shared math-aware streaming lexer from
upstream [#53513](https://github.com/anomalyco/opencode/pull/53513), using the
dependency-free dollar-math parsing approach from its follow-up
[#53860](https://github.com/anomalyco/opencode/pull/53860). It also adds
`\[...\]` display delimiters and protects complete equations from streaming
Markdown repair. Rendering and streaming projection share one syntax definition.

The change is in the web client. An installation serving an embedded web client
needs a rebuilt OpenCode package containing the updated web assets; rebuilding
only the server without those assets will not change rendering. Reload the web
page after deploying the updated client. It does not require session-data changes.
