import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, test } from 'node:test';
import { createProxy, MaskingStopped, Restarting, type ProxyOptions } from './proxy.ts';

const servers: Server[] = [];
after(() => servers.forEach((server) => (server.closeAllConnections(), server.close())));
async function listen(server: Server) {
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** A pretend provider: keeps what it got and answers with `reply(token)`, cut into pieces of `size` */
async function setup(reply: (got: string) => { type: string; body: string }, options: Partial<ProxyOptions> = {}, size = 7) {
  const seen: { url: string; body: string }[] = [];
  const reports: string[] = [];
  const upstream = await listen(createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    seen.push({ url: req.url ?? '', body });
    const answer = reply(body);
    res.writeHead(200, { 'content-type': answer.type });
    const bytes = Buffer.from(answer.body);
    for (let i = 0; i < bytes.length; i += size) {
      res.write(bytes.subarray(i, i + size));
      if (i % 70 === 0) await new Promise((next) => setImmediate(next));
    }
    res.end();
  }));
  const proxy = await listen(createProxy({ upstreams: { claude: upstream }, rules: async () => ({ deny: ['Anna Bell', 'Zoë "Zo" Weiß'], allow: [], key: 'k' }), report: (line) => reports.push(line), ...options }));
  const post = (body: unknown, path = '/claude/v1/messages?beta=true') => fetch(proxy + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) });
  return { seen, reports, post, proxy };
}
const tokenIn = (text: string) => /<DENYLIST_[0-9a-f]{10}>/.exec(text)?.[0] ?? '';
const sse = (events: object[]) => events.map((event) => `event: ${(event as { type?: string }).type}\ndata: ${JSON.stringify(event)}\n\n`).join('');
const eventsOf = (text: string) => text.split('\n\n').filter(Boolean).map((block) => JSON.parse(block.slice(block.indexOf('data: ') + 6)));

test('the provider sees tokens, and fixed fields stay as they were', async () => {
  const { seen, post } = await setup(() => ({ type: 'application/json', body: '{}' }));
  const thinking = { type: 'thinking', thinking: 'about Anna Bell', signature: 'sig' };
  await post({
    model: 'claude-x',
    system: [{ type: 'text', text: 'x-anthropic-billing-header: cc_version=1;' }, { type: 'text', text: 'User: Anna Bell' }],
    metadata: { user_id: 'Anna Bell' },
    tools: [{ name: 'Read', description: 'For Anna Bell', input_schema: { type: 'object', properties: { name: { type: 'string', description: 'like Anna Bell' } } } }],
    messages: [
      { role: 'assistant', content: [thinking, { type: 'tool_use', id: 'toolu_1', name: 'Read', input: { name: 'Anna Bell', 'Anna Bell': 1 } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'by anna bell' }] },
    ],
  });
  assert.equal(seen[0].url, '/v1/messages?beta=true');
  const got = JSON.parse(seen[0].body);
  assert.deepEqual(got.messages[0].content[0], thinking);
  assert.deepEqual(got.metadata, { user_id: 'Anna Bell' });
  assert.equal(got.tools[0].name, 'Read');
  assert.equal(got.system[0].text, 'x-anthropic-billing-header: cc_version=1;');
  delete got.metadata;
  got.messages[0].content.shift();
  assert.doesNotMatch(JSON.stringify(got), /anna|bell/i);
});

test('a streamed Claude reply comes back whole, in text and in a tool call', async () => {
  for (const size of [1, 7, 5000]) {
    const { post } = await setup((got) => {
      const token = tokenIn(got);
      const pieces = (text: string, make: (piece: string) => object) => (text.match(/.{1,5}/gs) ?? []).map(make);
      return { type: 'text/event-stream', body: sse([
        { type: 'message_start', message: { id: 'm' } },
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        ...pieces(`Hi ${token}, a < b <`, (text) => ({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } })),
        { type: 'content_block_stop', index: 0 },
        { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 't', name: 'Write', input: {} } },
        ...pieces(JSON.stringify({ text: token }), (partial_json) => ({ type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json } })),
        { type: 'content_block_stop', index: 1 },
        { type: 'message_stop' },
      ]) };
    }, {}, size);
    const events = eventsOf(await (await post({ messages: [{ role: 'user', content: 'I am Zoë "Zo" Weiß' }] })).text());
    const join = (index: number, name: string) => events.filter((event) => event.type === 'content_block_delta' && event.index === index).map((event) => event.delta[name]).join('');
    assert.equal(join(0, 'text'), 'Hi Zoë "Zo" Weiß, a < b <');
    assert.deepEqual(JSON.parse(join(1, 'partial_json')), { text: 'Zoë "Zo" Weiß' });
    assert.equal(events.at(-1).type, 'message_stop');
  }
});

test('a streamed Mistral reply comes back whole', async () => {
  const { post } = await setup((got) => {
    const token = tokenIn(got);
    const chunk = (delta: object, finish_reason: string | null = null) => `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
    const args = JSON.stringify({ who: token });
    const call = (part: string) => ({ tool_calls: [{ index: 0, id: 'c', function: { name: 'f', arguments: part } }] });
    return { type: 'text/event-stream', body: chunk({ content: `Hi ${token.slice(0, 9)}` }) + chunk({ content: `${token.slice(9)} <` }) + chunk(call(args.slice(0, 15))) + chunk(call(args.slice(15)), 'tool_calls') + 'data: [DONE]\n\n' };
  });
  const text = await (await post({ messages: [{ role: 'user', content: 'Anna Bell' }] })).text();
  assert.ok(text.endsWith('data: [DONE]\n\n'));
  const deltas = eventsOf(text.replace('data: [DONE]\n\n', '')).map((event) => event.choices[0].delta);
  assert.equal(deltas.map((delta) => delta.content ?? '').join(''), 'Hi Anna Bell <');
  assert.deepEqual(JSON.parse(deltas.flatMap((delta) => delta.tool_calls ?? []).map((call) => call.function.arguments).join('')), { who: 'Anna Bell' });
});

test('a Gemini request is masked, and its streamed reply comes back whole', async () => {
  const { seen, post } = await setup((got) => {
    const token = tokenIn(got);
    const chunk = (parts: object[], finishReason?: string) => `data: ${JSON.stringify({ candidates: [{ index: 0, content: { role: 'model', parts }, finishReason }] })}\n\n`;
    return { type: 'text/event-stream', body: chunk([{ text: `Hi ${token.slice(0, 9)}` }]) + chunk([{ text: token.slice(9) }]) + chunk([{ text: ' a <' }]) + chunk([{ functionCall: { name: 'f', args: { who: token } }, thoughtSignature: 's' }]) + chunk([{ text: 'b <' }], 'STOP') };
  });
  const picture = { inlineData: { mimeType: 'image/png', data: 'AnnaBell' } };
  const reply = await post({
    systemInstruction: { parts: [{ text: 'User: Anna Bell' }] },
    contents: [{ role: 'model', parts: [{ functionCall: { name: 'f', args: { name: 'Anna Bell' } }, thoughtSignature: 'Anna Bell' }] }, { role: 'user', parts: [{ functionResponse: { name: 'f', response: { name: 'Anna Bell' } } }, picture] }],
  });
  const got = JSON.parse(seen[0].body);
  assert.equal(got.contents[0].parts[0].thoughtSignature, 'Anna Bell');
  delete got.contents[0].parts[0].thoughtSignature;
  assert.deepEqual(got.contents[1].parts[1], picture);
  assert.doesNotMatch(JSON.stringify(got), /Anna Bell/);
  const parts = eventsOf(await reply.text()).flatMap((event) => event.candidates[0].content.parts);
  const call = parts.findIndex((part) => part.functionCall);
  const text = (some: { text?: string }[]) => some.map((part) => part.text ?? '').join('');
  assert.equal(text(parts.slice(0, call)), 'Hi Anna Bell a <');
  assert.deepEqual(parts[call].functionCall.args, { who: 'Anna Bell' });
  assert.equal(text(parts.slice(call)), 'b <');
});

test("an OpenAI Responses request is masked, its sealed thinking is left alone, and its reply comes back whole", async () => {
  const { seen, post } = await setup((got) => {
    const token = tokenIn(got);
    return { type: 'application/json', body: JSON.stringify({ output: [
      { type: 'message', content: [{ type: 'output_text', text: `Hi ${token}` }] },
      { type: 'function_call', call_id: 'c', name: 'write', arguments: JSON.stringify({ who: token }) },
    ] }) };
  });
  // The provider refuses a chat when one letter of these has changed
  const sealed = { type: 'reasoning', id: 'Anna Bell', summary: [], encrypted_content: 'x/Anna Bell/x' };
  const reply = await post({
    instructions: 'User: Anna Bell',
    input: [
      { role: 'user', content: 'I am Anna Bell' },
      { role: 'user', content: [{ type: 'input_text', text: 'Anna Bell' }] },
      sealed,
      { type: 'function_call', call_id: 'Anna Bell', name: 'write', arguments: '{"name":"Anna Bell","Anna Bell":1}' },
      { type: 'function_call_output', call_id: 'Anna Bell', output: 'by anna bell' },
    ],
  });
  const got = JSON.parse(seen[0].body);
  assert.deepEqual(got.input[2], sealed);
  assert.equal(got.input[3].call_id, 'Anna Bell');
  assert.equal(got.input[4].call_id, 'Anna Bell');
  got.input.splice(2, 1);
  for (const item of got.input) delete item.call_id;
  assert.doesNotMatch(JSON.stringify(got), /anna|bell/i);
  const { output } = await reply.json();
  assert.equal(output[0].content[0].text, 'Hi Anna Bell');
  assert.deepEqual(JSON.parse(output[1].arguments), { who: 'Anna Bell' });
});

test('an OpenAI Responses request with plain text as its input is masked', async () => {
  const { seen, post } = await setup(() => ({ type: 'application/json', body: '{}' }));
  await post({ input: 'I am Anna Bell' });
  assert.doesNotMatch(seen[0].body, /Anna/);
});

test("a tool's result and a prompt's own fields are masked in OpenAI's Responses format, also under a name", async () => {
  const { seen, post } = await setup(() => ({ type: 'application/json', body: '{}' }));
  await post({
    prompt: { id: 'p', variables: { name: 'Anna Bell' } },
    input: [
      { type: 'function_result', name: 'f', call_id: 'c', result: { name: 'Anna Bell', id: 'Anna Bell' } },
      { type: 'file_search_call', id: 'fs', results: [{ text: 'x', attributes: { name: 'Anna Bell' } }] },
    ],
  });
  assert.doesNotMatch(seen[0].body, /Anna/);
});

test('a TypeSafe question is masked in its field names too, and its answer comes back under the real name', async () => {
  const { seen, post } = await setup((got) => ({ type: 'application/json', body: JSON.stringify({ model: 'm', answers: { [`cake for ${tokenIn(got)}`]: { type: 'choice', choice: 'Bakery', confidence: 0.9 } } }) }));
  const reply = await post({ model: 'm', state: { sorted: { 'tea for Anna Bell': 'Drinks' } }, questions: { 'cake for Anna Bell': { type: 'choice', instructions: 'Where does "cake for Anna Bell" go?', criteria: { Bakery: null, Drinks: null } } } });
  assert.doesNotMatch(seen[0].body, /Anna/);
  assert.deepEqual(Object.values(JSON.parse(seen[0].body).questions as Record<string, { criteria: object }>)[0].criteria, { Bakery: null, Drinks: null });
  assert.deepEqual(await reply.json(), { model: 'm', answers: { 'cake for Anna Bell': { type: 'choice', choice: 'Bakery', confidence: 0.9 } } });
});

test('a password in a tool call is found by the name beside it', async () => {
  const { seen, post } = await setup(() => ({ type: 'application/json', body: '{}' }));
  await post({ messages: [{ role: 'assistant', content: [{ type: 'tool_use', id: 't', name: 'f', input: { password: 'hunter2hunter2', api_key: 'abc123def456', tokens: ['zyx987wvu654'] } }] }] });
  assert.doesNotMatch(seen[0].body, /hunter2|abc123def456|zyx987/);
});

test('a plain JSON reply comes back whole', async () => {
  const { post } = await setup((got) => ({ type: 'application/json', body: JSON.stringify({ content: [{ type: 'text', text: `Hi ${tokenIn(got)}` }] }) }));
  assert.deepEqual(await (await post({ messages: [{ role: 'user', content: 'Anna Bell' }] })).json(), { content: [{ type: 'text', text: 'Hi Anna Bell' }] });
});

test('a web page is refused, and an odd header line does not freeze it', async () => {
  const { seen, post, proxy } = await setup(() => ({ type: 'application/json', body: '{}' }));
  assert.equal((await fetch(`${proxy}/claude/v1/messages`, { method: 'POST', headers: { origin: 'https://evil.test' }, body: '{}' })).status, 403);
  assert.equal(seen.length, 0);
  const start = performance.now();
  await post({ messages: [{ role: 'user', content: `x-anthropic-billing-header: ${'a=a'.repeat(5000)}!` }] });
  assert.ok(performance.now() - start < 500);
});

test('an event keeps its name when the event itself has none', async () => {
  const { post } = await setup((got) => ({ type: 'text/event-stream', body: `event: message\ndata: ${JSON.stringify({ choices: [{ index: 0, delta: { content: tokenIn(got) }, finish_reason: 'stop' }] })}\n\n` }));
  assert.match(await (await post({ messages: [{ role: 'user', content: 'Anna Bell' }] })).text(), /^event: message\ndata: .*Anna Bell/);
});

test('nothing is sent when masking fails', async () => {
  const broken = await setup(() => ({ type: 'application/json', body: '{}' }));
  const reply = await broken.post('not json Anna Bell');
  assert.equal(reply.status, 400);
  assert.doesNotMatch((await reply.text()) + broken.reports.join(), /Anna/);
  assert.equal(broken.seen.length, 0);

  const noList = await setup(() => ({ type: 'application/json', body: '{}' }), { rules: async () => { throw new MaskingStopped('the list is unreadable'); } });
  assert.match(await (await noList.post({ messages: [] })).text(), /the list is unreadable, so nothing was sent/);
  assert.equal(noList.seen.length, 0);
});

test('switched off, a request passes through as it is', async () => {
  const { seen, post } = await setup(() => ({ type: 'application/json', body: '{}' }), { rules: async () => null });
  await post({ messages: [{ role: 'user', content: 'Anna Bell' }] });
  assert.equal(seen[0].body, '{"messages":[{"role":"user","content":"Anna Bell"}]}');
});

test('a text is only left alone when all of it is a picture', async () => {
  const { seen, post } = await setup(() => ({ type: 'application/json', body: '{}' }));
  await post({ messages: [{ role: 'user', content: 'data:image/png;base64,AAA by Anna Bell' }, { role: 'user', content: 'x-anthropic-billing-header: Anna Bell' }] });
  assert.doesNotMatch(seen[0].body, /Anna/);
});

test('a tool keeps the names it is called by, and numbers keep their digits', async () => {
  const { seen, post } = await setup(() => ({ type: 'application/json', body: '{}' }), { rules: async () => ({ deny: ['bell'], allow: [], countries: ['se'], key: 'k' }) });
  const tool = { name: 'mcp__bell', input_schema: { type: 'object', properties: { bell: { type: 'string' } }, required: ['bell'] } };
  const reference = { type: 'tool_reference', tool_name: 'mcp__bell' };
  await post(`{"tools":[${JSON.stringify(tool)}],"messages":[{"content":[${JSON.stringify(reference)}]},{"tool_calls":[{"function":{"name":"f","arguments":"{\\"id\\":1234567890123456789,\\"pnr\\":198112189876,\\"card\\":4000000000000000006}"}}]}]}`);
  const got = JSON.parse(seen[0].body);
  assert.deepEqual(got.tools[0], tool);
  assert.deepEqual(got.messages[0].content[0], reference);
  assert.match(got.messages[1].tool_calls[0].function.arguments, /^\{"id":1234567890123456789,"pnr":"<PERSONNUMMER_[0-9a-f]{10}>","card":"<CREDIT_CARD_[0-9a-f]{10}>"\}$/);
});

test("a provider's broken error reaches the agent as it was", async () => {
  const { post } = await setup(() => ({ type: 'application/json', body: 'upstream down' }));
  const reply = await post({ messages: [{ role: 'user', content: 'Anna Bell' }] });
  assert.equal(await reply.text(), 'upstream down');
});

test('a copy of Redact that bb replaced asks the agent to try again, on a new connection', async () => {
  const { seen, reports, post } = await setup(() => ({ type: 'application/json', body: '{}' }), { rules: async () => { throw new Restarting(); } });
  const reply = await post({ messages: [{ role: 'user', content: 'Anna Bell' }] });
  assert.equal(reply.status, 503);
  assert.equal(reply.headers.get('connection'), 'close');
  assert.equal((await reply.json()).error.type, 'api_error');
  assert.equal(seen.length, 0);
  assert.deepEqual(reports, []);
});
