/**
 * MCP tool registry — the orchestrator's capability surface.
 *
 * Every capability the system has is declared here once: a name, an input
 * schema, an authorization requirement, and a handler. Both transports consume
 * this registry, so a tool cannot exist on one and not the other.
 *
 * Design constraints (B2C, internal MCP):
 *  - Every tool call carries a `ctx` with an authenticated userId. Tools never
 *    take a userId as an *argument* — that would let a caller act as anyone.
 *  - Tools declaring `mutatesExternal: true` reach outside the system (submit
 *    to a real LMS, send a real message, spend money). The orchestrator must
 *    obtain confirmation before invoking these unless explicitly authorised.
 *  - Handlers return plain data. Serialisation belongs to the transport.
 */

import { getDb }            from '../db/database.js'
import { runPipeline }      from '../agents/pipeline.js'
import { runResearchArchitect } from '../agents/researchArchitect.js'
import { researchTopic }    from '../agents/webResearcher.js'
import { analyzeAssignment } from '../agents/analysisAgent.js'
import { verifyCitations }  from '../agents/citationVerifier.js'
import { discoverAssignments, scrapeAssignment } from '../agents/lmsScraper.js'
import { notifyUser, getPreferences, updatePreferences } from '../services/notifications.js'
import * as contacts        from '../services/contacts.js'
import { enqueueAgentJob }  from '../queue/queue.js'
import { recordRun }        from '../services/telemetry.js'
import { v4 as uuid }       from 'uuid'

/** @typedef {{ userId: string, role: string, confirmed?: boolean }} ToolContext */

const S = {
  string:  (description, extra = {}) => ({ type: 'string', description, ...extra }),
  number:  (description, extra = {}) => ({ type: 'number', description, ...extra }),
  boolean: (description) => ({ type: 'boolean', description }),
  array:   (description, items) => ({ type: 'array', description, items }),
}

function obj(properties, required = []) {
  return { type: 'object', properties, required, additionalProperties: false }
}

export const TOOLS = [
  // ─── Read: jobs ────────────────────────────────────────────────────
  {
    name: 'list_jobs',
    title: 'List the caller\'s jobs',
    description: 'List assignment jobs belonging to the authenticated user, newest first.',
    mutatesExternal: false,
    inputSchema: obj({
      status: S.string('Filter by job status, e.g. queued, writing, completed, failed'),
      limit:  S.number('Max rows (1-100, default 20)'),
    }),
    handler: async (args, ctx) => {
      const limit = clampInt(args.limit, 1, 100, 20)
      const db = getDb()
      const rows = args.status
        ? db.prepare('SELECT id,title,status,subject,deadline,created_at,download_url FROM jobs WHERE student_id=? AND status=? ORDER BY created_at DESC LIMIT ?').all(ctx.userId, args.status, limit)
        : db.prepare('SELECT id,title,status,subject,deadline,created_at,download_url FROM jobs WHERE student_id=? ORDER BY created_at DESC LIMIT ?').all(ctx.userId, limit)
      return { jobs: rows, count: rows.length }
    },
  },
  {
    name: 'get_job',
    title: 'Get one job with its pipeline steps',
    description: 'Fetch a single job owned by the caller, including per-step pipeline progress.',
    mutatesExternal: false,
    inputSchema: obj({ job_id: S.string('Job id') }, ['job_id']),
    handler: async (args, ctx) => {
      const db  = getDb()
      const job = db.prepare('SELECT * FROM jobs WHERE id=? AND student_id=?').get(args.job_id, ctx.userId)
      if (!job) throw notFound('Job not found.')
      const { lms_password, ...safe } = job
      const steps = db.prepare('SELECT step_key,label,status,duration_s,note FROM pipeline_steps WHERE job_id=? ORDER BY created_at').all(args.job_id)
      return { job: safe, steps }
    },
  },

  // ─── Write: jobs ───────────────────────────────────────────────────
  {
    name: 'create_job',
    title: 'Create and queue an assignment job',
    description: 'Create an assignment job for the authenticated user and enqueue it for the agent pipeline.',
    mutatesExternal: false,   // queues work; nothing leaves the system yet
    inputSchema: obj({
      title:          S.string('Assignment title'),
      description:    S.string('Assignment brief'),
      subject:        S.string('Subject area'),
      academic_level: S.string('High School | Undergraduate | Masters | PhD | Professional'),
      proposed_price: S.number('Price in USD'),
      deadline:       S.string('ISO 8601 deadline, must be in the future'),
      paper_type:     S.string('Essay, Report, Assessment, Quiz…'),
      citation_style: S.string('Harvard | APA | MLA | Chicago | Vancouver | IEEE'),
      lms_url:        S.string('LMS base URL, when the job should be scraped/submitted'),
      lms_username:   S.string('LMS username'),
      lms_password:   S.string('LMS password'),
    }, ['title', 'description', 'proposed_price', 'deadline']),
    handler: async (args, ctx) => {
      if (new Date(args.deadline) <= new Date()) throw badRequest('deadline must be in the future.')
      const db = getDb()
      const id = uuid()
      const lmsEnabled = !!(args.lms_url && args.lms_username && args.lms_password)
      db.prepare(`
        INSERT INTO jobs (id, student_id, title, description, subject, academic_level,
                          paper_type, citation_style, proposed_price, deadline,
                          lms_enabled, lms_url, lms_username, lms_password)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      `).run(id, ctx.userId, args.title, args.description, args.subject ?? null,
             args.academic_level ?? null, args.paper_type ?? 'Essay',
             args.citation_style ?? 'Harvard', args.proposed_price, args.deadline,
             lmsEnabled ? 1 : 0, args.lms_url ?? null, args.lms_username ?? null,
             args.lms_password ?? null)
      const job = db.prepare('SELECT * FROM jobs WHERE id=?').get(id)
      await enqueueAgentJob(id, { ...job, student_id: ctx.userId })
      return { job_id: id, status: 'queued', lms_enabled: lmsEnabled }
    },
  },
  {
    name: 'run_pipeline',
    title: 'Run the full assignment pipeline synchronously',
    description: 'Execute all pipeline stages for a job in-process. Long-running. Prefer create_job, which queues to the worker.',
    mutatesExternal: true,    // may submit to a real LMS and message a real person
    inputSchema: obj({ job_id: S.string('Job id') }, ['job_id']),
    handler: async (args, ctx) => {
      const db  = getDb()
      const job = db.prepare('SELECT * FROM jobs WHERE id=? AND student_id=?').get(args.job_id, ctx.userId)
      if (!job) throw notFound('Job not found.')
      await runPipeline(job)
      const after = db.prepare('SELECT status, download_url, submit_url, lms_status, error_msg FROM jobs WHERE id=?').get(args.job_id)
      return after
    },
  },

  // ─── Research ──────────────────────────────────────────────────────
  {
    name: 'analyze_assignment',
    title: 'Extract a structured research plan from a brief',
    description: 'Interpret an assignment brief (and optional course material) into a research question, framework and search plan.',
    mutatesExternal: false,
    inputSchema: obj({
      title: S.string('Assignment title'),
      brief: S.string('Assignment brief text'),
      subject: S.string('Subject'),
      academic_level: S.string('Academic level'),
      course_material: S.string('Optional course material to interpret'),
      word_count: S.number('Target word count'),
    }, ['title', 'brief']),
    handler: async (args, ctx) => withTelemetry(ctx, 'analysisAgent', args.title, () =>
      analyzeAssignment({
        title: args.title, brief: args.brief,
        subject: args.subject ?? '', academicLevel: args.academic_level ?? 'Undergraduate 3-4',
        citationStyle: 'APA 7', wordCount: args.word_count ?? 2000,
        courseContext: args.course_material ?? '',
        log: () => {},
      })),
  },
  {
    name: 'research_sources',
    title: 'Find verified peer-reviewed sources',
    description: 'Run the Scholarly Research Architect: iterative multi-pass search, critical appraisal and evidence synthesis. Returns only verified peer-reviewed sources.',
    mutatesExternal: false,
    inputSchema: obj({
      research_topic:   S.string('Topic to research'),
      research_question: S.string('Primary research question, if known'),
      discipline:       S.string('Academic discipline'),
      academic_level:   S.string('High School | Undergraduate 3-4 | Graduate | PhD'),
      course_material:  S.string('Course material to align sources against'),
      source_count:     S.number('Desired source count (5-20)'),
      citation_style:   S.string('Citation style, default APA 7'),
    }, ['research_topic']),
    handler: async (args, ctx) => withTelemetry(ctx, 'researchArchitect', args.research_topic, async () => {
      const out = await runResearchArchitect({
        researchTopic:       args.research_topic,
        researchQuestion:    args.research_question ?? '',
        discipline:          args.discipline ?? '',
        academicLevel:       args.academic_level ?? 'Undergraduate 3-4',
        courseMaterial:      args.course_material ?? '',
        citationStyle:       args.citation_style ?? 'APA 7',
        requiredSourceCount: args.source_count,
        log: () => {},
      })
      if (!out) {
        const fb = await researchTopic({
          topic: args.research_topic, subject: args.discipline ?? '',
          academicLevel: args.academic_level ?? 'Undergraduate 3-4',
          citationStyle: args.citation_style ?? 'APA 7',
          sourceCount: args.source_count ?? 12, log: () => {},
        })
        return { architect_available: false, sources: fb.allPapers ?? [] }
      }
      return { architect_available: true, ...out }
    }),
  },
  {
    name: 'verify_citations',
    title: 'Verify citations against CrossRef',
    description: 'Resolve each reference by DOI or title, flag hallucinated or retracted works, and check year agreement.',
    mutatesExternal: false,
    inputSchema: obj({
      content: S.string('Document text containing a References section'),
      citation_style: S.string('Citation style'),
    }, ['content']),
    handler: async (args) => {
      const { verified, flagged, resolved, retracted, issues } =
        await verifyCitations({ content: args.content, citationStyle: args.citation_style ?? 'APA', log: () => {} })
      return { verified, flagged, resolved, retracted, issues }
    },
  },

  // ─── LMS ───────────────────────────────────────────────────────────
  {
    name: 'discover_lms_assignments',
    title: 'List unsubmitted LMS assignments',
    description: 'Log into the LMS with the credentials stored on a job and list assignments that are not yet submitted.',
    mutatesExternal: true,    // authenticates against a third-party system
    inputSchema: obj({ job_id: S.string('Job whose LMS credentials to use') }, ['job_id']),
    handler: async (args, ctx) => {
      const job = requireOwnedJob(ctx, args.job_id)
      if (!job.lms_enabled) throw badRequest('This job has no LMS credentials.')
      return withTelemetry(ctx, 'lmsScraper', 'discover', async () => ({
        assignments: await discoverAssignments({
          lmsUrl: job.lms_url, lmsUsername: job.lms_username, lmsPassword: job.lms_password, log: () => {},
        }),
      }))
    },
  },
  {
    name: 'scrape_lms_assignment',
    title: 'Scrape an assignment brief and rubric',
    description: 'Deep-scrape a specific LMS assignment: brief text, rubric, word count, citation style, submission types.',
    mutatesExternal: true,
    inputSchema: obj({
      job_id: S.string('Job whose LMS credentials to use'),
      assignment_url: S.string('Assignment URL to scrape'),
    }, ['job_id', 'assignment_url']),
    handler: async (args, ctx) => {
      const job = requireOwnedJob(ctx, args.job_id)
      return withTelemetry(ctx, 'lmsScraper', args.assignment_url, () =>
        scrapeAssignment({
          lmsUrl: job.lms_url, lmsUsername: job.lms_username, lmsPassword: job.lms_password,
          lmsAssignId: args.assignment_url, log: () => {},
        }))
    },
  },

  // ─── Contacts & notifications ──────────────────────────────────────
  {
    name: 'list_contacts',
    title: 'List the caller\'s contacts',
    description: 'List the authenticated user\'s email and phone contacts with verification and consent state.',
    mutatesExternal: false,
    inputSchema: obj({}),
    handler: async (_args, ctx) => ({ contacts: contacts.listContacts(ctx.userId) }),
  },
  {
    name: 'add_contact',
    title: 'Add an email or phone contact',
    description: 'Add a contact for the authenticated user. Stored normalized (email lowercased, phone E.164) and always starts unverified.',
    mutatesExternal: false,
    inputSchema: obj({
      contact_type: S.string('email | phone', { enum: ['email', 'phone'] }),
      value:        S.string('The address or number'),
      make_primary: S.boolean('Make this the primary contact of its type'),
    }, ['contact_type', 'value']),
    handler: async (args, ctx) => contacts.addContact({
      userId: ctx.userId, type: args.contact_type, value: args.value, makePrimary: !!args.make_primary,
    }),
  },
  {
    name: 'start_contact_verification',
    title: 'Send a verification code to a contact',
    description: 'Issue a verification code and dispatch it to the contact. Sends a real message when NOTIFICATION_MODE=live.',
    mutatesExternal: true,
    inputSchema: obj({ contact_id: S.string('Contact id') }, ['contact_id']),
    handler: async (args, ctx) => {
      const started = contacts.startVerification({ userId: ctx.userId, contactId: args.contact_id })
      if (started.alreadyVerified) return { already_verified: true }
      const channel = started.contact.contact_type === 'email' ? 'email' : 'sms'
      await notifyUser({
        userId: ctx.userId, channels: [channel], templateKey: 'verification_code',
        data: { code: started.code, expiresInMinutes: started.expiresInMinutes },
        log: () => {},
      })
      // The code itself is never returned to the caller.
      return { sent: true, channel, expires_in_minutes: started.expiresInMinutes }
    },
  },
  {
    name: 'check_contact_verification',
    title: 'Confirm a verification code',
    description: 'Submit the code sent to a contact. Attempts are rate-limited and codes are single-use.',
    mutatesExternal: false,
    inputSchema: obj({
      contact_id: S.string('Contact id'),
      code:       S.string('6-digit code'),
    }, ['contact_id', 'code']),
    handler: async (args, ctx) =>
      contacts.checkVerification({ userId: ctx.userId, contactId: args.contact_id, code: args.code }),
  },
  {
    name: 'get_notification_preferences',
    title: 'Read notification preferences',
    description: 'Read the authenticated user\'s per-channel notification preferences and quiet hours.',
    mutatesExternal: false,
    inputSchema: obj({}),
    handler: async (_args, ctx) => getPreferences(ctx.userId),
  },
  {
    name: 'update_notification_preferences',
    title: 'Update notification preferences',
    description: 'Update per-channel notification preferences and quiet hours for the authenticated user.',
    mutatesExternal: false,
    inputSchema: obj({
      email_transactional:       S.boolean('Transactional email'),
      email_research_updates:    S.boolean('Research update email'),
      email_marketing:           S.boolean('Marketing email'),
      sms_transactional:         S.boolean('Transactional SMS'),
      sms_security:              S.boolean('Security SMS'),
      whatsapp_transactional:    S.boolean('Transactional WhatsApp'),
      whatsapp_research_updates: S.boolean('Research update WhatsApp'),
      quiet_hours_enabled:       S.boolean('Enable quiet hours'),
      quiet_hours_start:         S.string('HH:MM'),
      quiet_hours_end:           S.string('HH:MM'),
      timezone:                  S.string('IANA timezone'),
    }),
    handler: async (args, ctx) => updatePreferences(ctx.userId, args),
  },
  {
    name: 'send_notification',
    title: 'Send a notification to the caller',
    description: 'Send a notification to the authenticated user. The recipient is resolved from their verified contacts; an address cannot be supplied.',
    mutatesExternal: true,
    inputSchema: obj({
      channel:      S.string('email | sms | whatsapp', { enum: ['email', 'sms', 'whatsapp'] }),
      template_key: S.string('Template key, e.g. job_complete'),
      data:         { type: 'object', description: 'Template variables', additionalProperties: true },
      idempotency_key: S.string('Stable key; repeat calls with the same key are no-ops'),
    }, ['channel', 'template_key', 'idempotency_key']),
    handler: async (args, ctx) => {
      const { sendNotification } = await import('../services/notifications.js')
      return sendNotification({
        userId: ctx.userId, channel: args.channel, templateKey: args.template_key,
        data: args.data ?? {}, idempotencyKey: args.idempotency_key, log: () => {},
      })
    },
  },

  // ─── Telemetry ─────────────────────────────────────────────────────
  {
    name: 'get_agent_telemetry',
    title: 'Agent run statistics',
    description: 'Per-agent run counts, success rate, duration and cost for the authenticated user.',
    mutatesExternal: false,
    inputSchema: obj({ limit: S.number('Max recent runs to include (default 20)') }),
    handler: async (args, ctx) => {
      const db = getDb()
      const byAgent = db.prepare(`
        SELECT agent_name, COUNT(*) AS runs,
               SUM(status='completed') AS completed, SUM(status='failed') AS failed,
               AVG(duration_ms) AS avg_ms, SUM(cost_usd) AS total_cost_usd,
               SUM(tokens_in) AS tokens_in, SUM(tokens_out) AS tokens_out
        FROM agent_runs WHERE user_id=? GROUP BY agent_name ORDER BY runs DESC
      `).all(ctx.userId)
      const recent = db.prepare(`
        SELECT id, agent_name, status, duration_ms, cost_usd, error_class, started_at
        FROM agent_runs WHERE user_id=? ORDER BY started_at DESC LIMIT ?
      `).all(ctx.userId, clampInt(args.limit, 1, 100, 20))
      return { by_agent: byAgent, recent }
    },
  },
]

export const TOOLS_BY_NAME = Object.fromEntries(TOOLS.map(t => [t.name, t]))

/**
 * Invoke a tool with authorization applied.
 * @param {string} name
 * @param {object} args
 * @param {ToolContext} ctx
 */
export async function callTool(name, args, ctx) {
  const tool = TOOLS_BY_NAME[name]
  if (!tool) throw badRequest(`Unknown tool: ${name}`)
  if (!ctx?.userId) throw unauthorized('Tool calls require an authenticated user context.')

  // Outward-facing actions need explicit authorisation. The orchestrator sets
  // ctx.confirmed once a human (or a standing policy) has approved.
  if (tool.mutatesExternal && !ctx.confirmed && !ctx.autoApproveExternal) {
    throw Object.assign(
      new Error(`Tool "${name}" performs an external action and requires confirmation.`),
      { status: 412, requiresConfirmation: true, tool: name },
    )
  }

  return tool.handler(args ?? {}, ctx)
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function requireOwnedJob(ctx, jobId) {
  const job = getDb().prepare('SELECT * FROM jobs WHERE id=? AND student_id=?').get(jobId, ctx.userId)
  if (!job) throw notFound('Job not found.')
  return job
}

/** Wrap a handler so every invocation lands in agent_runs. */
async function withTelemetry(ctx, agentName, inputSummary, fn) {
  const runId = recordRun.start({ userId: ctx.userId, agentName, jobType: 'mcp', inputSummary: String(inputSummary ?? '').slice(0, 200) })
  const t0 = Date.now()
  try {
    const out = await fn()
    recordRun.finish(runId, {
      status: 'completed',
      durationMs: Date.now() - t0,
      outputSummary: summarise(out),
      usage: out?._meta?.usage,
      model: out?._meta?.model,
    })
    return out
  } catch (err) {
    recordRun.finish(runId, {
      status: 'failed', durationMs: Date.now() - t0,
      errorMsg: err.message, errorClass: err.constructor?.name || 'Error',
    })
    throw err
  }
}

function summarise(out) {
  if (out == null) return null
  if (Array.isArray(out)) return `${out.length} item(s)`
  if (typeof out === 'object') {
    if (Array.isArray(out.sources))     return `${out.sources.length} sources`
    if (Array.isArray(out.assignments)) return `${out.assignments.length} assignments`
    return Object.keys(out).slice(0, 6).join(', ')
  }
  return String(out).slice(0, 200)
}

function clampInt(v, lo, hi, dflt) {
  const n = parseInt(v, 10)
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt
}

const badRequest   = m => Object.assign(new Error(m), { status: 400 })
const unauthorized = m => Object.assign(new Error(m), { status: 401 })
const notFound     = m => Object.assign(new Error(m), { status: 404 })
