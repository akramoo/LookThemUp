#!/usr/bin/env node
import { main } from './cli/index.js';

const isMcp = process.argv[2] === 'mcp' && process.argv[3] === 'start';
main(process.argv).then((code) => {
  if (!isMcp) process.exitCode = code;
});
