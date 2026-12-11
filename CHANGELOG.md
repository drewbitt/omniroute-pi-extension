# Changelog

## [0.7.0] - 2026-12-10

- Show the actual served model/provider in the OmniRoute footer after combo routing or failover, using OmniRoute response headers and Pi's `after_provider_response` event. This avoids log polling, admin APIs, direct database access, and extra local state.

## [0.6.0] - 2026-12-10

Tested with Pi 1.9.1 and OmniRoute 3.8.56. Run `/omni sync` after upgrading.

- Add optional `OMNIROUTE_NO_LOG` gateway control for OmniRoute 3.8.55+. It sends `x-omniroute-no-log: true` for opted-in requests; call-log bodies and summaries are withheld, while metadata remains recorded and memory/cache controls stay independent.
- Verify Pi 1.9.1 compatibility and update development pins; no runtime behavior change for existing gateway controls.

## [0.5.0] - 2026-11-03

Tested with Pi 1.5. Run `/omni sync` after upgrading.

- Keep every distinct chat-model ID, including aliases and combos.
- Use advertised reasoning tiers, including ultra through Pi's max setting. Leave unknown tiers to the gateway.
- Preserve gateway prices and long-context rates. Remove local subscription rules and cross-provider pricing guesses.
- Keep model discovery working when optional pricing fails; skip enrichment when catalog prices are present.
- Expand streaming and tool-call regression coverage.

Costs are estimates. The tested gateway omitted its session-id response header, and cache-write accounting still needs an upstream fix.
