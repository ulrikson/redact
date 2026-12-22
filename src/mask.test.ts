import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMasker, createRestorer, restore } from './mask.ts';

const rules = { countries: ['se', 'us'], deny: ['Anna Bell', 'Anna', 'Zoë Müller 8'], allow: ['press@acme.test'] };
function run(text: string, key = 'k') {
  const masker = createMasker(rules, key);
  masker.collect(text);
  const { originals, mask } = masker.finish();
  return { originals, masked: mask(text) };
}
const kinds = (text: string) => run(text).masked.replace(/_[0-9a-f]{10}>/g, '>');

const fake = (...parts: string[]) => parts.join('');

test('masks what is private', () => {
  for (const [text, expected] of [
    ['Mail anna@bell.test now', 'Mail <EMAIL_ADDRESS> now'],
    ['Anna Bell and ANNA in /home/annabell/x', '<DENYLIST> and <DENYLIST> in /home/<DENYLIST>bell/x'],
    ['born 19811218-9876, or 811218-9876', 'born <PERSONNUMMER>, or <PERSONNUMMER>'],
    ['ring +44 20 7946 0958 or 020 7946 0958', 'ring <PHONE_NUMBER> or <PHONE_NUMBER>'],
    ['card 4111 1111 1111 1111.', 'card <CREDIT_CARD>.'],
    ['pay GB82 WEST 1234 5698 7654 32 NOW', 'pay <IBAN_CODE> NOW'],
    ['host 203.0.113.9 and 2001:db8::8a2e:370:7334', 'host <IP_ADDRESS> and <IP_ADDRESS>'],
    [fake('key gh', 'p_', 'a1B2c3D4e5F6g7H8i9J0k1L2'), 'key <SECRET>'],
    [fake('sk-', 'ant-api03-', 'XYZ123abcDEF456ghiJKL'), '<SECRET>'],
    ['It is DB_PASSWORD=hunter2hunter2.', 'It is DB_PASSWORD=<SECRET>.'],
    ['DB_PASSWORD=hunter2hunter2 then hunter2hunter2', 'DB_PASSWORD=<SECRET> then <SECRET>'],
    ['{\\"api_key\\": \\"abc123def456\\"}', '{\\"api_key\\": \\"<SECRET>\\"}'],
    ['postgres://app:s3cr3t@localhost:5432/x', 'postgres://app:<SECRET>@localhost:5432/x'],
    [fake('-----BEGIN RSA PRIVATE', ' KEY-----\n', 'QUJD'.repeat(20), '\n-----END RSA PRIVATE', ' KEY-----') + ' end', '<SECRET> end'],
    ['DB_PASSWORD=Sup3rS3cret$xyz9 next', 'DB_PASSWORD=<SECRET> next'],
    ['password: "pa$$w0rd, (123)"', 'password: "<SECRET>"'],
    ['Authorization: Basic ZGVtbzpwYXNzd29yZDEyMw==', 'Authorization: Basic <SECRET>'],
    [fake('-----BEGIN RSA PRIVATE', ' KEY-----\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,AB12\n\n', 'QUJD'.repeat(20), '\n-----END RSA PRIVATE', ' KEY-----') + ' end', '<SECRET> end'],
    [fake('-----BEGIN PGP PRIVATE', ' KEY BLOCK-----\n\n', 'QUJD'.repeat(20), '\n=aB3d\n-----END PGP PRIVATE', ' KEY BLOCK-----') + ' end', '<SECRET> end'],
    ['020-7946-0958, 00442079460958, 0044 20 7946 0958', '<PHONE_NUMBER>, <PHONE_NUMBER>, <PHONE_NUMBER>'],
    ['password = "Sup3r\\"Secret99", password: "$ecret12345", hash: "$2b$10$abcdefghij1234"', 'password = "<SECRET>", password: "<SECRET>", hash: "$2b$10$abcdefghij1234"'],
    ['DB_PASS=abc12345x PASSPHRASE=abc12345y', 'DB_PASS=<SECRET> PASSPHRASE=<SECRET>'],
    [fake('------BEGIN RSA PRIVATE', ' KEY-----\n-', 'QUJD'.repeat(10), '\n-', 'QUJD'.repeat(10), '\n------END RSA PRIVATE', ' KEY-----'), '-<SECRET>'],
    ['password := "hunter2hunter2"', 'password := "<SECRET>"'],
    ["'password' => 'hunter2hunter2'", "'password' => '<SECRET>'"],
    ['password: str = "hunter2hunter2"', 'password: str = "<SECRET>"'],
    ['{\\\\\\"password\\\\\\": \\\\\\"hunter2hunter2\\\\\\"}', '{\\\\\\"password\\\\\\": \\\\\\"<SECRET>\\\\\\"}'],
    ['login --password hunter2hunter2 <password>hunter3hunter3</password>', 'login --password <SECRET> <password><SECRET></password>'],
    ['password: "$Ummer2024x"', 'password: "<SECRET>"'],
    [`token: "${'a1'.repeat(150)}"`, 'token: "<SECRET>"'],
    ['postgres://app:pa$$w@rd99@db.test/x', 'postgres://app:<SECRET>@db.test/x'],
    ['card 4111 1111 1111 1111 12/28 or 4111 1111 1111 1111 123', 'card <CREDIT_CARD> 12/28 or <CREDIT_CARD> 123'],
    ['06 12 34 56 78, 555.123.4567, (555)123-4567, 1-555-123-4567', '<PHONE_NUMBER>, <PHONE_NUMBER>, <PHONE_NUMBER>, <PHONE_NUMBER>'],
    ['?email=anna%40bell.test', '?email=<EMAIL_ADDRESS>'],
    ['Anna  Bell, Anna\nBell, Anna\u00a0Bell', '<DENYLIST>, <DENYLIST>, <DENYLIST>'],
    [fake('     1\t-----BEGIN RSA PRIVATE', ' KEY-----\n     2\tProc-Type: 4,ENCRYPTED\n     3\t\n     4\t', 'QUJD'.repeat(20), '\n     5\t-----END RSA PRIVATE', ' KEY-----'), '     1\t<SECRET>'],
    ['password: "Abc\\tdef1234567"', 'password: "<SECRET>"'],
    ['{\\"password\\": \\"Sup3rS3cr\\\\\\"etPass99\\"}', '{\\"password\\": \\"<SECRET>\\"}'],
    ['Server=db;Password=hunter2hunter2;User=bob, so hunter2hunter2', 'Server=db;Password=<SECRET>;User=bob, so <SECRET>'],
    ['passwd: $6$saltsalt$abcDEF123456789xyz', 'passwd: <SECRET>'],
    ['config["password"] = "hunter2hunter2"', 'config["password"] = "<SECRET>"'],
    ['SECRET_KEY_BASE=abc123def456abc1 DB_PASSWORD_PROD=hunter2hunter2', 'SECRET_KEY_BASE=<SECRET> DB_PASSWORD_PROD=<SECRET>'],
    ['--api-key "my secret 1234"', '--api-key "<SECRET>"'],
    ['postgres://admin:Sup3rS3cret9@db.test?contact=anna@bell.test then Sup3rS3cret9', 'postgres://admin:<SECRET>@db.test?contact=<EMAIL_ADDRESS> then <SECRET>'],
    ['ring 020 7946 0958 24/7, 020 7946 0958 020 7946 0959', 'ring <PHONE_NUMBER> 24/7, <PHONE_NUMBER> <PHONE_NUMBER>'],
    ['qty 45 4111 1111 1111 1111 5500 0000 0000 0004', 'qty 45 <CREDIT_CARD> <CREDIT_CARD>'],
    ['+203.0.113.9 db', '+<IP_ADDRESS> db'],
    ['(555) 123 4567, 555 123 4567, (020) 7946 0958, 06.12.34.56.78, 030/1234567, 0171 12345678, 0701234567, +44\u00a020\u00a07946\u00a00958', Array(8).fill('<PHONE_NUMBER>').join(', ')],
    ['**Password:** Sup3rSecret99 and **Password**: `Sup3rSecret98`', '**Password:** <SECRET> and **Password**: `<SECRET>`'],
    ['env.DB_PASSWORD || "Sup3rSecret99", getenv("API_KEY", "Sup3rSecret98")', 'env.DB_PASSWORD || "<SECRET>", getenv("API_KEY", "<SECRET>")'],
    ['<db_password>Sup3rSecret99</db_password>', '<db_password><SECRET></db_password>'],
    ['password: |\n  Sup3rSecret99', 'password: |\n  <SECRET>'],
    [fake('GOC', 'SPX-', 'a1B2c3D4e5F6g7H8i9J0k1L2') + ' ' + fake('dckr', '_oat_', 'a1B2c3D4e5F6g7H8i9J0k1L2'), '<SECRET> <SECRET>'],
    ['GB82\u00a0WEST\u00a01234\u00a05698\u00a07654\u00a032', '<IBAN_CODE>'],
    ...['# ', '> ', ' * ', '"'].map((mark) => [[fake('-----BEGIN ', 'PRIVATE KEY-----'), 'a1B2'.repeat(16), 'c3D4'.repeat(16), '-----END PRIVATE KEY-----'].map((line) => mark + line).join('\n'), `${mark}<SECRET>`]),
    ['811218 9876 and personnummer_811218-9876', '<PERSONNUMMER> and personnummer_<PERSONNUMMER>'],
    [fake('811218', '\u2013', '9876') + ' or ' + fake('811218', '\u00a0', '9876'), '<PERSONNUMMER> or <PERSONNUMMER>'],
    ['ring ' + fake('08-12', ' 34 56') + ' or ' + fake('4670', '1740605') + '.', 'ring <PHONE_NUMBER> or <PHONE_NUMBER>.'],
    [[fake('5000-', '1234560'), fake('6000-123', ' 456 789'), fake('8327-9, ', '123 456 789-7'), fake('3300-', '811218-9876')].join(', '), Array(4).fill('<BANK_ACCOUNT>').join(', ')],
  ]) assert.equal(kinds(text), expected);
});

test('masks a listed name however it is written', () => {
  for (const text of ['Zoë Müller 8'.normalize('NFD'), 'Zo\\u00eb M\\u00fcller 8', 'Zo%C3%AB%20M%C3%BCller%208', 'zoë müller 8', 'ZO\\u00CB M\\u00dcLLER 8', 'zo%c3%8b+m%C3%BCller+8']) assert.equal(kinds(text), '<DENYLIST>');
});

test('a written-out line break or a colour code before a value does not hide it', () => {
  const values = { EMAIL_ADDRESS: 'nora@bell.test', PHONE_NUMBER: '+44 20 7946 0958', PERSONNUMMER: '19811218-9876', IP_ADDRESS: '8.8.4.4', SECRET: fake('gh', 'p_', 'a1B2c3D4e5F6g7H8i9J0k1L2') };
  for (const [kind, value] of Object.entries(values))
    for (const before of ['\\n', '\\\\n', '\\t', '\x1b[32m', '\\u001b[1;32m']) assert.equal(kinds(`x${before}${value}`), `x${before}<${kind}>`);
});

test('leaves ordinary code alone', () => {
  for (const text of [
    'git@github.com:acme/app.git', 'you@example.com', 'icon@2x.png', 'react@19.0.0', 'press@acme.test', '127.0.0.1:3000', 'max_tokens: 4096',
    'const token = getToken(user)', 'password: ${{ secrets.DB_PASSWORD_2 }}', 'TOKEN=$MY_TOKEN_123', 'postgresql://postgres:postgres@127.0.0.1:5432/postgres', 'type="password"', 'basic understanding of this', 'const secret = await loadSecret2(name)', 'apiKey: process.env.KEY_2', '2024-01-15T10:00:00.000Z', '1700000000000', 'std::vector<int>', 'version 1.2.3',
    'toolu_01A09q90qw90lq917835lq9', '0a1b2c3d4e5f6a7b8c9d', fake('-----BEGIN PRIVATE', ' KEY----- starts a key'), 'a+b=c', '+2024-01-15 a new line', '+3.14159265', '01.02.2024 10:30', '01/02/2024', '+20240115120000', '0000000000', 'decode(token: Uint8Array)', 'token: OAuth2Token', 'PWD=/home/dev/project1', 'bypass: "feature_v1_flag"', 'postgres://app:app@localhost/app',
    fake('5000-', '1234567'), fake('8327-9, ', '123 456 789-0'), '[1200, 3456789]', '2024-01-15 1234567', '2022-03-02 200', '2025-03-02 500', 'Omsättning 2023 1 234 567 kr', fake('5000-', '0000000'),
  ]) assert.equal(run(text).masked, text);
});

test('a secret seen once is still found when it comes back without its name', () => {
  const known = new Set<string>();
  const send = (text: string) => {
    const masker = createMasker(rules, 'k', known);
    masker.collect(text);
    return masker.finish().mask(text);
  };
  send('DB_PASSWORD=hunter2hunter2');
  assert.match(send('log in with hunter2hunter2 now'), /^log in with <SECRET_[0-9a-f]{10}> now$/);
  for (let i = 0; i < 300; i++) send(`password=filler${i}filler`);
  assert.equal(known.size, 200);
});

test('the same value gives the same token each time, and another key gives another', () => {
  assert.equal(run('Hi Anna').masked, `Hi ${run('Anna').masked}`);
  assert.notEqual(run('Anna').masked, run('Anna', 'other').masked);
});

test('puts the originals back', () => {
  const text = 'Anna Bell, anna@bell.test, DB_PASSWORD=hunter2hunter2';
  const { masked, originals } = run(text);
  assert.equal(restore(masked, originals), text);
  assert.equal(restore('<EMAIL_ADDRESS_0000000000>', originals), '<EMAIL_ADDRESS_0000000000>');
});

test('puts a value back when its token arrives in pieces of any size', () => {
  const text = 'if a < b, tell Anna Bell <b>now</b> at anna@bell.test <';
  const { masked, originals } = run(text);
  for (let size = 1; size <= masked.length; size++) {
    const restorer = createRestorer(originals, false);
    let out = '';
    for (let i = 0; i < masked.length; i += size) out += restorer.push(masked.slice(i, i + size));
    assert.equal(out + restorer.flush(), text, `pieces of ${size}`);
  }
});

test('escapes a value put back inside raw JSON', () => {
  const originals = new Map([['<SECRET_0123456789>', 'a"b\nc']]);
  assert.deepEqual(JSON.parse(restore('{"x":"<SECRET_0123456789>"}', originals, true)), { x: 'a"b\nc' });
});

test('a text built to make the patterns slow stays fast', () => {
  const start = performance.now();
  for (const line of ['error: ', '-ab: \n']) run(fake('-----BEGIN PRIVATE', ' KEY-----\n', line.repeat(40), '!'));
  run(fake('-----BEGIN PRIVATE', ' KEY-----') + '\n+'.repeat(20) + '!');
  for (const piece of [fake('-----BEGIN PRIVATE', ' KEY-----', '\n+'.repeat(19), '!'), 'eyJabcdefgh-', 'password="a', "password='", '--password ', 'password: a = ', fake('token=x1', '.'.repeat(49_990), 'a'), 'a://b:c', '4111 ', 'GB82 WEST ', '+44 20 ', '020 7946 ', '555.', '8327-9, 1 ', '5000-1 ', '08-12 ', '4670']) run(piece.repeat(Math.ceil(50_000 / piece.length)));
  assert.ok(performance.now() - start < 1500);
});

test('stays fast on a large chat', () => {
  const text = ('const x = { id: 12345, name: "thing", url: "https://a.b/c?d=e" }; Anna wrote this. ' + 'QUJDREVG'.repeat(40) + '\n').repeat(5000);
  const start = performance.now();
  run(text);
  const ms = performance.now() - start;
  console.log(`${(text.length / 1e6).toFixed(1)} MB in ${ms.toFixed(0)} ms`);
  assert.ok(ms < 3000);
});

test('a file made to slow the masking down does not freeze it', () => {
  const file = Array.from({ length: 360 }, (_, at) => `password=${'\\'.repeat(120 - (at % 120))}"`).join('');
  const start = performance.now();
  run(file);
  assert.ok(performance.now() - start < 1500);
});

test('country rules run only for the countries on the list', () => {
  const text = `born ${fake('811218-', '9876')}, ssn ${fake('123-45-', '6789')}`;
  const masked = (countries?: string[]) => {
    const masker = createMasker({ deny: [], allow: [], countries }, 'k');
    masker.collect(text);
    return masker.finish().mask(text).replace(/_[0-9a-f]{10}>/g, '>');
  };
  assert.equal(masked(), text);
  assert.equal(masked(['se']), `born <PERSONNUMMER>, ssn ${fake('123-45-', '6789')}`);
  assert.equal(masked(['se', 'us']), 'born <PERSONNUMMER>, ssn <US_SSN>');
  assert.throws(() => createMasker({ deny: [], allow: [], countries: ['xx'] }, 'k'));
});
