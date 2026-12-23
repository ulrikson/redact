// The agents this can sit in front of: where each one sends its requests, and the setting that points it here instead
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

type Agent = {
  upstream: string;
  env: (address: string) => { name: string; value: string };
  /** Why this agent would go around the proxy as it is set up now */
  bypass?: () => string | null;
};

export const AGENTS: Record<'claude' | 'vibe' | 'agy', Agent> = {
  claude: { upstream: 'https://api.anthropic.com', env: (address) => ({ name: 'ANTHROPIC_BASE_URL', value: address }) },
  vibe: {
    upstream: 'https://api.mistral.ai',
    env: (address) => ({ name: 'VIBE_PROVIDERS', value: JSON.stringify([{ name: 'mistral', api_base: `${address}/v1`, api_key_env_var: 'MISTRAL_API_KEY', backend: 'mistral' }]) }),
  },
  agy: {
    upstream: 'https://generativelanguage.googleapis.com',
    env: (address) => ({ name: 'GOOGLE_GEMINI_BASE_URL', value: address }),
    bypass() {
      try {
        if (JSON.parse(readFileSync(join(homedir(), '.gemini/antigravity-cli/settings.json'), 'utf8')).modelProvider === 'gemini') return null;
      } catch {}
      return 'Antigravity only takes an address when it runs on a Gemini key. Set "modelProvider": "gemini" in ~/.gemini/antigravity-cli/settings.json';
    },
  },
};
export type AgentName = keyof typeof AGENTS;
export const isAgent = (name: string): name is AgentName => Object.hasOwn(AGENTS, name);

/** For your own programs: they call http://127.0.0.1:48788/openai/v1/... in place of the real address */
const PROVIDERS = { openai: 'https://api.openai.com', typesafe: 'https://api.typesafe.ai' };
export const UPSTREAMS: Record<string, string> = { ...PROVIDERS, ...Object.fromEntries(Object.entries(AGENTS).map(([name, { upstream }]) => [name, upstream])) };
// Fixed: a running agent, or a program of your own, keeps its address through a restart
export const PORT = 48788;
export const envFor = (name: AgentName, port: number) => AGENTS[name].env(`http://127.0.0.1:${port}/${name}`);
