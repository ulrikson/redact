import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';

test('serve runs by itself until it is stopped', async () => {
  const child = spawn(process.execPath, [join(import.meta.dirname, 'cli.ts'), 'serve', '0'], { stdio: ['ignore', 'pipe', 'inherit'] });
  try {
    const address = await new Promise<string>((found, fail) => {
      let out = '';
      child.stdout.setEncoding('utf8').on('data', (chunk) => {
        const line = /http:\/\/127\.0\.0\.1:\d+/.exec((out += chunk));
        if (line) found(line[0]);
      });
      child.on('exit', (code) => fail(new Error(`it stopped with ${code}`)));
    });
    const reply = await fetch(`${address}/nobody/v1`);
    assert.equal(reply.status, 404);
    assert.match(await reply.text(), /unknown provider/);
  } finally {
    child.kill();
  }
});
