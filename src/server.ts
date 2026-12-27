import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import type { ZodTypeAny } from "zod";

import { apiRequest } from "./api.js";
import { signIn, signOut, whoami } from "./auth.js";
import {
  adminBroadcastSchema,
  adminCancelSubscriptionSchema,
  adminDashboardSchema,
  adminDeleteUserSchema,
  adminExportSchema,
  adminGrantSubscriptionSchema,
  adminProvisionAccountSchema,
  adminRefundSchema,
  adminUpdateSubscriptionSchema,
  agentHistorySchema,
  campaignOrInputSchema,
  cancelSubscriptionSchema,
  checkoutSchema,
  createCampaignSchema,
  emptySchema,
  enterpriseEnquirySchema,
  getCampaignSchema,
  logAiUsageSchema,
  predictCallSchema,
  signInSchema,
} from "./schemas.js";

// ─────────────────────────────────────────────────────────────────────────
// Tool registry
// ─────────────────────────────────────────────────────────────────────────

const VERSION = "0.3.0";

interface ToolDef<S extends ZodTypeAny> {
  name: string;
  description: string;
  inputSchema: Tool["inputSchema"];
  zod: S;
  handler: (args: any) => Promise<unknown>;
}

const EMPTY_SCHEMA: Tool["inputSchema"] = {
  type: "object",
  properties: {},
  additionalProperties: false,
};

const AD_INPUT_SCHEMA = {
  type: "object",
  required: ["name", "platform", "objective", "budget", "duration", "audience", "creative"],
  properties: {
    name: { type: "string" },
    companyName: { type: "string" },
    agencyName: { type: "string" },
    platform: { type: "string" },
    objective: { type: "string" },
    budget: { type: ["number", "string"] },
    duration: { type: ["number", "string"] },
    audience: {
      type: "object",
      properties: {
        ageRange: { type: "string" },
        gender: { type: "string" },
        location: { type: "string" },
        interests: { type: "array", items: { type: "string" } },
      },
    },
    creative: {
      type: "object",
      required: ["copy"],
      properties: {
        headline: { type: "string" },
        copy: { type: "string", description: "Primary ad text" },
        cta: { type: "string", description: "Call to action, e.g. Shop Now, Learn More, Get Quote" },
        format: { type: "string", description: "Single Image, Video, Carousel or Story" },
        image: { type: "string", description: "Optional creative as a data URL" },
      },
    },
  },
} as const;

const PREDICT_CALL_SCHEMA: Tool["inputSchema"] = {
  type: "object",
  required: ["input"],
  properties: { input: AD_INPUT_SCHEMA },
};

const CAMPAIGN_OR_INPUT_SCHEMA: Tool["inputSchema"] = {
  type: "object",
  properties: {
    campaignId: { type: "string", description: "Saved campaign id from list_campaigns" },
    input: AD_INPUT_SCHEMA,
  },
};

interface Campaign {
  id: string;
  name?: string;
  companyName?: string;
  platform?: string;
  objective?: string;
  budget?: number | null;
  duration?: number | null;
  status?: string;
  dateSubmitted?: string;
  prediction?: Record<string, unknown>;
  formData?: Record<string, unknown>;
}

const getCampaign = (id: string) =>
  apiRequest<Campaign>(`/api/campaigns/${encodeURIComponent(id)}`);

/** Headline numbers only. get_campaign returns the full report. */
async function listCampaigns() {
  const rows = await apiRequest<Campaign[]>("/api/campaigns");
  const campaigns = rows.map(({ prediction, formData: _formData, ...c }) => ({
    ...c,
    overallScore: prediction?.overallScore ?? null,
    predictedROAS: prediction?.predictedROAS ?? null,
    predictedCTR: prediction?.predictedCTR ?? null,
    predictedCPA: prediction?.predictedCPA ?? null,
  }));
  return { count: campaigns.length, campaigns };
}

/** The API ignores campaignId, so load the saved campaign and send it as the input. */
async function runOnCampaign(endpoint: "agent" | "dco", args: { campaignId?: string; input?: unknown }) {
  const input = args.campaignId ? await getCampaign(args.campaignId) : args.input;
  return apiRequest("/api/predict", { method: "POST", body: { endpoint, input } });
}

const tools: Array<ToolDef<ZodTypeAny>> = [
  {
    name: "sign_in",
    description:
      "Sign in to AdsIQ via Supabase. Stores the JWT in memory and attaches it to every subsequent API call.",
    inputSchema: {
      type: "object",
      required: ["email", "password"],
      properties: {
        email: { type: "string", format: "email" },
        password: { type: "string" },
      },
    },
    zod: signInSchema,
    handler: async ({ email, password }) => signIn(email, password),
  },
  {
    name: "sign_out",
    description: "Clear the in-memory AdsIQ session.",
    inputSchema: EMPTY_SCHEMA,
    zod: emptySchema,
    handler: async () => signOut(),
  },
  {
    name: "whoami",
    description: "Return the currently signed-in AdsIQ user, or null.",
    inputSchema: EMPTY_SCHEMA,
    zod: emptySchema,
    handler: async () => whoami(),
  },
  {
    name: "predict_ad",
    description:
      "Score an ad with AdsIQ: overall score, predicted ROAS/CTR/CPA, strengths, weaknesses and an optimisation roadmap. Needs a plan with reports left. The result is not saved; pass it to create_campaign to keep it in the AdsIQ account.",
    inputSchema: PREDICT_CALL_SCHEMA,
    zod: predictCallSchema,
    handler: async ({ input }) =>
      apiRequest("/api/predict", { method: "POST", body: { endpoint: "predict", input } }),
  },
  {
    name: "run_agent",
    description:
      "Get AdsIQ's media-buying recommendations (pause, bid and budget changes) for a saved campaign or an ad. It does not change any live ad account.",
    inputSchema: CAMPAIGN_OR_INPUT_SCHEMA,
    zod: campaignOrInputSchema,
    handler: async (args) => runOnCampaign("agent", args),
  },
  {
    name: "generate_dco",
    description:
      "Generate three creative variations (image prompts) plus a creative audit for a saved campaign or an ad.",
    inputSchema: CAMPAIGN_OR_INPUT_SCHEMA,
    zod: campaignOrInputSchema,
    handler: async (args) => runOnCampaign("dco", args),
  },
  {
    name: "list_campaigns",
    description: "List the signed-in user's saved campaigns, newest first, with their predicted scores. GET /api/campaigns.",
    inputSchema: EMPTY_SCHEMA,
    zod: emptySchema,
    handler: async () => listCampaigns(),
  },
  {
    name: "get_campaign",
    description: "Fetch a single campaign by id. GET /api/campaigns/{id}.",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: { id: { type: "string" } },
    },
    zod: getCampaignSchema,
    handler: async ({ id }) => getCampaign(id),
  },
  {
    name: "create_campaign",
    description:
      "Save an ad and its prediction to the AdsIQ account. formData is the same object given to predict_ad and must include companyName; prediction is the result object predict_ad returned.",
    inputSchema: {
      type: "object",
      required: ["formData", "prediction"],
      properties: {
        formData: { type: "object" },
        prediction: { type: "object" },
      },
    },
    zod: createCampaignSchema,
    handler: async ({ formData, prediction }) =>
      apiRequest("/api/campaigns", {
        method: "POST",
        body: { ...formData, prediction },
      }),
  },
  {
    name: "get_agent_history",
    description:
      "Get autonomous agent run history. GET /api/agent/history?campaignId=&limit=.",
    inputSchema: {
      type: "object",
      properties: {
        campaignId: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 500 },
      },
    },
    zod: agentHistorySchema,
    handler: async ({ campaignId, limit }) =>
      apiRequest("/api/agent/history", {
        query: { campaignId, limit },
      }),
  },
  {
    name: "log_ai_usage",
    description: "Record AI token usage. POST /api/log-ai-usage.",
    inputSchema: {
      type: "object",
      required: ["prompt_tokens", "completion_tokens", "model"],
      properties: {
        endpoint: { type: "string", description: "What the tokens were used for" },
        campaignId: { type: "string" },
        prompt_tokens: { type: "integer", minimum: 0 },
        completion_tokens: { type: "integer", minimum: 0 },
        model: { type: "string" },
      },
    },
    zod: logAiUsageSchema,
    handler: async ({ campaignId, endpoint, ...usage }) =>
      apiRequest("/api/log-ai-usage", {
        method: "POST",
        body: { ...usage, endpoint: endpoint ?? "mcp", campaign_id: campaignId },
      }),
  },
  {
    name: "verify_subscription",
    description: "Return the signed-in user's subscription status. GET /api/verify-subscription.",
    inputSchema: EMPTY_SCHEMA,
    zod: emptySchema,
    handler: async () => apiRequest("/api/verify-subscription"),
  },
  {
    name: "cancel_subscription",
    description:
      "Cancel one of the signed-in user's Stripe subscriptions. Ask the user to confirm first. POST /api/cancel-subscription.",
    inputSchema: {
      type: "object",
      required: ["stripeSubscriptionId"],
      properties: { stripeSubscriptionId: { type: "string", description: "Stripe id, starts with sub_" } },
    },
    zod: cancelSubscriptionSchema,
    handler: async (args) =>
      apiRequest("/api/cancel-subscription", { method: "POST", body: args }),
  },
  {
    name: "create_checkout_session",
    description:
      "Create a Stripe checkout session for an AdsIQ plan. POST /api/create-checkout-session. Returns { url }.",
    inputSchema: {
      type: "object",
      required: ["planId"],
      properties: { planId: { type: "string", enum: ["professional", "pay_as_you_go"] } },
    },
    zod: checkoutSchema,
    handler: async ({ planId }) =>
      apiRequest("/api/create-checkout-session", {
        method: "POST",
        body: { planId },
      }),
  },
  {
    name: "enterprise_enquiry",
    description: "Submit an enterprise sales enquiry. POST /api/enterprise-enquiry.",
    inputSchema: {
      type: "object",
      required: ["name", "email", "company", "message"],
      properties: {
        name: { type: "string" },
        email: { type: "string", format: "email" },
        company: { type: "string" },
        message: { type: "string" },
      },
    },
    zod: enterpriseEnquirySchema,
    handler: async (args) =>
      apiRequest("/api/enterprise-enquiry", { method: "POST", body: args }),
  },
  {
    name: "list_agencies",
    description: "List agencies visible to the signed-in user. GET /api/agencies.",
    inputSchema: EMPTY_SCHEMA,
    zod: emptySchema,
    handler: async () => apiRequest("/api/agencies"),
  },

  // ── Admin tools (require an admin-role Supabase user) ──────────────────
  {
    name: "admin_dashboard",
    description:
      "Admin read-side metrics. GET /api/admin/dashboard?metric=<overview|revenue|ai-cost|usage|campaigns|system|inbox|audit>. For 'audit', optional limit/offset paginate the admin audit log.",
    inputSchema: {
      type: "object",
      properties: {
        metric: {
          type: "string",
          enum: ["overview", "revenue", "ai-cost", "usage", "campaigns", "system", "inbox", "audit"],
        },
        limit: { type: "integer", minimum: 1, maximum: 500 },
        offset: { type: "integer", minimum: 0 },
      },
    },
    zod: adminDashboardSchema,
    handler: async ({ metric, limit, offset }) =>
      apiRequest("/api/admin/dashboard", {
        query: { metric: metric ?? "overview", limit, offset },
      }),
  },
  {
    name: "admin_list_users",
    description:
      "List every AdsIQ user with plan, subscription, campaign count, and sign-in metadata. GET /api/admin/users.",
    inputSchema: EMPTY_SCHEMA,
    zod: emptySchema,
    handler: async () => apiRequest("/api/admin/users"),
  },
  {
    name: "admin_delete_user",
    description:
      "Permanently delete a Supabase auth user. DELETE /api/admin/users?userId=. The admin cannot delete themselves.",
    inputSchema: {
      type: "object",
      required: ["userId"],
      properties: { userId: { type: "string" } },
    },
    zod: adminDeleteUserSchema,
    handler: async ({ userId }) =>
      apiRequest("/api/admin/users", { method: "DELETE", query: { userId } }),
  },
  {
    name: "admin_grant_subscription",
    description:
      "Manually grant or overwrite a user's subscription (bypasses Stripe). POST /api/admin/subscription with { userId, planId, days?, notes? }.",
    inputSchema: {
      type: "object",
      required: ["userId", "planId"],
      properties: {
        userId: { type: "string" },
        planId: { type: "string", enum: ["pay_as_you_go", "professional", "enterprise"] },
        days: { type: "integer", minimum: 1 },
        notes: { type: "string" },
      },
    },
    zod: adminGrantSubscriptionSchema,
    handler: async (args) =>
      apiRequest("/api/admin/subscription", { method: "POST", body: args }),
  },
  {
    name: "admin_update_subscription",
    description:
      "Modify an existing subscription row. PATCH /api/admin/subscription with { subscriptionId, status?, planId?, periodEnd?, extendDays? }.",
    inputSchema: {
      type: "object",
      required: ["subscriptionId"],
      properties: {
        subscriptionId: { type: "string" },
        status: { type: "string" },
        planId: { type: "string" },
        periodEnd: { type: "string" },
        extendDays: { type: "integer", minimum: 1 },
      },
    },
    zod: adminUpdateSubscriptionSchema,
    handler: async (args) =>
      apiRequest("/api/admin/subscription", { method: "PATCH", body: args }),
  },
  {
    name: "admin_cancel_subscription_record",
    description:
      "Soft-cancel a subscription row (sets status='canceled'). DELETE /api/admin/subscription?id=<subscriptionId>.",
    inputSchema: {
      type: "object",
      required: ["subscriptionId"],
      properties: { subscriptionId: { type: "string" } },
    },
    zod: adminCancelSubscriptionSchema,
    handler: async ({ subscriptionId }) =>
      apiRequest("/api/admin/subscription", {
        method: "DELETE",
        query: { id: subscriptionId },
      }),
  },
  {
    name: "admin_refund",
    description:
      "Issue a Stripe refund. POST /api/admin/refund with { paymentIntentId? | sessionId?, amount? (USD), reason? }.",
    inputSchema: {
      type: "object",
      properties: {
        paymentIntentId: { type: "string" },
        sessionId: { type: "string" },
        amount: { type: "number", exclusiveMinimum: 0 },
        reason: { type: "string" },
      },
    },
    zod: adminRefundSchema,
    handler: async (args) =>
      apiRequest("/api/admin/refund", { method: "POST", body: args }),
  },
  {
    name: "admin_broadcast",
    description:
      "Send an email broadcast to a user audience. POST /api/admin/broadcast with { subject, body_html, body_text?, audience }. audience: all|professional|pay_as_you_go|active|inactive.",
    inputSchema: {
      type: "object",
      required: ["subject", "body_html", "audience"],
      properties: {
        subject: { type: "string" },
        body_html: { type: "string" },
        body_text: { type: "string" },
        audience: {
          type: "string",
          enum: ["all", "professional", "pay_as_you_go", "active", "inactive"],
        },
      },
    },
    zod: adminBroadcastSchema,
    handler: async (args) =>
      apiRequest("/api/admin/broadcast", { method: "POST", body: args }),
  },
  {
    name: "admin_list_broadcasts",
    description: "List past admin email broadcasts. GET /api/admin/broadcast.",
    inputSchema: EMPTY_SCHEMA,
    zod: emptySchema,
    handler: async () => apiRequest("/api/admin/broadcast"),
  },
  {
    name: "admin_export",
    description:
      "Export CSV of users|campaigns|revenue|usage|audit. GET /api/admin/export?type=<type>. Returns raw CSV text.",
    inputSchema: {
      type: "object",
      required: ["type"],
      properties: {
        type: {
          type: "string",
          enum: ["users", "campaigns", "revenue", "usage", "audit"],
        },
      },
    },
    zod: adminExportSchema,
    handler: async ({ type }) =>
      apiRequest("/api/admin/export", { query: { type } }),
  },
  {
    name: "admin_provision_account",
    description:
      "Create a pre-confirmed Supabase user and activate their subscription (no Stripe). POST /api/admin/provision-account with { email, password (>=8), plan: professional|pay_as_you_go, clientName? }.",
    inputSchema: {
      type: "object",
      required: ["email", "password", "plan"],
      properties: {
        email: { type: "string", format: "email" },
        password: { type: "string", minLength: 8 },
        plan: { type: "string", enum: ["professional", "pay_as_you_go"] },
        clientName: { type: "string" },
      },
    },
    zod: adminProvisionAccountSchema,
    handler: async (args) =>
      apiRequest("/api/admin/provision-account", { method: "POST", body: args }),
  },
];

/** Hints that let an AI app ask before running a tool that changes or removes something. */
const READ_ONLY = new Set([
  "whoami", "predict_ad", "run_agent", "generate_dco", "list_campaigns", "get_campaign",
  "get_agent_history", "verify_subscription", "list_agencies", "admin_dashboard",
  "admin_list_users", "admin_list_broadcasts", "admin_export",
]);
const DESTRUCTIVE = new Set([
  "cancel_subscription", "admin_delete_user", "admin_grant_subscription",
  "admin_update_subscription", "admin_cancel_subscription_record", "admin_refund", "admin_broadcast",
]);

const toolByName = new Map(tools.map((t) => [t.name, t] as const));

// ─────────────────────────────────────────────────────────────────────────
// MCP server factory
// ─────────────────────────────────────────────────────────────────────────

export function createServer(): Server {
  const server = new Server(
    { name: "adsiq-mcp", version: VERSION },
    { capabilities: { tools: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: tools.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema,
      annotations: { readOnlyHint: READ_ONLY.has(t.name), destructiveHint: DESTRUCTIVE.has(t.name) },
    })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const { name, arguments: rawArgs } = req.params;
    const def = toolByName.get(name);
    if (!def) {
      return {
        isError: true,
        content: [{ type: "text", text: `Unknown tool: ${name}` }],
      };
    }

    let parsedArgs: unknown;
    try {
      parsedArgs = def.zod.parse(rawArgs ?? {});
    } catch (err) {
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: `Invalid arguments for ${name}: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
      };
    }

    try {
      const result = await def.handler(parsedArgs as never);
      return {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        isError: true,
        content: [{ type: "text", text: msg }],
      };
    }
  });

  return server;
}

export { tools };
