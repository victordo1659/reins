Extra from the lead (owner question: "what if they are not using claude? we just pick the cheapest model of their provider?"). Only claude-sub (`claude-haiku-5-5`) and chatgpt-sub (`gpt-6-luna`) set `small` in mod.json today; every other provider would skip learning. Model order for both learn steps, first that exists:
1. The `bgreview` role if the owner set one (any provider he chose).
2. The engine's `small` from its mod.json.
3. The cheapest model of the SAME provider in the catalog (packages/server/src/catalog.ts `models(key)`, by `price.input + price.output`), only models with a known price, text output, and a context of at least 16k; never one priced higher than the chat's own model. Reuse whatever helper already reads the catalog for the picker; no new fetch.
4. The chat's own model only when its known price is 0 (a local model).
5. Otherwise skip the pass with one note: "Learning is off for this chat: no cheap model found. Pick one under Models > roles (bgreview)." (plain words, no em dash).
Test each rung with a fake catalog.
