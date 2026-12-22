// The bb wrapper: runs the proxy inside bb and gives its address to each chat's agent
import { setTimeout } from 'node:timers/promises';
import type { BbPluginApi } from '@get-bb/plugin-sdk';
import { AGENTS, envFor, UPSTREAMS, type AgentName } from './agents.ts';
import { readConfig } from './config.ts';
import { createProxy, Restarting } from './proxy.ts';

// Fixed: a running agent keeps its address through a reload
const PORT = 48788;
const PROVIDERS: Record<string, AgentName> = { 'claude-code': 'claude', 'acp-mistral-vibe': 'vibe', 'acp-antigravity': 'agy' };

// Nothing here waits or reads at load: a plugin that fails to load hands out no address, and chats would go out in clear text
export default async function plugin(bb: BbPluginApi) {
  const settings = bb.settings.define({
    enabled: { type: 'boolean', label: 'Mask private data', default: true },
    excludedProject: { type: 'project', label: 'Project that is never masked' },
    excludedPath: { type: 'string', label: 'Folder that is never masked', description: 'Full path. Covers chats from any project that work in it.', default: '' },
  });

  async function excluded(threadId: string, projectId: string | null) {
    const { excludedProject, excludedPath: typed } = await settings.get();
    const excludedPath = typed.replace(/\/+$/, '');
    if (excludedProject && projectId === excludedProject) return true;
    if (!excludedPath) return false;
    const { environmentId } = await bb.sdk.threads.get({ threadId });
    if (!environmentId) return false;
    const { path } = await bb.sdk.environments.get({ environmentId });
    return path === excludedPath || !!path?.startsWith(`${excludedPath}/`);
  }

  for (const [providerId, agent] of Object.entries(PROVIDERS))
    bb.providers.experimental_contributeEnv(providerId, async ({ threadId, projectId }) => {
      // No thread: bb lists models or checks the sign-in, and no chat text goes out
      if (!threadId) return [];
      const problem = AGENTS[agent].bypass?.();
      // A failed or slow lookup masks: bb drops the address after five seconds, and the chat would go out in clear text
      if (await settings.get().then(({ enabled }) => !enabled, () => false)) return [];
      const skip = await Promise.race([excluded(threadId, projectId).catch(() => false), setTimeout(2000, false)]);
      if (!skip && problem) bb.log.error(`this chat is not masked. ${problem}`);
      return skip || problem ? [] : [{ ...envFor(agent, PORT), reason: 'Mask private data before it leaves this computer', recordValue: true }];
    });

  const proxy = createProxy({
    upstreams: UPSTREAMS,
    rules: async () => {
      try {
        if (!(await settings.get()).enabled) return null;
      } catch (error) {
        // bb loaded a newer copy, which waits for this one's port: let it go, and have the agent try again there
        if (error instanceof Error && error.name === 'PluginContextStaleError') {
          proxy.close();
          throw new Restarting();
        }
        throw error;
      }
      return readConfig();
    },
    report: (message) => bb.log.error(message),
  });
  // After a reload the old listener can hold the port a moment longer. Until this one has it, agents fail loudly and send nothing
  let retry: NodeJS.Timeout | undefined;
  proxy.on('error', (error: NodeJS.ErrnoException) => {
    if (proxy.listening) return;
    bb.log.error(`could not listen on port ${PORT}: ${error.code}`);
    retry = globalThis.setTimeout(() => proxy.listen(PORT, '127.0.0.1'), 1000);
  });
  proxy.listen(PORT, '127.0.0.1');
  bb.onDispose(() => {
    clearTimeout(retry);
    proxy.close();
  });
}
