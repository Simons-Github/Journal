#!/usr/bin/env node
/**
 * Lokaler MCP-Server für Claude Code (stdio). Spricht per HTTP mit der Journal-API (lokal oder live).
 * Einfacher ist der Remote-Endpunkt /api/mcp (siehe docs/development.md); dieser hier bleibt für Tests.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { configFromEnv, mutate, read } from './client.js'
import { registerTools } from './tools.js'

const cfg = configFromEnv()
const server = new McpServer({ name: 'journal', version: '1.0.0' })
registerTools(server, { read: fn => read(cfg, fn), mutate: (label, fn) => mutate(cfg, label, fn) })

await server.connect(new StdioServerTransport())
