#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createMalibuMcpServer } from './server.js';

async function main(): Promise<void> {
  const server = createMalibuMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error('malibu-mcp-server fatal error:', err);
  process.exit(1);
});
