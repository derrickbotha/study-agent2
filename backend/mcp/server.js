#!/usr/bin/env node
/**
 * MCP server — stdio transport.
 *
 * Internal topology: the backend owns this process. It is not exposed to
 * customers, so there is no per-request OAuth; identity is supplied once, at
 * startup, and every tool call runs as that user.
 *
 * Identity resolution, in order:
 *   1. MCP_USER_ID     — act as a specific user
 *   2. MCP_USER_EMAIL  — look the user up by login email
 *   3. otherwise refuse to start
 *
 * External actions (LMS login, real messages) require confirmation unless
 * MCP_AUTO_APPROVE_EXTERNAL=true. Off by default: an agent driving this should
 * not silently submit coursework to a live LMS.
 *
 * Run:  node backend/mcp/server.js
 * Wire into a client's mcpServers config with MCP_USER_EMAIL set.
 */

import { Server }              from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js'

import { getDb }            from '../db/database.js'
import { TOOLS, callTool }  from './tools.js'
import { assertConfiguration } from '../config/validate.js'

// stdout is the MCP transport — anything written there corrupts the protocol.
// Redirect console output to stderr before anything can log.
console.log = (...a) => console.error(...a)

assertConfiguration(process.env, { warn: m => console.error(m), error: m => console.error(m) })

function resolveUser() {
  const db = getDb()
  if (process.env.MCP_USER_ID) {
    const u = db.prepare('SELECT id, email, role, status FROM users WHERE id = ?').get(process.env.MCP_USER_ID)
    if (!u) throw new Error(`MCP_USER_ID ${process.env.MCP_USER_ID} does not exist.`)
    return u
  }
  if (process.env.MCP_USER_EMAIL) {
    const u = db.prepare('SELECT id, email, role, status FROM users WHERE email = ?')
                .get(process.env.MCP_USER_EMAIL.toLowerCase().trim())
    if (!u) throw new Error(`MCP_USER_EMAIL ${process.env.MCP_USER_EMAIL} does not exist.`)
    return u
  }
  throw new Error('Set MCP_USER_ID or MCP_USER_EMAIL — tool calls require an identity.')
}

const user = resolveUser()
if (user.status !== 'active') throw new Error(`User ${user.email} is ${user.status}.`)

const ctx = {
  userId: user.id,
  role:   user.role,
  autoApproveExternal: process.env.MCP_AUTO_APPROVE_EXTERNAL === 'true',
}

console.error(`[mcp] acting as ${user.email} (${user.id})`)
console.error(`[mcp] ${TOOLS.length} tools | external actions ${ctx.autoApproveExternal ? 'AUTO-APPROVED' : 'require confirmation'}`)

const server = new Server(
  { name: 'scholaragent', version: '1.0.0' },
  { capabilities: { tools: {} } },
)

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: TOOLS.map(t => ({
    name:        t.name,
    title:       t.title,
    // Surface the side-effect class so a model can reason about what it is
    // about to do rather than discovering it from an error.
    description: t.mutatesExternal
      ? `${t.description}\n\n[EXTERNAL ACTION — affects a third-party system or a real person.]`
      : t.description,
    inputSchema: t.inputSchema,
  })),
}))

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const { name, arguments: args } = req.params
  try {
    const result = await callTool(name, args, ctx)
    return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
  } catch (err) {
    if (err.requiresConfirmation) {
      return {
        isError: true,
        content: [{
          type: 'text',
          text: `CONFIRMATION REQUIRED: "${name}" performs an external action `
              + `(third-party system or a real person). Ask the user to approve, then re-run `
              + `with MCP_AUTO_APPROVE_EXTERNAL=true, or perform it through the web UI.`,
        }],
      }
    }
    return { isError: true, content: [{ type: 'text', text: `Error: ${err.message}` }] }
  }
})

const transport = new StdioServerTransport()
await server.connect(transport)
console.error('[mcp] ready on stdio')
