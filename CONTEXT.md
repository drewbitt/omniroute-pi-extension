# OmniRoute Pi extension

This is a native Pi provider using the built-in OpenAI Chat Completions transport.

- `index.ts` registers the provider, publishes catalogs through Pi, and implements `/omni`.
- `src/gateway-catalog.ts` resolves endpoint/auth configuration and fetches gateway metadata.
- `src/model-normalizer.ts` converts catalog rows into Pi models.
- `src/pricing-merge.ts` enriches missing prices from the optional management table.

Pi owns credentials, streaming, catalog persistence, and refresh generations. The extension validates snapshot endpoints and never writes `models.json` or a separate cache.

Every published model keeps its gateway routing ID. The catalog is the source of model capabilities; listing a route does not prove that its upstream is available.

Pi supplies its runtime packages. Declare them as wildcard peers and pin development versions for testing.

See [the feature contract](docs/features.md) and `tests/` for supported behavior. Run `npm run check`; live checks require the variables documented in README.
