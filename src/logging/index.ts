import { pino, type Logger } from 'pino';

export type { Logger };

/** Logs always go to stderr: stdout belongs to CLI output and to the MCP stdio channel. */
export function createLogger(level: string = 'info'): Logger {
  return pino({ level, base: { app: 'lookthemup' }, redact: ['*.password', '*.token', '*.authorization', 'headers.authorization'] }, pino.destination(2));
}

export function silentLogger(): Logger {
  return pino({ level: 'silent' });
}
