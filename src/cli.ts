#!/usr/bin/env node
// Runs an agent behind the proxy: node cli.ts claude [its own arguments]
import { spawn } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { AGENTS, envFor, isAgent, UPSTREAMS } from './agents.ts';
import { readConfig } from './config.ts';
import { createProxy } from './proxy.ts';

const stop = (message: string): never => {
  console.error(`redact: ${message}`);
  process.exit(1);
};

const [name = '', ...args] = process.argv.slice(2);
if (!isAgent(name)) stop(`say which agent to run: ${Object.keys(AGENTS).join(', ')}`);
else {
  const problem = AGENTS[name].bypass?.();
  if (problem) stop(problem);
  await readConfig().catch((error: Error) => stop(error.message));

  const proxy = createProxy({ upstreams: UPSTREAMS, rules: () => readConfig(), report: (message) => console.error(`redact: ${message}`) });
  await new Promise<void>((ready) => proxy.listen(0, '127.0.0.1', ready));
  const { name: variable, value } = envFor(name, (proxy.address() as AddressInfo).port);

  const agent = spawn(name, args, { stdio: 'inherit', env: { ...process.env, [variable]: value } });
  // Ctrl+C reaches the agent too, and the agent decides what it means
  process.on('SIGINT', () => {});
  process.on('SIGTERM', () => agent.kill('SIGTERM'));
  agent.on('error', () => stop(`could not start ${name}`));
  agent.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
}
