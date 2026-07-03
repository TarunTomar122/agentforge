export type Agent = {
  id: string;
  name: string;
  description: string;
  role: string;
  goal: string;
  instructions: string;
  tools: string;
  schedule: string;
  triggers: string;
  apiKey: string;
  status: string;
  ownerId: string;
  createdAt: string;
  updatedAt: string;
};

export type Run = {
  id: string;
  agentId: string;
  input: string;
  output: string;
  steps: string;
  status: string;
  ownerId: string;
  createdAt: string;
  updatedAt: string;
};

export type MemoryEntry = {
  id: string;
  agentId: string;
  key: string;
  value: string;
  ownerId: string;
  createdAt: string;
};

export type AgentConfig = {
  name: string;
  description: string;
  role: string;
  goal: string;
  instructions: string;
  tools: string[];
};
