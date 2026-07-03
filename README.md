# AgentForge

A meta-agent factory built on [Lakebed](https://docs.lakebed.dev/) — describe what you want in English, get a working AI agent with real tools, memory, scheduling, and actions.

## What it does

AgentForge is a platform for creating autonomous AI agents that run on their own, remember across runs, trigger each other, and take real-world actions.

### Core features

- **15 tools** — web search (Firecrawl-powered), URL fetching, HTTP requests, code interpreter, JSON/CSV processing, text analysis, summarization, data visualization, email composition, date/time, memory read/write, webhooks, Slack posting, Discord posting
- **Persistent memory** — agents remember findings across runs using key-value memory store
- **Scheduled execution** — agents run on cron schedules (every 15min, hourly, daily, weekly)
- **Agent pipelines** — output of one agent feeds into another automatically
- **Real-world actions** — agents can post to Slack/Discord, fire webhooks, make API calls
- **API endpoints** — every agent gets a callable `POST /api/agents/:id/run` endpoint
- **BYOK (Bring Your Own Key)** — API keys stay in the browser, never sent to the server
- **Firecrawl-powered search** — real web search with clean results, not HTML scraping

### Architecture

```
client/index.tsx    — Preact frontend (BYOK, agent loop, 15 tools, dashboard)
server/index.ts     — Lakebed server (schema, queries, mutations, Firecrawl endpoints, scheduler)
shared/types.ts     — Shared TypeScript types
```

### How it works

1. **Describe** your agent in English ("monitor HN for AI papers and post to Slack daily")
2. **Meta-agent** (GPT-4o) generates a structured config: role, goal, instructions, tools
3. **Review** the config and pick a schedule + pipeline connections
4. **Deploy** — agent is created with its own API endpoint and optional cron schedule
5. **Agent runs** using an LLM loop with function calling — picks tools, executes them, chains results
6. **Memory persists** — agents save important findings and read them on next run
7. **Pelines trigger** — when agent A finishes, agent B starts with A's output as input

### Templates

- **Morning Briefing** — daily news digest → Slack/Discord
- **Price Monitor** — check prices on schedule, alert via webhook
- **API Health Monitor** — ping endpoints, track in memory, alert on failure
- **Research Pipeline** — deep research → output feeds downstream agents
- **GitHub Trending** — hourly scan, memory dedup, weekly summary
- **Content Curator** — multi-source monitoring (HN, Reddit, PH), daily digest

### Tech stack

- **Lakebed** — full-stack TypeScript platform (auth, DB, deployment)
- **Preact** — client-side UI with hooks
- **Firecrawl** — self-hosted web scraping and search API
- **OpenAI GPT-4o** — agent reasoning and meta-agent config generation
- **OpenAI function calling** — tool selection and execution

### Running locally

```sh
npx lakebed dev
# App runs at http://localhost:3000
```

### Deploying

```sh
npx lakebed deploy
# Creates a hosted app at *.lakebed.app
```

### API usage

```sh
# Run any agent via HTTP
curl -X POST https://your-app.lakebed.app/api/agents/<agent-id>/run \
  -H "Content-Type: application/json" \
  -d '{"input": "your task here"}'

# Check scheduled agents (for external cron services)
curl https://your-app.lakebed.app/api/scheduler/heartbeat
```

### Always-on scheduling

Agents auto-run when the dashboard is open. For truly always-on:
1. Go to [cron-job.org](https://cron-job.org) (free)
2. Create a cron job with GET request to: `https://your-app.lakebed.app/api/scheduler/heartbeat`
3. Set your desired interval
4. Agents with stored API keys will run automatically, even with the tab closed

Built in 24 hours for a hackathon. The code lives in `server/index.ts`, `client/index.tsx`, and `shared/types.ts`.
