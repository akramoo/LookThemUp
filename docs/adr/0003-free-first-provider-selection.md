# Free-first provider selection; no OpenCorporates; Pappers via REST, not its MCP

The MVP integrates providers that anyone who clones the repo can use for free: API Recherche d'entreprises (no key), INPI RNE (free account) and Wikidata (no key). Pappers is an optional adapter, enabled when a key is present, and built only once its v3 API docs are verified. v2 is deprecated.

## Considered Options

- **OpenCorporates**: rejected. Plans start at £2,250/yr, and the self-serve licence forbids any "product or service usable by any third party" from depending on the API (cl. 4c). Its French officer data comes from INSEE only.
- **Pappers' official MCP server** (`mcp.pappers.fr`) as an upstream: rejected for server-to-server use. The only documented sign-in is interactive OAuth, so our server cannot call it unattended. Users can connect it to their own agent next to LookThemUp. The docs explain how.
- **INSEE Sirene**: not integrated. It has no company officers, and Recherche d'entreprises already provides the NAF and headcount filters.
