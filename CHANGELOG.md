# Changelog

## [0.5.0] - 2026-11-03

Requires Pi 1.5.x. Run `/omni sync` after upgrading to refresh saved capabilities and prices.

- Target matching Pi 1.5.0 development packages and test supported Node releases in CI.
- Map Pi's `max` thinking level to gateway `ultra` when advertised. Preserve separate native `-max` and `-none` routes that the base model cannot select through Pi's thinking controls. Retained aliases keep their fixed effort even when the gateway copies the base capabilities onto them.
- Respect explicit empty or unrecognized effort-tier lists without inventing adjustable levels. Catalogs that omit tier metadata retain the previous compatibility defaults.
- Apply advertised long-context pricing tiers, including inclusive thresholds and inherited base rates. Invalid tiers leave flat pricing intact.
- Classify OpenCode Go and Muse Code as subscriptions. Stop borrowing Go rates for OpenCode Zen and legacy OpenCode routes, including when the management table is unavailable.
- Skip management pricing requests for catalogs already carrying usable prices or consisting entirely of subscription routes. Pricing request timeouts now soft-fail; caller cancellation still propagates.
- Add transport regression coverage for mixed thinking/text chunks, malformed final tool JSON, large interleaved tool calls, plain JSON Schema coercion, strict sampling, mapped effort and session affinity.

The endpoint remains configured through `/login omniroute` or `OMNIROUTE_BASE_URL`. Pi's generic `models.json` URL override does not replace native auth configuration. Costs remain catalog estimates; the gateway/Pi cache-write usage-field mismatch still requires an upstream fix.
