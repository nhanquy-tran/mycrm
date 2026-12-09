# Design: OpenAI-compatible and Ollama providers with a guarded fetch

## Decisions a builder could get wrong

- **One provider for both.** OpenAI, Mistral, OpenRouter and Ollama (since 0.1.24, at `/v1`) all serve `POST /chat/completions`. Request: `{ model, max_tokens, messages: [{ role: "system", content }, { role: "user", content }] }`, header `Authorization: Bearer <key>` only when a key is set. Response: `choices[0].message.content`, `choices[0].finish_reason`, `usage.prompt_tokens`, `usage.completion_tokens` (missing usage counts as 0). `finish_reason` other than `stop` (for example `length`, `content_filter`) is a provider error. Cache tokens are reported as 0. Cost is `null` (unknown price), so these calls never count toward the cap (#15) but are still logged (#16).
- **Errors** follow #13: every failure throws `ProviderError` with a code (`http_<status>`, `length`, `content_filter`, `timeout`, `bad_response`, `endpoint_not_allowed`) and no request or response text. The key is never put in a message or log line.
- **Provider ids and hosts** for the egress log: `openai-compatible` or `ollama`, and the base URL's host.
- **Endpoint check** `checkEndpoint(url, env)`: parse the URL; no userinfo; require `https:` unless the flag is on. If the host is an IP literal (IPv4, or IPv6 in brackets such as `[::1]`), judge that address directly; otherwise resolve it with `dns.lookup(..., { all: true })`. Refuse if any address is not public: loopback (127/8, ::1), private (10/8, 172.16/12, 192.168/16, fc00::/7), carrier-grade NAT (100.64/10), link-local (169.254/16, fe80::/10, which covers the 169.254.169.254 metadata address), unspecified (0.0.0.0/8, ::), multicast and reserved ranges, and IPv4-mapped IPv6 (`::ffff:a.b.c.d`) judged by its IPv4 address. `AI_ALLOW_PRIVATE_ENDPOINTS=true` lifts the address and `https` rules. #32 calls it when an admin saves a setting.
- **Guarded fetch (no DNS-rebinding gap).** Checking at save time and then calling `fetch` resolves the name twice, so a host could answer public at check time and private at connect time. The OpenAI-compatible provider therefore gets `createGuardedFetch(env)` instead of `globalThis.fetch`: a small fetch-shaped function over `node:https`/`node:http` `request` whose `lookup` option applies the address rule to every resolved address before the socket connects, so the address checked is the address used.
- **IP-literal hosts.** Node does not call the `lookup` option when the host is an IP literal, so the lookup hook alone would let `https://127.0.0.1` or `https://[::1]` through. The guarded fetch judges a literal host itself, before `request` is called, with the same rule; a refused host throws `endpoint_not_allowed` and no socket is opened.
- The guarded fetch follows no redirects, sends no cookies, uses the provider's timeout and refuses a response body over 1 MB (`bad_response`). No new dependency.

## Data model

None. No table, column or stored value; the stored setting is #32.

## Contracts

- Exports from `@mycrm/ai` (through `packages/ai/src/providers/index.ts`): `createOpenAiCompatibleProvider`, `checkEndpoint`, `createGuardedFetch`. #32 uses all three.
- External contract: the OpenAI chat completions shape above. Recorded bodies in `packages/ai/src/providers/fixtures/openai-*.json` (success, `length`, `content_filter`, 500) are the tests' copy of it.
- No HTTP route, no browser or installed-client contract.

## Hot files (merge-friendly)

- `packages/ai/src/providers/index.ts`: two `export` lines.
- `.env.example`: one line `AI_ALLOW_PRIVATE_ENDPOINTS=` (name only).

## Audit

None in this change: it adds no table. The `ai_provider_settings` table, its ADR-0010 audit trigger and the actor its writes carry are in #32 (`us-1302-provider-settings`), which depends on #10.

## Failure modes

- Endpoint non-2xx, timeout, malformed body, `length` or `content_filter`: provider error, no output.
- DNS lookup fails, or any resolved address or the literal host is not public: `endpoint_not_allowed`, no socket opened.
- Response body over 1 MB: `bad_response`, body discarded.
- Redirect (3xx): provider error `http_3xx`; the redirect is not followed.

## Alternatives

- Native Ollama `/api/chat` client: a second request shape for no gain; Ollama's `/v1` endpoint is enough.
- The official `openai` SDK: one endpoint does not justify a dependency, and the SDK's retries would send data more than once per logged call.
- Check at save time only and call `globalThis.fetch`: simpler, but leaves the DNS-rebinding gap and lets a literal private address through after a policy change.

## ADR impact

- Follows ADR-0007 (providers only inside `packages/ai`, all calls through the router) and CLAUDE.md rule 7 (a refused endpoint fails closed).
- No new ADR; no new stored data.
