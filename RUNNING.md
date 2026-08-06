# Running ScholarAgent

Everything runs in Docker. Four containers: `redis`, `api`, `worker`, `frontend`.

---

## 1. Where API keys go

**One file: `/home/dbm/study-agent2/.env`** (repo root). It is gitignored.

Docker Compose reads this file for `${VAR}` substitution in `docker-compose.yml`
and passes the values into the containers.

> **Run `docker compose` from the repo root.** Compose resolves `.env` relative
> to the working directory — running it from `backend/` silently picks up
> `backend/.env` instead and the API refuses to boot on placeholder secrets.

### Keys to fill in

| Variable | Needed for | Get it from |
|---|---|---|
| `PERPLEXITY_API_KEY` | Research Architect + web research | <https://www.perplexity.ai/settings/api> |
| `ANTHROPIC_API_KEY` | Essay writing, assessment answering | <https://console.anthropic.com/settings/keys> |
| `DEEPSEEK_API_KEY` | Cheaper first-choice writer (optional) | <https://platform.deepseek.com/api_keys> |
| `SMTP_USER` / `SMTP_PASS` | Real email | Gmail app password, or any SMTP provider |
| `TWILIO_ACCOUNT_SID` / `TWILIO_AUTH_TOKEN` | Real SMS / WhatsApp | <https://console.twilio.com> |
| `TWILIO_MESSAGING_SERVICE_SID` | Preferred SMS sender | Twilio → Messaging → Services |
| `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET` | Payments | <https://dashboard.stripe.com/apikeys> |

Already generated and working: `JWT_SECRET`, `JWT_REFRESH_SECRET` (64 chars each).

### After editing `.env`

```bash
cd /home/dbm/study-agent2
docker compose up -d --build api worker      # secrets are read at boot
```

`docker compose restart` is **not** enough for code changes — there is no
source bind-mount, so it reuses the old image. It *is* enough for `.env`-only
changes if you use `docker compose up -d` (recreates the container).

### Notification mode

`NOTIFICATION_MODE` controls whether messages actually leave the building:

| Value | Behaviour |
|---|---|
| `log` (default) | Nothing sent. Full payload — including verification codes — written to the API log. Safe for development. |
| `sandbox` | Provider test configuration. |
| `live` | Real emails and SMS to real people. |

Read a verification code in `log` mode:

```bash
docker compose logs api --tail 30 | grep verification
```

---

## 2. URLs

| What | URL |
|---|---|
| **Web app** | <http://localhost:3001> |
| Sign in | <http://localhost:3001/auth/login> |
| Notification & privacy settings | <http://localhost:3001/settings/notifications> |
| New assignment | <http://localhost:3001/jobs/new> |
| API | <http://localhost:8002/api/v1> |
| Health | <http://localhost:8002/health> |

The browser only ever talks to `:3001`; Next.js proxies `/api/v1/*` to the API
container internally.

---

## 3. Try it

Sign in at <http://localhost:3001/auth/login> with the credentials printed by
the seed script (see below), then:

1. **Notifications** in the sidebar → add a phone number in local format
   (`0712 345 678`). It is stored as `+254712345678`.
2. **Send code** → read it from `docker compose logs api | grep verification`
   → enter it. The contact becomes Verified.
3. Nothing is sent to an unverified contact — that is enforced server-side, not
   in the UI.
4. **Privacy** tab → toggle consent, download everything held about you.
5. **Sessions** tab → see live sessions, sign out everywhere.

To seed or reset the demo account:

```bash
cd /home/dbm/study-agent2
docker compose exec -T api node backend/scripts/seed-demo.js
```

---

## 4. Common operations

```bash
cd /home/dbm/study-agent2                 # always from the repo root

docker compose ps                          # status
docker compose logs -f api                 # follow API logs
docker compose logs -f worker              # follow pipeline logs
docker compose up -d --build               # rebuild + restart everything
docker compose down                        # stop (volumes preserved)
docker compose down -v                     # stop AND delete the database
```

Data lives in named volumes (`db_data`, `uploads`, `redis_data`), so
`docker compose down` without `-v` keeps everything.

---

## 5. MCP server

The orchestrator's tools are exposed over MCP on stdio. It is internal — the
backend owns it — so identity is set once at startup rather than per call.

```bash
cd /home/dbm/study-agent2/backend
MCP_USER_EMAIL=demo@scholar.dev \
DB_PATH=./data/scholar.db \
JWT_SECRET=... JWT_REFRESH_SECRET=... \
node mcp/server.js
```

Client config:

```json
{
  "mcpServers": {
    "scholaragent": {
      "command": "node",
      "args": ["/home/dbm/study-agent2/backend/mcp/server.js"],
      "env": { "MCP_USER_EMAIL": "demo@scholar.dev", "NOTIFICATION_MODE": "log" }
    }
  }
}
```

17 tools. Anything that reaches a third-party system or a real person
(`run_pipeline`, `discover_lms_assignments`, `scrape_lms_assignment`,
`send_notification`, `start_contact_verification`) returns
`CONFIRMATION REQUIRED` unless `MCP_AUTO_APPROVE_EXTERNAL=true`.

---

## 6. Production checklist

`config/validate.js` refuses to boot with `NODE_ENV=production` if any of these
are wrong, so this list is enforced rather than advisory:

- `JWT_SECRET` ≥ 32 chars and not a placeholder
- `JWT_REFRESH_SECRET` set and **different** from `JWT_SECRET`
- `NOTIFICATION_MODE` set explicitly
- No variable left at an example value

Warnings (boot continues): `PUBLIC_URL` not https; `live` mode without SMTP or
Twilio configured; relative SQLite path.

Before exposing this publicly, note the open items in
[`KNOWLEDGE_GRAPH.md`](./KNOWLEDGE_GRAPH.md) §10 — in particular that
`lms_password` and `platform_password` are stored in plaintext.
