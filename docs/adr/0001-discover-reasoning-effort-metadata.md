# Use only public catalog metadata for reasoning

## Decision

The authenticated public `/v1/models` response is the sole model and capability authority. The extension enables reasoning only from explicit `capabilities.reasoning`, `capabilities.thinking`, or recognized `capabilities.effort_tiers` values.

Recognized efforts are `none`, `minimal`, `low`, `medium`, `high`, `xhigh`, and `max`. A reported effort maps only to the corresponding Pi level; unsupported levels are `null`. Unknown values remain ignored. Model-name suffixes are not folded and no base model is synthesized.

## Rationale

Earlier implementations made an undocumented VS Code metadata route a mandatory atomic participant and folded suffix variants. That increased failure surface and could change the routing ID sent to OmniRoute. Current Pi can expose each exact catalog ID directly, while explicit primary metadata is sufficient for conservative controls.

## Consequences

Some models without explicit reasoning metadata appear as non-reasoning even if their names imply otherwise. This fails closed and keeps discovery independent from OpenCode/VS Code implementation details. Future enrichment must be optional, soft-failing, and must never create or rename models.

## Amendment (2026-11-03)

The extension now recognizes `ultra`. Pi's highest UI level is `max`, so it sends `ultra` when the gateway advertises that tier. A separate native `-max` route remains available when the base's max control selects ultra instead. The extension also retains `-none` routes because its off control deliberately omits explicit `none`.

Redundant suffix aliases may be hidden only when the base model can send that exact effort. Surviving IDs are unchanged; the extension never synthesizes a base model. This supersedes the earlier prohibition on hiding suffix variants.

Explicit empty or unrecognized tier arrays add no adjustable levels. Missing tier metadata retains the compatibility map established by live testing. An omitted list cannot reliably distinguish fixed reasoning from incomplete gateway metadata.

Retained aliases expose no adjustable effort levels. Generic gateway aliases inherit base capabilities, but explicit client effort takes precedence over the suffix. Both stream paths therefore suppress unsupported effort values. This preserves the chosen alias without guessing from orphan suffix names.
