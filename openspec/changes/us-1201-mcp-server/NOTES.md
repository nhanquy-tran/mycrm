# Docs to update

- `docs/platform-notes.md`: add "`POST /mcp` is a public route for the session middleware; it authenticates only with an agent-token bearer. A request with an `Origin` header other than the origin of `PUBLIC_URL` is 403; `PUBLIC_URL` is empty by default, so every browser-origin request is 403 until it is set."
- `docs/architecture.md`: add one line that the MCP server is stateless JSON over streamable HTTP in `agent-surface`.
