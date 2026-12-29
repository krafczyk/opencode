# Web mathematics

The web conversation renderer supports:

- Inline mathematics with `$...$` or `\(...\)`.
- Display mathematics with `$$...$$` or `\[...\]`.
- Complete `latex` and `math` code fences as display mathematics.

For multiline bracket equations, put the opening and closing delimiters on
their own lines. Blank lines and Markdown-looking operators inside the equation
remain mathematics, including an equals sign on its own line:

```text
At the next knot:
\[
T_{k+1}
=
T_k+b_k\frac{m_{k+1}-m_k}{1000}
\]
```

Single-line bracket equations also work, including within a paragraph:
`\[T(m)=a+b\frac{m}{1000}\]`.

Code spans, ordinary code fences, escaped delimiters, prices and shell variables
stay literal. Brackets without backslashes (`[ ... ]`) are not math delimiters.
Invalid TeX remains visible as an error rather than disappearing; invalid math
code fences remain code.

The bracket-delimiter correction is a source change after `2.5.1-mkchad.2`;
that published executable does not include it. Regression coverage exercises
streaming, completion and fresh component mounts. No installed version or live
service is changed by source verification.

## Verification notes

Checks use the pinned Bun 1.4.4 toolchain and isolated HOME, XDG, service and
database roots. Parser, streaming and browser regressions cover the reported
equations, Markdown-looking equation bodies, code/currency literals and
completion without a closing delimiter.

Final unit checks pass: 711 UI tests, 33 Patchmark tests and 241 Session UI
Markdown tests. Canonical `bun run check` passes lint and all 40 workspace
typecheck tasks; existing repository lint warnings remain. GUI
`bun run lint:changed 52b6903f6f` reports zero problems.
The real-component Chromium regression passes ten repetitions with two workers,
checking complete TeX payloads through streaming, completion and fresh mounts.

The broader Session UI unit run also exposes an unrelated existing snapshot
mismatch in `src/timeline/group-labels.test.ts`: legacy `task` is displayed as
`Agent`, while the snapshot expects `task`. The same mismatch reproduces from
unchanged `52b6903f6f` UI/Session UI sources with the existing dependencies.
That snapshot is not updated by this correction, and the full Session UI suite
is not claimed green.
