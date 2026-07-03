import { capsule, endpoint, json, mutation, query, string, table, text } from "lakebed/server";

const FIRECRAWL_URL = "http://144.217.6.112:3002";

const SERVER_TOOL_DEFINITIONS = [
  { type: "function" as const, function: { name: "web_search", description: "Search the web for any topic. Returns titles, URLs, and descriptions. ALWAYS use this first before fetching URLs.", parameters: { type: "object", properties: { query: { type: "string", description: "Search query" }, limit: { type: "number", description: "Max results (default 5)" } }, required: ["query"] } } },
  { type: "function" as const, function: { name: "url_fetcher", description: "Fetch a URL and get clean readable content (markdown). Use after web_search to read pages you found.", parameters: { type: "object", properties: { url: { type: "string", description: "URL to fetch" } }, required: ["url"] } } },
  { type: "function" as const, function: { name: "http_request", description: "Make an HTTP request to any API endpoint. GET/POST/PUT/DELETE with custom headers and body.", parameters: { type: "object", properties: { url: { type: "string" }, method: { type: "string" }, headers: { type: "string" }, body: { type: "string" } }, required: ["url", "method"] } } },
  { type: "function" as const, function: { name: "date_time", description: "Get current date/time.", parameters: { type: "object", properties: { action: { type: "string" } }, required: ["action"] } } },
  { type: "function" as const, function: { name: "memory_save", description: "Save to persistent memory.", parameters: { type: "object", properties: { key: { type: "string" }, value: { type: "string" } }, required: ["key", "value"] } } },
  { type: "function" as const, function: { name: "memory_read", description: "Read from persistent memory.", parameters: { type: "object", properties: { key: { type: "string" } }, required: [] } } },
];

// ─── Firecrawl-powered tools ────────────────────────────────────────

async function firecrawlSearch(query: string, limit: number = 5): Promise<string> {
  try {
    const res = await fetch(`${FIRECRAWL_URL}/v1/search`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query, limit }),
    });
    const data = (await res.json()) as any;
    if (!data.success || !data.data?.length) return "No results found.";
    return data.data.map((r: any, i: number) =>
      `${i + 1}. ${r.title}\n   URL: ${r.url}\n   ${r.description || ""}`
    ).join("\n\n");
  } catch (e) {
    // Fallback to DuckDuckGo if Firecrawl is down
    return await duckDuckGoSearch(query);
  }
}

async function firecrawlScrape(url: string): Promise<string> {
  try {
    const res = await fetch(`${FIRECRAWL_URL}/v1/scrape`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url, formats: ["markdown"] }),
    });
    const data = (await res.json()) as any;
    if (data.success && data.data?.markdown) {
      return data.data.markdown.slice(0, 10000);
    }
    return "Failed to scrape URL.";
  } catch (e) {
    // Fallback to basic fetch
    return await basicFetch(url);
  }
}

async function duckDuckGoSearch(query: string): Promise<string> {
  const q = encodeURIComponent(query);
  const res = await fetch(`https://html.duckduckgo.com/html/?q=${q}`, { headers: { "User-Agent": "Mozilla/5.0" } });
  const html = await res.text();
  const r: string[] = [];
  const blocks = html.split('class="result ');
  for (let i = 1; i < blocks.length && r.length < 5; i++) {
    const b = blocks[i];
    const t = b.match(/class="result__a"[^>]*>([^<]*)</);
    const u = b.match(/class="result__url"[^>]*>([^<]*)</);
    const s = b.match(/class="result__snippet"[^>]*>([^<]*)</);
    if (t) r.push(`${t[1].trim()} — ${u?.[1]?.trim() || ""}\n${s?.[1]?.trim() || ""}`);
  }
  return r.length ? r.join("\n\n") : "No results.";
}

async function basicFetch(url: string): Promise<string> {
  const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" } });
  return (await res.text()).replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "").replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 8000);
}

// ─── Server tool executor ───────────────────────────────────────────

async function execServerTool(name: string, args: Record<string, any>, ctx?: any, agentId?: string): Promise<string> {
  try {
    if (name === "web_search") return await firecrawlSearch(args.query, args.limit || 5);
    if (name === "url_fetcher") return await firecrawlScrape(args.url);
    if (name === "http_request") {
      const opts: RequestInit = { method: args.method || "GET", headers: args.headers || {} };
      if (args.body && args.method !== "GET") opts.body = args.body;
      const res = await fetch(args.url, opts);
      const t = await res.text();
      let d: any; try { d = JSON.parse(t); } catch { d = t.slice(0, 5000); }
      return `Status: ${res.status}\n${typeof d === "string" ? d : JSON.stringify(d, null, 2)}`;
    }
    if (name === "date_time") return new Date().toISOString();
    if (name === "memory_save" && ctx && agentId) {
      const existing = ctx.db.memory.where("agentId", agentId).where("key", args.key).first();
      if (existing) ctx.db.memory.update(existing.id, { value: args.value });
      else ctx.db.memory.insert({ agentId, key: args.key, value: args.value, ownerId: ctx.auth.userId });
      return `Saved: ${args.key} = ${args.value}`;
    }
    if (name === "memory_read" && ctx && agentId) {
      if (args.key) { const e = ctx.db.memory.where("agentId", agentId).where("key", args.key).first(); return e?.value || "Not found."; }
      const all = ctx.db.memory.where("agentId", agentId).all();
      return all.length ? JSON.stringify(Object.fromEntries(all.map((m: any) => [m.key, m.value]))) : "No memories.";
    }
    return `Unknown tool: ${name}`;
  } catch (e) { return `Error: ${String(e)}`; }
}

// ─── Scheduler ──────────────────────────────────────────────────────

const SCHEDULE_INTERVALS: Record<string, number> = {
  "*/15 * * * *": 15 * 60 * 1000, "0 * * * *": 60 * 60 * 1000,
  "0 9 * * *": 24 * 60 * 60 * 1000, "0 9 * * 1": 7 * 24 * 60 * 60 * 1000,
  "0 1 1 * *": 30 * 24 * 60 * 60 * 1000,
};
const scheduleCache: Record<string, number> = {};

async function runScheduledAgents(ctx: any) {
  const agents = ctx.db.agents.where("ownerId", ctx.auth.userId).all();
  const now = Date.now();
  const results: any[] = [];

  for (const agent of agents) {
    if (!agent.schedule || !agent.apiKey) continue;
    const interval = SCHEDULE_INTERVALS[agent.schedule];
    if (!interval) continue;
    const lastRun = scheduleCache[agent.id] || 0;
    if (now - lastRun < interval) continue;
    scheduleCache[agent.id] = now;

    try {
      const memEntries = ctx.db.memory.where("agentId", agent.id).all();
      const mem: Record<string, string> = {};
      for (const m of memEntries) mem[m.key] = m.value;
      const memCtx = Object.keys(mem).length ? `\n\nYOUR MEMORY:\n${JSON.stringify(mem, null, 2)}` : "";

      const tools = (() => { try { return JSON.parse(agent.tools) as string[]; } catch { return [agent.tools]; } })();
      // web_search and url_fetcher are always available
      if (!tools.includes("web_search")) tools.push("web_search");
      if (!tools.includes("url_fetcher")) tools.push("url_fetcher");
      const serverTools = tools.filter((t: string) => ["web_search", "url_fetcher", "http_request", "date_time", "memory_save", "memory_read"].includes(t));
      const toolDefs = SERVER_TOOL_DEFINITIONS.filter((t) => serverTools.includes(t.function.name));

      const sys = `You are ${agent.role}.\nGoal: ${agent.goal}\n${agent.instructions}${memCtx}\n\nCRITICAL: NEVER guess URLs. Use web_search first to find real URLs. Chain: web_search -> url_fetcher -> analyze.\nExecute your scheduled task. Use tools and save findings to memory.`;
      const messages: any[] = [{ role: "system", content: sys }, { role: "user", content: "Execute your scheduled task now." }];

      for (let i = 0; i < 10; i++) {
        const oaiRes = await fetch("https://api.openai.com/v1/chat/completions", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${agent.apiKey}` },
          body: JSON.stringify({ model: "gpt-4o", messages, temperature: 0.7, max_tokens: 2000, tools: toolDefs.length ? toolDefs : undefined }),
        });
        if (!oaiRes.ok) break;
        const msg = (await oaiRes.json() as any).choices?.[0]?.message;
        if (!msg) break;
        messages.push(msg);
        if (msg.tool_calls?.length) {
          for (const tc of msg.tool_calls) {
            let args: Record<string, any>; try { args = JSON.parse(tc.function.arguments); } catch { args = {}; }
            const result = await execServerTool(tc.function.name, args, ctx, agent.id);
            messages.push({ role: "tool", tool_call_id: tc.id, content: result.slice(0, 4000) });
          }
        } else {
          ctx.db.runs.insert({ agentId: agent.id, input: "[scheduled]", output: msg.content || "No output", steps: "[]", status: "completed", ownerId: agent.ownerId });
          results.push({ agentId: agent.id, name: agent.name, status: "completed" });
          break;
        }
      }
    } catch (e) {
      results.push({ agentId: agent.id, name: agent.name, status: "error", error: String(e) });
    }
  }
  return json({ checked: agents.length, ran: results.length, results });
}

// ─── Capsule ────────────────────────────────────────────────────────

export default capsule({
  name: "agent-forge",

  schema: {
    agents: table({
      name: string(), description: string(), role: string(), goal: string(),
      instructions: string(), tools: string(), schedule: string().default(""),
      triggers: string().default("[]"), apiKey: string().default(""),
      status: string().default("ready"), ownerId: string(),
    }),
    runs: table({
      agentId: string(), input: string(), output: string(),
      steps: string().default("[]"), status: string().default("pending"), ownerId: string(),
    }),
    memory: table({
      agentId: string(), key: string(), value: string(), ownerId: string(),
    }),
  },

  queries: {
    agents: query((ctx) => ctx.db.agents.where("ownerId", ctx.auth.userId).orderBy("createdAt", "desc").all()),
    runs: query((ctx) => ctx.db.runs.where("ownerId", ctx.auth.userId).orderBy("createdAt", "desc").all()),
    memory: query((ctx) => ctx.db.memory.where("ownerId", ctx.auth.userId).all()),
  },

  mutations: {
    createAgent: mutation((ctx, name: string, description: string, role: string, goal: string, instructions: string, tools: string, schedule: string, triggers: string, apiKey: string) => {
      ctx.db.agents.insert({ name, description, role, goal, instructions, tools, schedule: schedule || "", triggers: triggers || "[]", apiKey: apiKey || "", status: "ready", ownerId: ctx.auth.userId });
    }),
    updateAgent: mutation((ctx, agentId: string, name: string, description: string, role: string, goal: string, instructions: string, tools: string, schedule: string, triggers: string, apiKey: string) => {
      const agent = ctx.db.agents.get(agentId);
      if (!agent || agent.ownerId !== ctx.auth.userId) return;
      ctx.db.agents.update(agentId, { name, description, role, goal, instructions, tools, schedule: schedule || "", triggers: triggers || "[]", apiKey: apiKey || "" });
    }),
    deleteAgent: mutation((ctx, agentId: string) => {
      const agent = ctx.db.agents.get(agentId);
      if (!agent || agent.ownerId !== ctx.auth.userId) return;
      ctx.db.agents.delete(agentId);
    }),
    saveRun: mutation((ctx, agentId: string, input: string, output: string, steps: string, status: string) => {
      ctx.db.runs.insert({ agentId, input, output, steps, status, ownerId: ctx.auth.userId });
    }),
    saveMemory: mutation((ctx, agentId: string, key: string, value: string) => {
      const existing = ctx.db.memory.where("agentId", agentId).where("key", key).first();
      if (existing) { ctx.db.memory.update(existing.id, { value }); }
      else { ctx.db.memory.insert({ agentId, key, value, ownerId: ctx.auth.userId }); }
    }),
    clearMemory: mutation((ctx, agentId: string) => {
      const entries = ctx.db.memory.where("agentId", agentId).all();
      for (const entry of entries) { ctx.db.memory.delete(entry.id); }
    }),
  },

  endpoints: {
    // Run agent via API (server-side, 15 iterations, Firecrawl-powered tools)
    runAgentApi: endpoint({ method: "POST", path: "/api/agents/:id/run" }, async (ctx, req) => {
      const url = new URL(req.headers.get("x-forwarded-url") || "http://x");
      const agentId = url.pathname.split("/")[3];
      const body = (await req.json()) as { input: string; apiKey?: string };
      const agent = ctx.db.agents.get(agentId);
      if (!agent) return json({ error: "Agent not found" }, { status: 404 });
      const key = body.apiKey || agent.apiKey;
      if (!key) return json({ error: "No API key." }, { status: 400 });

      const tools = (() => { try { return JSON.parse(agent.tools) as string[]; } catch { return [agent.tools]; } })();
      if (!tools.includes("web_search")) tools.push("web_search");
      if (!tools.includes("url_fetcher")) tools.push("url_fetcher");
      const serverTools = tools.filter((t) => ["web_search", "url_fetcher", "http_request", "date_time", "memory_save", "memory_read"].includes(t));
      const toolDefs = SERVER_TOOL_DEFINITIONS.filter((t) => serverTools.includes(t.function.name));

      const memEntries = ctx.db.memory.where("agentId", agentId).all();
      const mem: Record<string, string> = {};
      for (const m of memEntries) mem[m.key] = m.value;
      const memCtx = Object.keys(mem).length ? `\n\nYOUR MEMORY:\n${JSON.stringify(mem, null, 2)}` : "";

      const sys = `You are an AI agent.\n\nROLE: ${agent.role}\nGOAL: ${agent.goal}\nTOOLS: ${serverTools.join(", ")}\n\nINSTRUCTIONS:\n${agent.instructions}${memCtx}\n\nCRITICAL RULES:\n- NEVER GUESS URLs. Use web_search to find real URLs first.\n- Only use http_request with URLs from search results or user-provided URLs.\n- For prices, products, news, or any real-world data: START with web_search.\n- Chain tools: web_search -> get real URLs -> url_fetcher -> analyze.\n- Use memory_save to persist important findings.`;
      const messages: any[] = [{ role: "system", content: sys }, { role: "user", content: body.input }];
      const stepLog: any[] = [];

      for (let i = 0; i < 15; i++) {
        const oaiRes = await fetch("https://api.openai.com/v1/chat/completions", {
          method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
          body: JSON.stringify({ model: "gpt-4o", messages, temperature: 0.7, max_tokens: 3000, tools: toolDefs.length ? toolDefs : undefined }),
        });
        if (!oaiRes.ok) return json({ error: `OpenAI: ${await oaiRes.text()}` }, { status: 502 });
        const msg = (await oaiRes.json() as any).choices?.[0]?.message;
        if (!msg) return json({ error: "No response" }, { status: 500 });
        messages.push(msg);
        if (msg.tool_calls?.length) {
          for (const tc of msg.tool_calls) {
            let args: Record<string, any>; try { args = JSON.parse(tc.function.arguments); } catch { args = {}; }
            stepLog.push({ type: "tool_call", name: tc.function.name, args });
            const result = await execServerTool(tc.function.name, args, ctx, agentId);
            stepLog.push({ type: "tool_result", name: tc.function.name, result: result.slice(0, 2000) });
            messages.push({ role: "tool", tool_call_id: tc.id, content: result.slice(0, 4000) });
          }
        } else {
          const output = msg.content || "No output";
          ctx.db.runs.insert({ agentId, input: body.input, output, steps: JSON.stringify(stepLog), status: "completed", ownerId: agent.ownerId });
          let triggers: string[] = []; try { triggers = JSON.parse(agent.triggers); } catch {}
          return json({ output, steps: stepLog, status: "completed", triggered: triggers });
        }
      }
      return json({ output: "Max iterations reached", steps: stepLog, status: "timeout" });
    }),

    checkScheduler: endpoint({ method: "POST", path: "/api/scheduler/check" }, async (ctx) => { return await runScheduledAgents(ctx); }),
    heartbeat: endpoint({ method: "GET", path: "/api/scheduler/heartbeat" }, async (ctx) => { return await runScheduledAgents(ctx); }),

    webSearch: endpoint({ method: "POST", path: "/api/tools/web-search" }, async (_ctx, req) => {
      const body = (await req.json()) as { query: string; limit?: number };
      try {
        const result = await firecrawlSearch(body.query, body.limit || 8);
        return json({ results: result.split("\n\n").map((r) => { const lines = r.split("\n"); const titleLine = lines[0] || ""; const urlLine = lines.find((l) => l.includes("URL:")) || ""; const desc = lines.slice(2).join(" "); return { title: titleLine.replace(/^\d+\.\s*/, ""), url: urlLine.replace(/.*URL:\s*/, ""), snippet: desc }; }) });
      } catch (e) { return json({ error: String(e), results: [] }, { status: 500 }); }
    }),
    urlFetch: endpoint({ method: "POST", path: "/api/tools/url-fetch" }, async (_ctx, req) => {
      const body = (await req.json()) as { url: string };
      try { return json({ content: await firecrawlScrape(body.url) }); }
      catch (e) { return json({ error: String(e), content: "" }, { status: 500 }); }
    }),
    httpRequest: endpoint({ method: "POST", path: "/api/tools/http-request" }, async (_ctx, req) => {
      const body = (await req.json()) as { url: string; method: string; headers?: Record<string, string>; body?: string };
      try {
        const opts: RequestInit = { method: body.method || "GET", headers: body.headers || {} };
        if (body.body && body.method !== "GET") opts.body = body.body;
        const res = await fetch(body.url, opts);
        const t = await res.text();
        let data: any; try { data = JSON.parse(t); } catch { data = t.slice(0, 5000); }
        return json({ status: res.status, statusText: res.statusText, data });
      } catch (e) { return json({ error: String(e) }, { status: 500 }); }
    }),
  },
});
