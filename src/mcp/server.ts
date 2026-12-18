/** LookThemUp MCP server: the server's identity and instructions, and the loop that registers the tool table (tools.ts) with one success and error mapping. */
import { McpServer } from '@modelcontextprotocol/server';
import type { LookThemUp } from '../app/lookthemup.js';
import { toStructuredError } from '../core/errors.js';
import type { Tool } from './declaration.js';
import { READ_GUIDE } from './result-set-view.js';
import { TOOLS } from './tools.js';

const SERVER_VERSION = '0.1.0';

const INSTRUCTIONS =
  'LookThemUp finds people in professional roles from official registries and public sources, with provenance on every fact. ' +
  'Start with get_country_coverage / list_providers, search with search_people or run_research_profile, then verify_person with public URLs. ' +
  READ_GUIDE;

function succeed(output: object, summary: string) {
  return { content: [{ type: 'text' as const, text: `${summary}\n\n${JSON.stringify(output)}` }], structuredContent: output as Record<string, unknown> };
}

function fail(err: unknown) {
  return { isError: true, content: [{ type: 'text' as const, text: JSON.stringify({ error: toStructuredError(err) }) }] };
}

function registerTool(server: McpServer, app: LookThemUp, tool: Tool): void {
  const { name, input, output, handler, summary, ...metadata } = tool;
  server.registerTool(name, { ...metadata, inputSchema: input, outputSchema: output }, async (args: unknown) => {
    try {
      const result = (await handler(app, args)) as object;
      return succeed(result, summary(result, args));
    } catch (err) {
      return fail(err);
    }
  });
}

export function createMcpServer(app: LookThemUp): McpServer {
  const server = new McpServer({ name: 'lookthemup', version: SERVER_VERSION }, { capabilities: { tools: {} }, instructions: INSTRUCTIONS });
  for (const tool of TOOLS) registerTool(server, app, tool);
  return server;
}
