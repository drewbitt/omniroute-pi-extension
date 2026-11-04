# Delegate catalog persistence to Pi

Use `RefreshModelsContext.publish()` for memory and snapshot updates. Pi owns persistence, cancellation, and refresh generations.

Persist model metadata for every successful catalog, including catalogs fetched with a key. Credentials remain in Pi's credential store. Restore a snapshot only when every row matches the provider, API, and normalized endpoint; reject mixed snapshots as a whole.

The endpoint/key digest stays in memory to detect configuration changes. Removing configuration clears the catalog and snapshot. A failed refresh retains the matching last-known-good catalog.

Keep the custom refresh implementation: Pi's `createProvider({ fetchModels })` restore path checks provider identity but cannot express this endpoint validation and snapshot-deletion policy.
