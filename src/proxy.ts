// A small web server on this computer between an agent and its model provider. It masks what goes out and restores what comes back.
// When masking fails it answers with an error and sends nothing on. It never logs a header, a body or a value
import { createServer, request as httpRequest, type IncomingMessage, type ServerResponse } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { StringDecoder } from 'node:string_decoder';
import type { Known, Originals, Rules } from './mask.ts';
import { createStream, maskRequest, restoreReply } from './wire.ts';

export type ProxyOptions = {
  /** First part of the path -> where its requests go: { claude: 'https://api.anthropic.com' } */
  upstreams: Record<string, string>;
  /** Null: masking is off, and a chat that still points here passes through as it is */
  rules: () => Promise<(Rules & { key: string }) | null>;
  report: (message: string) => void;
};

const read = async (stream: IncomingMessage) => {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
};

/** An error page can call itself JSON and not be it: the agent gets it as it came */
function restoredOrAsIs(data: Buffer, originals: Originals) {
  try {
    return restoreReply(data.toString('utf8'), originals);
  } catch {
    return data;
  }
}

async function restoreInto(res: ServerResponse, reply: IncomingMessage, type: string, originals: Originals) {
  if (/json/.test(type)) return void res.end(restoredOrAsIs(await read(reply), originals));
  const decoder = new StringDecoder('utf8');
  const stream = createStream(originals);
  for await (const chunk of reply) res.write(stream.push(decoder.write(chunk as Buffer)));
  res.end(stream.push(decoder.end()) + stream.flush());
}

function refuse(res: ServerResponse, status: number, message: string, type = 'invalid_request_error') {
  if (res.headersSent) return void res.destroy();
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ type: 'error', error: { type, message: `Redact: ${message}` } }));
}

export function createProxy({ upstreams, rules, report }: ProxyOptions) {
  const known: Known = new Set();

  async function handle(req: IncomingMessage, res: ServerResponse) {
    // Only a web page sends an origin, and no web page has business here
    if (req.headers.origin) return refuse(res, 403, 'web pages are not let in');
    const [, name = '', path = '/'] = /^\/([^/?]+)(.*)$/.exec(req.url ?? '') ?? [];
    const base = Object.hasOwn(upstreams, name) ? upstreams[name] : undefined;
    if (!base) return refuse(res, 404, 'unknown provider in the address');

    const raw = await read(req);
    const active = await rules();
    const encoding = req.headers['content-encoding'];
    if (active && raw.length && encoding && encoding !== 'identity') return refuse(res, 400, 'the request is compressed, so it was not sent');
    const masked = active && raw.length ? maskRequest(raw.toString('utf8'), active, active.key, known) : null;
    const body = masked ? Buffer.from(masked.body) : raw;

    const url = new URL(base + path);
    const { connection: _connection, 'transfer-encoding': _transfer, ...headers } = req.headers;
    const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
    const upstream = send(url, { method: req.method, headers: { ...headers, host: url.host, 'accept-encoding': 'identity', 'content-length': body.length } }, (reply) => {
      reply.on('error', () => res.destroy());
      const type = String(reply.headers['content-type'] ?? '');
      const { 'content-length': length, 'transfer-encoding': _chunked, connection: _close, ...replyHeaders } = reply.headers;
      const status = reply.statusCode ?? 502;
      if (!masked?.originals.size || !/json|event-stream/.test(type)) {
        res.writeHead(status, { ...replyHeaders, ...(length === undefined ? {} : { 'content-length': length }) });
        return void reply.pipe(res);
      }
      res.writeHead(status, replyHeaders);
      restoreInto(res, reply, type, masked.originals).catch((error: unknown) => {
        // Not destroyed yet: the agent didn't hang up by itself
        if (!res.destroyed) report(`could not restore a reply from ${name}: ${error instanceof Error ? error.name : 'error'}`);
        reply.destroy();
        res.destroy();
      });
    });
    upstream.on('error', (error: NodeJS.ErrnoException) => refuse(res, 502, `could not reach the provider (${error.code ?? error.name})`));
    res.on('close', () => upstream.destroy());
    upstream.end(body);
  }

  return createServer((req, res) => {
    handle(req, res).catch((error: unknown) => {
      if (res.destroyed) return;
      // A 5xx is one the agent retries by itself, and on a closed connection the retry reaches the copy now listening
      if (error instanceof Restarting) {
        res.shouldKeepAlive = false;
        return refuse(res, 503, 'restarting, try again', 'api_error');
      }
      // The message of a parse error quotes the text it failed on, so only our own messages go out
      const reason = error instanceof MaskingStopped ? error.message : `masking failed (${error instanceof Error ? error.name : 'error'})`;
      report(`${reason}. Nothing was sent`);
      refuse(res, 400, `${reason}, so nothing was sent`);
    });
  });
}

/** A failure whose message is safe to show */
export class MaskingStopped extends Error {}

/** This copy of the proxy was replaced by a newer one: nothing was sent, and the request can be tried again */
export class Restarting extends Error {}
