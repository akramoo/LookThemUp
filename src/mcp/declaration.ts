/** How an MCP tool is declared: as data. `registerTools` (server.ts) is the only code that turns one into a registered tool. */
import type { ToolAnnotations } from '@modelcontextprotocol/server';
import type { z } from 'zod';
import type { LookThemUp } from '../app/lookthemup.js';

export interface ToolDeclaration<I extends z.ZodObject, O extends z.ZodType> {
  name: string;
  title: string;
  description: string;
  input: I;
  output: O;
  annotations: ToolAnnotations;
  handler: (app: LookThemUp, input: z.infer<I>) => z.infer<O> | Promise<z.infer<O>>;
  /** One line shown to the agent beside the structured output. */
  summary: (output: z.infer<O>, input: z.infer<I>) => string;
}

/** A declaration with its types erased, for the table. The registration loop validates input against `input` before calling `handler`. */
export interface Tool {
  name: string;
  title: string;
  description: string;
  input: z.ZodObject;
  output: z.ZodType;
  annotations: ToolAnnotations;
  handler: (app: LookThemUp, input: unknown) => unknown;
  summary: (output: unknown, input: unknown) => string;
}

/** Type-checks a declaration at the call site (the handler must return what `output` describes), then erases its types for the table. */
export function declareTool<I extends z.ZodObject, O extends z.ZodType>(declaration: ToolDeclaration<I, O>): Tool {
  return declaration as unknown as Tool;
}

export const READS_REGISTRIES: ToolAnnotations = { readOnlyHint: true, openWorldHint: true };
export const READS_LOCAL: ToolAnnotations = { readOnlyHint: true, openWorldHint: false };
export const WRITES_FROM_REGISTRIES: ToolAnnotations = { readOnlyHint: false, openWorldHint: true };
export const WRITES_LOCAL: ToolAnnotations = { readOnlyHint: false, openWorldHint: false };
export const DELETES_LOCAL: ToolAnnotations = { readOnlyHint: false, destructiveHint: true, openWorldHint: false };
