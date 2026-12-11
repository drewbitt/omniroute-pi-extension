# Changelog

## [0.5.0] - 2026-11-03

Tested with Pi 1.5, re-verified against Pi 1.9.1 (dev pins bumped; no behavior change). Run `/omni sync` after upgrading.

- Keep every distinct chat-model ID, including aliases and combos.
- Use advertised reasoning tiers, including ultra through Pi's max setting. Leave unknown tiers to the gateway.
- Preserve gateway prices and long-context rates. Remove local subscription rules and cross-provider pricing guesses.
- Keep model discovery working when optional pricing fails; skip enrichment when catalog prices are present.
- Expand streaming and tool-call regression coverage.

Costs are estimates. The tested gateway omitted its session-id response header, and cache-write accounting still needs an upstream fix.
