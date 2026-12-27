# adsiq-mcp

An [MCP](https://modelcontextprotocol.io/) server for [AdsIQ](https://www.adsiq.com.au). Exposes the AdsIQ REST API — prediction, agentic orchestration, DCO, campaigns, and billing — as MCP tools you can call from Claude Desktop, Claude Code, or any other MCP-aware client.

This package is a **thin client**: it does not duplicate any AdsIQ business logic. It authenticates you against Supabase, holds the resulting JWT in memory, and proxies tool calls through to the AdsIQ Vercel deployment.

## Install

Needs Node 20 or newer. The package is not on npm yet, so install it from GitHub:

```bash
git clone https://github.com/MaazMedia/adsiq-mcp.git
cd adsiq-mcp
npm install        # also builds dist/
```

## Connect it to an AI app

Every app needs the same command and settings. Use the full path to your copy of the folder.

**Claude Code**

```bash
claude mcp add adsiq \
  -e ADSIQ_SUPABASE_URL=https://YOUR-PROJECT.supabase.co \
  -e ADSIQ_SUPABASE_ANON_KEY=YOUR_ANON_KEY \
  -- node /full/path/adsiq-mcp/dist/index.js
```

**Claude Desktop** (Settings, Developer, Edit Config) and **Cursor** (`~/.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "adsiq": {
      "command": "node",
      "args": ["/full/path/adsiq-mcp/dist/index.js"],
      "env": {
        "ADSIQ_SUPABASE_URL": "https://YOUR-PROJECT.supabase.co",
        "ADSIQ_SUPABASE_ANON_KEY": "YOUR_ANON_KEY",
        "ADSIQ_EMAIL": "you@example.com",
        "ADSIQ_PASSWORD": "your AdsIQ password"
      }
    }
  }
}
```

Restart the app afterwards. The password is stored as plain text in that file. To avoid that, leave out the last two lines and ask the AI to call `sign_in`; the password is then part of that chat.

ChatGPT and claude.ai in a browser cannot run a local program. They need the hosted server at `/mcp` on the AdsIQ website, documented in that repo's README.

## Configuration

Set these env vars before launching the server:

| Variable | Required | Default | Purpose |
|----------|----------|---------|---------|
| `ADSIQ_API_URL` | no | `https://www.adsiq.com.au` | Base URL of the AdsIQ deployment |
| `ADSIQ_SUPABASE_URL` | **yes** | — | Supabase project URL used for auth |
| `ADSIQ_SUPABASE_ANON_KEY` | **yes** | — | Supabase anon public key |
| `ADSIQ_EMAIL` | no | — | Optional auto sign-in email |
| `ADSIQ_PASSWORD` | no | — | Optional auto sign-in password |

If `ADSIQ_EMAIL` / `ADSIQ_PASSWORD` are set, the server signs in on startup; otherwise call the `sign_in` tool first.

## Try it

> List my AdsIQ campaigns and tell me which scored lowest. Then rewrite that ad and score the new version.

`predict_ad` needs an AdsIQ plan with reports left. It returns the score without saving it; `create_campaign` saves it to the account.

## Tools

| Tool | Description |
|------|-------------|
| `sign_in` | Sign in with email + password; stores the Supabase JWT in memory. |
| `sign_out` | Clear the in-memory session. |
| `whoami` | Return the currently signed-in user (or null). |
| `predict_ad` | Score an ad: overall score, ROAS/CTR/CPA, strengths, weaknesses, roadmap. Not saved. |
| `run_agent` | Media-buying recommendations for a saved campaign (`campaignId`) or a new ad (`input`). |
| `generate_dco` | Three creative variations and a creative audit, for a saved campaign or a new ad. |
| `list_campaigns` | Your saved campaigns with their predicted scores. |
| `get_campaign` | Fetch one campaign by id. |
| `create_campaign` | Save an ad and its prediction. |
| `get_agent_history` | Your 50 most recent campaigns with score, projected ROAS and status. |
| `log_ai_usage` | Record AI token usage against the signed-in account. |
| `verify_subscription` | Return the subscription status for the signed-in user. |
| `cancel_subscription` | Cancel a subscription by its Stripe id. |
| `create_checkout_session` | Create a Stripe checkout session for `professional` or `pay_as_you_go`. |
| `enterprise_enquiry` | Submit an enterprise sales enquiry. |
| `list_agencies` | List agencies visible to the signed-in user. |
| `admin_dashboard` | Admin read-side metrics (overview, revenue, ai-cost, usage, campaigns, system, inbox, audit). |
| `admin_list_users` | List every AdsIQ user with plan, subscription and campaign metadata. |
| `admin_delete_user` | Permanently delete a Supabase auth user. |
| `admin_grant_subscription` | Manually grant or overwrite a user's subscription (bypasses Stripe). |
| `admin_update_subscription` | Patch an existing subscription row (status, plan, period, extend days). |
| `admin_cancel_subscription_record` | Soft-cancel a subscription row by id. |
| `admin_refund` | Issue a Stripe refund by payment intent or checkout session. |
| `admin_broadcast` | Send an email broadcast to a user audience. |
| `admin_list_broadcasts` | List past admin email broadcasts. |
| `admin_export` | Export CSV of users / campaigns / revenue / usage / audit. |
| `admin_provision_account` | Create a pre-confirmed user and activate their subscription (no Stripe). |

### Admin tools

The `admin_*` tools call the server's `/api/admin/*` routes, which are guarded
by an admin-role check against the signed-in Supabase user. Signing in as a
normal user will cause every admin tool to return a `403 Forbidden` from the
upstream API. Grant the admin role in Supabase (user metadata) before using
these tools.

## Develop

```bash
npm install
npm run build
npm test       # real MCP client against a mock AdsIQ API
npm start
```

Dev with hot reload:

```bash
npm run dev
```

## License

MIT © 2026 Alexander / PresciaIQ
