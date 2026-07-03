import {
  Link, Route, Router, Routes, SignInWithGoogle, signOut,
  useAuth, useMutation, useQuery,
} from "lakebed/client";
import { useState, useEffect, useRef } from "preact/hooks";
import type { Agent, AgentConfig, MemoryEntry, Run } from "../shared/types";

type ToolStep = { id: string; type: string; name?: string; args?: string; result?: string; message?: string; timestamp: number; };

// ─── 15 Tool Definitions ────────────────────────────────────────────

const TOOL_DEFINITIONS = [
  { type: "function" as const, function: { name: "code_interpreter", description: "Execute JavaScript code. Calculations, data processing, logic, string manipulation. Last expression returned. console.log captured.", parameters: { type: "object", properties: { code: { type: "string", description: "JavaScript code" } }, required: ["code"] } } },
  { type: "function" as const, function: { name: "web_search", description: "Search the web. Returns titles, URLs, snippets. Use for research, news, facts.", parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] } } },
  { type: "function" as const, function: { name: "url_fetcher", description: "Fetch and read a URL's text content. Use for articles, docs, APIs.", parameters: { type: "object", properties: { url: { type: "string" }, maxLength: { type: "number" } }, required: ["url"] } } },
  { type: "function" as const, function: { name: "http_request", description: "Make HTTP request to any API. GET/POST/PUT/DELETE. Returns status, data, headers.", parameters: { type: "object", properties: { url: { type: "string" }, method: { type: "string" }, headers: { type: "string" }, body: { type: "string" } }, required: ["url", "method"] } } },
  { type: "function" as const, function: { name: "json_processor", description: "Parse, filter, transform JSON. Variable 'data' holds parsed JSON.", parameters: { type: "object", properties: { data: { type: "string" }, code: { type: "string" } }, required: ["data", "code"] } } },
  { type: "function" as const, function: { name: "csv_parser", description: "Parse CSV into structured data. Variable 'rows' holds array of objects.", parameters: { type: "object", properties: { csv: { type: "string" }, analysis: { type: "string" } }, required: ["csv"] } } },
  { type: "function" as const, function: { name: "text_analyzer", description: "Analyze text: word count, entity extraction (emails, URLs, numbers), keywords.", parameters: { type: "object", properties: { text: { type: "string" }, analysis: { type: "string" } }, required: ["text"] } } },
  { type: "function" as const, function: { name: "summarizer", description: "Summarize long text into key points.", parameters: { type: "object", properties: { text: { type: "string" }, maxPoints: { type: "number" } }, required: ["text"] } } },
  { type: "function" as const, function: { name: "data_visualizer", description: "Generate chart-ready JSON from data.", parameters: { type: "object", properties: { data: { type: "string" }, chartType: { type: "string" }, config: { type: "string" } }, required: ["data", "chartType"] } } },
  { type: "function" as const, function: { name: "date_time", description: "Get current date/time, parse dates, calculate durations.", parameters: { type: "object", properties: { action: { type: "string" }, input: { type: "string" }, input2: { type: "string" } }, required: ["action"] } } },
  { type: "function" as const, function: { name: "email_composer", description: "Draft professional emails with appropriate tone.", parameters: { type: "object", properties: { to: { type: "string" }, subject: { type: "string" }, keyPoints: { type: "string" }, tone: { type: "string" } }, required: ["subject", "keyPoints"] } } },
  // ─── NEW: Memory tools ────────────────────────────────────────
  { type: "function" as const, function: { name: "memory_save", description: "Save information to persistent memory. Use to remember facts, results, preferences across runs. Key-value store per agent.", parameters: { type: "object", properties: { key: { type: "string", description: "Memory key (e.g. 'last_stock_price', 'user_preference')" }, value: { type: "string", description: "Value to store" } }, required: ["key", "value"] } } },
  { type: "function" as const, function: { name: "memory_read", description: "Read from persistent memory. Returns the value for a key, or all memories if no key given.", parameters: { type: "object", properties: { key: { type: "string", description: "Memory key to read (omit to list all)" } }, required: [] } } },
  // ─── NEW: Action tools ────────────────────────────────────────
  { type: "function" as const, function: { name: "webhook_caller", description: "Fire a webhook URL with JSON payload. Use to trigger external systems, Zapier, IFTTT, custom endpoints.", parameters: { type: "object", properties: { url: { type: "string", description: "Webhook URL" }, payload: { type: "string", description: "JSON payload to send" } }, required: ["url"] } } },
  { type: "function" as const, function: { name: "slack_poster", description: "Post a message to a Slack channel via webhook URL.", parameters: { type: "object", properties: { webhookUrl: { type: "string", description: "Slack incoming webhook URL" }, message: { type: "string", description: "Message text" } }, required: ["webhookUrl", "message"] } } },
  { type: "function" as const, function: { name: "discord_poster", description: "Post a message to a Discord channel via webhook URL.", parameters: { type: "object", properties: { webhookUrl: { type: "string", description: "Discord webhook URL" }, message: { type: "string", description: "Message content" } }, required: ["webhookUrl", "message"] } } },
];

// ─── Tool Execution ─────────────────────────────────────────────────

function runJS(code: string): string {
  const logs: string[] = [];
  const oL = console.log, oW = console.warn, oE = console.error;
  console.log = (...a: any[]) => logs.push(a.map(String).join(" "));
  console.warn = (...a: any[]) => logs.push("[w] " + a.map(String).join(" "));
  console.error = (...a: any[]) => logs.push("[e] " + a.map(String).join(" "));
  try {
    const r = new Function(`"use strict";\n${code}`)();
    return (logs.length ? logs.join("\n") + "\n" : "") + (typeof r === "object" ? JSON.stringify(r, null, 2) : String(r ?? ""));
  } catch (e) { return (logs.length ? logs.join("\n") + "\n" : "") + `Error: ${String(e)}`; }
  finally { console.log = oL; console.warn = oW; console.error = oE; }
}

function parseCSV(csv: string): Record<string, string>[] {
  const lines = csv.trim().split("\n");
  if (lines.length < 2) return [];
  const h = lines[0].split(",").map((v) => v.trim().replace(/^"|"$/g, ""));
  return lines.slice(1).map((l) => { const v = l.split(",").map((x) => x.trim().replace(/^"|"$/g, "")); const r: Record<string, string> = {}; h.forEach((k, i) => (r[k] = v[i] || "")); return r; });
}

function analyzeText(text: string, type: string): string {
  const words = text.split(/\s+/).filter(Boolean);
  const sentences = text.split(/[.!?]+/).filter(Boolean);
  const emails = text.match(/[\w.-]+@[\w.-]+\.\w+/g) || [];
  const urls = text.match(/https?:\/\/[^\s]+/g) || [];
  const numbers = text.match(/\b\d+\.?\d*\b/g) || [];
  const stats = { chars: text.length, words: words.length, sentences: sentences.length, avgWordLen: words.length ? (words.reduce((s, w) => s + w.length, 0) / words.length).toFixed(1) : 0 };
  if (type === "stats") return JSON.stringify(stats, null, 2);
  if (type === "extract") return JSON.stringify({ emails, urls, numbers: numbers.slice(0, 20) }, null, 2);
  const stop = new Set(["the","a","an","is","are","was","were","be","been","have","has","had","do","does","did","will","would","could","should","may","might","shall","can","to","of","in","for","on","with","at","by","from","as","into","through","during","before","after","and","but","or","not","so","both","each","every","all","any","few","more","most","other","some","such","no","only","own","same","than","too","very","just","that","this","these","those","it","its","i","me","my","we","our","you","your","he","him","his","she","her","they","them","their","what","which","who","when","where","why","how","if","about","up"]);
  const freq: Record<string, number> = {};
  words.forEach((w) => { const l = w.toLowerCase().replace(/[^a-z]/g, ""); if (l.length > 2 && !stop.has(l)) freq[l] = (freq[l] || 0) + 1; });
  const kw = Object.entries(freq).sort((a, b) => b[1] - a[1]).slice(0, 15);
  return JSON.stringify({ stats, emails, urls, keywords: Object.fromEntries(kw) }, null, 2);
}

// Memory store (client-side cache, synced with server)
let memoryCache: Record<string, Record<string, string>> = {};

async function executeTool(name: string, args: Record<string, any>, agentId?: string, saveMemoryMutation?: any): Promise<string> {
  switch (name) {
    case "code_interpreter": return runJS(args.code);
    case "json_processor": return runJS(`const data = ${args.data};\n${args.code}`);
    case "csv_parser": { const rows = parseCSV(args.csv); if (args.analysis) try { return JSON.stringify(new Function("rows", `"use strict";\n${args.analysis}`)(rows), null, 2); } catch (e) { return `Error: ${String(e)}`; } return JSON.stringify(rows.slice(0, 50), null, 2); }
    case "text_analyzer": return analyzeText(args.text, args.analysis || "all");
    case "summarizer": { const s = args.text.split(/[.!?]+/).filter((x: string) => x.trim().length > 20); return s.slice(0, args.maxPoints || 5).map((x: string, i: number) => `${i + 1}. ${x.trim()}`).join("\n"); }
    case "data_visualizer": try { const d = JSON.parse(args.data); return JSON.stringify({ type: args.chartType, labels: Array.isArray(d) ? d.map((x: any) => x.label || x.name || Object.values(x)[0]) : Object.keys(d), values: Array.isArray(d) ? d.map((x: any) => x.value || x.count || Object.values(x)[1]) : Object.values(d) }, null, 2); } catch (e) { return `Error: ${String(e)}`; }
    case "date_time": { const n = new Date(); if (args.action === "now") return n.toISOString(); if (args.action === "parse") return new Date(args.input).toISOString(); if (args.action === "diff") { const d = new Date(args.input2).getTime() - new Date(args.input).getTime(); return `${d}ms (${Math.round(d / 86400000)} days)`; } return n.toISOString(); }
    case "email_composer": return `${args.tone === "casual" ? "Hey" : "Dear"} ${args.to || "there"},\n\n${args.keyPoints}\n\nBest regards`;
    // Memory tools
    case "memory_save": {
      if (agentId && saveMemoryMutation) {
        await saveMemoryMutation(agentId, args.key, args.value);
        if (!memoryCache[agentId]) memoryCache[agentId] = {};
        memoryCache[agentId][args.key] = args.value;
        return `Saved: ${args.key} = ${args.value}`;
      }
      return "Memory not available";
    }
    case "memory_read": {
      if (!agentId) return "Memory not available";
      const mem = memoryCache[agentId] || {};
      if (args.key) return mem[args.key] || `No memory found for key: ${args.key}`;
      return Object.keys(mem).length ? JSON.stringify(mem, null, 2) : "No memories stored yet.";
    }
    // Action tools
    case "webhook_caller": case "slack_poster": case "discord_poster":
      return await executeServerTool(name, args);
    // Server tools
    case "web_search": case "url_fetcher": case "http_request":
      return await executeServerTool(name, args);
    default: return `Unknown tool: ${name}`;
  }
}

async function executeServerTool(name: string, args: Record<string, any>): Promise<string> {
  const endpoints: Record<string, string> = { web_search: "/api/tools/web-search", url_fetcher: "/api/tools/url-fetch", http_request: "/api/tools/http-request" };
  // Webhook/action tools use http_request endpoint
  if (name === "webhook_caller" || name === "slack_poster" || name === "discord_poster") {
    const url = name === "webhook_caller" ? args.url : args.webhookUrl;
    const payload = name === "webhook_caller" ? (args.payload || "{}") : JSON.stringify({ text: args.message });
    try {
      const r = await fetch(endpoints.http_request, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url, method: "POST", headers: { "Content-Type": "application/json" }, body: payload }) });
      const d = await r.json() as any;
      return d.error ? `Error: ${d.error}` : `Status: ${d.status} — webhook fired successfully`;
    } catch (e) { return `Failed: ${String(e)}`; }
  }
  try {
    const r = await fetch(endpoints[name], { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(args) });
    const d = await r.json() as any;
    if (name === "web_search") return d.results?.length ? d.results.map((r: any, i: number) => `${i + 1}. ${r.title}\n   ${r.url}\n   ${r.snippet}`).join("\n\n") : "No results.";
    if (name === "url_fetcher") return d.error ? `Error: ${d.error}` : (d.content || "Empty.");
    if (name === "http_request") return d.error ? `Error: ${d.error}` : `Status: ${d.status}\n${typeof d.data === "string" ? d.data : JSON.stringify(d.data, null, 2)}`;
    return JSON.stringify(d);
  } catch (e) { return `${name} failed: ${String(e)}`; }
}

// ─── BYOK ───────────────────────────────────────────────────────────

function getApiKey(): string | null { return typeof window === "undefined" ? null : localStorage.getItem("agentforge_openai_key"); }
function setApiKey(key: string) { localStorage.setItem("agentforge_openai_key", key); }
function clearApiKey() { localStorage.removeItem("agentforge_openai_key"); }

// ─── OpenAI ─────────────────────────────────────────────────────────

type ChatMsg = { role: string; content: string | null; tool_calls?: any[]; tool_call_id?: string };

async function callOpenAI(messages: ChatMsg[], apiKey: string, tools?: any[]): Promise<any> {
  const body: any = { model: "gpt-4o", messages, temperature: 0.7, max_tokens: 3000 };
  if (tools?.length) body.tools = tools;
  const r = await fetch("https://api.openai.com/v1/chat/completions", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`OpenAI (${r.status}): ${await r.text()}`);
  return r.json();
}

// ─── Meta-Agent ─────────────────────────────────────────────────────

async function generateConfig(desc: string, apiKey: string): Promise<AgentConfig> {
  const d = await callOpenAI([{ role: "system", content: `You are an expert AI agent architect. Design a production-ready agent.

Respond with ONLY valid JSON:
{ "name": "2-3 word name", "description": "one line", "role": "specific role", "goal": "one sentence outcome", "instructions": "step-by-step instructions with tool usage details", "tools": ["tool1", "tool2"] }

Available tools (15 total):
- code_interpreter: Run JS for calculations, data processing, logic
- web_search: Search the web for current info
- url_fetcher: Read webpage content
- http_request: Make API calls (GET/POST/PUT/DELETE)
- json_processor: Parse/filter/transform JSON
- csv_parser: Parse CSV and analyze tabular data
- text_analyzer: Word count, entity extraction, keywords
- summarizer: Condense text into key points
- data_visualizer: Generate chart-ready data
- date_time: Current time, parse dates, durations
- email_composer: Draft professional emails
- memory_save: Save information persistently (persists across runs)
- memory_read: Read saved information
- webhook_caller: Fire webhooks to external systems
- slack_poster: Post to Slack via webhook
- discord_poster: Post to Discord via webhook

Pick 2-5 tools. Memory tools are powerful — use them when an agent needs to track state, remember past results, or build up knowledge over time. Action tools (webhook/slack/discord) are for agents that need to notify or trigger external systems.` }, { role: "user", content: desc }], apiKey);
  const c = d.choices[0]?.message?.content;
  if (!c) throw new Error("Empty response");
  return JSON.parse(c) as AgentConfig;
}

// ─── Agent Loop ─────────────────────────────────────────────────────

async function runAgentLoop(agent: Agent, input: string, apiKey: string, onStep: (s: ToolStep) => void, memoryMut?: any): Promise<string> {
  let tools: string[]; try { tools = JSON.parse(agent.tools); } catch { tools = [agent.tools]; }
  // web_search and url_fetcher are ALWAYS available — they're foundational
  if (!tools.includes("web_search")) tools.push("web_search");
  if (!tools.includes("url_fetcher")) tools.push("url_fetcher");
  const agentTools = TOOL_DEFINITIONS.filter((t) => tools.includes(t.function.name));

  // Load memory for this agent
  const mem = memoryCache[agent.id] || {};
  const memContext = Object.keys(mem).length ? `\n\nYOUR MEMORY (persisted from past runs):\n${JSON.stringify(mem, null, 2)}` : "";

  const sys = `You are an AI agent.

ROLE: ${agent.role}
GOAL: ${agent.goal}
TOOLS: ${tools.join(", ")}

INSTRUCTIONS:
${agent.instructions}
${memContext}

RULES:
1. USE YOUR TOOLS. Don't describe what you'd do — actually do it.
2. NEVER GUESS URLs. Always use web_search to find real URLs first. Only use http_request with URLs you found from search results or that the user explicitly provided.
3. Think step by step. Explain why you're using each tool.
4. Chain tools: web_search → get real URLs → url_fetcher/http_request → process results.
5. Use memory_save to persist important findings for future runs.
6. Use memory_read to check what you learned previously.
7. If a tool fails, try an alternative approach (different search query, different URL).
8. Use action tools (webhook/slack/discord) to deliver results to external systems.
9. For price checks, product searches, or any real-world data: ALWAYS start with web_search.`;

  const messages: ChatMsg[] = [{ role: "system", content: sys }, { role: "user", content: input }];
  const MAX = 25; let stepCount = 0;

  for (let i = 0; i < MAX; i++) {
    onStep({ id: `t-${i}`, type: "reasoning", message: i === 0 ? "Analyzing your request..." : "Processing results...", timestamp: Date.now() });
    const d = await callOpenAI(messages, apiKey, agentTools.length ? agentTools : undefined);
    const msg = d.choices[0]?.message;
    if (!msg) throw new Error("No response");
    messages.push(msg as ChatMsg);
    if (msg.content && msg.tool_calls?.length) onStep({ id: `r-${i}`, type: "reasoning", message: msg.content, timestamp: Date.now() });

    if (msg.tool_calls?.length) {
      for (const tc of msg.tool_calls) {
        stepCount++;
        let fnArgs: Record<string, any>; try { fnArgs = JSON.parse(tc.function.arguments); } catch { fnArgs = {}; }
        onStep({ id: `c-${tc.id}`, type: "tool_call", name: tc.function.name, args: JSON.stringify(fnArgs, null, 2), timestamp: Date.now() });
        const result = await executeTool(tc.function.name, fnArgs, agent.id, memoryMut);
        const trunc = result.length > 4000 ? result.slice(0, 4000) + "\n...(truncated)" : result;
        onStep({ id: `x-${tc.id}`, type: "tool_result", name: tc.function.name, result: trunc, timestamp: Date.now() });
        messages.push({ role: "tool", tool_call_id: tc.id, content: trunc });
      }
    } else {
      onStep({ id: `f-${i}`, type: "final", message: `Done in ${stepCount} tool calls`, timestamp: Date.now() });
      return msg.content || "No response.";
    }
  }
  return "Max iterations reached.";
}

// ─── Templates ──────────────────────────────────────────────────────

const TEMPLATES = [
  { name: "Morning Briefing", description: "Runs daily: searches news on your topics, summarizes top stories, posts a curated digest to Slack/Discord. You wake up to a briefing.", role: "Daily Briefing Curator", goal: "Produce a concise daily news briefing on configured topics", instructions: "1. Search the web for recent news on the configured topics\n2. Fetch and read the top 5 most relevant articles\n3. Summarize each article in 2-3 sentences with key takeaway\n4. Format as a clean briefing: topic, headline, summary, link\n5. Save to memory what you covered to avoid duplicates tomorrow\n6. Post the digest to the configured Slack/Discord webhook", tools: ["web_search", "url_fetcher", "summarizer", "slack_poster", "discord_poster", "memory_save", "memory_read"] },
  { name: "Price Monitor", description: "Checks product/API prices on a schedule, compares with previous data, alerts via webhook when price crosses your threshold.", role: "Price Tracking Agent", goal: "Monitor prices and alert when they hit target thresholds", instructions: "1. Use http_request to check the product/API price endpoint\n2. Read your memory for the previous price and threshold\n3. Compare current vs previous price\n4. If price dropped below threshold or changed significantly, fire the webhook alert with details\n5. Save current price and timestamp to memory\n6. If no change, just log 'no change' to memory", tools: ["http_request", "json_processor", "memory_read", "memory_save", "webhook_caller"] },
  { name: "API Health Monitor", description: "Pings multiple API endpoints every 15 min, tracks response times in memory, alerts if any go down.", role: "DevOps Health Monitor", goal: "Monitor API endpoints and alert on failures or degraded performance", instructions: "1. Make HTTP GET requests to each configured endpoint\n2. Record status code and response for each\n3. Read memory for previous status of each endpoint\n4. Compare: if an endpoint went from 200 to non-200, fire the webhook alert\n5. Save current status, response code, and timestamp to memory\n6. If all healthy, save 'all systems healthy' with timestamp", tools: ["http_request", "memory_read", "memory_save", "webhook_caller", "date_time"] },
  { name: "Research Pipeline", description: "Deep research agent that chains with a summarizer. Output feeds into downstream agents automatically via pipeline triggers.", role: "Research Specialist", goal: "Produce comprehensive research reports with sourced findings", instructions: "1. Break the research question into 3-5 sub-questions\n2. Search the web for each sub-question\n3. Fetch and read the top 3 articles per sub-question\n4. Cross-reference facts across sources\n5. Save key findings to memory for future reference\n6. Compile into structured report: overview, findings, sources\n7. The output will automatically feed into downstream pipeline agents", tools: ["web_search", "url_fetcher", "summarizer", "text_analyzer", "memory_save"] },
  { name: "GitHub Trending", description: "Checks GitHub trending page hourly, finds new repos in your interest area, saves to memory, posts weekly summary.", role: "Open Source Scout", goal: "Track trending GitHub repositories and surface interesting new projects", instructions: "1. Fetch the GitHub trending page for your configured language/topic\n2. Extract repo names, descriptions, stars, and languages\n3. Read memory for previously seen repos\n4. Identify NEW repos that weren't in your last check\n5. Save all current repos to memory\n6. If there are notable new repos (100+ stars), format a summary and post to Discord/Slack", tools: ["url_fetcher", "text_analyzer", "memory_read", "memory_save", "discord_poster"] },
  { name: "Content Curator", description: "Monitors multiple sources (HN, Reddit, Product Hunt), deduplicates with memory, curates the best content daily.", role: "Content Curation Manager", goal: "Find and curate the best content across multiple platforms", instructions: "1. Search for today's top posts across HN, Reddit, and Product Hunt\n2. Fetch each interesting link and read the content\n3. Read memory for all previously curated links (avoid duplicates)\n4. Score each piece by relevance and quality\n5. Save curated links to memory\n6. Post the top 10 curated items to Slack with one-line summaries", tools: ["web_search", "url_fetcher", "summarizer", "memory_read", "memory_save", "slack_poster"] },
];

// ─── Scheduler ──────────────────────────────────────────────────────

function useScheduler(agents: Agent[] | undefined, apiKey: string | null) {
  const saveRun = useMutation<[string, string, string, string, string], void>("saveRun");
  const saveMemory = useMutation<[string, string, string], void>("saveMemory");

  useEffect(() => {
    if (!agents?.length || !apiKey) return;
    // Client-side scheduler: check every 60 seconds
    const interval = setInterval(async () => {
      const now = Date.now();
      for (const agent of agents) {
        if (!agent.schedule || !agent.apiKey) continue;
        const intervals: Record<string, number> = { "*/15 * * * *": 900000, "0 * * * *": 3600000, "0 9 * * *": 86400000, "0 9 * * 1": 604800000, "0 1 1 * *": 2592000000 };
        const interval_ms = intervals[agent.schedule] || 0;
        if (!interval_ms) continue;
        const lastRun = parseInt(localStorage.getItem(`sched_${agent.id}`) || "0");
        if (now - lastRun < interval_ms) continue;
        localStorage.setItem(`sched_${agent.id}`, String(now));
        try {
          const result = await runAgentLoop(agent, "Execute your scheduled task now.", agent.apiKey, () => {}, saveMemory);
          await saveRun(agent.id, "[scheduled]", result, "[]", "completed");
        } catch (e) {
          await saveRun(agent.id, "[scheduled]", String(e), "[]", "failed");
        }
      }
    }, 60000);
    // Also ping the server heartbeat endpoint for server-side scheduling
    const heartbeat = setInterval(() => { fetch("/api/scheduler/heartbeat").catch(() => {}); }, 120000);
    return () => { clearInterval(interval); clearInterval(heartbeat); };
  }, [agents, apiKey]);
}

// ─── Settings ───────────────────────────────────────────────────────

function Settings({ apiKey, onKeyChange }: { apiKey: string | null; onKeyChange: (k: string | null) => void }) {
  const [input, setInput] = useState(apiKey || "");
  const [saved, setSaved] = useState(false);
  return (
    <div className="mx-auto max-w-xl">
      <h2 className="mb-2 text-xl font-bold">Settings</h2>
      <p className="mb-6 text-sm text-neutral-500">Your API key stays in your browser. For scheduled agents and API endpoints, it's stored per-agent on the server.</p>
      <div className="rounded-xl border border-neutral-800 bg-neutral-950 p-6">
        <label className="mb-2 block text-xs font-medium uppercase tracking-wider text-neutral-500">OpenAI API Key</label>
        <input className="mb-4 w-full rounded-lg border border-neutral-700 bg-black px-4 py-3 text-sm text-white placeholder-neutral-600 outline-none focus:border-neutral-500 transition font-mono" type="password" placeholder="sk-..." value={input} onInput={(e) => setInput(e.currentTarget.value)} />
        <div className="flex gap-3">
          <button className="flex-1 rounded-lg bg-white py-2.5 font-semibold text-black transition hover:bg-neutral-200 disabled:opacity-40" type="button" disabled={!input.trim()} onClick={() => { if (input.trim()) { setApiKey(input.trim()); onKeyChange(input.trim()); setSaved(true); setTimeout(() => setSaved(false), 2000); } }}>{saved ? "Saved ✓" : "Save Key"}</button>
          {apiKey && <button className="rounded-lg border border-neutral-700 px-4 py-2.5 text-sm text-neutral-400 hover:text-white transition" type="button" onClick={() => { clearApiKey(); onKeyChange(null); setInput(""); }}>Clear</button>}
        </div>
        {apiKey && <p className="mt-3 text-xs text-green-500">Key: {apiKey.slice(0, 7)}...{apiKey.slice(-4)}</p>}
      </div>
      <div className="mt-6 rounded-xl border border-neutral-800 bg-neutral-950 p-6">
        <h3 className="mb-3 text-sm font-bold">Tools ({TOOL_DEFINITIONS.length})</h3>
        <div className="grid grid-cols-2 gap-1">
          {TOOL_DEFINITIONS.map((t) => <div key={t.function.name} className="flex items-center gap-2"><span className="h-1.5 w-1.5 rounded-full bg-green-500" /><span className="text-xs font-mono text-neutral-500">{t.function.name}</span></div>)}
        </div>
      </div>
    </div>
  );
}

// ─── Dashboard ──────────────────────────────────────────────────────

function Dashboard({ apiKey, onNavigate }: { apiKey: string | null; onNavigate: (v: string) => void }) {
  const agents = useQuery<Agent[]>("agents");
  const runs = useQuery<Run[]>("runs");
  const memory = useQuery<MemoryEntry[]>("memory");
  const [view, setView] = useState<"all" | "create" | "templates">("all");
  const [now, setNow] = useState(Date.now());

  useScheduler(agents, apiKey);

  // Load memory cache
  useEffect(() => {
    if (memory) {
      const cache: Record<string, Record<string, string>> = {};
      for (const m of memory) { if (!cache[m.agentId]) cache[m.agentId] = {}; cache[m.agentId][m.key] = m.value; }
      memoryCache = cache;
    }
  }, [memory]);

  // Tick every second for countdown timers
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);

  // Auto-refresh queries every 30 seconds
  const [refreshKey, setRefreshKey] = useState(0);
  useEffect(() => { const t = setInterval(() => setRefreshKey((k) => k + 1), 30000); return () => clearInterval(t); }, []);

  const scheduled = (agents || []).filter((a) => a.schedule);
  const recentRuns = (runs || []).slice(0, 10);
  const totalMemory = (memory || []).length;
  const totalRuns = (runs || []).length;
  const completedRuns = (runs || []).filter((r) => r.status === "completed").length;

  // Calculate next run times
  const scheduleIntervals: Record<string, number> = { "*/15 * * * *": 900000, "0 * * * *": 3600000, "0 9 * * *": 86400000, "0 9 * * 1": 604800000, "0 1 1 * *": 2592000000 };
  const scheduleLabels: Record<string, string> = { "*/15 * * * *": "Every 15 min", "0 * * * *": "Hourly", "0 9 * * *": "Daily at 9am", "0 9 * * 1": "Weekly Monday", "0 1 1 * *": "Monthly" };

  return (
    <div>
      <div className="mb-6 flex items-center justify-between">
        <div><h1 className="text-3xl font-bold tracking-tight">AgentForge</h1><p className="mt-1 text-sm text-neutral-500">Autonomous AI agents with memory, tools, and actions.</p></div>
        <div className="flex gap-2">
          <button className="rounded-lg border border-neutral-700 px-3 py-2 text-sm text-neutral-400 hover:text-white transition" type="button" onClick={() => onNavigate("settings")}>⚙</button>
          <button className="rounded-lg border border-neutral-700 px-3 py-2 text-sm text-neutral-400 hover:text-white transition" type="button" onClick={() => { if (!apiKey) { onNavigate("settings"); return; } setView(view === "templates" ? "all" : "templates"); }}>{view === "templates" ? "← Back" : "📋 Templates"}</button>
          <button className="rounded-lg bg-white px-4 py-2 text-sm font-semibold text-black transition hover:bg-neutral-200" type="button" onClick={() => { if (!apiKey) { onNavigate("settings"); return; } setView(view === "create" ? "all" : "create"); }}>{view === "create" ? "← Back" : "+ New Agent"}</button>
        </div>
      </div>

      {!apiKey && <div className="mb-6 rounded-xl border border-yellow-900/50 bg-yellow-950/30 p-4"><p className="text-sm text-yellow-400">⚠ No API key. <button className="underline" type="button" onClick={() => onNavigate("settings")}>Add your OpenAI key</button> to create and run agents.</p></div>}

      {view === "create" && apiKey ? <CreateAgent apiKey={apiKey} agents={agents || []} onDone={() => setView("all")} /> :
       view === "templates" && apiKey ? <TemplatePicker onDone={() => setView("all")} /> :
       <div>
         {/* ── Control Room Stats ── */}
         {(agents || []).length > 0 && (
           <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
             <StatCard label="Agents" value={String((agents || []).length)} icon="🤖" />
             <StatCard label="Total Runs" value={String(totalRuns)} icon="▶" sub={`${completedRuns} completed`} />
             <StatCard label="Memory" value={String(totalMemory)} icon="🧠" sub="entries stored" />
             <StatCard label="Scheduled" value={String(scheduled.length)} icon="⏰" sub="active schedules" />
           </div>
         )}

         {/* ── Scheduled Agents Panel ── */}
         {scheduled.length > 0 && (
           <div className="mb-6 rounded-xl border border-blue-900/30 bg-blue-950/10 p-5">
             <h2 className="mb-3 text-sm font-bold text-blue-400 uppercase tracking-wider flex items-center gap-2">
               <span className="h-2 w-2 rounded-full bg-blue-500 animate-pulse" />
               Scheduled Agents — Running Autonomously
             </h2>
             <div className="space-y-3">
               {scheduled.map((agent) => {
                 const lastRun = (runs || []).find((r) => r.agentId === agent.id);
                 const label = scheduleLabels[agent.schedule] || agent.schedule;
                 return (
                   <div key={agent.id} className="flex items-center justify-between rounded-lg bg-black/30 px-4 py-3">
                     <div className="flex items-center gap-3">
                       <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-900/50 text-sm">⏰</span>
                       <div>
                         <Link className="text-sm font-medium text-white hover:underline" to={`/agent/${agent.id}`}>{agent.name}</Link>
                         <p className="text-xs text-neutral-500">{label} • {agent.apiKey ? "API key stored" : "needs API key"}</p>
                       </div>
                     </div>
                     <div className="text-right">
                       {lastRun ? (
                         <div>
                           <span className={`inline-block rounded-full px-2 py-0.5 text-xs ${lastRun.status === "completed" ? "bg-green-900/50 text-green-400" : "bg-red-900/50 text-red-400"}`}>{lastRun.status}</span>
                           <p className="text-xs text-neutral-600 mt-1">Last: {lastRun.input.slice(0, 40)}</p>
                         </div>
                       ) : <span className="text-xs text-neutral-600">No runs yet</span>}
                     </div>
                   </div>
                 );
               })}
             </div>
             <p className="mt-3 text-xs text-neutral-600">Agents auto-run when dashboard is open. For always-on, set up <a className="text-blue-400 underline" href="https://cron-job.org" target="_blank">cron-job.org</a> → GET https://silver-signal-f422c185e0.lakebed.app/api/scheduler/heartbeat</p>
           </div>
         )}

         {/* ── Agent Grid ── */}
         <AgentList agents={agents} recentRuns={recentRuns} runs={runs || []} memory={memory || []} />

         {/* ── Live Activity Feed ── */}
         {recentRuns.length > 0 && (
           <div className="mt-6">
             <h2 className="mb-3 text-sm font-bold text-neutral-500 uppercase tracking-wider flex items-center gap-2">
               <span className="h-2 w-2 rounded-full bg-green-500 animate-pulse" />
               Live Activity Feed
             </h2>
             <div className="space-y-2">
               {recentRuns.map((run) => {
                 const agent = (agents || []).find((a) => a.id === run.agentId);
                 const isScheduled = run.input === "[scheduled]";
                 return (
                   <div key={run.id} className="flex items-center gap-3 rounded-lg border border-neutral-800 bg-neutral-950 px-4 py-3">
                     <span className={`h-2 w-2 shrink-0 rounded-full ${run.status === "completed" ? "bg-green-500" : run.status === "failed" ? "bg-red-500" : "bg-yellow-500"}`} />
                     <div className="flex-1 min-w-0">
                       <div className="flex items-center gap-2">
                         <span className="text-sm font-medium text-neutral-300">{agent?.name || "Unknown"}</span>
                         {isScheduled && <span className="rounded-full bg-blue-900/50 px-1.5 py-0.5 text-xs text-blue-400">auto</span>}
                         <span className={`rounded-full px-1.5 py-0.5 text-xs ${run.status === "completed" ? "bg-green-900/50 text-green-400" : "bg-red-900/50 text-red-400"}`}>{run.status}</span>
                       </div>
                       <p className="text-xs text-neutral-500 truncate">{run.input.slice(0, 80)}</p>
                     </div>
                     <span className="text-xs text-neutral-600 shrink-0">{run.output ? run.output.slice(0, 60) + "..." : ""}</span>
                   </div>
                 );
               })}
             </div>
           </div>
         )}
       </div>}
    </div>
  );
}

function StatCard({ label, value, icon, sub }: { label: string; value: string; icon: string; sub?: string }) {
  return (
    <div className="rounded-xl border border-neutral-800 bg-neutral-950 p-4">
      <div className="flex items-center gap-2 mb-1"><span className="text-lg">{icon}</span><span className="text-2xl font-bold text-white">{value}</span></div>
      <p className="text-xs text-neutral-500">{label}</p>
      {sub && <p className="text-xs text-neutral-600">{sub}</p>}
    </div>
  );
}

// ─── Template Picker ────────────────────────────────────────────────

function TemplatePicker({ onDone }: { onDone: () => void }) {
  const createAgent = useMutation<[string, string, string, string, string, string, string, string, string], void>("createAgent");
  const key = getApiKey() || "";
  return (
    <div>
      <h2 className="mb-2 text-xl font-bold">Agent Templates</h2>
      <p className="mb-6 text-sm text-neutral-500">Pre-built agents with memory, actions, and scheduling. Click to create.</p>
      <div className="grid gap-4 sm:grid-cols-2">
        {TEMPLATES.map((t) => (
          <button key={t.name} className="rounded-xl border border-neutral-800 bg-neutral-950 p-5 text-left transition hover:border-neutral-600 hover:bg-neutral-900" type="button" onClick={async () => { await createAgent(t.name, t.description, t.role, t.goal, t.instructions, JSON.stringify(t.tools), "", "[]", key); onDone(); }}>
            <h3 className="font-semibold text-white mb-1">{t.name}</h3>
            <p className="text-sm text-neutral-400 mb-3">{t.description}</p>
            <div className="flex flex-wrap gap-1">{t.tools.map((tool) => <span key={tool} className={`rounded-full px-2 py-0.5 text-xs ${tool.startsWith("memory_") ? "bg-purple-900/50 text-purple-400" : ["webhook_caller","slack_poster","discord_poster"].includes(tool) ? "bg-orange-900/50 text-orange-400" : "bg-neutral-800 text-neutral-500"}`}>{tool}</span>)}</div>
          </button>
        ))}
      </div>
    </div>
  );
}

// ─── Agent List ─────────────────────────────────────────────────────

function AgentList({ agents, recentRuns, runs, memory }: { agents: Agent[] | undefined; recentRuns: Run[]; runs: Run[]; memory: MemoryEntry[] }) {
  if (!agents?.length) return <div className="rounded-xl border border-neutral-800 bg-neutral-950 p-12 text-center"><p className="text-4xl mb-3">🤖</p><p className="text-lg text-neutral-300">No agents yet</p><p className="mt-2 text-sm text-neutral-600">Create one or use a template.</p></div>;
  return (
    <div>
      <h2 className="mb-3 text-sm font-bold text-neutral-500 uppercase tracking-wider">Your Agents</h2>
      <div className="grid gap-4 sm:grid-cols-2">{agents.map((agent) => {
        const agentRuns = runs.filter((r) => r.agentId === agent.id);
        const lastRun = agentRuns[0];
        const agentMemory = memory.filter((m) => m.agentId === agent.id);
        let triggers: string[]; try { triggers = JSON.parse(agent.triggers); } catch { triggers = []; }
        const triggeredBy = agents.filter((a) => { try { return JSON.parse(a.triggers).includes(agent.id); } catch { return false; } });
        return (
          <Link key={agent.id} className="group rounded-xl border border-neutral-800 bg-neutral-950 p-5 transition hover:border-neutral-600 hover:bg-neutral-900" to={`/agent/${agent.id}`}>
            <div className="mb-2 flex items-center gap-2"><span className="flex h-8 w-8 items-center justify-center rounded-lg bg-neutral-800 text-sm">🤖</span><h3 className="font-semibold text-white">{agent.name}</h3></div>
            <p className="text-sm text-neutral-400 mb-3">{agent.description}</p>
            {/* Status badges */}
            <div className="flex items-center gap-2 flex-wrap mb-3">
              <span className="rounded-full bg-neutral-800 px-2 py-0.5 text-xs text-neutral-400">{agent.role}</span>
              {agent.schedule && <span className="rounded-full bg-blue-900/50 px-2 py-0.5 text-xs text-blue-400">⏰ scheduled</span>}
              {agent.apiKey && <span className="rounded-full bg-green-900/50 px-2 py-0.5 text-xs text-green-400">🔌 API</span>}
              {triggers.length > 0 && <span className="rounded-full bg-purple-900/50 px-2 py-0.5 text-xs text-purple-400">→ {triggers.length} downstream</span>}
              {triggeredBy.length > 0 && <span className="rounded-full bg-purple-900/50 px-2 py-0.5 text-xs text-purple-400">← triggered by {triggeredBy.map((a) => a.name).join(", ")}</span>}
            </div>
            {/* Agent stats */}
            <div className="flex items-center gap-4 text-xs text-neutral-600">
              <span>▶ {agentRuns.length} runs</span>
              <span>🧠 {agentMemory.length} memories</span>
              {lastRun && <span className={lastRun.status === "completed" ? "text-green-600" : "text-red-600"}>Last: {lastRun.status}</span>}
            </div>
            {/* Memory preview */}
            {agentMemory.length > 0 && (
              <div className="mt-3 rounded-lg bg-purple-950/20 border border-purple-900/30 px-3 py-2">
                <p className="text-xs text-purple-400 mb-1">🧠 Memory</p>
                {agentMemory.slice(0, 3).map((m) => <p key={m.id} className="text-xs text-neutral-500 truncate">{m.key}: {m.value.slice(0, 60)}</p>)}
                {agentMemory.length > 3 && <p className="text-xs text-neutral-600">+{agentMemory.length - 3} more</p>}
              </div>
            )}
            {/* Last run preview */}
            {lastRun && (
              <div className="mt-3 rounded-lg bg-neutral-900/50 border border-neutral-800 px-3 py-2">
                <p className="text-xs text-neutral-500 mb-1">Last output</p>
                <p className="text-xs text-neutral-400 line-clamp-2">{lastRun.output.slice(0, 120)}</p>
              </div>
            )}
          </Link>
        );
      })}</div>
    </div>
  );
}

// ─── Create Agent ───────────────────────────────────────────────────

function CreateAgent({ apiKey, agents, onDone }: { apiKey: string; agents: Agent[]; onDone: () => void }) {
  const createAgent = useMutation<[string, string, string, string, string, string, string, string, string], void>("createAgent");
  const [step, setStep] = useState<"describe" | "generating" | "preview" | "creating">("describe");
  const [description, setDescription] = useState("");
  const [config, setConfig] = useState<AgentConfig | null>(null);
  const [schedule, setSchedule] = useState("");
  const [triggers, setTriggers] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  async function handleGenerate() {
    if (!description.trim()) return;
    setStep("generating"); setError(null);
    try { setConfig(await generateConfig(description, apiKey)); setStep("preview"); }
    catch (e) { setError(String(e)); setStep("describe"); }
  }

  async function handleCreate() {
    if (!config) return; setStep("creating");
    try { await createAgent(config.name, config.description, config.role, config.goal, config.instructions, JSON.stringify(config.tools), schedule, JSON.stringify(triggers), apiKey); onDone(); }
    catch (e) { setError(String(e)); setStep("preview"); }
  }

  if (step === "generating") return <div className="flex flex-col items-center justify-center py-20"><div className="mb-4 h-8 w-8 animate-spin rounded-full border-2 border-neutral-600 border-t-white" /><p className="text-neutral-400">Designing your agent...</p><p className="mt-2 text-xs text-neutral-600">Selecting tools, writing instructions, configuring memory...</p></div>;
  if (step === "creating") return <div className="flex flex-col items-center justify-center py-20"><div className="mb-4 h-8 w-8 animate-spin rounded-full border-2 border-neutral-600 border-t-white" /><p className="text-neutral-400">Creating agent...</p></div>;

  if (step === "preview" && config) {
    return (
      <div className="mx-auto max-w-xl">
        <h2 className="mb-2 text-xl font-bold">Review Agent Config</h2>
        <p className="mb-6 text-sm text-neutral-500">The meta-agent designed this for your use case.</p>
        <div className="space-y-3 rounded-xl border border-neutral-800 bg-neutral-950 p-6">
          <Field label="Name" value={config.name} /><Field label="Description" value={config.description} /><Field label="Role" value={config.role} /><Field label="Goal" value={config.goal} /><Field label="Instructions" value={config.instructions} /><Field label="Tools" value={config.tools.join(", ")} />
        </div>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium uppercase tracking-wider text-neutral-500">Schedule</label>
            <select className="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-sm text-white" value={schedule} onChange={(e) => setSchedule((e.target as HTMLSelectElement).value)}>
              <option value="">On demand</option><option value="*/15 * * * *">Every 15 min</option><option value="0 * * * *">Hourly</option><option value="0 9 * * *">Daily 9am</option><option value="0 9 * * 1">Weekly Monday</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium uppercase tracking-wider text-neutral-500">Pipeline (trigger after)</label>
            <select className="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-sm text-white" multiple value={triggers} onChange={(e) => setTriggers(Array.from((e.target as HTMLSelectElement).selectedOptions, (o) => o.value))}>
              {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
            <p className="mt-1 text-xs text-neutral-600">When this agent finishes, trigger the selected agents with its output.</p>
          </div>
        </div>
        {error && <p className="mt-4 rounded-lg bg-red-950/50 border border-red-900 p-3 text-sm text-red-400">{error}</p>}
        <div className="mt-6 flex gap-3">
          <button className="flex-1 rounded-lg border border-neutral-700 py-3 font-medium text-neutral-300 hover:border-neutral-500 transition" type="button" onClick={() => { setConfig(null); setStep("describe"); }}>← Regenerate</button>
          <button className="flex-1 rounded-lg bg-white py-3 font-semibold text-black hover:bg-neutral-200 transition" type="button" onClick={() => void handleCreate()}>Create Agent ✓</button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-xl">
      <h2 className="mb-2 text-xl font-bold">Describe your agent</h2>
      <p className="mb-6 text-sm text-neutral-500">What should it do? Where does data come from? Where should results go? Should it remember things between runs?</p>
      <textarea className="mb-4 h-40 w-full rounded-xl border border-neutral-700 bg-neutral-950 p-4 text-white placeholder-neutral-600 outline-none focus:border-neutral-500 transition" placeholder="e.g. Monitor the GitHub trending page daily, find repos with 100+ stars in the AI/ML category, summarize each one, save the top 10 to memory, and post a digest to my Slack channel via webhook..." value={description} onInput={(e) => setDescription(e.currentTarget.value)} />
      <p className="mb-4 text-xs text-neutral-600">{description.length} characters</p>
      {error && <p className="mb-4 rounded-lg bg-red-950/50 border border-red-900 p-3 text-sm text-red-400">{error}</p>}
      <button className="w-full rounded-lg bg-white py-3 font-semibold text-black transition hover:bg-neutral-200 disabled:opacity-40 disabled:cursor-not-allowed" type="button" disabled={description.trim().length < 10} onClick={() => void handleGenerate()}>Generate Agent Config →</button>
    </div>
  );
}

// ─── Agent Detail ───────────────────────────────────────────────────

function AgentDetail({ apiKey }: { apiKey: string | null }) {
  const agents = useQuery<Agent[]>("agents");
  const allRuns = useQuery<Run[]>("runs");
  const memory = useQuery<MemoryEntry[]>("memory");
  const saveRun = useMutation<[string, string, string, string, string], void>("saveRun");
  const saveMemoryMut = useMutation<[string, string, string], void>("saveMemory");
  const clearMemoryMut = useMutation<[string], void>("clearMemory");
  const deleteAgentMut = useMutation<[string], void>("deleteAgent");

  const [input, setInput] = useState("");
  const [output, setOutput] = useState<string | null>(null);
  const [steps, setSteps] = useState<ToolStep[]>([]);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const stepsRef = useRef<HTMLDivElement>(null);

  const path = typeof window !== "undefined" ? window.location.pathname : "";
  const agentId = path.match(/\/agent\/(.+)/)?.[1] ?? null;
  const agent = agents?.find((a) => a.id === agentId) ?? null;
  const runs = allRuns?.filter((r) => r.agentId === agentId) ?? [];
  const agentMemory = (memory || []).filter((m) => m.agentId === agentId);

  // Load memory cache
  useEffect(() => {
    if (agentId && agentMemory.length) {
      if (!memoryCache[agentId]) memoryCache[agentId] = {};
      for (const m of agentMemory) memoryCache[agentId][m.key] = m.value;
    }
  }, [agentMemory, agentId]);

  useEffect(() => { if (stepsRef.current) stepsRef.current.scrollTop = stepsRef.current.scrollHeight; }, [steps]);

  async function handleRun() {
    if (!agentId || !input.trim() || !apiKey || !agent) return;
    setRunning(true); setError(null); setOutput(null); setSteps([]);
    try {
      const result = await runAgentLoop(agent, input, apiKey, (s) => setSteps((p) => [...p, s]), saveMemoryMut);
      setOutput(result);
      await saveRun(agentId, input, result, JSON.stringify(steps), "completed");
      // Trigger pipeline
      let triggers: string[] = []; try { triggers = JSON.parse(agent.triggers); } catch {}
      if (triggers.length) {
        for (const tid of triggers) {
          const target = agents?.find((a) => a.id === tid);
          if (target?.apiKey) {
            try { await runAgentLoop(target, result, target.apiKey, () => {}, saveMemoryMut); } catch {}
          }
        }
      }
    } catch (e) { setError(String(e)); await saveRun(agentId, input, String(e), "[]", "failed"); }
    finally { setRunning(false); }
  }

  if (!agent) return <div className="py-20 text-center text-neutral-500"><div className="mx-auto mb-4 h-8 w-8 animate-spin rounded-full border-2 border-neutral-600 border-t-white" />Loading...</div>;

  let tools: string[]; try { tools = JSON.parse(agent.tools); } catch { tools = [agent.tools]; }
  let triggers: string[]; try { triggers = JSON.parse(agent.triggers); } catch { triggers = []; }

  return (
    <div>
      <div className="mb-6 flex items-center justify-between">
        <Link className="text-sm text-neutral-500 hover:text-white transition" to="/">← Back</Link>
        <button className="text-xs text-red-600 hover:text-red-400 transition" type="button" onClick={async () => { if (agentId) { await deleteAgentMut(agentId); window.location.href = "/"; } }}>Delete</button>
      </div>

      <div className="mb-6 flex items-center gap-4">
        <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-neutral-800 text-2xl">🤖</span>
        <div><h1 className="text-2xl font-bold">{agent.name}</h1><p className="text-sm text-neutral-500">{agent.description}</p></div>
      </div>

      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <ConfigCard title="Role" value={agent.role} /><ConfigCard title="Goal" value={agent.goal} /><ConfigCard title="Schedule" value={agent.schedule || "On demand"} /><ConfigCard title="Pipeline" value={triggers.length ? `→ ${triggers.map((id) => agents?.find((a) => a.id === id)?.name || id).join(", ")}` : "None"} />
      </div>

      <div className="mb-4 rounded-xl border border-neutral-800 bg-neutral-950 p-4">
        <p className="mb-1 text-xs font-medium uppercase tracking-wider text-neutral-500">Tools</p>
        <div className="flex flex-wrap gap-1">{tools.map((t) => <span key={t} className={`rounded-full px-2 py-0.5 text-xs ${t.startsWith("memory_") ? "bg-purple-900/50 text-purple-400" : ["webhook_caller","slack_poster","discord_poster"].includes(t) ? "bg-orange-900/50 text-orange-400" : "bg-neutral-800 text-neutral-500"}`}>{t}</span>)}</div>
      </div>

      <div className="mb-4 rounded-xl border border-neutral-800 bg-neutral-950 p-4">
        <p className="mb-1 text-xs font-medium uppercase tracking-wider text-neutral-500">Instructions</p>
        <p className="whitespace-pre-wrap text-sm text-neutral-300 leading-relaxed">{agent.instructions}</p>
      </div>

      {/* API Endpoint Info */}
      {agent.apiKey && (
        <div className="mb-4 rounded-xl border border-green-900/30 bg-green-950/10 p-4">
          <p className="mb-2 text-xs font-medium uppercase tracking-wider text-green-600">🔌 API Endpoint</p>
          <code className="block rounded bg-black p-3 text-xs text-green-400 font-mono break-all">curl -X POST https://silver-signal-f422c185e0.lakebed.app/api/agents/{agentId}/run -H "Content-Type: application/json" -d {`'{"input": "your task here"}'`}</code>
          <p className="mt-2 text-xs text-neutral-500">Call from any system — scripts, Zapier, other apps, or a cron service.</p>
          <div className="mt-3 rounded bg-black p-3">
            <p className="text-xs font-bold text-green-400 mb-1">⏰ Always-on scheduling setup:</p>
            <p className="text-xs text-neutral-400">1. Go to <a className="text-blue-400 underline" href="https://cron-job.org" target="_blank">cron-job.org</a> (free) or <a className="text-blue-400 underline" href="https://www.easycron.com" target="_blank">easycron.com</a></p>
            <p className="text-xs text-neutral-400">2. Create a cron job with GET request to:</p>
            <code className="block text-xs text-green-400 font-mono mt-1">https://silver-signal-f422c185e0.lakebed.app/api/scheduler/heartbeat</code>
            <p className="text-xs text-neutral-400 mt-1">3. Set your desired interval (matches agent schedule)</p>
            <p className="text-xs text-neutral-400">4. Agents with a stored API key will run automatically, even with this tab closed.</p>
          </div>
        </div>
      )}

      {/* Memory Viewer */}
      <div className="mb-4 rounded-xl border border-purple-900/30 bg-purple-950/10 p-4">
        <div className="flex items-center justify-between mb-2">
          <p className="text-xs font-medium uppercase tracking-wider text-purple-500">🧠 Memory ({agentMemory.length} entries)</p>
          {agentMemory.length > 0 && <button className="text-xs text-red-600 hover:text-red-400" type="button" onClick={async () => { if (agentId) await clearMemoryMut(agentId); }}>Clear all</button>}
        </div>
        {agentMemory.length === 0 ? <p className="text-xs text-neutral-600">No memories yet. The agent will save important findings here during runs.</p> :
          <div className="space-y-1 max-h-40 overflow-y-auto">{agentMemory.map((m) => <div key={m.id} className="flex gap-2 text-xs"><span className="font-mono text-purple-400 shrink-0">{m.key}:</span><span className="text-neutral-400 truncate">{m.value}</span></div>)}</div>}
      </div>

      {!apiKey && <div className="mb-6 rounded-xl border border-yellow-900/50 bg-yellow-950/30 p-4"><p className="text-sm text-yellow-400">⚠ Add your OpenAI API key to run this agent.</p></div>}

      <div className="mb-8 rounded-xl border border-neutral-800 bg-neutral-950 p-6">
        <h2 className="mb-4 text-lg font-bold">Run Your Agent</h2>
        <textarea className="mb-4 h-28 w-full rounded-lg border border-neutral-700 bg-black p-3 text-sm text-white placeholder-neutral-600 outline-none focus:border-neutral-500 transition" placeholder="Give your agent a task..." value={input} onInput={(e) => setInput(e.currentTarget.value)} />
        <button className="rounded-lg bg-white px-6 py-2.5 font-semibold text-black transition hover:bg-neutral-200 disabled:opacity-40" type="button" disabled={running || !input.trim() || !apiKey} onClick={() => void handleRun()}>
          {running ? <span className="flex items-center gap-2"><span className="h-4 w-4 animate-spin rounded-full border-2 border-neutral-400 border-t-black" />Running...</span> : "Run Agent →"}
        </button>
        {error && <p className="mt-4 rounded-lg bg-red-950/50 border border-red-900 p-3 text-sm text-red-400">{error}</p>}
        {steps.length > 0 && <div className="mt-4"><p className="mb-2 text-xs font-medium uppercase tracking-wider text-neutral-500">Execution Trace ({steps.filter((s) => s.type === "tool_call").length} tool calls)</p><div ref={stepsRef} className="space-y-2 max-h-[500px] overflow-y-auto rounded-lg border border-neutral-800 bg-black p-3">{steps.map((s) => <ToolStepView key={s.id} step={s} />)}</div></div>}
        {output && <div className="mt-4 rounded-lg border border-green-900/50 bg-green-950/10 p-4"><p className="mb-2 text-xs font-medium uppercase tracking-wider text-green-600">Final Output</p><p className="whitespace-pre-wrap text-sm text-neutral-200 leading-relaxed">{output}</p></div>}
      </div>

      {runs.length > 0 && <div><h2 className="mb-4 text-lg font-bold">Run History</h2><div className="space-y-3">{runs.slice(0, 10).map((run) => <details key={run.id} className="rounded-xl border border-neutral-800 bg-neutral-950"><summary className="flex items-center justify-between gap-2 cursor-pointer p-4"><p className="text-sm font-medium text-neutral-300 truncate">{run.input}</p><span className={`shrink-0 rounded-full px-2 py-0.5 text-xs ${run.status === "completed" ? "bg-green-900/50 text-green-400" : run.status === "failed" ? "bg-red-900/50 text-red-400" : "bg-yellow-900/50 text-yellow-400"}`}>{run.status}</span></summary>{run.output && <div className="border-t border-neutral-800 px-4 pb-4 pt-3"><p className="whitespace-pre-wrap text-xs text-neutral-400">{run.output}</p></div>}</details>)}</div></div>}
    </div>
  );
}

// ─── Components ─────────────────────────────────────────────────────

function ToolStepView({ step }: { step: ToolStep }) {
  if (step.type === "reasoning") return <div className="rounded-lg border border-neutral-800 bg-neutral-950/50 p-3"><p className="text-xs text-neutral-400 italic leading-relaxed">{step.message}</p></div>;
  if (step.type === "tool_call") return <div className="rounded-lg border border-blue-900/50 bg-blue-950/20 p-3"><div className="flex items-center gap-2 mb-1"><span className="text-blue-400 text-xs font-mono font-bold">⚡ {step.name}</span>{step.name?.startsWith("memory_") && <span className="text-purple-400 text-xs">🧠</span>}{["webhook_caller","slack_poster","discord_poster"].includes(step.name || "") && <span className="text-orange-400 text-xs">🔔</span>}</div><pre className="text-xs text-neutral-400 overflow-x-auto whitespace-pre-wrap max-h-32 overflow-y-auto">{step.args}</pre></div>;
  if (step.type === "tool_result") return <div className="rounded-lg border border-neutral-700 bg-neutral-900/50 p-3"><div className="flex items-center gap-2 mb-1"><span className="text-green-400 text-xs font-mono">✓ {step.name}</span></div><pre className="text-xs text-neutral-300 overflow-x-auto whitespace-pre-wrap max-h-48 overflow-y-auto">{step.result}</pre></div>;
  if (step.type === "final") return <div className="rounded-lg border border-green-900/50 bg-green-950/20 p-3"><p className="text-xs text-green-400 font-medium">✓ {step.message}</p></div>;
  return null;
}

function Field({ label, value }: { label: string; value: string }) { return <div><p className="mb-1 text-xs font-medium uppercase tracking-wider text-neutral-500">{label}</p><p className="whitespace-pre-wrap text-sm text-neutral-200">{value}</p></div>; }
function ConfigCard({ title, value }: { title: string; value: string }) { return <div className="rounded-xl border border-neutral-800 bg-neutral-950 p-3"><p className="mb-1 text-xs font-medium uppercase tracking-wider text-neutral-500">{title}</p><p className="text-sm text-neutral-200 truncate">{value}</p></div>; }

// ─── App ────────────────────────────────────────────────────────────

export function App() {
  const auth = useAuth();
  const [apiKey, setApiKeyState] = useState<string | null>(null);
  const [page, setPage] = useState<"app" | "settings">("app");
  useEffect(() => { setApiKeyState(getApiKey()); }, []);
  const authLabel = auth.displayName;
  const authStatus = auth.isLoading && auth.isGuest ? "checking session" : `signed in as ${authLabel}`;
  return (
    <Router>
      <main className="min-h-screen bg-black px-6 py-10 text-white">
        <section className="mx-auto max-w-3xl">
          <div className="mb-6 flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2">
              {!auth.isLoading ? (auth.picture ? <img alt="" className="h-7 w-7 shrink-0 rounded-full border border-neutral-800 object-cover" referrerPolicy="no-referrer" src={auth.picture} /> : <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-neutral-800 bg-neutral-900 text-xs font-medium text-neutral-300">{authLabel.trim().slice(0, 1).toUpperCase() || "?"}</span>) : null}
              <p className="min-w-0 truncate font-mono text-xs text-neutral-500">{authStatus}</p>
            </div>
            {!auth.isLoading && auth.isGuest ? <SignInWithGoogle className="shrink-0 border border-neutral-700 px-3 py-1.5 text-sm font-medium text-neutral-200 hover:border-white hover:text-white transition" /> : !auth.isLoading ? <button className="shrink-0 text-sm text-neutral-400 hover:text-white transition" type="button" onClick={() => signOut()}>Sign out</button> : null}
          </div>
          <Routes>
            <Route path="/" element={page === "settings" ? <Settings apiKey={apiKey} onKeyChange={(k) => { setApiKeyState(k); setPage("app"); }} /> : <Dashboard apiKey={apiKey} onNavigate={(v) => setPage(v as any)} />} />
            <Route path="/agent/:id" element={<AgentDetail apiKey={apiKey} />} />
            <Route path="*" element={<section className="py-20 text-center"><h1 className="mb-4 text-4xl font-bold">404</h1><Link className="text-neutral-300 hover:text-white" to="/">Back</Link></section>} />
          </Routes>
        </section>
      </main>
    </Router>
  );
}
