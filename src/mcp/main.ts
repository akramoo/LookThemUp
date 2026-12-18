#!/usr/bin/env node
/** stdio entry point: `lookthemup mcp start` or `node dist/mcp/main.js`. Logs go to stderr only. */
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { createApp } from '../app/create.js';
import { createMcpServer } from './server.js';

export function startMcp(): void {
  const app = createApp();
  serveStdio(() => createMcpServer(app), {
    onerror: (err) => app.deps.logger.error({ err: err.message }, 'mcp transport error'),
  });
  app.deps.logger.info('LookThemUp MCP server listening on stdio');
}

const isMain = process.argv[1] && /[\\/]mcp[\\/]main\.(js|ts)$/.test(process.argv[1]);
if (isMain) startMcp();
