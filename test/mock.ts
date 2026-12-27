import http from "node:http";
import type { AddressInfo } from "node:net";

export interface Call { method: string; path: string; auth?: string; body: any }

const USER = { id: "u1", email: "test@example.com", aud: "authenticated" };
const CAMPAIGN = {
  id: "c1", name: "Summer", companyName: "Acme", platform: "Meta", objective: "Sales", budget: 5000, duration: 30,
  status: "complete", dateSubmitted: "2026-12-01", prediction: { overallScore: 81, predictedROAS: 3.2, predictedCTR: 1.9, predictedCPA: 24 },
  formData: { creative: { headline: "Hi", copy: "Buy now", cta: "Shop Now", format: "Video" } },
};

/** Stands in for Supabase sign-in and the AdsIQ API. Rejects what the real API rejects. */
export async function startMock() {
  const calls: Call[] = [];
  let tokens = 0;
  const flags = { expireNext: false };
  const server = http.createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const path = new URL(req.url!, "http://x").pathname;
    const body = raw ? JSON.parse(raw) : undefined;
    const send = (status: number, data: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(data));
    };
    if (path.startsWith("/auth/v1/token")) {
      tokens += 1;
      return send(200, { access_token: `token-${tokens}`, refresh_token: "r", token_type: "bearer", expires_in: 3600, user: USER });
    }
    calls.push({ method: req.method!, path, auth: req.headers.authorization, body });
    if (flags.expireNext) { flags.expireNext = false; return send(401, { error: "Invalid or expired session" }); }
    if (!req.headers.authorization) return send(401, { error: "Missing Authorization header" });
    if (path === "/api/campaigns" && req.method === "GET") return send(200, [CAMPAIGN]);
    if (path === "/api/campaigns/c1") return send(200, CAMPAIGN);
    if (path === "/api/campaigns") {
      const ok = body.name && body.companyName && body.platform && body.objective;
      return ok ? send(200, { id: "c2", ...body }) : send(400, { error: "Missing required fields: name, companyName, platform, objective" });
    }
    if (path === "/api/predict") return send(200, { result: { overallScore: 77 }, usage: {} });
    return send(200, { ok: true });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, calls, flags, close: () => server.close() };
}
