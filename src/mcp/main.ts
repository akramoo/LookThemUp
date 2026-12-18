#!/usr/bin/env node
/** stdio entry point: `lookthemup mcp start` or `node dist/mcp/main.js`. Logs go to stderr only. */
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { createAppWithLogger } from '../app/create.js';
import { createMcpServer } from './server.js';

export function startMcp(): void {
  const { app, logger } = createAppWithLogger();
  serveStdio(() => createMcpServer(app), {
    onerror: (err) => logger.error({ err: err.message }, 'mcp transport error'),
  });
  logger.info('LookThemUp MCP server listening on stdio');
}

const isMain = process.argv[1] && /[\\/]mcp[\\/]main\.(js|ts)$/.test(process.argv[1]);
if (isMain) startMcp();
