# Automatic compaction ceiling

MkChad retains the `compaction.max_tokens` setting from the released fork. It
defaults to **180000** tokens. For example, to use a 500000-token ceiling:

```json
{
  "compaction": {
    "max_tokens": 500000
  }
}
```

The value must be a positive integer. Invalid values produce a configuration
diagnostic without discarding valid sibling settings.

Automatic compaction uses the lower of this ceiling and the model's native
threshold after `compaction.buffer`. The setting never expands a model's capacity
and does not invent a context window for a model with unknown limits. It does
not change summary request sizing, recent-history retention (`keep.tokens`),
manual compaction or provider-overflow recovery. `auto: false` still disables
automatic compaction, including overflow recovery.

On upstream 2.4.5, background summaries prepare near the same capped threshold
and can be reused when compaction becomes due. `background: false` still turns
that precomputation off. Removing `max_tokens` during configuration reload restores
the 180000-token default; it does not change stored history by itself.
