#!/usr/bin/env node
// Runs an agent behind the proxy: node cli.ts claude [its own arguments]
// Or only the proxy, for your own programs: node cli.ts serve [port]
import { spawn } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { AGENTS, envFor, isAgent, PORT, UPSTREAMS } from './agents.ts';
import { readConfig } from './config.ts';
import { createProxy } from './proxy.ts';

const stop = (message: string): never => {
  console.error(`redact: ${message}`);
  process.exit(1);
};

async function start(port: number) {
  const proxy = createProxy({ upstreams: UPSTREAMS, rules: () => readConfig(), report: (message) => console.error(`redact: ${message}`) });
  proxy.on('error', (error: NodeJS.ErrnoException) => stop(`could not listen on port ${port} (${error.code})`));
  await new Promise<void>((ready) => proxy.listen(port, '127.0.0.1', ready));
  return (proxy.address() as AddressInfo).port;
}

const [name = '', ...args] = process.argv.slice(2);
if (name === 'serve') console.log(`redact: listening on http://127.0.0.1:${await start(Number(args[0] ?? PORT))}`);
else if (!isAgent(name)) stop(`say what to run: ${Object.keys(AGENTS).join(', ')} or serve`);
else {
  const problem = AGENTS[name].bypass?.();
  if (problem) stop(problem);
  await readConfig().catch((error: Error) => stop(error.message));

  const { name: variable, value } = envFor(name, await start(0));

  const agent = spawn(name, args, { stdio: 'inherit', env: { ...process.env, [variable]: value } });
  // Ctrl+C reaches the agent too, and the agent decides what it means
  process.on('SIGINT', () => {});
  process.on('SIGTERM', () => agent.kill('SIGTERM'));
  agent.on('error', () => stop(`could not start ${name}`));
  agent.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
}
