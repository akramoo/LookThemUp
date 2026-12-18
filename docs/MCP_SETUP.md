# MCP server setup

The server runs locally over stdio and is built on the official TypeScript SDK v2 (`@modelcontextprotocol/server`). It serves both current and 2025-era clients. Logs go to stderr only.

Start command, after `pnpm build`:

```bash
node /absolute/path/to/LookThemUp/dist/bin.js mcp start
# or, if linked globally:
lookthemup mcp start
```

Pass credentials through the client's `env` block, or put them in a `.env` file in the server's working directory.

## Claude Code

This repository already contains a project-scoped `.mcp.json`, which runs the server from source with `tsx`. Claude Code offers to enable it when you open the folder. To add the server to other projects or to your user scope:

```bash
claude mcp add --transport stdio --scope user \
  --env LOOKTHEMUP_LOG_LEVEL=warn \
  lookthemup -- node /absolute/path/to/LookThemUp/dist/bin.js mcp start
```

Or write a `.mcp.json` at the project root:

```json
{
  "mcpServers": {
    "lookthemup": {
      "command": "node",
      "args": ["/absolute/path/to/LookThemUp/dist/bin.js", "mcp", "start"],
      "env": { "INPI_USERNAME": "${INPI_USERNAME:-}", "INPI_PASSWORD": "${INPI_PASSWORD:-}" }
    }
  }
}
```

To use the research methodology in other projects, copy `.claude/skills/people-research/` into that project's `.claude/skills/`, or into `~/.claude/skills/`.

## Claude Desktop

Settings → Developer → Edit Config. The config file is at:

- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
- Windows: `%APPDATA%\Claude\claude_desktop_config.json`
- Linux: `~/.config/Claude/claude_desktop_config.json`

```json
{
  "mcpServers": {
    "lookthemup": {
      "command": "node",
      "args": ["C:\\path\\to\\LookThemUp\\dist\\bin.js", "mcp", "start"],
      "env": { "LOOKTHEMUP_LOG_LEVEL": "warn" }
    }
  }
}
```

Restart Claude Desktop after editing. Server logs are in `mcp-server-lookthemup.log`, in Claude's logs folder.

## Cursor

Use `.cursor/mcp.json` in the project, or `~/.cursor/mcp.json` for all projects:

```json
{
  "mcpServers": {
    "lookthemup": {
      "type": "stdio",
      "command": "node",
      "args": ["${userHome}/LookThemUp/dist/bin.js", "mcp", "start"],
      "env": { "INPI_USERNAME": "${env:INPI_USERNAME}", "INPI_PASSWORD": "${env:INPI_PASSWORD}" }
    }
  }
}
```

(Cursor's docs now redirect to docs.grok.com, "Grok Build". The `.cursor/mcp.json` format is unchanged.)

## Other clients

Any MCP client that can launch a stdio server works. The command is `node <path>/dist/bin.js mcp start`.

## Tools

| Tool | Purpose |
|---|---|
| `search_people` | People by name, roles, company, place, industry; stored Result Set |
| `search_companies` | Companies with listed officers |
| `get_person_profile` | One person from a Result Set, or a fresh lookup |
| `get_company_profile` | Company merged across providers, conflicts kept |
| `get_professional_history` | All appointments, namesakes kept apart |
| `get_executive_appointments` | Executive/board appointments only |
| `run_research_profile` | Run a saved profile; seed-first profiles take `candidates` |
| `verify_person` | Re-check sources, record evidence from URLs, recompute statuses |
| `list_providers` | Capabilities, coverage, licence, integration status |
| `check_provider_status` | Connectivity and authentication |
| `get_country_coverage` | Providers and fields for a country or group |
| `export_search_results` | JSON/CSV with provenance |
| `list_research_profiles`, `save_research_profile` | Manage profiles |
| `forget_person` | Removal on request (delete + suppress) |

Every tool has a Zod input schema and a typed output schema, and the structured output is the result itself (no `ok`/`data` envelope). Errors come back as `isError` with a body of the form `{ error: { code, message, hint, provider } }`. Tools that return a Result Set cap it at `maxResults` (default 25), for people and companies each, and `truncated` says how many exist in total. For more, use `export_search_results`.

## Pappers official MCP server

Pappers runs its own MCP servers: `https://mcp.pappers.fr` (France) and `https://mcp.pappers.in` (international). They use Streamable HTTP, and you sign in with OAuth in your client. LookThemUp does not call them, because no unattended (API-key) sign-in is documented. If you have a Pappers account, you can add Pappers to your agent next to LookThemUp. In Claude Code:

```bash
claude mcp add --transport http pappers https://mcp.pappers.fr
```

Your agent can then use both servers. Treat Pappers data as RNE lineage: it does not corroborate Recherche d'entreprises or INPI.
