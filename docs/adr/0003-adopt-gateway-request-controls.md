# Keep gateway controls opt-in

Set `sendSessionAffinityHeaders: true` and `sessionAffinityFormat: "openrouter"` on catalog models. Together they make Pi send `x-session-id` when it has a session ID. A stable caller ID avoids deriving affinity from transcript content that compaction can replace.

Read gateway header controls from the environment on each request. Leave them unset by default and let explicit caller headers win. Pi continues to own streaming and tool calls.

Strict tool schemas require both the environment opt-in and the catalog's structured-output capability. Pi also respects each tool's sampling request. Evaluate the model compatibility flag during sync, so changing this setting requires `/omni sync`.

See [the feature contract](../features.md) for supported controls.
