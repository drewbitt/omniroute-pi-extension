# Use public catalog metadata for reasoning

The authenticated `/v1/models` response supplies model capabilities. Reasoning requires an explicit capability or a recognized effort tier; model names alone do not enable it.

Translate advertised tiers into Pi's thinking levels. Pi max selects ultra when available; off sends none only when advertised. Unsupported levels map to null, and both stream paths respect that mapping. Missing tiers leave effort to the gateway.

Preserve every distinct chat-model ID. Do not infer aliases or combo membership from names, suffixes, or parent fields.

Management, OpenCode, and VS Code metadata endpoints are not required for reasoning discovery.
