# Redact: keep PII and secrets out of your AI coding agent

**Redact is a local proxy that masks private data in what your AI coding agent sends to its model, and puts the real values back in the reply.** Emails, phone numbers, API keys, passwords and the names you list become placeholders before they leave your computer. You, your agent and your files still see the real values.

| | Text |
|---|---|
| You write | `Mail anna@bell.test, key ghp_a1B2…` |
| The model gets | `Mail <EMAIL_ADDRESS_3fa9c1d2e0>, key <SECRET_77b0e41c9a>` |
| The model replies | `Sent to <EMAIL_ADDRESS_3fa9c1d2e0>` |
| You see | `Sent to anna@bell.test` |

- Built for any agent that lets you change the model's address. Claude Code, Mistral Vibe and Antigravity are set up so far.
- Runs on your computer. No account, no telemetry, no runtime dependencies.
- Restores streamed replies and tool calls, so file edits and shell commands use the real values.
- Sends nothing when masking fails.

The idea comes from the privacy mode in [Lumo Code](https://github.com/ProtonLumo/lumo-code), Proton's open-source coding agent. Redact is a separate project with its own code, made to work with other agents.

## Quick start

You need [Node.js](https://nodejs.org) 24 or later.

1. Get the code:

   ```sh
   git clone https://github.com/ulrikson/redact.git
   ```

2. List what is private to you:

   ```sh
   node redact/src/list.ts add "Your Name" "Your Street 1"
   ```

   This writes `list.json` in the `redact` folder. Git ignores it, so your list never ends up in a commit.

3. Start your agent through Redact:

   ```sh
   node redact/src/cli.ts claude
   ```

`claude`, `vibe` and `agy` work today. Anything after the agent's name goes to the agent, such as `node redact/src/cli.ts claude --continue`.

For a shorter command, run `npm link` in the `redact` folder. Then `redact claude` works everywhere.

## Use it from your own programs

Redact can also run by itself, for a script or a server of yours that calls a model:

```sh
node redact/src/cli.ts serve
```

It listens on `http://127.0.0.1:48788` until you stop it. A process manager such as PM2 can keep it running. Use its address in place of the provider's:

| Provider | Real address | Through Redact |
|---|---|---|
| Anthropic | `https://api.anthropic.com` | `http://127.0.0.1:48788/claude` |
| OpenAI | `https://api.openai.com/v1` | `http://127.0.0.1:48788/openai/v1` |
| Mistral | `https://api.mistral.ai/v1` | `http://127.0.0.1:48788/vibe/v1` |
| Gemini | `https://generativelanguage.googleapis.com` | `http://127.0.0.1:48788/agy` |
| TypeSafe | `https://api.typesafe.ai` | `http://127.0.0.1:48788/typesafe` |

Your program keeps its own API key. When Redact is not running, the call fails and nothing is sent.

## What does Redact mask?

| Kind | How it is found |
|---|---|
| Names, addresses, anything you choose | Your `deny` list. Upper and lower case count as the same |
| API keys and tokens | Known formats: AWS, GitHub, GitLab, OpenAI, Anthropic, Google, Slack, Stripe, npm, PyPI, Docker, Hugging Face, Shopify, Notion, JWT and more |
| Passwords and other secrets | The name beside them, such as `DB_PASSWORD=`, `api_key:` or `Bearer`, and logins in URLs |
| Private keys | PEM and PGP blocks |
| Emails, phone numbers, IP addresses | Pattern |
| Card numbers, IBAN | Pattern and check digits |

`allow` lists values that are never masked, spelled exactly as they appear. A change to your list counts from the next message.

## Country rules

Some private numbers exist in one country only. Turn on the rules for yours:

```sh
node redact/src/list.ts add --country se
```

| Country | What it adds |
|---|---|
| `se` Sweden | Personnummer, samordningsnummer, bank accounts, mobile numbers written without the + |
| `us` United States | Social security numbers, phone numbers in the US format |

A new country is one file in `src/countries/`.

## How do I change my list?

```sh
node redact/src/list.ts add "New Name"
node redact/src/list.ts remove "Old Name"
node redact/src/list.ts add --allow "support@example.com"
```

On a Mac the list is locked between changes, so a stray command or editor can't empty it. The list from before the last change is in `list.json.bak`.

To put that one back:

```sh
chflags nouchg redact/list.json
cp redact/list.json.bak redact/list.json
chflags uchg redact/list.json
```

To edit the file by hand, unlock it with `chflags nouchg redact/list.json`, and lock it again with `chflags uchg redact/list.json`.

## Examples

Here `Anna Bell` and `12 Mill Lane` are on the `deny` list. The rest is found by its pattern.

**A message you type**

```text
You write:       Anna Bell lives at 12 Mill Lane. Ring her on 020 7946 0958.
The model gets:  <DENYLIST_e3296b131d> lives at <DENYLIST_bf7ab6aaf5>. Ring her on <PHONE_NUMBER_99f39f82ff>.
```

**A settings file your agent reads**

```text
On disk:         DATABASE_URL=postgres://app:Tr0ub4dor3@db.internal:5432/shop
The model gets:  DATABASE_URL=postgres://app:<SECRET_9a254c3b02>@db.internal:5432/shop
```

**A log line**

```text
On disk:         ERROR login failed for anna@bell.test from 203.0.113.9
The model gets:  ERROR login failed for <EMAIL_ADDRESS_8762612959> from <IP_ADDRESS_c04cdb49f7>
```

**Customer data**

```text
On disk:         {"name": "Anna Bell", "card": "4111 1111 1111 1111"}
The model gets:  {"name": "<DENYLIST_e3296b131d>", "card": "<CREDIT_CARD_53b004f183>"}
```

**What stays as it is**

```text
const password = process.env.DB_PASSWORD    the name of a secret, not the secret
password: hunter2                           too short, so it is NOT masked
```

## How does it work?

An agent sends each message to a web address, normally the model provider's own. Many agents have a setting for another address. Redact starts a small web server on `127.0.0.1` and puts its own address there.

1. The agent sends its message to Redact.
2. Redact finds the private values and replaces each with a placeholder.
3. Redact sends the masked message on to the real address, with your sign-in unchanged.
4. Redact puts the real values back in the reply and hands it to the agent.

The same value always gets the same placeholder, so the model can follow who is who, and prompt caching keeps working. A placeholder is a keyed hash. The key is made on your computer and stays in `key` in the `redact` folder. Git ignores it too.

Redact writes none of your private values to disk. Each message holds the whole chat, so it finds them again every time. It also remembers the last 200 secrets until it stops, so it knows a password that comes back without its name.

## What does Redact not mask?

Redact lowers what you share. It does not guarantee that nothing private gets out. These still leave in clear text:

- Names that are not on your list.
- Company numbers, such as giro or VAT numbers. They are often public, and short ones look like any other number.
- Passwords under 8 characters, or without both a letter and a digit. Passwords with `(` or `[` that are not in quotes.
- Secrets whose name is not right beside them, such as `name: DB_PASSWORD` with the value on the next line.
- Images, PDFs and other attached files.
- Labels: tool names, a tool's parameter names, ids, `metadata`, and the `name` beside a message. The provider checks their form.
- What the model was thinking earlier in a chat that began without Redact.
- What an agent sends through a tool, such as a web search it runs itself or a message it posts.
- Any setup that ignores the address, such as Claude Code through Amazon Bedrock or Google Vertex AI, or Antigravity signed in with Google.

What you send is masked, but a reply in OpenAI's Responses format can show a placeholder in two cases: when it is streamed, and when `previous_response_id` leaves the earlier chat with OpenAI.

## FAQ

### How do I stop my AI coding agent from sending API keys to the model?

Start the agent through Redact. Redact replaces the keys it recognises before the request leaves your computer.

### Can I add another agent?

Yes, if it has a setting for the model's address and uses the message format of Anthropic, OpenAI or Gemini. Add it in `src/agents.ts`: where its requests go, and the setting to change.

### Does it work with a subscription, or only an API key?

It passes on the sign-in your agent already uses. A Claude subscription worked when this was last tested. The provider decides what it accepts, so check its terms.

### Does the model still understand my code?

Yes, in most cases. A placeholder says what kind of value it stands for and stays the same through the chat. The model can't reason about the value itself, such as which country a phone number belongs to.

### Is it slow?

No. Two megabytes of text take well under a second on an ordinary laptop. There is no language model inside, only patterns and your list.

### Do I need a certificate, as with a MITM proxy?

No. The agent talks to Redact directly, so there is no encrypted traffic to open.

### Are there alternatives?

Yes, among them [mirage-proxy](https://docs.rs/crate/mirage-proxy), [hush](https://github.com/aictrl-dev/hush) and [secretgate](https://pypi.org/project/secretgate/). Redact is the small one: a few TypeScript files that you can read before you trust it.

## Development

`npm test` runs the tests. They need nothing installed.

| File | What it does |
|---|---|
| `src/mask.ts` | Finds private values, makes placeholders, restores them |
| `src/wire.ts` | Knows the message formats |
| `src/proxy.ts` | The web server |
| `src/countries/` | Rules for one country each |
| `src/agents.ts` | The agents it is set up for. A new one goes here |
| `src/cli.ts` | The command |

To report a value that slips through, open an issue with a made-up example. Never paste a real one.

## License

[MIT](LICENSE)
