// Knows the shape of the requests and replies: which texts to mask, which to leave, and how a streamed reply is cut up
import { createMasker, createRestorer, restore, type Known, type Originals, type Rules } from './mask.ts';

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Obj = { [key: string]: Json };
type Place = 'message' | 'schema' | 'input';
/** `name`: the field that holds the text */
type Change = (text: string, name?: string) => string;
const isObj = (node: Json | undefined): node is Obj => typeof node === 'object' && node !== null && !Array.isArray(node);

// Ids, names and labels the provider checks for an exact form. They hold nothing private
const FIXED = new Set(['id', 'type', 'role', 'model', 'name', 'tool_name', 'tool_use_id', 'tool_call_id', 'call_id', 'signature', 'encrypted_content', 'thoughtSignature', 'encrypted_index', 'media_type', 'user_id', 'cache_control']);
// A tool's schema, and what a tool gets or gives back
const PLACES: Record<string, Place> = { input_schema: 'schema', schema: 'schema', parameters: 'schema', parametersJsonSchema: 'schema', input: 'input', arguments: 'input', args: 'input', response: 'input', result: 'input', variables: 'input', attributes: 'input',
  // TypeSafe: what a question is about, the questions by name, and the answers by the same names
  state: 'input', questions: 'input', answers: 'input' };
// Signed by the provider, or a picture. The model wrote its thinking from masked text, so it holds tokens only. Thinking from before masking was on stays as it was
const SEALED = new Set(['thinking', 'redacted_thinking', 'base64']);

// All of the text is a picture, or Claude Code's own version line
const WHOLE = /^(?:data:[\w/+.-]+;base64,[\w+/=-]*|x-anthropic-billing-header:(?: ?[\w-]+=[\w.-]*;)*(?: ?[\w-]+=[\w.-]*)?)\s*$/;

/** JavaScript rounds a number past 2^53, so such a one keeps its digits as they were written */
const raw = JSON as unknown as { rawJSON(text: string): Json; isRawJSON(value: unknown): boolean };
const parse = (text: string): Json =>
  JSON.parse(text, ((_key: string, value: unknown, context: { source?: string }) =>
    typeof value === 'number' && Math.abs(value) > Number.MAX_SAFE_INTEGER && context.source ? raw.rawJSON(context.source) : value) as (key: string, value: unknown) => unknown);

function walk(node: Json, change: Change, place: Place = 'message', name?: string): Json {
  if (typeof node === 'string') return place === 'message' && WHOLE.test(node) ? node : change(node, name);
  if (Array.isArray(node)) return node.map((item) => walk(item, change, place, name));
  if ((typeof node === 'number' || raw.isRawJSON(node)) && place === 'input') {
    const text = JSON.stringify(node);
    const changed = change(text);
    return changed === text ? node : changed;
  }
  if (!isObj(node) || raw.isRawJSON(node)) return node;
  // What a tool gets is free-form: a "name" in there can be a person
  if (place !== 'message') return Object.fromEntries(Object.entries(node).map(([key, value]) => [place === 'input' ? change(key) : key, place === 'schema' && (key === 'required' || (typeof value === 'string' && (key === 'type' || key === '$ref'))) ? value : walk(value, change, place, key)]));
  if (typeof node.type === 'string' && SEALED.has(node.type)) return node;
  return Object.fromEntries(
    Object.entries(node).map(([key, value]) => {
      if (FIXED.has(key) || key === 'inlineData') return [key, value];
      if (key === 'arguments' && typeof value === 'string') return [key, walkQuoted(value, change)];
      // OpenAI's Responses format calls the chat itself `input`. A tool's input sits beside a type, the chat does not
      const chat = key === 'input' && node.type === undefined;
      return [key, walk(value, change, !chat && Object.hasOwn(PLACES, key) ? PLACES[key] : 'message', key)];
    }),
  );
}

/** JSON inside a string: read it first, so an escape can't hide a value */
function walkQuoted(text: string, change: Change) {
  try {
    return JSON.stringify(walk(parse(text), change, 'input'));
  } catch {
    return change(text);
  }
}

export function maskRequest(body: string, rules: Rules, key: string, known?: Known) {
  const json: Json = parse(body);
  const masker = createMasker(rules, key, known);
  walk(json, (text, name) => (masker.collect(text, name), text));
  const { originals, mask } = masker.finish();
  return { body: JSON.stringify(walk(json, mask)), originals };
}

export const restoreReply = (body: string, originals: Originals) => JSON.stringify(walk(parse(body), (text) => restore(text, originals)));

function createEvents(originals: Originals) {
  const open = new Map<string, ReturnType<typeof createRestorer>>();
  const restorer = (id: string, quoted: boolean) => {
    const found = open.get(id) ?? createRestorer(originals, quoted);
    open.set(id, found);
    return found;
  };
  const field = { text_delta: 'text', input_json_delta: 'partial_json' } as const;

  /** Claude: one block at a time, closed by content_block_stop. A held half goes out as one more piece before it */
  function claude(event: Obj): Obj[] {
    if (event.type === 'content_block_delta' && isObj(event.delta)) {
      const { delta } = event;
      if (delta.type !== 'text_delta' && delta.type !== 'input_json_delta') return [event];
      const name = field[delta.type];
      return [{ ...event, delta: { ...delta, [name]: restorer(`block ${event.index} ${delta.type}`, delta.type === 'input_json_delta').push(String(delta[name] ?? '')) } }];
    }
    const rest = Object.entries(field).flatMap(([type, name]) => {
      const text = open.get(`block ${event.index} ${type}`)?.flush();
      return text ? [{ type: 'content_block_delta', index: event.index, delta: { type, [name]: text } }] : [];
    });
    return [...rest, event];
  }

  /** Mistral and other OpenAI-shaped replies: each choice carries its text and its tool calls side by side */
  function openai(event: Obj): Obj[] {
    const choices = (event.choices as Json[]).map((choice) => {
      if (!isObj(choice) || !isObj(choice.delta)) return choice;
      const done = choice.finish_reason != null;
      const id = `choice ${choice.index}`;
      const delta = { ...choice.delta };
      const text = restorer(id, false);
      if (typeof delta.content === 'string') delta.content = text.push(delta.content);
      else if (Array.isArray(delta.content))
        delta.content = delta.content.map((part) => (isObj(part) && part.type === 'text' && typeof part.text === 'string' ? { ...part, text: text.push(part.text) } : part));
      if (Array.isArray(delta.tool_calls))
        delta.tool_calls = delta.tool_calls.map((call) => {
          if (!isObj(call) || !isObj(call.function) || typeof call.function.arguments !== 'string') return call;
          const args = restorer(`${id} call ${call.index}`, true);
          const now = args.push(call.function.arguments);
          return { ...call, function: { ...call.function, arguments: done ? now + args.flush() : now } };
        });
      if (done) {
        const rest = text.flush();
        if (rest) delta.content = Array.isArray(delta.content) ? [...delta.content, { type: 'text', text: rest }] : `${delta.content ?? ''}${rest}`;
      }
      return { ...choice, delta };
    });
    return [{ ...event, choices }];
  }

  /** Gemini: a list of parts with no start or end. A tool call comes whole, so only text can hold half a token */
  function gemini(event: Obj): Obj[] {
    const candidates = (event.candidates as Json[]).map((candidate) => {
      if (!isObj(candidate)) return candidate;
      const content = isObj(candidate.content) ? candidate.content : {};
      const stream = (thought: boolean) => restorer(`candidate ${candidate.index} ${thought}`, false);
      const rest = () => [true, false].flatMap((thought) => {
        const text = stream(thought).flush();
        return text ? [{ text, ...(thought ? { thought } : {}) }] : [];
      });
      const parts = (Array.isArray(content.parts) ? content.parts : []).flatMap((part): Json[] =>
        isObj(part) && typeof part.text === 'string' ? [{ ...part, text: stream(part.thought === true).push(part.text) }] : [...rest(), walk(part, (text) => restore(text, originals))],
      );
      if (candidate.finishReason) parts.push(...rest());
      return parts.length ? { ...candidate, content: { ...content, parts } } : candidate;
    });
    return [{ ...event, candidates }];
  }

  return (event: Json): Json[] => {
    if (!isObj(event)) return [event];
    if (event.type === 'content_block_delta' || event.type === 'content_block_stop') return claude(event);
    if (Array.isArray(event.choices)) return openai(event);
    if (Array.isArray(event.candidates)) return gemini(event);
    return [walk(event, (text) => restore(text, originals))];
  };
}

/** A streamed reply: text in, text out, one whole event at a time */
export function createStream(originals: Originals) {
  const events = createEvents(originals);
  let waiting = '';
  const convert = (block: string) => {
    const lines = block.split(/\r?\n/);
    const data = lines.filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trimStart()).join('\n');
    if (!data.startsWith('{')) return `${block}\n\n`;
    const name = lines.find((line) => line.startsWith('event:'))?.slice(6).trim();
    const other = lines.filter((line) => !/^(?:data|event):/.test(line)).map((line) => `${line}\n`).join('');
    return events(parse(data))
      .map((event) => `${name && isObj(event) ? `event: ${event.type ?? name}\n` : ''}${other}data: ${JSON.stringify(event)}\n\n`)
      .join('');
  };
  return {
    push(chunk: string) {
      const blocks = (waiting + chunk).split(/\r?\n\r?\n/);
      waiting = blocks.pop() ?? '';
      return blocks.map(convert).join('');
    },
    flush: () => (waiting.trim() ? convert(waiting) : ''),
  };
}
