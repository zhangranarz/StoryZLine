'use strict';

const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { resolveLocation, loginCheckUrl, responseProblem } = require('../public/shared/location');
const { analyse } = require('../public/shared/java');
const { checkTarget } = require('../lib/proxy');

const server = { baseUrl: 'https://git.example.com/bitbucket', project: 'ECOM', repo: 'ecomm-api', branch: 'develop' };
const cloud = { baseUrl: 'https://bitbucket.org', branch: 'main' };

test('Server browse URL resolves to the raw REST endpoint', () => {
  const r = resolveLocation('https://git.example.com/bitbucket/projects/ECOM/repos/ecomm-api/browse/src/main/java/A.java?at=refs%2Fheads%2Frelease%2F1.2', server);
  assert.strictEqual(r.project, 'ECOM');
  assert.strictEqual(r.ref, 'refs/heads/release/1.2');
  assert.strictEqual(r.rawUrl, 'https://git.example.com/bitbucket/rest/api/1.0/projects/ECOM/repos/ecomm-api/raw/src/main/java/A.java?at=refs%2Fheads%2Frelease%2F1.2');
});

test('Server personal repo URL uses ~user project', () => {
  const r = resolveLocation('https://git.example.com/bitbucket/users/jdoe/repos/x/browse/A.java', server);
  assert.strictEqual(r.project, '~jdoe');
  assert.match(r.rawUrl, /projects\/~jdoe\/repos\/x\/raw\/A\.java\?at=develop$/);
});

test('plain path uses the default repo and Windows separators', () => {
  const r = resolveLocation('\\src\\main\\java\\B.java', server);
  assert.strictEqual(r.path, 'src/main/java/B.java');
  assert.strictEqual(r.rawUrl, 'https://git.example.com/bitbucket/rest/api/1.0/projects/ECOM/repos/ecomm-api/raw/src/main/java/B.java?at=develop');
});

test('Cloud src URL resolves to the 2.0 API', () => {
  const r = resolveLocation('https://bitbucket.org/acme/ecomm/src/main/src/C.java', cloud);
  assert.strictEqual(r.rawUrl, 'https://api.bitbucket.org/2.0/repositories/acme/ecomm/src/main/src/C.java');
  assert.strictEqual(loginCheckUrl(cloud), 'https://api.bitbucket.org/2.0/user');
  assert.strictEqual(loginCheckUrl(server), 'https://git.example.com/bitbucket/rest/api/1.0/projects?limit=1');
});

test('rejects foreign hosts, traversal and missing defaults', () => {
  assert.throws(() => resolveLocation('https://evil.example.net/projects/A/repos/b/browse/x.java', server), /does not match/);
  assert.throws(() => resolveLocation('src/../../etc/passwd', server), /\.\./);
  assert.throws(() => resolveLocation('A.java', { baseUrl: 'https://git.example.com' }), /default project and repo/);
  assert.throws(() => resolveLocation('A.java', { baseUrl: 'file:///etc' }), /must start with http/);
});

test('proxy only sends the login to the Bitbucket host', () => {
  assert.doesNotThrow(() => checkTarget('https://git.example.com/x', 'https://git.example.com/bitbucket'));
  assert.doesNotThrow(() => checkTarget('https://api.bitbucket.org/2.0/user', 'https://bitbucket.org'));
  assert.throws(() => checkTarget('https://evil.example.net/x', 'https://git.example.com'), /Refusing/);
  assert.throws(() => checkTarget('file:///etc/passwd', 'https://git.example.com'), /http\(s\)/);
});

test('responseProblem explains Bitbucket replies', () => {
  assert.strictEqual(responseProblem({ status: 200, contentType: 'text/plain' }, 'nf'), null);
  assert.match(responseProblem({ status: 401 }, 'nf'), /rejected the login/);
  assert.strictEqual(responseProblem({ status: 404 }, 'nf'), 'nf');
  assert.match(responseProblem({ status: 200, contentType: 'text/html' }, 'nf'), /HTML page/);
});

const JAVA = `package com.bank.ecomm.enq;

import org.springframework.web.bind.annotation.*;

/** Handles @GetMapping("/not-real") in a comment. */
@RestController
@RequestMapping(value = "/enq/customer", produces = "application/json")
public class PortfolioEndpoint {

    // @PostMapping("/commented-out")
    @GetMapping("/portfolio/{customerId}")
    public Portfolio getPortfolio(@PathVariable("customerId") String id) {
        return service.find(id);
    }

    @RequestMapping(path = {"/summary", "/overview"}, method = {RequestMethod.GET, RequestMethod.POST})
    public Summary summary() { return null; }

    @PostMapping
    public void create(@RequestBody Portfolio p) { }
}
`;

test('finds Spring mappings and ignores comments', () => {
  const a = analyse(JAVA, '');
  assert.strictEqual(a.packageName, 'com.bank.ecomm.enq');
  const rows = a.endpoints.flatMap(e => e.paths.map(p => `${e.methods.join('|')} ${p} ${e.methodName}`));
  assert.deepStrictEqual(rows, [
    'GET /enq/customer/portfolio/{customerId} getPortfolio',
    'GET|POST /enq/customer/summary summary',
    'GET|POST /enq/customer/overview summary',
    'POST /enq/customer create',
  ]);
  assert.strictEqual(a.endpoints[0].declLine, 12);
});

test('each endpoint knows its whole section, from leading comments to the closing brace', () => {
  const [portfolio, summary, overview, create] = analyse(JAVA, '').endpoints.flatMap(e => e.paths.map(() => e));
  assert.deepStrictEqual([portfolio.startLine, portfolio.endLine], [10, 14]);  // includes the // comment above
  assert.deepStrictEqual([summary.startLine, summary.endLine], [16, 17]);      // one-line body
  assert.strictEqual(overview, summary);
  assert.deepStrictEqual([create.startLine, create.endLine], [19, 20]);

  const tricky = [
    '@RestController',
    'public class T {',
    '    /**',
    '     * Javadoc with a } brace.',
    '     */',
    '    @GetMapping("/t")',
    '    public String t() {',
    '        String s = "}{";',
    '        char c = \'}\';',
    '        if (s.isEmpty()) { return "x"; }',
    '        return s;',
    '    }',
    '}',
  ].join('\n');
  const t = analyse(tricky, '/t').matches[0];
  assert.deepStrictEqual([t.startLine, t.endLine], [3, 12]);

  const iface = '@Path("/a")\npublic interface A {\n  @GET\n  @Path("/b")\n  Response b();\n}';
  const b = analyse(iface, '/a/b').matches[0];
  assert.deepStrictEqual([b.startLine, b.endLine], [3, 5]);  // no body: ends at the ";"
});

test('matches an eCommAPI with a context path and a path variable', () => {
  const a = analyse(JAVA, 'https://api.bank.com/spl-banking/enq/customer/portfolio/12345?x=1');
  assert.strictEqual(a.matches[0].methodName, 'getPortfolio');
  assert.strictEqual(a.matches[0].match, 'suffix');
  const exact = analyse(JAVA, '/enq/customer/summary/');
  assert.strictEqual(exact.matches[0].match, 'exact');
});

test('JAX-RS @Path with verb annotations', () => {
  const src = '@Path("/accounts")\npublic class A {\n  @GET\n  @Path("{id}/balance")\n  public Response bal(@PathParam("id") String id) { return null; }\n}';
  const a = analyse(src, '/accounts/9/balance');
  assert.deepStrictEqual(a.endpoints[0].methods, ['GET']);
  assert.strictEqual(a.matches[0].match, 'exact');
});

// A fake Bitbucket Server that accepts jdoe / s3cret. /redirect-away sends the client to
// another host name (localhost instead of 127.0.0.1); the login must never follow it there.
async function startMockBitbucket() {
  const leaks = [];
  const mock = http.createServer((req, res) => {
    if (req.url === '/redirect-away') {
      res.writeHead(302, { Location: `http://localhost:${mock.address().port}/landed` });
      return res.end();
    }
    if (req.url === '/landed') {
      if (req.headers.authorization) leaks.push(req.headers.authorization);
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      return res.end('landed');
    }
    const ok = req.headers.authorization === 'Basic ' + Buffer.from('jdoe:s3cret').toString('base64');
    if (!ok) { res.writeHead(401); return res.end(); }
    if (req.url.includes('Missing.java')) { res.writeHead(404); return res.end(); }
    const raw = req.url.includes('/raw/');
    res.writeHead(200, { 'Content-Type': raw ? 'text/plain' : 'application/json' });
    res.end(raw ? JAVA : '{"values":[]}');
  });
  await new Promise(r => mock.listen(0, '127.0.0.1', r));
  return { mock, leaks, baseUrl: `http://127.0.0.1:${mock.address().port}` };
}

// The same checks run against the Node, PowerShell and Python servers.
async function checkServer(app, { baseUrl, leaks }) {
  const connection = { baseUrl, user: 'jdoe', password: 's3cret' };
  const post = (body, headers = {}) => fetch(app + '/api/get', {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
  });

  const page = await fetch(app + '/');
  assert.strictEqual(page.status, 200);
  assert.match(await page.text(), /shared\/java\.js/);
  const script = await fetch(app + '/shared/location.js');
  assert.strictEqual(script.status, 200);
  assert.strictEqual(await script.text(), require('fs').readFileSync(path.join(__dirname, '..', 'public', 'shared', 'location.js'), 'utf8'));
  assert.strictEqual((await fetch(app + '/..%2fserver.js')).status, 403);

  const loc = resolveLocation('src/PortfolioEndpoint.java', { baseUrl, project: 'ECOM', repo: 'api', branch: 'main' });
  const file = await (await post({ url: loc.rawUrl, connection })).json();
  assert.strictEqual(file.status, 200);
  assert.strictEqual(file.body, JAVA);
  assert.strictEqual(analyse(file.body, '/enq/customer/summary').matches[0].methodName, 'summary');

  assert.strictEqual((await (await post({ url: loginCheckUrl({ baseUrl }), connection })).json()).status, 200);
  assert.strictEqual((await (await post({ url: loc.rawUrl, connection: { ...connection, password: 'nope' } })).json()).status, 401);
  assert.strictEqual((await (await post({ url: loc.rawUrl.replace('PortfolioEndpoint', 'Missing'), connection })).json()).status, 404);

  const foreign = await post({ url: 'http://evil.example.net/x', connection });
  assert.strictEqual(foreign.status, 403);
  assert.match((await foreign.json()).error, /Refusing/);
  assert.strictEqual((await post({ url: loc.rawUrl, connection }, { Origin: 'https://evil.example' })).status, 403);
  const plain = await fetch(app + '/api/get', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{}' });
  assert.strictEqual(plain.status, 403);
  const down = await post({ url: 'http://127.0.0.1:9/x', connection: { ...connection, baseUrl: 'http://127.0.0.1:9' } });
  assert.strictEqual(down.status, 502);
  assert.match((await down.json()).error, /Could not reach Bitbucket/);

  // A redirect may be refused or followed, but the login must not reach the other host.
  await post({ url: baseUrl + '/redirect-away', connection });
  assert.deepStrictEqual(leaks, [], 'login was forwarded to a redirect target on another host');
}

async function checkSpawnedServer(command, args, port) {
  const mockInfo = await startMockBitbucket();
  const child = spawn(command, args);
  let out = '';
  child.stdout.on('data', d => { out += d; });
  child.stderr.on('data', d => { out += d; });
  try {
    for (let i = 0; i < 100 && !out.includes('running at'); i++) await new Promise(r => setTimeout(r, 100));
    assert.match(out, /running at/, `${command} server did not start:\n${out}`);
    await checkServer(`http://127.0.0.1:${port}`, mockInfo);
  } finally {
    child.kill();
    mockInfo.mock.close();
  }
}

test('Node server proxies Bitbucket with the page login', async () => {
  const mockInfo = await startMockBitbucket();
  process.env.PORT = '5191';
  const { server: app } = require('../server');
  await new Promise(r => app.listen(5191, '127.0.0.1', r));
  try {
    await checkServer('http://127.0.0.1:5191', mockInfo);
  } finally {
    app.close();
    mockInfo.mock.close();
  }
});

const hasPowerShell = process.platform === 'win32' && spawnSync('powershell', ['-NoProfile', '-Command', 'exit 0']).status === 0;
const python = ['python', 'python3'].find(p => spawnSync(p, ['-c', 'import sys; sys.exit(0 if sys.version_info >= (3, 7) else 1)']).status === 0);

test('PowerShell server behaves the same', { skip: !hasPowerShell && 'Windows PowerShell not available' }, () =>
  checkSpawnedServer('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, '..', 'server.ps1'), '-Port', '5192'], 5192));

test('Python server behaves the same', { skip: !python && 'Python 3.7+ not available' }, () =>
  checkSpawnedServer(python, ['-u', path.join(__dirname, '..', 'server.py'), '--port', '5193'], 5193));

test('Python server goes direct when the company proxy demands a login (407)', { skip: !python && 'Python 3.7+ not available' }, async () => {
  const { mock, baseUrl } = await startMockBitbucket();
  // A proxy that refuses everything, like a company proxy wanting a Windows sign-in.
  const seen = [];
  const proxy = http.createServer((req, res) => {
    seen.push(req.method);
    res.writeHead(407, { 'Proxy-Authenticate': 'NTLM' });
    res.end();
  });
  proxy.on('connect', (req, socket) => {
    seen.push('CONNECT');
    socket.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: NTLM\r\nContent-Length: 0\r\n\r\n');
  });
  await new Promise(r => proxy.listen(0, '127.0.0.1', r));
  const proxyUrl = `http://127.0.0.1:${proxy.address().port}`;
  const env = { ...process.env, HTTP_PROXY: proxyUrl, HTTPS_PROXY: proxyUrl, http_proxy: proxyUrl, https_proxy: proxyUrl };
  for (const k of ['NO_PROXY', 'no_proxy']) delete env[k];
  const child = spawn(python, ['-u', path.join(__dirname, '..', 'server.py'), '--port', '5194'], { env });
  let out = '';
  child.stdout.on('data', d => { out += d; });
  child.stderr.on('data', d => { out += d; });
  const connection = { baseUrl, user: 'jdoe', password: 's3cret' };
  const post = body => fetch('http://127.0.0.1:5194/api/get', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  try {
    for (let i = 0; i < 100 && !out.includes('Proxy mode'); i++) await new Promise(r => setTimeout(r, 100));
    assert.match(out, /Proxy mode: auto/);

    // Plain http: the proxy answers 407, then StoryZLine connects directly and gets the file.
    const loc = resolveLocation('src/PortfolioEndpoint.java', { baseUrl, project: 'ECOM', repo: 'api', branch: 'main' });
    const file = await (await post({ url: loc.rawUrl, connection })).json();
    assert.strictEqual(file.status, 200);
    assert.strictEqual(file.body, JAVA);
    assert.ok(seen.includes('GET'), 'request should have tried the proxy first');

    // https: the proxy refuses the tunnel ("Tunnel connection failed: 407"); the direct retry is also
    // attempted (it fails here because the mock has no TLS) and the error names both.
    const httpsBase = baseUrl.replace('http:', 'https:');
    const r = await post({ url: httpsBase + '/x', connection: { ...connection, baseUrl: httpsBase } });
    assert.strictEqual(r.status, 502);
    assert.match((await r.json()).error, /directly.*also refused \(407/s);
    assert.ok(seen.includes('CONNECT'), 'https request should have tried the proxy tunnel first');
  } finally {
    child.kill();
    proxy.close();
    mock.close();
  }
});

// ---- Pick from Excel ----

const zlib = require('zlib');
const { buildFileUrl } = require('../public/shared/location');
const { readXlsx, readCsv, toEntries, readTable } = require('../public/shared/excel');

test('buildFileUrl joins Bitbucket URL, project, repo, location, path and file name', () => {
  const parts = {
    baseUrl: 'https://git.example.com/bitbucket/', project: 'ECOM', repo: 'ecomm-api', branch: 'develop',
    location: '/src/main/java/com/bank/ecomm/', path: '\\enq\\customer\\', fileName: 'PortfolioEndpoint',
  };
  const url = buildFileUrl(parts);
  assert.strictEqual(url, 'https://git.example.com/bitbucket/projects/ECOM/repos/ecomm-api/browse/src/main/java/com/bank/ecomm/enq/customer/PortfolioEndpoint.java?at=develop');
  // It reads back to the same file.
  const back = resolveLocation(url, { baseUrl: parts.baseUrl });
  assert.deepStrictEqual([back.project, back.repo, back.ref, back.path],
    ['ECOM', 'ecomm-api', 'develop', 'src/main/java/com/bank/ecomm/enq/customer/PortfolioEndpoint.java']);

  assert.strictEqual(buildFileUrl({ ...parts, branch: '', path: '', fileName: 'A.java' }),
    'https://git.example.com/bitbucket/projects/ECOM/repos/ecomm-api/browse/src/main/java/com/bank/ecomm/A.java');
  assert.strictEqual(buildFileUrl({ baseUrl: 'https://bitbucket.org', project: 'acme', repo: 'api', branch: 'main', location: 'src', fileName: 'B' }),
    'https://bitbucket.org/acme/api/src/main/src/B.java');
  const release = buildFileUrl({ ...parts, branch: 'release/1.2' });
  assert.match(release, /\?at=release\/1\.2$/);
  assert.strictEqual(resolveLocation(release, { baseUrl: parts.baseUrl }).ref, 'release/1.2');
  assert.throws(() => buildFileUrl({ ...parts, fileName: '' }), /Fill in File/);

  // A separate extension part: added once, with or without its dot; "" adds none.
  const noLoc = { ...parts, location: '', path: 'src/main/resources', branch: '' };
  assert.match(buildFileUrl({ ...noLoc, fileName: 'application', extension: '.yml' }), /\/src\/main\/resources\/application\.yml$/);
  assert.match(buildFileUrl({ ...noLoc, fileName: 'application', extension: 'properties' }), /\/application\.properties$/);
  assert.match(buildFileUrl({ ...noLoc, fileName: 'Portfolio.java', extension: '.java' }), /\/Portfolio\.java$/);
  assert.match(buildFileUrl({ ...noLoc, fileName: 'Dockerfile', extension: '' }), /\/Dockerfile$/);
  assert.throws(() => buildFileUrl({ ...noLoc, fileName: 'a', extension: '.ja va' }), /Extension may only/);
  assert.throws(() => buildFileUrl({ ...parts, path: '../secret' }), /\.\./);
});

test('CSV list: header found below a title, semicolons, quotes and duplicates', () => {
  const csv = '﻿My endpoint list;;;;\r\n' +
    'Bitbucket URL;Project Key;Repository;Branch;EndPoint Java File Location\r\n' +
    'https://git.example.com;ECOM;ecomm-api;develop;"src/main/java/a;b"\r\n' +
    'https://git.example.com;ECOM;ecomm-api;develop;"src/main/java/a;b"\r\n' +
    ';;;;\r\n' +
    'https://git.example.com;PAY;pay-api;main;src/main/java/pay\r\n';
  const { entries, columns } = toEntries(readCsv(csv));
  assert.deepStrictEqual(columns, ['baseUrl', 'project', 'repo']);
  // Branch and Endpoint Java file location are not read; the duplicate row is dropped.
  assert.deepStrictEqual(entries, [
    { baseUrl: 'https://git.example.com', project: 'ECOM', repo: 'ecomm-api' },
    { baseUrl: 'https://git.example.com', project: 'PAY', repo: 'pay-api' },
  ]);
  assert.throws(() => toEntries([['Name', 'Value'], ['a', 'b']]), /header row/);
});

test('an empty Bitbucket URL or Project key cell means "same as above"', () => {
  // Laid out like a real list: the URL is only written on the first row.
  const rows = [
    ['Bitbucket URL', 'Project key', 'Repository', 'Branch'],
    ['https://bitbucket.example.com/', 'SPL', 'ecomm-services', 'Develop'],
    ['', 'SPL', 'enterprise-services', 'Develop'],
    ['', '', 'batch-services', ''],
    ['', 'PAY', 'pay-api', ''],
    ['', '', '', 'a note in the Branch column'],
    ['https://other.example.com', 'CARD', 'card-api', ''],
  ];
  assert.deepStrictEqual(toEntries(rows).entries, [
    { baseUrl: 'https://bitbucket.example.com/', project: 'SPL', repo: 'ecomm-services' },
    { baseUrl: 'https://bitbucket.example.com/', project: 'SPL', repo: 'enterprise-services' },
    { baseUrl: 'https://bitbucket.example.com/', project: 'SPL', repo: 'batch-services' },
    { baseUrl: 'https://bitbucket.example.com/', project: 'PAY', repo: 'pay-api' },
    { baseUrl: 'https://other.example.com', project: 'CARD', repo: 'card-api' },
  ]);
  // The first row can't borrow from above.
  assert.throws(() => toEntries([['Bitbucket URL', 'Project key', 'Repository'], ['', 'SPL', 'x']]), /no filled-in rows/);
});

// Builds a zip the way Excel does (deflated entries, central directory at the end).
function makeZip(files) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text, 'utf8');
    const stored = name.endsWith('.rels');  // exercise both stored and deflated entries
    const data = stored ? raw : zlib.deflateRawSync(raw);
    const nameBuf = Buffer.from(name);
    const crc = zlib.crc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(stored ? 0 : 8, 8);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6);
    central.writeUInt16LE(stored ? 0 : 8, 10); central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20); central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, data);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

test('reads the first sheet of an .xlsx file', async () => {
  const xlsx = makeZip({
    '[Content_Types].xml': '<?xml version="1.0"?><Types/>',
    'xl/workbook.xml': '<workbook xmlns:r="r"><sheets><sheet name="Endpoints" sheetId="3" r:id="rId7"/><sheet name="Other" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId7" Target="worksheets/sheet7.xml"/></Relationships>',
    'xl/sharedStrings.xml': '<sst count="7"><si><t>Bitbucket URL</t></si><si><t>Project key</t></si>' +
      '<si><r><rPr><b/></rPr><t>Repo</t></r><r><t xml:space="preserve">sitory</t></r></si><si><t>Branch</t></si>' +
      '<si><t>Endpoint Java file location</t></si><si><t>https://git.example.com/bitbucket</t></si><si><t>feature/a&amp;b</t></si></sst>',
    'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>wrong sheet</t></is></c></row></sheetData></worksheet>',
    'xl/worksheets/sheet7.xml': '<worksheet><sheetData>' +
      '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c><c r="E1" t="s"><v>4</v></c></row>' +
      '<row r="2"><c r="A2" t="s"><v>5</v></c><c r="B2" t="inlineStr"><is><t>ECOM</t></is></c><c r="C2" t="str"><v>ecomm-api</v></c><c r="D2" t="s"><v>6</v></c><c r="E2" s="1"/></row>' +
      '<row r="3" spans="1:5"/>' +
      '<row r="4"><c r="A4" t="s"><v>5</v></c><c r="B4"><v>2024</v></c><c r="C4" t="inlineStr"><is><t>legacy</t></is></c><c r="E4" t="inlineStr"><is><t>src/main/java</t></is></c></row>' +
      '</sheetData></worksheet>',
  });
  const rows = await readTable('Endpoints.xlsx', xlsx);
  assert.deepStrictEqual(rows[0], ['Bitbucket URL', 'Project key', 'Repository', 'Branch', 'Endpoint Java file location']);
  const { entries } = toEntries(rows);
  assert.strictEqual(rows[1][3], 'feature/a&b');  // entities decoded
  assert.deepStrictEqual(entries, [
    { baseUrl: 'https://git.example.com/bitbucket', project: 'ECOM', repo: 'ecomm-api' },
    { baseUrl: 'https://git.example.com/bitbucket', project: '2024', repo: 'legacy' },
  ]);
  await assert.rejects(readXlsx(Buffer.from('not a zip')), /not an \.xlsx/);
  await assert.rejects(readTable('old.xls', Buffer.alloc(0)), /\.xls files are not supported/);
});

// ---- Demo kit (samples/ and tools/mock_bitbucket.py) ----

const fs = require('fs');
const SAMPLES = path.join(__dirname, '..', 'samples');
const sample = p => fs.readFileSync(path.join(SAMPLES, p), 'utf8');
const SPRING = 'ecomm-services/src/main/java/com/example/ecomm/enq/CustomerPortfolioEndpoint.java';
const JAXRS = 'enterprise-services/src/main/java/com/example/enterprise/AccountBalanceResource.java';

test('demo files give the results listed in samples/README.md', () => {
  const found = (file, api) => analyse(sample(file), api).matches.map(m => `${m.methods.join('|')} ${m.methodName} ${m.match}`);
  assert.deepStrictEqual(found(SPRING, '/spl-banking/enq/customer/portfolio/12345'),
    ['GET getPortfolio suffix', 'POST updatePortfolio suffix']);
  assert.deepStrictEqual(found(SPRING, '/enq/customer/overview'), ['GET|POST summary exact']);
  assert.deepStrictEqual(found(SPRING, '/spl-banking/enq/customer/portfolio/12345/holdings/H-9'), ['DELETE removeHolding suffix']);
  assert.deepStrictEqual(found(SPRING, '/enq/customer/unknown'), []);
  assert.deepStrictEqual(found(JAXRS, '/accounts/123-456/balance'), ['GET balance exact']);
  assert.deepStrictEqual(found(JAXRS, '/spl-banking/accounts/123-456/transactions?from=2024-01-01'), ['GET transactions suffix']);
  assert.deepStrictEqual(found(JAXRS, '/accounts/123-456/close'), ['POST close exact']);

  // The "braces inside text" line doesn't cut getPortfolio short, and the helper isn't an endpoint.
  const lines = sample(SPRING).split(/\r?\n/);
  const get = analyse(sample(SPRING), '/enq/customer/portfolio/1').matches.find(m => m.methodName === 'getPortfolio');
  assert.match(lines[get.endLine - 1], /^ {4}\}$/);
  assert.match(lines.slice(get.startLine - 1, get.endLine).join('\n'), /^ {4}\/\*\*[\s\S]*braces inside text[\s\S]*return PortfolioResponseBuilder\.portfolio/);
  assert.ok(!analyse(sample(SPRING), '').endpoints.some(e => e.methodName === 'auditTrail'));

  const list = toEntries(readCsv(sample('demo-list.csv'))).entries;
  assert.deepStrictEqual(list.map(e => `${e.baseUrl} ${e.project}/${e.repo}`),
    ['http://127.0.0.1:5199 DEMO/ecomm-services', 'http://127.0.0.1:5199 DEMO/enterprise-services', 'http://127.0.0.1:5199 DEMO/banking-api',
      'http://127.0.0.1:5199 DEMO/spl-core', 'http://127.0.0.1:5199 DEMO/spl-payments']);
});

test('mock Bitbucket serves the demo files through server.py', { skip: !python && 'Python 3.7+ not available' }, async () => {
  const start = (args, ready) => new Promise((resolve, reject) => {
    const child = spawn(python, ['-u', ...args]);
    let out = '';
    const timer = setTimeout(() => reject(new Error(`did not start:\n${out}`)), 10000);
    const onData = d => { out += d; if (out.includes(ready)) { clearTimeout(timer); resolve(child); } };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
  });
  const mock = await start([path.join(__dirname, '..', 'tools', 'mock_bitbucket.py'), '--port', '5198'], 'Mock Bitbucket at');
  const app = await start([path.join(__dirname, '..', 'server.py'), '--port', '5195', '--proxy', 'direct'], 'Proxy mode');
  const get = (url, password = 'demo') => fetch('http://127.0.0.1:5195/api/get', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url, connection: { baseUrl: 'http://127.0.0.1:5198', user: 'tester', password } }),
  }).then(r => r.json());
  try {
    const base = { baseUrl: 'http://127.0.0.1:5198', project: 'DEMO', repo: 'ecomm-services', path: 'src/main/java/com/example/ecomm/enq', fileName: 'CustomerPortfolioEndpoint', extension: '.java' };
    const loc = resolveLocation(buildFileUrl(base), { baseUrl: base.baseUrl });
    const file = await get(loc.rawUrl);
    assert.strictEqual(file.status, 200);
    assert.strictEqual(file.body, sample(SPRING));
    assert.strictEqual((await get(loginCheckUrl(base))).status, 200);
    assert.strictEqual((await get(loginCheckUrl(base), 'wrong')).status, 401);
    const missing = resolveLocation(buildFileUrl({ ...base, fileName: 'Missing' }), { baseUrl: base.baseUrl });
    assert.strictEqual((await get(missing.rawUrl)).status, 404);
    const escape = resolveLocation('http://127.0.0.1:5198/projects/DEMO/repos/ecomm-services/browse/x.java', { baseUrl: base.baseUrl });
    assert.strictEqual((await get(escape.rawUrl.replace('/raw/x.java', '/raw/..%2F..%2Fserver.py'))).status, 404);
    const { folderListUrl, parseFolderListing, globToRegExp } = require('../public/shared/location');
    const where = { project: 'DEMO', repo: 'banking-api', ref: '', folder: 'src/main/resources/routes' };
    let url = folderListUrl(where, { baseUrl: base.baseUrl }).replace('limit=1000', 'limit=2');
    const names = [];
    let pages = 0;
    while (url) {
      const reply = await get(url);
      assert.strictEqual(reply.status, 200);
      const list = parseFolderListing(reply.body, url, false);
      names.push(...list.files);
      url = list.next;
      pages++;
    }
    assert.ok(pages >= 2, 'paged');
    assert.deepStrictEqual(names.filter(n => globToRegExp('payment*.xml').test(n)).sort(),
      ['payment-routes.xml', 'payment-spl-1.1.xml', 'payment-v-1.1.xml']);
    assert.ok(names.includes('refund-routes.xml'));
    assert.strictEqual((await get(folderListUrl({ ...where, folder: 'no/such/folder' }, { baseUrl: base.baseUrl }))).status, 404);

    const { fileListUrl, parseFileList } = require('../public/shared/location');
    const scan = async folder => {
      let next = fileListUrl({ project: 'DEMO', repo: 'banking-api', ref: '', folder }, { baseUrl: base.baseUrl }).replace('limit=1000', 'limit=4');
      const all = [];
      let n = 0;
      while (next) {
        const reply = await get(next);
        assert.strictEqual(reply.status, 200);
        const page = parseFileList(reply.body, next, false, folder);
        all.push(...page.files);
        next = page.next;
        n++;
      }
      return { all, pages: n };
    };
    const whole = await scan('');
    const onDisk = [];
    const walk = d => { for (const e of fs.readdirSync(path.join(SAMPLES, 'banking-api', d), { withFileTypes: true })) (e.isDirectory() ? walk : x => onDisk.push(x))(d ? d + '/' + e.name : e.name); };
    walk('');
    assert.deepStrictEqual(whole.all.slice().sort(), onDisk.sort());
    assert.ok(whole.pages > 1, 'paged');
    const routes = await scan('src/main/resources/routes');
    assert.ok(routes.all.includes('src/main/resources/routes/base/base-routes.xml'));  // full paths, all levels
    assert.ok(routes.all.every(f => f.startsWith('src/main/resources/routes/')));
    assert.strictEqual((await get(fileListUrl({ project: 'DEMO', repo: 'banking-api', folder: 'nope' }, { baseUrl: base.baseUrl }))).status, 404);
  } finally {
    app.kill();
    mock.kill();
  }
});

// ---- Tracing API path -> Endpoint -> API -> Controller ----

const { traceFlows, findMethods } = require('../public/shared/java');
const API_FILE = 'ecomm-services/src/main/java/com/example/ecomm/enq/controller/CustomerPortfolioApi.java';
const CTL_FILE = 'ecomm-services/src/main/java/com/example/ecomm/enq/controller/CustomerPortfolioController.java';
const flowText = r => `${r.methods.join('|')} ${r.paths.join(',')} | ${r.endpoint ? r.endpoint.name : '-'} -> ` +
  `${r.api.map(c => c.name).join('+') || '-'} -> ${r.controller.map(c => c.name).join('+') || '-'}`;

test('findMethods finds declarations, not calls, ifs or object creation', () => {
  const src = [
    'public class C {',
    '  private final Foo foo = new Foo(1);',
    '  /** Doc. */',
    '  @Override',
    '  public <T> List<T> list(Map<String, List<T>> in) throws IOException, X {',
    '    if (in.isEmpty()) { return new ArrayList<>(); }',
    '    for (String k : in.keySet()) foo.bar(k);',
    '    return helper(in);',
    '  }',
    '  abstract void later(int a);',
    '  C(int x) { this.x = x; }',
    '}',
  ].join('\n');
  // A constructor without a modifier (C(int x)) isn't listed; constructors never take part in links.
  assert.deepStrictEqual(findMethods(src).map(m => `${m.name} ${m.startLine}-${m.endLine}`), ['list 3-9', 'later 10-10']);
});

test('the API path leads through the demo Endpoint to the API and Controller methods', () => {
  const flow = apiPath => traceFlows({ endpoint: sample(SPRING), api: sample(API_FILE), controller: sample(CTL_FILE), apiPath });
  const text = r => `${r.match} ${flowText(r)}`;
  assert.deepStrictEqual(flow('/spl-banking/enq/customer/portfolio/12345').rows.map(text), [
    'suffix GET /enq/customer/portfolio/{customerId} | getPortfolio -> getPortfolio -> getPortfolio',
    'suffix POST /enq/customer/portfolio/{customerId} | updatePortfolio -> validate+savePortfolio -> validate+savePortfolio',
  ]);
  assert.deepStrictEqual(flow('/enq/customer/overview').rows.map(text), ['exact GET|POST /enq/customer/overview | summary -> summary -> summary']);
  assert.deepStrictEqual(flow('/enq/customer/portfolio/1/export').rows.map(text), ['exact GET /enq/customer/portfolio/{customerId}/export | exportPortfolio -> exportCsv -> exportCsv']);
  assert.deepStrictEqual(flow('/enq/customer/unknown').rows, []);
  assert.strictEqual(flow('').rows.length, 5);  // no API: every mapping in the Endpoint
  assert.deepStrictEqual(flow('').classes, { endpoint: 'CustomerPortfolioEndpoint', api: 'CustomerPortfolioApi', controller: 'CustomerPortfolioController', command: null, validator: null, builder: null });

  // Sections cover the whole method; the Endpoint's calls on portfolioApi are marked, not audit.log().
  const get = flow('/enq/customer/portfolio/1').rows[0];
  const epLines = sample(SPRING).split(/\r?\n/);
  assert.match(epLines[get.endpoint.startLine - 1], /^ {4}\/\*\*/);
  assert.match(epLines[get.endpoint.endLine - 1], /^ {4}\}$/);
  assert.deepStrictEqual(get.callLines.map(n => epLines[n - 1].trim()), ['return PortfolioResponseBuilder.portfolio(portfolioApi.getPortfolio(customerId, currency));']);
  const apiLines = sample(API_FILE).split(/\r?\n/);
  assert.match(apiLines[get.api[0].startLine - 1], /Loads a portfolio/);
  const ctlLines = sample(CTL_FILE).split(/\r?\n/);
  assert.match(ctlLines[get.controller[0].startLine - 1], /Loads a portfolio/);
  assert.match(ctlLines[get.controller[0].declLine - 1], /public Portfolio getPortfolio/);
});

test('tracing with missing files and without typed fields', () => {
  // Only the Endpoint and the API; the Controller not pulled.
  const onlyApi = traceFlows({ endpoint: sample(SPRING), api: sample(API_FILE), apiPath: '/enq/customer/summary' }).rows.map(flowText);
  assert.deepStrictEqual(onlyApi, ['GET|POST /enq/customer/summary | summary -> summary -> -']);

  // The Endpoint holds the Controller directly (no API file).
  const ep = '@RestController\npublic class E {\n  private final Ctl ctl;\n  @GetMapping("/x")\n  public R x() { return ctl.find(1); }\n}';
  const ctl = 'public class Ctl {\n  public R find(int id) { return null; }\n}';
  assert.deepStrictEqual(traceFlows({ endpoint: ep, controller: ctl }).rows.map(flowText), ['GET /x | x -> - -> find']);

  // No variable of either type (the object is looked up): calls to methods those files have.
  const lookup = '@RestController\npublic class E {\n  @GetMapping("/x")\n  public R x() { return Beans.get().find(1); }\n}';
  assert.deepStrictEqual(traceFlows({ endpoint: lookup, controller: ctl }).rows.map(flowText), ['GET /x | x -> - -> find']);

  // No Endpoint: nothing to start from.
  assert.deepStrictEqual(traceFlows({ api: sample(API_FILE), controller: sample(CTL_FILE) }).rows, []);
});

// ---- Route file ----

const { findRouteLines, findRouteSections } = require('../public/shared/java');
const ROUTES = 'ecomm-services/src/main/resources/routes/portfolio-routes.xml';    // Camel style: <from uri="…_name"/>
const GATEWAY = 'ecomm-services/src/main/resources/routes/gateway-routes.xml';    // path patterns

test('the route file lines for an API: path patterns, with the context path on either side', () => {
  const xml = sample(GATEWAY);
  const lines = xml.split(/\r?\n/);
  const ids = api => findRouteLines(xml, api, ['CustomerPortfolioEndpoint']).lines.map(n => (lines[n - 1].match(/id="([^"]+)"/) || [])[1]);
  assert.deepStrictEqual(ids('/spl-banking/enq/customer/portfolio/12345'), ['portfolio-get', 'portfolio-update']);  // * = one segment
  assert.deepStrictEqual(ids('/enq/customer/portfolio/12345'), ['portfolio-get', 'portfolio-update']);              // no /spl-banking typed
  assert.deepStrictEqual(ids('/enq/customer/portfolio/1/holdings/H-9'), ['portfolio-holding-delete']);
  assert.deepStrictEqual(ids('/spl-banking/enq/customer/portfolio/9/export?x=1'), ['portfolio-export']);          // {customerId}, query ignored
  assert.deepStrictEqual(ids('/spl-banking/enq/customer/a/b/summary'), ['portfolio-summary']);                   // ** = any segments
  assert.deepStrictEqual(ids('/accounts/123/balance'), ['account-balance']);
  assert.deepStrictEqual(findRouteLines(xml, '/enq/customer/unknown', ['CustomerPortfolioEndpoint']), { lines: [], how: null });

  // No API: the lines naming the Endpoint class.
  const byName = findRouteLines(xml, '', ['CustomerPortfolioEndpoint']);
  assert.strictEqual(byName.how, 'name');
  assert.strictEqual(byName.lines.length, 5);

  // A file without path patterns: the longest run of the API path, three segments at least.
  const props = 'route.portfolio.url=enq/customer/portfolio\nroute.summary.url=enq/customer/summary\nother=enq/customer';
  assert.deepStrictEqual(findRouteLines(props, '/spl-banking/enq/customer/portfolio/12345'), { lines: [1], how: 'text' });
  assert.deepStrictEqual(findRouteLines(props, '/enq/customer/x'), { lines: [], how: null });  // "enq/customer" alone is too common
});

// ---- Command ----

const CMD_FILE = 'ecomm-services/src/main/java/com/example/ecomm/enq/command/CustomerPortfolioCommand.java';

test('the demo chain continues from the Controller into the Command', () => {
  const { rows, classes } = traceFlows({ endpoint: sample(SPRING), api: sample(API_FILE), controller: sample(CTL_FILE), command: sample(CMD_FILE) });
  assert.strictEqual(classes.command, 'CustomerPortfolioCommand');
  assert.deepStrictEqual(rows.map(r => `${r.endpoint.name} -> ${r.controller.map(c => c.name).join('+')} -> ${r.command.map(c => c.name).join('+')} (${r.commandFrom})`), [
    'getPortfolio -> getPortfolio -> enquire (controller)',
    'updatePortfolio -> validate+savePortfolio -> update (controller)',
    'summary -> summary -> summarise (controller)',
    'removeHolding -> removeHolding -> deleteHolding (controller)',
    'exportPortfolio -> exportCsv -> holdings (controller)',
  ]);
  const ctlLines = sample(CTL_FILE).split(/\r?\n/);
  assert.deepStrictEqual(rows[0].commandCallLines.map(n => ctlLines[n - 1].trim()), ['Portfolio portfolio = command.enquire(customerId);']);
  const cmdLines = sample(CMD_FILE).split(/\r?\n/);
  assert.match(cmdLines[rows[0].command[0].startLine - 1], /Host enquiry: the portfolio/);
  assert.match(cmdLines[rows[0].command[0].endLine - 1], /^ {4}\}$/);
});

test('a Command called straight from the Endpoint, through a field or a new object', () => {
  const cmd = 'public class Cmd {\n  public R run(int id) { return null; }\n}';
  const viaField = '@RestController\npublic class E {\n  private final Cmd cmd;\n  @GetMapping("/x")\n  public R x() { return cmd.run(1); }\n}';
  const viaNew = '@RestController\npublic class E {\n  @GetMapping("/x")\n  public R x() { return new Cmd(host).run(1); }\n}';
  for (const ep of [viaField, viaNew]) {
    const [row] = traceFlows({ endpoint: ep, command: cmd }).rows;
    assert.deepStrictEqual([row.command.map(c => c.name), row.commandFrom, row.commandCallLines], [['run'], 'endpoint', [ep.split('\n').findIndex(l => l.includes('.run(')) + 1]]);
  }
  // No Command file: nothing to look up.
  assert.deepStrictEqual(traceFlows({ endpoint: viaField }).rows[0].command, []);
});

// ---- Builder ----

const BUILDER_FILE = 'ecomm-services/src/main/java/com/example/ecomm/enq/builder/PortfolioResponseBuilder.java';

test('Builder calls are found in the Endpoint and the Controller, including static calls', () => {
  const { rows, classes } = traceFlows({
    endpoint: sample(SPRING), api: sample(API_FILE), controller: sample(CTL_FILE), command: sample(CMD_FILE), builder: sample(BUILDER_FILE),
  });
  assert.strictEqual(classes.builder, 'PortfolioResponseBuilder');
  assert.deepStrictEqual(rows.map(r => `${r.endpoint.name}: ${r.builder.map(b => b.name).join('+') || '-'} ${JSON.stringify(r.builderCallLines)}`), [
    'getPortfolio: portfolio {"endpoint":[40],"controller":[]}',
    'updatePortfolio: noContent {"endpoint":[48],"controller":[]}',
    'summary: - {"endpoint":[],"controller":[]}',
    'removeHolding: - {"endpoint":[],"controller":[]}',
    'exportPortfolio: csv {"endpoint":[],"controller":[52]}',
  ]);
  const epLines = sample(SPRING).split(/\r?\n/);
  assert.match(epLines[39], /PortfolioResponseBuilder\.portfolio\(/);
  const ctlLines = sample(CTL_FILE).split(/\r?\n/);
  assert.match(ctlLines[51], /PortfolioResponseBuilder\.csv\(/);
  // The Command step is unchanged by the Builder.
  assert.deepStrictEqual(rows.map(r => r.command.map(c => c.name).join('+')), ['enquire', 'update', 'summarise', 'deleteHolding', 'holdings']);

  // A Builder held in a field, and one created with new.
  const builder = 'public class B {\n  public R build(Object o) { return null; }\n}';
  const viaField = '@RestController\npublic class E {\n  private final B builder;\n  @GetMapping("/x")\n  public R x() { return builder.build(1); }\n}';
  const viaNew = '@RestController\npublic class E {\n  @GetMapping("/x")\n  public R x() { return new B().build(1); }\n}';
  for (const ep of [viaField, viaNew]) assert.deepStrictEqual(traceFlows({ endpoint: ep, builder }).rows[0].builder.map(b => b.name), ['build']);
});

// ---- Process diagram ----

const Diagram = require('../public/shared/diagram');

function demoGraph(apiPath) {
  const flows = traceFlows({
    endpoint: sample(SPRING), api: sample(API_FILE), controller: sample(CTL_FILE),
    command: sample(CMD_FILE), builder: sample(BUILDER_FILE), apiPath,
  });
  const sections = findRouteSections(sample(ROUTES), flows.rows.map(r => r.endpoint.name));
  for (const r of flows.rows) r.routes = sections[r.endpoint.name] || [];
  return { flows, graph: Diagram.flowGraph({ rows: flows.rows, apiPath }) };
}

test('the process diagram has a box per step and an arrow per call', () => {
  const { flows, graph } = demoGraph('/spl-banking/enq/customer/portfolio/12345');
  const label = id => { const n = graph.nodes.find(x => x.id === id); return `${n.layer}:${n.label}`; };
  assert.deepStrictEqual(graph.edges.map(e => `${label(e.from)} > ${label(e.to)} [${e.kind}] rows ${e.rows}`), [
    'start:/spl-banking/enq/customer/portfolio/12345 > endpoint:getPortfolio() [route] rows 0',
    'endpoint:getPortfolio() > route:ecomm.portfolio.get [route] rows 0',
    'route:ecomm.portfolio.get > api:getPortfolio() [call] rows 0',
    'api:getPortfolio() > controller:getPortfolio() [implements] rows 0',
    'controller:getPortfolio() > command:enquire() [call] rows 0',
    'endpoint:getPortfolio() > builder:portfolio() [response] rows 0',
    'start:/spl-banking/enq/customer/portfolio/12345 > endpoint:updatePortfolio() [route] rows 1',
    'endpoint:updatePortfolio() > route:ecomm.portfolio.update [route] rows 1',
    'route:ecomm.portfolio.update > api:validate() [call] rows 1',
    'route:ecomm.portfolio.update > api:savePortfolio() [call] rows 1',
    'api:validate() > controller:validate() [implements] rows 1',
    'api:savePortfolio() > controller:savePortfolio() [implements] rows 1',
    'controller:savePortfolio() > command:update() [call] rows 1',
    'endpoint:updatePortfolio() > builder:noContent() [response] rows 1',
  ]);
  assert.strictEqual(graph.edges.find(e => e.to.startsWith('api:') && e.rows.includes(1)).label, 'in updatePortfolio(): portfolioApi.validate()');
  // Boxes know where their code is.
  const enquire = graph.nodes.find(n => n.label === 'enquire()');
  assert.deepStrictEqual(enquire.ref, { pane: 'command', line: flows.rows[0].command[0].declLine });

  // The SVG: a lane per layer, the selected row on, the other dimmed, and clickable boxes.
  const svg = Diagram.toSvg(graph, { lanes: flows.classes, selected: 1 });
  assert.deepStrictEqual([...svg.matchAll(/dg-lane-title">([^<]+)</g)].map(m => m[1]), ['Request', 'Endpoint', 'Route', 'API', 'Controller', 'Command', 'Builder']);
  for (const lane of ['Request', 'Endpoint', 'Route', 'API', 'Controller', 'Command', 'Builder']) assert.match(svg, new RegExp(`dg-lane-title">${lane}<`));
  assert.match(svg, /class="dg-node dg-endpoint dg-on"[^>]*data-pane="endpoint"/);
  assert.match(svg, /class="dg-node dg-command dg-off"/);  // enquire() belongs to row 0
  assert.strictEqual((svg.match(/dg-response/g) || []).length, 2);
  assert.ok(!/<script/i.test(svg));
});

test('the process diagram without a route file, and with nothing to draw', () => {
  const flows = traceFlows({ endpoint: sample(SPRING), controller: sample(CTL_FILE), apiPath: '/enq/customer/summary' });
  const graph = Diagram.flowGraph({ rows: flows.rows, apiPath: '/enq/customer/summary' });
  assert.deepStrictEqual(graph.edges.map(e => `${e.from} > ${e.to.split(':')[0]} [${e.kind}]`), [
    'start > endpoint [route]', `endpoint:${flows.rows[0].endpoint.declLine} > controller [call]`,
  ]);
  assert.deepStrictEqual(Diagram.flowGraph({ rows: [] }), { nodes: [], edges: [] });
  // Route entries attach to Endpoint methods by name, else by HTTP method.
  const rows = [{ endpoint: { name: 'a' }, methods: ['GET'] }, { endpoint: { name: 'b' }, methods: ['POST'] }];
  assert.strictEqual(Diagram.routeFits('<route path="/x"> <target operation="b"/>', rows[0], rows), false);
  assert.strictEqual(Diagram.routeFits('<route path="/x"> <target operation="b"/>', rows[1], rows), true);
  assert.strictEqual(Diagram.routeFits('<route method="POST" path="/x">', rows[0], rows), false);
  assert.strictEqual(Diagram.routeFits('route.x=/x', rows[0], rows), true);
  assert.strictEqual(Diagram.routeLabel('<route id="portfolio-get" path="/a/b">'), 'portfolio-get');
});

test('the route for an Endpoint method: <from uri="…_name"/> inside a <route>', () => {
  const xml = sample(ROUTES);
  const lines = xml.split(/\r?\n/);
  const found = findRouteSections(xml, ['getPortfolio', 'updatePortfolio', 'summary', 'notThere']);
  assert.deepStrictEqual(Object.fromEntries(Object.entries(found).map(([k, v]) => [k, v.map(x => x.id)])), {
    getPortfolio: ['ecomm.portfolio.get'],         // not _getPortfolioHistory, not the commented-out route
    updatePortfolio: ['ecomm.portfolio.update'],
    summary: ['ecomm.portfolio.summary'],
    notThere: [],
  });
  const get = found.getPortfolio[0];
  assert.match(lines[get.start - 1], /<route id="ecomm\.portfolio\.get">/);
  assert.match(lines[get.end - 1], /<\/route>/);
  assert.match(lines[get.fromLine - 1], /<from uri="direct:ecomm\.portfolio_getPortfolio"\/>/);
  assert.strictEqual(get.uri, 'direct:ecomm.portfolio_getPortfolio');
  // A nested <choice> doesn't end the route early.
  assert.match(lines[found.updatePortfolio[0].end - 1], /<\/route>/);
  assert.ok(found.updatePortfolio[0].end - found.updatePortfolio[0].start >= 8);

  // An opening tag over several lines, a <from> elsewhere in the route, and a mention outside <from>.
  const xml2 = [
    '<routes>',
    '  <route',
    '      id="submit.route" streamCache="true">',
    '    <description>handles direct:x.y_processSubmitApi</description>',
    '    <from uri="direct:xx.xx_processSubmitApi"/>',
    '  </route>',
    '  <route id="other"><from uri="direct:xx.xx_processSubmitApiV2"/></route>',
    '</routes>',
  ].join('\n');
  assert.deepStrictEqual(findRouteSections(xml2, ['processSubmitApi']).processSubmitApi,
    [{ id: 'submit.route', start: 2, end: 6, fromLine: 5, uri: 'direct:xx.xx_processSubmitApi' }]);
});

test('API and Controller methods with the Endpoint method\'s own name win over the calls it makes', () => {
  const ep = [
    '@RestController',
    'public class SubmitEndpoint {',
    '  private final SubmitApi api;',
    '  @PostMapping("/submit")',
    '  public R processSubmitApi(@RequestBody Req req) {',
    '    api.validate(req);',
    '    return api.processSubmitApi(req);',
    '  }',
    '}',
  ].join('\n');
  const apiFile = 'public interface SubmitApi {\n  void validate(Req req);\n  /** Submits. */\n  R processSubmitApi(Req req);\n}';
  const ctl = [
    'public class SubmitController implements SubmitApi {',
    '  public void validate(Req req) { }',
    '  @Override',
    '  public R processSubmitApi(Req req) {',
    '    return cmd.run(req);',
    '  }',
    '  public R processSubmitApiV2(Req req) { return null; }',
    '}',
  ].join('\n');
  const [row] = traceFlows({ endpoint: ep, api: apiFile, controller: ctl, apiPath: '/submit' }).rows;
  assert.deepStrictEqual([row.api.map(m => m.name), row.controller.map(m => m.name)], [['processSubmitApi'], ['processSubmitApi']]);
  assert.deepStrictEqual(row.linkedBy, { api: 'name', controller: 'name' });
  // Only that method's section: the API method with its Javadoc, the Controller one with @Override.
  assert.deepStrictEqual([row.api[0].startLine, row.api[0].endLine], [3, 4]);
  assert.deepStrictEqual([row.controller[0].startLine, row.controller[0].endLine], [3, 6]);
  // The Endpoint line calling the shared name is marked; api.validate() is not followed.
  assert.deepStrictEqual(row.callLines, [7]);

  // A Controller without a method of that name: the calls are followed there instead.
  const ctl2 = 'public class SubmitController implements SubmitApi {\n  public void validate(Req req) { }\n  public R submit(Req req) { return null; }\n}';
  const [row2] = traceFlows({ endpoint: ep.replace('api.processSubmitApi(req)', 'ctl.submit(req)').replace('private final SubmitApi api;', 'private final SubmitApi api;\n  private final SubmitController ctl;'), api: apiFile, controller: ctl2, apiPath: '/submit' }).rows;
  assert.deepStrictEqual(row2.linkedBy, { api: 'name', controller: 'call' });
  assert.deepStrictEqual(row2.controller.map(m => m.name), ['validate', 'submit']);
});

// ---- Validator ----

const VALIDATOR_FILE = 'ecomm-services/src/main/java/com/example/ecomm/enq/validator/PortfolioRequestValidator.java';

test('Validator calls are found from the Endpoint and the Controller', () => {
  const { rows, classes } = traceFlows({
    endpoint: sample(SPRING), api: sample(API_FILE), controller: sample(CTL_FILE),
    command: sample(CMD_FILE), validator: sample(VALIDATOR_FILE), builder: sample(BUILDER_FILE),
  });
  assert.strictEqual(classes.validator, 'PortfolioRequestValidator');
  assert.deepStrictEqual(rows.map(r => `${r.endpoint.name}: ${r.validator.map(v => v.name).join('+') || '-'}`), [
    'getPortfolio: -', 'updatePortfolio: checkPortfolio+checkHoldings', 'summary: -', 'removeHolding: -', 'exportPortfolio: -',
  ]);
  const ctlLines = sample(CTL_FILE).split(/\r?\n/);
  assert.deepStrictEqual(rows[1].validatorCallLines.controller.map(n => ctlLines[n - 1].trim()), [
    'PortfolioRequestValidator.checkPortfolio(portfolio);',
    'PortfolioRequestValidator.checkHoldings(portfolio.getHoldings());',
  ]);
  const vLines = sample(VALIDATOR_FILE).split(/\r?\n/);
  assert.match(vLines[rows[1].validator[0].startLine - 1], /A portfolio must name its customer/);
  // The other steps are unchanged by the Validator.
  assert.deepStrictEqual(rows.map(r => r.builder.map(b => b.name).join('+')), ['portfolio', 'noContent', '', '', 'csv']);

  // A Validator held in a field of the Endpoint.
  const v = 'public class V {\n  public void check(Object o) { }\n}';
  const ep = '@RestController\npublic class E {\n  private final V v;\n  @GetMapping("/x")\n  public R x() { v.check(1); return null; }\n}';
  const [row] = traceFlows({ endpoint: ep, validator: v }).rows;
  assert.deepStrictEqual([row.validator.map(x => x.name), row.validatorCallLines.endpoint], [['check'], [5]]);
});

test('the diagram gets a Validator lane, and arrows that skip a lane go round the side', () => {
  const flows = traceFlows({
    endpoint: sample(SPRING), api: sample(API_FILE), controller: sample(CTL_FILE),
    command: sample(CMD_FILE), validator: sample(VALIDATOR_FILE), apiPath: '/enq/customer/portfolio/1',
  });
  const graph = Diagram.flowGraph({ rows: flows.rows, apiPath: '/enq/customer/portfolio/1' });
  const svg = Diagram.toSvg(graph, { lanes: flows.classes });
  assert.deepStrictEqual([...svg.matchAll(/dg-lane-title">([^<]+)</g)].map(m => m[1]), ['Request', 'Endpoint', 'API', 'Controller', 'Command', 'Validator']);
  // Controller -> Validator skips the Command lane, so it is drawn with a side-channel path (an "L" segment).
  const toValidator = [...svg.matchAll(/<path class="dg-edge dg-call[^"]*" d="([^"]+)"[^>]*><title>PortfolioRequestValidator\.check/g)];
  assert.strictEqual(toValidator.length, 2);
  for (const m of toValidator) assert.match(m[1], / L/);
});

// ---- @CommandHandler -> Command class ----

const { commandHandlerOf } = require('../public/shared/java');
const { commandPathFrom } = require('../public/shared/location');
const BANK = 'banking-api/src/main/java/com/';

test('the Command folder: the Controller folder without its last "api" folder, plus processing/impl', () => {
  assert.strictEqual(commandPathFrom('/banking-api/src/main/java/com/api/PaymentController.java'), 'banking-api/src/main/java/com/processing/impl');
  assert.strictEqual(commandPathFrom('svc\\src\\main\\java\\com\\api\\v2\\X.java'), 'svc/src/main/java/com/processing/impl');
  assert.strictEqual(commandPathFrom('svc/src/main/java/com/API/X.java'), 'svc/src/main/java/com/processing/impl');
  assert.strictEqual(commandPathFrom('svc/src/main/java/com/ctl/X.java'), 'svc/src/main/java/com/ctl/processing/impl');  // no "api": just appended
});

test('@CommandHandler on the Controller method names the Command (and validator)', () => {
  const ctl = sample(BANK + 'api/PaymentController.java');
  const methods = findMethods(ctl);
  const of = name => commandHandlerOf(ctl, methods.find(m => m.name === name));
  const lines = ctl.split(/\r?\n/);
  const submit = of('processSubmitApi');
  assert.deepStrictEqual([submit.command, submit.validator], ['SubmitApiCommand', 'SubmitApiValidator']);
  assert.match(lines[submit.line - 1], /@CommandHandler\(command = "SubmitApiCommand"/);
  const cancel = of('processCancelApi');  // annotation over three lines
  assert.deepStrictEqual([cancel.command, cancel.validator], ['CancelApiCommand', 'CancelApiValidator']);
  assert.match(lines[cancel.line - 1], /@CommandHandler\($/);
  // Shorthand form, none at all, and one in a comment.
  const short = 'class C {\n  @CommandHandler("X")\n  void a() { }\n  void b() { }\n  // @CommandHandler(command = "Y")\n  void c() { }\n}';
  const sm = findMethods(short);
  assert.deepStrictEqual(sm.map(m => commandHandlerOf(short, m) && commandHandlerOf(short, m).command), ['X', null, null]);

  // Through traceFlows: the row records the handler of its same-name Controller method.
  const flows = traceFlows({
    endpoint: sample(BANK + 'api/PaymentEndpoint.java'), api: sample(BANK + 'api/PaymentApi.java'),
    controller: ctl, apiPath: '/spl-banking/payments/submit',
  });
  assert.strictEqual(flows.rows.length, 1);
  assert.deepStrictEqual(flows.rows[0].linkedBy, { api: 'name', controller: 'name' });
  assert.deepStrictEqual([flows.rows[0].commandHandler.command, flows.rows[0].commandHandler.method], ['SubmitApiCommand', 'processSubmitApi']);
});

test('the demo Command files sit where the rule points', () => {
  const folder = commandPathFrom('banking-api/src/main/java/com/api/PaymentController.java').replace(/^banking-api\//, '');
  for (const name of ['SubmitApiCommand', 'CancelApiCommand']) {
    const file = path.join(SAMPLES, 'banking-api', folder, name + '.java');
    assert.ok(fs.existsSync(file), file);
    assert.match(fs.readFileSync(file, 'utf8'), new RegExp('public class ' + name + '\\b'));
  }
});

// ---- Route File patterns: payment* ----

test('a Route File with "*" lists its folder (Server and Cloud) and keeps the names that fit', () => {
  const L = require('../public/shared/location');
  assert.ok(L.hasWildcard('payment*.xml'));
  assert.ok(!L.hasWildcard('payment-routes.xml'));
  const rx = L.globToRegExp('payment*.xml');
  assert.deepStrictEqual(['payment.xml', 'payment-v-1.1.xml', 'payment-spl-1.1.xml', 'Payment-X.XML', 'refund-routes.xml', 'payment.xml.bak', 'xpayment.xml'].filter(n => rx.test(n)),
    ['payment.xml', 'payment-v-1.1.xml', 'payment-spl-1.1.xml', 'Payment-X.XML']);
  assert.ok(L.globToRegExp('a.b(1)*').test('a.b(1)-z'));  // regex characters are literal
  assert.ok(!L.globToRegExp('a.b*').test('axb'));

  const server = { baseUrl: 'https://git.bank.com/bitbucket/' };
  const where = { project: 'ECOM', repo: 'pay api', ref: '', folder: 'src/main/resources/routes' };
  assert.strictEqual(L.folderListUrl(where, server), 'https://git.bank.com/bitbucket/rest/api/1.0/projects/ECOM/repos/pay%20api/browse/src/main/resources/routes?limit=1000');
  assert.strictEqual(L.folderListUrl({ ...where, ref: 'refs/heads/develop' }, server).split('?')[1], 'limit=1000&at=refs%2Fheads%2Fdevelop');
  assert.strictEqual(L.folderListUrl({ ...where, folder: '' }, server), 'https://git.bank.com/bitbucket/rest/api/1.0/projects/ECOM/repos/pay%20api/browse?limit=1000');
  const cloud = { baseUrl: 'https://bitbucket.org' };
  assert.strictEqual(L.folderListUrl({ ...where, ref: 'main' }, cloud), 'https://api.bitbucket.org/2.0/repositories/ECOM/pay%20api/src/main/src/main/resources/routes/?pagelen=100');
  assert.throws(() => L.folderListUrl(where, cloud), /branch/);

  // Server pages: files only, and the next page's URL from nextPageStart.
  const first = 'https://git.bank.com/rest/api/1.0/projects/E/repos/r/browse/x?limit=2';
  const page = L.parseFolderListing(JSON.stringify({ children: { isLastPage: false, nextPageStart: 2, values: [
    { path: { name: 'a.xml', toString: 'a.xml' }, type: 'FILE' }, { path: { name: 'old', toString: 'old' }, type: 'DIRECTORY' }] } }), first, false);
  assert.deepStrictEqual(page, { files: ['a.xml'], next: first + '&start=2' });
  assert.deepStrictEqual(L.parseFolderListing(JSON.stringify({ children: { isLastPage: true, values: [] } }), first, false), { files: [], next: null });
  // A file's path answers with its lines, not children.
  assert.throws(() => L.parseFolderListing(JSON.stringify({ lines: [] }), first, false), /not a folder/);
  assert.throws(() => L.parseFolderListing('<html>', first, false), /folder listing/);
  // Cloud: full paths, commit_file only, and "next".
  assert.deepStrictEqual(L.parseFolderListing(JSON.stringify({ next: 'https://api.bitbucket.org/next', values: [
    { type: 'commit_file', path: 'src/routes/payment.xml' }, { type: 'commit_directory', path: 'src/routes/old' }] }), '', true),
    { files: ['payment.xml'], next: 'https://api.bitbucket.org/next' });
});

test('routes for one Endpoint method are found in each payment* Route file', () => {
  const dir = 'banking-api/src/main/resources/routes/';
  const ids = (file, name) => (findRouteSections(sample(dir + file), [name])[name] || []).map(x => x.id);
  const files = ['payment-routes.xml', 'payment-spl-1.1.xml', 'payment-v-1.1.xml'];
  assert.deepStrictEqual(files.map(f => ids(f, 'processSubmitApi')), [['payments.submit'], ['payments.spl.submit'], ['payments.v1.submit']]);
  assert.deepStrictEqual(files.map(f => ids(f, 'processCancelApi')), [['payments.cancel'], ['payments.spl.cancel'], []]);

  // In the diagram, routes from different files are different boxes, each knowing its file.
  const flows = traceFlows({ endpoint: sample(BANK + 'api/PaymentEndpoint.java'), apiPath: '/spl-banking/payments/submit' });
  const r = flows.rows[0];
  r.routes = files.flatMap((f, i) => (findRouteSections(sample(dir + f), ['processSubmitApi']).processSubmitApi || []).map(x => ({ ...x, file: i })));
  const graph = Diagram.flowGraph({ rows: flows.rows, apiPath: '/spl-banking/payments/submit' });
  const boxes = graph.nodes.filter(n => n.layer === 'route');
  assert.deepStrictEqual(boxes.map(n => [n.label, n.ref.file]), [['payments.submit', 0], ['payments.spl.submit', 1], ['payments.v1.submit', 2]]);
  assert.match(Diagram.toSvg(graph, {}), /data-pane="route" data-line="5" data-file="2"/);
});

// ---- Route flow: a route's steps, with direct:/seda:/vm: calls followed ----

const Camel = require('../public/shared/camel');
const ROUTE_DIR = 'banking-api/src/main/resources/routes/';

// One line per step, indented by depth; followed routes as "=> route id (file n)".
function flowLines(steps, depth = 0, out = []) {
  for (const s of steps) {
    const pad = '  '.repeat(depth);
    out.push(`${pad}${s.kind} ${s.target}${s.detail ? ' | ' + s.detail : ''} @${s.file}:${s.line}` +
      (s.bean ? ` [bean ${s.bean.bean}.${s.bean.method}]` : '') + (s.missing ? ' [missing]' : '') + (s.loop ? ' [loop]' : ''));
    flowLines(s.children, depth + 1, out);
    if (s.follow) {
      out.push(`${pad}  => route ${s.follow.id} (file ${s.follow.file})`);
      flowLines(s.follow.steps, depth + 2, out);
    }
  }
  return out;
}

test('Route flow: steps in order, nested blocks, routes followed across Route files', () => {
  const files = ['payment-routes.xml', 'payment-spl-1.1.xml'];
  const all = files.flatMap((f, i) => Camel.parseRoutes(sample(ROUTE_DIR + f)).map(route => ({ route, file: i })));
  assert.deepStrictEqual(all.map(x => `${x.route.id} ${x.route.from} @${x.file}:${x.route.line}`), [
    'payments.submit direct:payments.api_processSubmitApi @0:5',
    'payments.cancel direct:payments.api_processCancelApi @0:20',
    'payments.validate direct:payments.validate @0:25',
    'payments.spl.submit direct:payments.spl_processSubmitApi @1:5',
    'payments.spl.cancel direct:payments.spl_processCancelApi @1:11',
    'spl.audit direct:spl.audit @1:16',
  ]);
  const start = all[0];
  const flow = Camel.followRoutes(start.route, all, start.file);
  assert.deepStrictEqual(flowLines(flow.steps), [
    'log  | Payment submitted @0:7',
    'to direct:payments.validate @0:8',
    '  => route payments.validate (file 0)',
    '    doTry  @0:27',
    '      process paymentRequestCheck @0:28',
    '      doCatch  | java.lang.IllegalArgumentException @0:29',
    '        setHeader CamelHttpResponseCode | constant 400 @0:31',
    '        stop  @0:34',
    'choice  @0:9',
    "  when  | simple ${header.channel} == 'SPL' @0:10",
    '    to direct:payments.spl_processSubmitApi @0:12',
    '      => route payments.spl.submit (file 1)',
    '        to direct:spl.audit @1:7',
    '          => route spl.audit (file 1)',
    '            setProperty auditType | constant PAYMENT @1:18',
    '            wireTap seda:audit.write @1:21 [missing]',
    '        to bean:paymentController?method=processSubmitApi @1:8 [bean paymentController.processSubmitApi]',
    '  otherwise  @0:14',
    '    to bean:paymentController?method=processSubmitApi @0:15 [bean paymentController.processSubmitApi]',
  ]);
  assert.strictEqual(flow.followed, 3);
});

test('Route flow: loops stop, comments and CDATA are handled, schemes and beans are read', () => {
  const xml = [
    '<routes xmlns="http://camel.apache.org/schema/spring">',
    '  <route id="a"><from uri="direct:a"/>',
    '    <!-- <to uri="direct:never"/> -->',
    '    <to uri="seda:b?concurrentConsumers=2"/>',
    '  </route>',
    '  <route id="b"><from uri="seda:b"/>',
    '    <log message="x &amp; y"/>',
    '    <setBody><simple><![CDATA[${body} < 5]]></simple></setBody>',
    '    <bean ref="svc" method="run"/>',
    '    <marshal><json library="Jackson"/></marshal>',
    '    <to uri="vm://a"/>',
    '  </route>',
    '</routes>',
  ].join('\n');
  const all = Camel.parseRoutes(xml).map(route => ({ route, file: 0 }));
  assert.deepStrictEqual(flowLines(Camel.followRoutes(all[0].route, all, 0).steps), [
    'to seda:b?concurrentConsumers=2 @0:4',
    '  => route b (file 0)',
    '    log  | x & y @0:7',
    '    setBody  | simple ${body} < 5 @0:8',
    '    bean svc.run() @0:9 [bean svc.run]',
    '    marshal json (Jackson) @0:10',
    '    to vm://a @0:11 [loop]',
  ]);
  assert.strictEqual(Camel.internalName('direct-vm:x.y?block=true'), 'x.y');
  assert.strictEqual(Camel.internalName('bean:x'), null);
  assert.deepStrictEqual(Camel.beanCall({ kind: 'to', target: 'bean:ctl?cache=true&method=go(${body})' }), { bean: 'ctl', method: 'go' });
  assert.strictEqual(Camel.beanCall({ kind: 'log', target: 'bean:ctl?method=go' }), null);
});

test('Reference Route file: base routes are found by <from uri>, else by route id', () => {
  const files = ['payment-spl-1.1.xml', 'base/base-routes.xml'];
  const all = files.flatMap((f, i) => Camel.parseRoutes(sample(ROUTE_DIR + f)).map(route => ({ route, file: i, ref: i === 1 })));
  const start = all.find(x => x.route.id === 'payments.spl.submit');
  const flow = Camel.followRoutes(start.route, all, start.file);
  const audit = flow.steps[0].follow.steps.find(x => x.kind === 'wireTap');
  assert.deepStrictEqual([audit.follow.id, audit.follow.by, audit.follow.ref, audit.follow.file, audit.follow.line], ['audit.write', 'from', true, 1, 6]);
  const mask = audit.follow.steps[0];
  assert.deepStrictEqual([mask.target, mask.follow.id, mask.follow.by, mask.follow.ref], ['direct:base.mask', 'base.mask', 'id', true]);
  assert.deepStrictEqual(mask.follow.steps.map(x => `${x.kind} ${x.target} | ${x.detail} @${x.file}:${x.line}`), ['setHeader masked | constant true @1:15', 'to direct:common.trace |  @1:18']);
  assert.strictEqual(mask.follow.steps[1].missing, 'common.trace');  // in common-routes.xml, a second Reference File
  assert.strictEqual(flow.followed, 3);
  // A <from uri> name wins over a route id.
  const both = [
    { route: { id: 'x', from: 'direct:other', line: 1, steps: [] }, file: 0 },
    { route: { id: 'y', from: 'direct:x', line: 9, steps: [] }, file: 0 },
  ];
  const f = Camel.followRoutes({ steps: [{ kind: 'to', target: 'direct:x', line: 1, children: [] }] }, both, 0);
  assert.deepStrictEqual([f.steps[0].follow.id, f.steps[0].follow.by], ['y', 'from']);
});

// ---- Beans: bean:x -> <bean id="x" class="..."> -> the class's Java file ----

test('the Java file of a bean class sits in the XML file\'s module, under src/main/java', () => {
  const { javaPathFor } = require('../public/shared/location');
  // The example: AA.xml in spl-src, class com.base.procssor.ValidateSubmitProcessor.
  assert.strictEqual(javaPathFor('spl-src/src/main/resources/AA.xml', 'com.base.procssor.ValidateSubmitProcessor'),
    'spl-src/src/main/java/com/base/procssor/ValidateSubmitProcessor.java');
  assert.strictEqual(javaPathFor('src/main/resources/routes/base/base-routes.xml', 'com.base.processor.PaymentRequestCheck'),
    'src/main/java/com/base/processor/PaymentRequestCheck.java');
  assert.strictEqual(javaPathFor('svc/config/resources/camel/x.xml', 'a.B'), 'svc/config/src/main/java/a/B.java');  // no src/main: before resources
  assert.strictEqual(javaPathFor('x.xml', 'a.b.Outer$Inner'), 'src/main/java/a/b/Outer.java');
  assert.strictEqual(javaPathFor('src/main/resources/x.xml', '${processor.class}'), null);  // a placeholder, not a class
});

test('bean definitions and the beans route steps use', () => {
  const xml = sample(ROUTE_DIR + 'base/base-routes.xml');
  assert.deepStrictEqual(Camel.parseBeans(xml).map(b => `${b.id}=${b.cls} @${b.line}`), [
    'paymentRequestCheck=com.base.processor.PaymentRequestCheck @22',
    'validateSubmitProcessor=com.base.processor.ValidateSubmitProcessor @23',
    'auditService=com.base.service.AuditService @24',
  ]);
  assert.deepStrictEqual(Camel.parseBeans('<beans><bean name="a, b" class="x.Y"/><bean id="noClass"/></beans>').map(b => b.id + '=' + b.cls), ['a=x.Y', 'b=x.Y']);
  // Route steps: bean:, url= (as some files have it), <process ref>, <bean ref/beanType>, class:, ref:.
  const routes = Camel.parseRoutes([
    '<routes><route id="r"><from uri="direct:r"/>',
    '<to url="bean:validateSubmitProcessor"/>',
    '<process ref="paymentRequestCheck"/>',
    '<bean ref="auditService" method="write"/>',
    '<bean beanType="a.b.Tool" method="run"/>',
    '<to uri="class:a.b.C?method=go(${body})"/>',
    '<to uri="ref:other"/>',
    '<to uri="direct:x"/>',
    '<log message="x"/>',
    '</route></routes>',
  ].join('\n'));
  assert.deepStrictEqual(routes[0].steps.map(st => JSON.stringify(Camel.beanRef(st))), [
    '{"name":"validateSubmitProcessor","method":""}',
    '{"name":"paymentRequestCheck","method":"process"}',
    '{"name":"auditService","method":"write"}',
    '{"cls":"a.b.Tool","method":"run"}',
    '{"cls":"a.b.C","method":"go"}',
    '{"name":"other","method":""}',
    'null', 'null',
  ]);
  // Each demo bean's class has its Java file where javaPathFor points.
  const { javaPathFor } = require('../public/shared/location');
  for (const b of Camel.parseBeans(xml)) {
    const file = path.join(SAMPLES, 'banking-api', javaPathFor('src/main/resources/routes/base/base-routes.xml', b.cls));
    assert.ok(fs.existsSync(file), file);
  }
});

test('Repository tab: the URL listing every file, and reading its pages (Server and Cloud)', () => {
  const L = require('../public/shared/location');
  const server = { baseUrl: 'https://git.bank.com/' };
  assert.strictEqual(L.fileListUrl({ project: 'ECOM', repo: 'pay-api', folder: '' }, server), 'https://git.bank.com/rest/api/1.0/projects/ECOM/repos/pay-api/files?limit=1000');
  assert.strictEqual(L.fileListUrl({ project: 'ECOM', repo: 'pay-api', folder: '/app-src/src/' , ref: 'develop' }, server),
    'https://git.bank.com/rest/api/1.0/projects/ECOM/repos/pay-api/files/app-src/src?limit=1000&at=develop');
  assert.strictEqual(L.fileListUrl({ project: 'ws', repo: 'r', folder: 'src' }, { baseUrl: 'https://bitbucket.org' }),
    'https://api.bitbucket.org/2.0/repositories/ws/r/src/HEAD/src/?max_depth=50&pagelen=100');
  const first = 'https://git.bank.com/rest/api/1.0/projects/ECOM/repos/r/files/app-src?limit=2';
  assert.deepStrictEqual(L.parseFileList(JSON.stringify({ values: ['a/B.java', 'pom.xml'], isLastPage: false, nextPageStart: 2 }), first, false, 'app-src'),
    { files: ['app-src/a/B.java', 'app-src/pom.xml'], next: first + '&start=2' });
  assert.deepStrictEqual(L.parseFileList(JSON.stringify({ values: ['x'], isLastPage: true }), first, false), { files: ['x'], next: null });
  assert.deepStrictEqual(L.parseFileList(JSON.stringify({ next: 'https://api.bitbucket.org/n', values: [
    { type: 'commit_directory', path: 'src' }, { type: 'commit_file', path: 'src/A.java' }] }), '', true), { files: ['src/A.java'], next: 'https://api.bitbucket.org/n' });
  assert.throws(() => L.parseFileList('<html>', first, false), /file listing/);
  assert.throws(() => L.parseFileList('{"errors":[]}', first, false), /file listing/);
});

test('Repository tab demo: the Path -> Endpoint mappings of the files under the endpoint folder', () => {
  const dir = 'banking-api/src/main/java/com/endpoint/';
  const map = f => analyse(sample(dir + f), '').endpoints.map(e => `${e.methods.join('|')} ${e.paths.join(',')} ${e.className}.${e.methodName}`);
  assert.deepStrictEqual(map('AccountEndpoint.java'), [
    'GET /accounts/{accountId} AccountEndpoint.getAccount',
    'GET /accounts/{accountId}/balance AccountEndpoint.getBalance',
    'PUT /accounts/{accountId}/nickname AccountEndpoint.renameAccount',
  ]);
  assert.deepStrictEqual(map('TransferEndpoint.java'), [
    'POST /transfers TransferEndpoint.createTransfer',
    'GET /transfers/{transferRef} TransferEndpoint.getTransfer',
    'DELETE /transfers/{transferRef} TransferEndpoint.cancelTransfer',
  ]);
  assert.deepStrictEqual(map('EndpointHeaders.java'), []);  // shown as "no Spring or JAX-RS mapping"
});

test('Find Endpoint: the API searched in the Endpoint index, like in an Endpoint file', () => {
  const { searchIndex } = require('../public/shared/java');
  const rows = [
    { methods: 'GET', path: '/accounts/{accountId}', cls: 'AccountEndpoint', method: 'getAccount', file: 'src/main/java/com/endpoint/AccountEndpoint.java' },
    { methods: 'GET', path: '/accounts/{accountId}/balance', cls: 'AccountEndpoint', method: 'getBalance', file: 'src/main/java/com/endpoint/AccountEndpoint.java' },
    { methods: 'GET', path: '/transfers/{transferRef}', cls: 'TransferEndpoint', method: 'getTransfer', file: 'src/main/java/com/endpoint/TransferEndpoint.java' },
    { methods: 'DELETE', path: '/transfers/{transferRef}', cls: 'TransferEndpoint', method: 'cancelTransfer', file: 'src/main/java/com/endpoint/TransferEndpoint.java' },
    { methods: 'POST', path: '/balance', cls: 'Other', method: 'x', file: 'Other.java' },
  ];
  const found = api => searchIndex(rows, api).map(m => `${m.match} ${m.methods} ${m.path} ${m.cls}.${m.method}`);
  // A context path and a query string are allowed for; the longer end-of-path match comes first.
  assert.deepStrictEqual(found('/spl-banking/accounts/123-456/balance?x=1'), [
    'suffix GET /accounts/{accountId}/balance AccountEndpoint.getBalance',
    'suffix POST /balance Other.x',
  ]);
  assert.deepStrictEqual(found('https://host/transfers/T-9'), [
    'exact GET /transfers/{transferRef} TransferEndpoint.getTransfer',
    'exact DELETE /transfers/{transferRef} TransferEndpoint.cancelTransfer',
  ]);
  assert.deepStrictEqual(found('/payments/submit'), []);
  assert.deepStrictEqual(searchIndex(undefined, '/x'), []);
});

test('Repository tab demo: the Route Id -> From URI mappings of the XML files under the routes folder', () => {
  const dir = path.join(SAMPLES, 'banking-api', 'src/main/resources/routes');
  const files = [];
  const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith('.xml')) files.push(p); } };
  walk(dir);
  const rows = files.sort().flatMap(f => Camel.parseRoutes(fs.readFileSync(f, 'utf8')).map(r => `${path.relative(dir, f).split(path.sep).join('/')}:${r.line} ${r.id} <- ${r.from}`));
  assert.deepStrictEqual(rows, [
    'balance/balance-R1.10.xml:5 R1.10_getBalance <- direct:R1.10_getBalance',
    'balance/balance-R1.2.xml:5 R1.2_getBalance <- direct:R1.2_getBalance',
    'balance/balance-R1.9.xml:5 R1.9_getBalance <- direct:R1.9_getBalance',
    'base/base-routes.xml:6 audit.write <- seda:audit.write',
    'base/base-routes.xml:13 base.mask <- direct:maskSensitiveFields',
    'common/common-routes.xml:5 common.trace <- direct:common.trace',
    'payment-routes.xml:5 payments.submit <- direct:payments.api_processSubmitApi',
    'payment-routes.xml:20 payments.cancel <- direct:payments.api_processCancelApi',
    'payment-routes.xml:25 payments.validate <- direct:payments.validate',
    'payment-spl-1.1.xml:5 payments.spl.submit <- direct:payments.spl_processSubmitApi',
    'payment-spl-1.1.xml:11 payments.spl.cancel <- direct:payments.spl_processCancelApi',
    'payment-spl-1.1.xml:16 spl.audit <- direct:spl.audit',
    'payment-v-1.1.xml:5 payments.v1.submit <- direct:payments.v1_processSubmitApi',
    'refund-routes.xml:5 refunds.submit <- direct:refunds_processSubmitApi',
  ]);
});

test('routeCalls: the other routes a route calls, at any depth, once each', () => {
  const routes = Camel.parseRoutes(sample('banking-api/src/main/resources/routes/payment-routes.xml'));
  assert.deepStrictEqual(routes.map(r => `${r.id}: ${Camel.routeCalls(r).join(', ')}`), [
    'payments.submit: payments.validate, payments.spl_processSubmitApi',  // the second one inside <choice><when>
    'payments.cancel: ',
    'payments.validate: ',
  ]);
  const [r] = Camel.parseRoutes('<routes><route id="a"><from uri="direct:a"/><to uri="direct:b"/><wireTap uri="seda:c?size=5"/><to uri="direct:b"/><to uri="bean:x"/><log message="direct:no"/></route></routes>');
  assert.deepStrictEqual(Camel.routeCalls(r), ['b', 'c']);
});

test('Repository tab demo: bean id -> class -> Java file for the XML files under routes', () => {
  const { javaPathFor } = require('../public/shared/location');
  const dir = 'src/main/resources/routes/';
  const rows = ['base/base-routes.xml', 'common/common-routes.xml'].flatMap(f => Camel.parseBeans(sample('banking-api/' + dir + f)).map(b => {
    const java = javaPathFor(dir + f, b.cls);
    return `${b.id} ${b.cls} ${java} ${fs.existsSync(path.join(SAMPLES, 'banking-api', java)) ? 'found' : 'missing'}`;
  }));
  assert.deepStrictEqual(rows, [
    'paymentRequestCheck com.base.processor.PaymentRequestCheck src/main/java/com/base/processor/PaymentRequestCheck.java found',
    'validateSubmitProcessor com.base.processor.ValidateSubmitProcessor src/main/java/com/base/processor/ValidateSubmitProcessor.java found',
    'auditService com.base.service.AuditService src/main/java/com/base/service/AuditService.java found',
    'traceFormatter com.shared.trace.TraceFormatter src/main/java/com/shared/trace/TraceFormatter.java missing',
  ]);
});

test('XML directly under resources: routes inside <camelContext>, beans, and files with neither', () => {
  const ctx = sample('banking-api/src/main/resources/camel-context.xml');
  assert.deepStrictEqual(Camel.parseRoutes(ctx).map(r => `${r.id} <- ${r.from} @${r.line}`), ['health.check <- direct:health.check @8']);
  assert.deepStrictEqual(Camel.parseBeans(ctx).map(b => `${b.id}=${b.cls}`), ['healthProbe=com.base.service.HealthProbe']);
  const logback = sample('banking-api/src/main/resources/logback.xml');
  assert.deepStrictEqual([Camel.parseRoutes(logback).length, Camel.parseBeans(logback).length], [0, 0]);
});

test('routeBeans: the beans a route uses by name, at any depth, once each', () => {
  const [refund] = Camel.parseRoutes(sample('banking-api/src/main/resources/routes/refund-routes.xml'));
  assert.deepStrictEqual(Camel.routeBeans(refund), ['refundLimitCheck', 'refundController']);
  const validate = Camel.parseRoutes(sample('banking-api/src/main/resources/routes/payment-routes.xml')).find(r => r.id === 'payments.validate');
  assert.deepStrictEqual(Camel.routeBeans(validate), ['paymentRequestCheck']);  // <process ref> inside <doTry>
  const [r] = Camel.parseRoutes('<routes><route><from uri="direct:a"/><to url="bean:x?method=m"/><bean ref="y"/><bean beanType="a.B"/><to uri="class:a.C"/><to uri="ref:z"/><to uri="bean:x"/></route></routes>');
  assert.deepStrictEqual(Camel.routeBeans(r), ['x', 'y', 'z']);  // class names need no lookup
  // The bean is defined in a file with no routes, under resources.
  const defs = Camel.parseBeans(sample('banking-api/src/main/resources/spring/refund-beans.xml'));
  assert.deepStrictEqual(defs.map(b => `${b.id}=${b.cls}`), ['refundLimitCheck=com.base.processor.RefundLimitCheck']);
});

const componentRow = i => `${i.pkg} ${i.cls} ${i.component ? i.component.name + (i.component.explicit ? '' : ' (default)') + (i.component.annotation === 'Component' ? '' : ' @' + i.component.annotation) : '-'} ${i.processor ? 'Processor' : '-'}`;
async function componentsIn(project, list) {
  const mapper = require('../public/shared/mappings').createMapper({ files: Object.keys(project), read: async p => project[p] });
  const rows = [];
  for (const f of list || Object.keys(project)) rows.push(...await mapper.componentsOf(f));
  return rows;
}

test('Processor list: package, class, component and Camel Processor of the demo files under processor/', async () => {
  const root = path.join(SAMPLES, 'banking-api');
  const project = {};
  const walk = d => { for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) { const p = `${d}/${e.name}`; if (e.isDirectory()) walk(p); else project[p] = fs.readFileSync(path.join(root, p), 'utf8'); } };
  walk('src');
  const rows = await componentsIn(project, Object.keys(project).filter(p => p.startsWith('src/main/java/com/base/processor/')));
  assert.deepStrictEqual(rows.map(componentRow).sort(), [
    'com.base.processor PaymentRequestCheck - Processor',
    'com.base.processor RefundLimitCheck - Processor',
    'com.base.processor ValidateSubmitProcessor - Processor',
    'com.base.processor.fraud AmlCheckProcessor amlCheckProcessor (default) Processor',
    'com.base.processor.fraud FraudRules - -',
    'com.base.processor.fraud FraudScoreProcessor fraudScore Processor',
    'com.base.processor.v1 SubmitProcessor submitProcessor Processor',  // subfolders v1, v2 too
    'com.base.processor.v2 SubmitProcessor - Processor',
    'com.base.processor.v3 KYCCheck KYCCheck (default) @Service Processor',  // through BaseProcessor
    'com.base.processor.v3 NotifyProcessor notifyCustomer Processor',        // name in a constant
  ]);
});

test('components: names, annotations, several classes in a file, Processor through parents', async () => {
  const rows = async (body, more = {}) => (await componentsIn({ 'p/A.java': 'package p;\n' + body, ...more }, ['p/A.java'])).map(r => componentRow(r).replace(/^p /, ''));
  const P = 'implements Processor {}';
  assert.deepStrictEqual(await rows('// @Component("old")\n@org.springframework.stereotype.Component(value = "x")\nclass A implements Serializable, org.apache.camel.Processor {}'), ['A x Processor']);
  assert.deepStrictEqual(await rows('@Named("x") class A ' + P), ['A x @Named Processor']);
  assert.deepStrictEqual(await rows('@Service\n@Qualifier("q")\nclass A ' + P), ['A a (default) @Service Processor']);
  assert.deepStrictEqual(await rows('@Component class AMLCheck ' + P), ['AMLCheck AMLCheck (default) Processor']);
  assert.deepStrictEqual(await rows('@ComponentScan("a.b") class Cfg {}'), ['Cfg - -']);
  // Names in constants: of the class itself, another file, joined, and one that is not there.
  const names = { 'q/N.java': 'package q;\npublic interface N { String BASE = "pay"; String SUBMIT = BASE + "Submit"; }' };
  assert.deepStrictEqual(await rows('import q.N;\n@Component(N.SUBMIT) class A ' + P, names), ['A paySubmit Processor']);
  assert.deepStrictEqual(await rows('@Component(A.ID) class A implements Processor { static final String ID = "own"; }'), ['A own Processor']);
  assert.deepStrictEqual(await rows('@Component(Gone.ID) class A ' + P), ['A ${Gone.ID} Processor']);
  // Several classes: the public one, and others that are a component or a Processor; plain helpers not.
  assert.deepStrictEqual(await rows('class Helper {}\n@Component("x")\npublic class A { static class Plain {} @Component static class In ' + P + ' }\nclass Other ' + P),
    ['A x -', 'A.In a.In (default) Processor', 'Other - Processor']);
  // Through a parent class or interface of the repository; AsyncProcessor; not a Processor of something else.
  const base = { 'p/Base.java': 'package p;\nabstract class Base<T> extends Root {}', 'p/Root.java': 'package p;\nclass Root implements Step {}', 'p/Step.java': 'package p;\ninterface Step extends org.apache.camel.Processor {}' };
  assert.deepStrictEqual(await rows('class A extends Base<String> {}', base), ['A - Processor']);
  assert.deepStrictEqual(await rows('class A implements AsyncProcessor {}'), ['A - Processor']);
  assert.deepStrictEqual(await rows('import javax.annotation.processing.Processor;\nclass A ' + P), ['A - -']);
  assert.deepStrictEqual(await rows('class A ' + P, { 'p/Processor.java': 'package p;\ninterface Processor {}' }), ['A - -']);
  assert.deepStrictEqual(await rows('class A implements ProcessorFactory, AsyncProcessorish {}'), ['A - -']);
  assert.deepStrictEqual(await rows('// nothing here'), []);
});

test('Components index: a class by its full name, by class name, and by bean name; never a guess', () => {
  const { findClass, findClassForBean } = require('../public/shared/java');
  const rows = [
    { name: 'fraudScore', cls: 'a.fraud.FraudScoreProcessor', file: 'F.java' },
    { name: null, cls: 'a.SubmitPaymentProcessor', file: 'S.java' },
    { name: null, cls: 'a.v1.CheckProcessor', file: 'v1/C.java' },
    { name: null, cls: 'a.v2.CheckProcessor', file: 'v2/C.java' },
  ];
  // Another module: package and class the same, or only the class name; an inner class by its outer one.
  assert.deepStrictEqual(findClass(rows, 'a.SubmitPaymentProcessor'), { row: rows[1], exact: true });
  assert.deepStrictEqual(findClass(rows, 'a.SubmitPaymentProcessor$Inner'), { row: rows[1], exact: true });
  assert.deepStrictEqual(findClass(rows, 'old.SubmitPaymentProcessor'), { row: rows[1] });
  assert.deepStrictEqual(findClass(rows, 'a.v2.CheckProcessor'), { row: rows[3], exact: true });
  assert.deepStrictEqual(findClass(rows, 'old.CheckProcessor'), { several: [rows[2], rows[3]] });
  assert.strictEqual(findClass(rows, 'a.Nothing'), null);
  // Last resort: bean:submitPaymentProcessor -> SubmitPaymentProcessor.
  assert.deepStrictEqual(findClassForBean(rows, 'submitPaymentProcessor'), { row: rows[1] });
  assert.deepStrictEqual(findClassForBean(rows, 'checkProcessor'), { several: [rows[2], rows[3]] });
  assert.strictEqual(findClassForBean(rows, 'fraudScoreProcessor'), null);  // registered as fraudScore instead
  assert.strictEqual(findClassForBean(rows, 'paymentProcessor'), null);     // part of a name is not enough
  assert.strictEqual(findClassForBean(undefined, 'x'), null);
});

// ---- Endpoint mappings across files: constants and parent types (public/shared/mappings.js) ----

const { createMapper } = require('../public/shared/mappings');
async function mapFiles(project, list) {
  const read = [];
  const mapper = createMapper({ files: Object.keys(project), read: async p => { read.push(p); return project[p]; } });
  const results = [];
  for (const f of list || Object.keys(project)) results.push(await mapper.rowsOf(f));
  const raw = mapper.merge(results);
  return { read, raw, rows: raw.map(r => `${r.methods} ${r.path} ${r.cls}.${r.method} ${r.file}:${r.line}${r.via ? ` (${r.via})` : ''}`) };
}

test('mapping paths: text joined with constants is kept whole, other attributes are not paths', () => {
  const paths = ann => analyse(`@RequestMapping("/a")\nclass C {\n  ${ann}\n  void m() {}\n}`, '').endpoints.flatMap(e => e.paths);
  assert.deepStrictEqual(paths('@GetMapping("/b" + X + "/c")'), ['/a/b${X}/c']);
  assert.deepStrictEqual(paths('@GetMapping("/b" + "/c")'), ['/a/b/c']);
  assert.deepStrictEqual(paths('@GetMapping(produces = "text/plain", value = {"/b", P.Q + "/c"})'), ['/a/b', '/a/${P.Q}/c']);
  assert.deepStrictEqual(paths('@GetMapping(produces = "text/plain")'), ['/a']);
  assert.deepStrictEqual(paths('@GetMapping(("/b") + ("/c"))'), ['/a/b/c']);
  // A method belongs to the class around it, also after a nested class with its own mapping.
  const nested = analyse('@RequestMapping("/o")\nclass O {\n  @RequestMapping("/i")\n  static class I { @GetMapping("/x") void x() {} }\n  @GetMapping("/y") void y() {}\n}', '').endpoints;
  assert.deepStrictEqual(nested.map(e => `${e.className} ${e.paths}`), ['I /i/x', 'O /o/y']);
});

test('demo: constants and mappings on an interface', async () => {
  const root = path.join(SAMPLES, 'banking-api');
  const project = {};
  const walk = d => { for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) { const p = d ? `${d}/${e.name}` : e.name; if (e.isDirectory()) walk(p); else project[p] = fs.readFileSync(path.join(root, p), 'utf8'); } };
  walk('');
  const j = 'src/main/java/com/';
  const { rows, read, raw } = await mapFiles(project, [j + 'endpoint/CardEndpoint.java', j + 'rest/StatementResource.java']);
  assert.deepStrictEqual(rows, [
    `GET /cards/{cardId} CardEndpoint.getCard ${j}endpoint/CardEndpoint.java:14 (constant)`,
    `POST /cards/{cardId}/block CardEndpoint.blockCard ${j}endpoint/CardEndpoint.java:19 (constant)`,
    `PUT /cards/{cardId}/limits/daily CardEndpoint.setDailyLimit ${j}endpoint/CardEndpoint.java:24 (constant)`,
    `GET /statements/{accountId} StatementResource.listStatements ${j}rest/StatementResource.java:11 (inherited)`,
    `POST /statements/{accountId}/email StatementResource.emailStatement ${j}rest/StatementResource.java:16 (inherited)`,
  ]);
  assert.strictEqual(read.length, 4);  // only the files that are referred to

  // The eComm tab finds them in the pulled file with the index's rows, and not without.
  const names = (file, api, rows2) => traceFlows({ endpoint: project[j + file], apiPath: api, endpointRows: rows2.filter(r => r.file === j + file) }).rows.map(r => `${r.match} ${r.methods} ${r.endpoint.name}`);
  assert.deepStrictEqual(names('endpoint/CardEndpoint.java', '/spl/cards/77/block', raw), ['suffix POST blockCard']);
  assert.deepStrictEqual(names('rest/StatementResource.java', '/statements/1/email', raw), ['exact POST emailStatement']);
  assert.deepStrictEqual(names('rest/StatementResource.java', '/statements/1/email', []), []);
});

test('constants: imports, static imports, same package, parents, other modules, cycles and unknown ones', async () => {
  const { rows } = await mapFiles({
    'm1/src/main/java/a/E.java': 'package a;\nimport b.Paths;\nimport static b.Paths.STAT;\nimport static b.More.*;\nimport lib.Gone;\nclass E extends Base {\n' +
      ['Paths.ONE', 'STAT', 'STAR', 'Near.HERE', 'FROM_PARENT', 'c.Full.NAME', 'Paths.LOOP', 'Gone.X', '"${app.base}" + Paths.ONE'].map((x, i) => `  @GetMapping(${x}) void m${i}() {}`).join('\n') + '\n}',
    'm1/src/main/java/b/Paths.java': 'package b;\npublic interface Paths {\n  // String ONE = "/old";\n  String ONE = "/one", STAT = "/stat;1";\n  String LOOP = LOOP2; String LOOP2 = LOOP;\n}',
    'm2/src/main/java/b/Paths.java': 'package b;\npublic interface Paths { String ONE = "/wrong-module"; }',
    'm1/src/main/java/b/More.java': 'package b;\nclass More { static final String STAR = "/star"; String notConstant = "/no"; }',
    'm1/src/main/java/a/Near.java': 'package a;\nclass Near { public static final String HERE = Paths2.DEEP + "/here"; }',
    'm1/src/main/java/a/Paths2.java': 'package a;\nclass Paths2 { static final String DEEP = "/deep"; }',
    'm1/src/main/java/a/Base.java': 'package a;\nabstract class Base { protected static final String FROM_PARENT = "/parent"; }',
    'm2/src/main/java/c/Full.java': 'package c;\nclass Full { static final String NAME = "/full"; }',
  }, ['m1/src/main/java/a/E.java']);
  assert.deepStrictEqual(rows.map(r => r.split(' ')[1]), ['/one', '/stat;1', '/star', '/deep/here', '/parent', '/full', '/${LOOP}', '/${Gone.X}', '/${app.base}/one']);
});

test('parent types: the class has the row, the interface none; overloads, parent classes, overrides, Feign', async () => {
  const { rows } = await mapFiles({
    'r/PayApi.java': 'package r;\n@Path("/pay")\npublic interface PayApi<T> {\n  @POST @Path("/x") R go(@Valid T a);\n  @GET @Path("/x") R go(String a, int b);\n  @GET @Path("/y") R go(int a, int b);\n  @DELETE R unused();\n}',
    'r/Pay.java': 'package r;\npublic class Pay implements PayApi<Req> {\n  public R go(final Req a) { return null; }\n  public R go(String a, int b) { return null; }\n  public R go(int a, int b) { return null; }\n  public R unused() { return null; }\n  public R other() { return null; }\n}',
    'r/Alone.java': 'package r;\npublic interface Alone { @GetMapping("/alone") R alone(); }',
    'r/Base.java': 'package r;\npublic abstract class Base {\n  @GetMapping("/ping") public String ping() { return ""; }\n  @GetMapping("/old") public String info() { return ""; }\n}',
    'r/A.java': 'package r;\n@RequestMapping("/a")\npublic class A extends Base {\n  @GetMapping("/new") public String info() { return ""; }\n}',
    'r/B.java': 'package r;\n@RequestMapping("/b")\npublic class B extends Base { }',
    'r/Client.java': 'package r;\n@FeignClient("x")\npublic interface Client { @GetMapping("/remote") R remote(); }',
    'r/Fallback.java': 'package r;\npublic class Fallback implements Client { public R remote() { return null; } }',
  });
  assert.deepStrictEqual(rows, [
    'POST /pay/x Pay.go r/Pay.java:3 (inherited)',
    'GET /pay/x Pay.go r/Pay.java:4 (inherited)',
    'GET /pay/y Pay.go r/Pay.java:5 (inherited)',
    'DELETE /pay Pay.unused r/Pay.java:6 (inherited)',
    'GET /alone Alone.alone r/Alone.java:2',
    'GET /a/new A.info r/A.java:4',
    'GET /a/ping A.ping r/Base.java:3 (inherited)',
    'GET /b/ping B.ping r/Base.java:3 (inherited)',
    'GET /b/old B.info r/Base.java:4 (inherited)',
    'GET /remote Client.remote r/Client.java:3',
  ]);
});

test('routes: <from url>, several <from>, and which XML files are read first or left out', () => {
  const routes = Camel.parseRoutes('<routes><route id="a"><from url="direct:a_go"/><from uri="seda:a2_goToo"/><to uri="direct:b"/></route><route id="b"><from uri="direct:z"/><from uri="direct:b"/><to uri="seda:a2_goToo"/></route></routes>');
  assert.deepStrictEqual(routes.map(r => [r.from, Camel.fromUris(r), r.steps.map(x => x.kind)]), [
    ['direct:a_go', ['direct:a_go', 'seda:a2_goToo'], ['to']],
    ['direct:z', ['direct:z', 'direct:b'], ['to']],
  ]);
  // A call finds a route by any of its <from>.
  const all = routes.map(route => ({ route, file: 0 }));
  const flow = Camel.followRoutes(routes[0], all, 0);
  assert.strictEqual(flow.steps[0].follow.id, 'b');
  assert.strictEqual(flow.steps[0].follow.steps[0].loop.id, 'a');
  // Index rows: texts, or only from when saved earlier.
  assert.deepStrictEqual([Camel.fromUris({ froms: ['x', 'y'] }), Camel.fromUris({ from: 'x' }), Camel.fromUris({ from: '' })], [['x', 'y'], ['x'], []]);
  const found = findRouteSections('<route id="a">\n<from uri="direct:x"/>\n<from url="direct:y_go"/>\n</route>', ['go']).go;
  assert.deepStrictEqual(found.map(x => [x.id, x.uri, x.fromLine]), [['a', 'direct:y_go', 3]]);

  const { filesInFolders, isTestFile } = require('../public/shared/location');
  const files = ['a/src/main/resources/a.xml', 'a/src/main/resources/routes/z.xml', 'b/Routes/v1/y.XML', 'b/src/main/resources/b.txt', 'c/x.xml'];
  assert.deepStrictEqual(filesInFolders(files, ['routes', 'resources'], '.xml'), ['a/src/main/resources/routes/z.xml', 'b/Routes/v1/y.XML', 'a/src/main/resources/a.xml']);
  assert.deepStrictEqual(['src/test/resources/r.xml', 'm/src/test/r.xml', 'src/main/resources/test/r.xml', 'my-src/test/r.xml'].map(isTestFile), [true, true, false, false]);
});

test('a bean class is found anywhere in the repository, whatever module the XML file is in', () => {
  const { javaFinder } = require('../public/shared/location');
  const xml = 'app/config/src/main/resources/AA.xml';
  const find = javaFinder([
    'app/config/src/main/java/com/a/Same.java', 'app/core/src/main/java/com/a/Same.java',
    'app/core/src/main/java/com/a/Other.java',
    'zeta/src/main/java/com/a/Two.java', 'app/core/src/main/java/com/a/Two.java', 'app/config/src/test/java/com/a/Two.java',
    'core/src/main/java/com/b/Moved.java', 'x/src/com/c/Odd.java',
    'm1/src/main/java/p/v1/Check.java', 'm2/src/main/java/p/v2/Check.java',
    'm1/src/test/java/com/a/OnlyTest.java', 'm1/src/main/java/xcom/a/Prefix.java', 'm1/src/main/java/xcom/a/Prefix.txt',
  ]);
  assert.deepStrictEqual(find(xml, 'com.a.Same'), { path: 'app/config/src/main/java/com/a/Same.java', how: 'module', others: ['app/core/src/main/java/com/a/Same.java'] });
  assert.deepStrictEqual(find(xml, 'com.a.Other$Inner'), { path: 'app/core/src/main/java/com/a/Other.java', how: 'repo', others: [] });
  // Two modules have it: the one nearest to the XML file, tests left out.
  assert.deepStrictEqual(find(xml, 'com.a.Two'), { path: 'app/core/src/main/java/com/a/Two.java', how: 'repo', others: ['zeta/src/main/java/com/a/Two.java'] });
  assert.deepStrictEqual(find(xml, 'com.c.Odd').path, 'x/src/com/c/Odd.java');  // no src/main/java needed
  assert.deepStrictEqual(find(xml, 'old.Moved'), { path: 'core/src/main/java/com/b/Moved.java', how: 'name', others: [] });
  assert.deepStrictEqual(find(xml, 'p.Check'), { several: ['m1/src/main/java/p/v1/Check.java', 'm2/src/main/java/p/v2/Check.java'] });
  assert.strictEqual(find(xml, 'com.a.OnlyTest').path, 'm1/src/test/java/com/a/OnlyTest.java');
  assert.strictEqual(find(xml, 'com.a.Prefix').how, 'name');  // xcom/a is not com/a
  assert.strictEqual(find(xml, 'org.lib.Nothing'), null);
  assert.strictEqual(find(xml, '${my.class}'), null);
});

test('beans: class from a parent or behind an alias, in other files too, and profiles', () => {
  const load = files => Camel.resolveBeans(Object.entries(files).flatMap(([file, xml]) => Camel.beanDefs(xml).map(d => ({ ...d, file }))));
  const show = b => [b.id, b.cls, b.via, b.profile, b.file, b.chain.join('+')].join(' | ');
  assert.deepStrictEqual(load({
    'a.xml': '<beans><bean id="child" parent="base"/><bean id="own" parent="base" class="x.Own"/><alias name="child" alias="nick"/><alias name="gone" alias="lost"/><bean parent="base"/></beans>',
    'b.xml': '<beans><bean id="base" parent="root" abstract="true"/><bean id="loop1" parent="loop2"/><bean id="loop2" parent="loop1"/></beans>',
    'c.xml': '<beans><bean id="root" class="x.Root"/></beans>',
  }).map(show), [
    'child | x.Root | parent |  | a.xml | b.xml+c.xml',
    'own | x.Own |  |  | a.xml | ',
    'nick | x.Root | alias |  | a.xml | b.xml+c.xml',
    'lost |  | alias |  | a.xml | ',
    'base | x.Root | parent |  | b.xml | c.xml',
    'loop1 |  | parent |  | b.xml | ',
    'loop2 |  | parent |  | b.xml | ',
    'root | x.Root |  |  | c.xml | ',
  ]);
  // A child takes the parent of its own profile.
  const p = load({ 'p.xml': '<beans><beans profile="dev, test"><bean id="base" class="x.Dev"/></beans><beans profile="prod"><bean id="base" class="x.Prod"/><bean id="c" parent="base"/></beans></beans>' });
  assert.deepStrictEqual(p.map(b => [b.id, b.cls, b.profile]), [['base', 'x.Dev', 'dev, test'], ['base', 'x.Prod', 'prod'], ['c', 'x.Prod', 'prod']]);
  assert.deepStrictEqual([['', ''], ['dev', ''], ['dev, test', 'test'], ['dev', 'prod'], ['!prod', 'prod']].map(x => Camel.profilesMeet(...x)), [true, true, true, false, false]);
  assert.deepStrictEqual(Camel.parseBeans('<beans><bean id="a" class="x.A"/><alias name="a" alias="b"/><bean id="c" parent="nowhere"/></beans>').map(b => b.id + '=' + b.cls), ['a=x.A', 'b=x.A']);
  // A Camel step is not a definition.
  assert.deepStrictEqual(Camel.beanDefs('<route><from uri="direct:a"/><bean ref="x" method="m" id="step"/></route>'), []);
});

test('the API and Controller behind an Endpoint: by its calls, its route, or the names', async () => {
  const E = (body, name = 'PayEndpoint') => `package e;\nimport s.*;\npublic class ${name} {\n${body}\n}`;
  const run = async (files, names = ['submit'], beans = []) => {
    const read = [];
    const mapper = createMapper({ files: Object.keys(files), read: async p => { read.push(p); return files[p]; } });
    const r = await mapper.behindEndpoint('e/PayEndpoint.java', names, beans);
    const one = x => (x ? `${x.path} ${x.how}` : '-');
    return [one(r.api), one(r.controller), r.several.join()];
  };
  const api = { 's/PayApi.java': 'package s;\npublic interface PayApi { R submit(Q q); }' };
  const ctl = { 'c/PayController.java': 'package c;\nimport s.PayApi;\npublic class PayController implements PayApi { public R submit(Q q) { return null; } }' };
  const ep = { 'e/PayEndpoint.java': E('  private final PayApi payApi;\n  @Autowired(required = true) private Mapper<A, B> mapper;\n  R submit(Q q) { log.info("payApi.x()"); return ok(q); }\n  private R ok(Q q) { return mapper.map(this.payApi.submit(q)); }') };
  // An interface field (called through a helper method), and the class implementing it in another folder.
  assert.deepStrictEqual(await run({ ...ep, ...api, ...ctl }), ['s/PayApi.java calls', 'c/PayController.java calls', '']);
  // The same method name wins over other services; a field the method does not call does not count.
  const audit = { 's/AuditApi.java': 'package s;\npublic interface AuditApi { void write(); void submit(); }' };
  assert.deepStrictEqual(await run({ 'e/PayEndpoint.java': E('  AuditApi audit; PayApi payApi;\n  R submit(Q q) { audit.write(); return payApi.submit(q); }'), ...api, ...ctl, ...audit }), ['s/PayApi.java calls', 'c/PayController.java calls', '']);
  // A class field: that is the Controller, its interface the API.
  assert.deepStrictEqual(await run({ 'e/PayEndpoint.java': E('  c.PayController x;\n  PayController ctl;\n  R submit(Q q) { return ctl.submit(q); }').replace('s.*', 'c.PayController'), ...api, ...ctl }), ['s/PayApi.java calls', 'c/PayController.java calls', '']);
  // Two classes implement it: the one named Controller, else none.
  const impl = n => ({ [`c/${n}.java`]: `package c;\nimport s.PayApi;\npublic class ${n} implements PayApi { public R submit(Q q) { return null; } }` });
  assert.deepStrictEqual(await run({ ...ep, ...api, ...ctl, ...impl('PayMock') }), ['s/PayApi.java calls', 'c/PayController.java calls', '']);
  assert.deepStrictEqual(await run({ ...ep, ...api, ...impl('PayA'), ...impl('PayB') }), ['s/PayApi.java calls', '-', 'PayA,PayB']);
  // Two services fit equally well: no choice.
  assert.deepStrictEqual(await run({ 'e/PayEndpoint.java': E('  AuditApi a; PayApi b;\n  R submit(Q q) { a.submit(); return b.submit(q); }'), ...api, ...audit }), ['s/PayApi.java name', '-', 'AuditApi,PayApi']);
  // Nothing called (the Endpoint only starts a route): the route's bean, by class or by name.
  const sends = { 'e/PayEndpoint.java': E('  ProducerTemplate camel;\n  R submit(Q q) { return camel.requestBody("direct:x_submit", q); }', 'PayEndpoint') };
  const odd = { 'c/MoneyDesk.java': 'package c;\nimport s.PayApi;\npublic class MoneyDesk implements PayApi { public R submit(Q q) { return null; } }' };
  assert.deepStrictEqual(await run({ ...sends, ...api, ...odd }, ['submit'], [{ name: 'desk', cls: 'c.MoneyDesk' }]), ['s/PayApi.java route', 'c/MoneyDesk.java route', '']);
  assert.deepStrictEqual(await run({ ...sends, ...api, ...odd }, ['submit'], [{ name: 'moneyDesk' }]), ['s/PayApi.java route', 'c/MoneyDesk.java route', '']);
  // Last: the names, only with a method of that name.
  assert.deepStrictEqual(await run({ ...sends, ...api, ...ctl }), ['s/PayApi.java name', 'c/PayController.java name', '']);
  assert.deepStrictEqual(await run({ ...sends, ...api, ...ctl }, ['other']), ['-', '-', '']);
});

test('pathRank: longer paths first, then fixed text before variables, whatever their names', () => {
  const { pathRank } = require('../public/shared/java');
  const order = ['/{x}', '/a/{aVeryLongName}', '/a/go', '/b/{id}/c', '/b/a/{id}/c'];
  assert.deepStrictEqual(order.slice().reverse().sort((a, b) => pathRank(a) - pathRank(b)), order);
  assert.strictEqual(pathRank('/a/{id}'), pathRank('/a/{aVeryLongName}'));
});

test('folder boxes: names, *, folders in a row, file names; and folders with processors not covered', () => {
  const { filesInFolders, helperFolders } = require('../public/shared/location');
  const files = [
    'a/com/remittance/SendProcessor.java', 'a/com/remittance/v2/SendProcessor.java', 'a/com/remittance/impl/FeeProcessor.java', 'a/com/remittance/Rates.java',
    'a/com/remitOut/OutProcessor.java', 'a/com/fx/QuoteProcessor.java', 'a/com/util/MaskProcessor.java', 'a/com/processor/V1/PayProcessor.java',
    'a/src/test/java/com/fx/StubProcessor.java', 'a/com/fx/remittance.xml', 'RootProcessor.java',
  ];
  const names = entries => filesInFolders(files, entries, '.java').map(p => p.replace(/^a\/com\//, ''));
  assert.deepStrictEqual(names(['Remittance']).length, 4);
  assert.deepStrictEqual(names(['remit*']).length, 5);
  assert.deepStrictEqual(names(['remittance/v*']), ['remittance/v2/SendProcessor.java']);
  assert.deepStrictEqual(names(['com/fx']), ['fx/QuoteProcessor.java', 'a/src/test/java/com/fx/StubProcessor.java']);
  assert.deepStrictEqual(names(['com/fx/Q*.java']), ['fx/QuoteProcessor.java']);
  assert.deepStrictEqual(names(['remittance/*Processor.java']), ['remittance/SendProcessor.java', 'remittance/v2/SendProcessor.java', 'remittance/impl/FeeProcessor.java']);
  assert.deepStrictEqual(filesInFolders(['x/v1.1/A.java'], ['v1.1'], '.java'), ['x/v1.1/A.java']);
  assert.deepStrictEqual(names(['fx/com']), []);
  assert.deepStrictEqual(names(['*Processor.java']).length, 9);
  assert.deepStrictEqual(names(['util', 'Rates.java']), ['util/MaskProcessor.java', 'remittance/Rates.java']);
  assert.deepStrictEqual(filesInFolders(files, ['*Processor.java'], '.xml'), []);
  assert.deepStrictEqual(helperFolders(files, ['processor', 'util']), [
    { name: 'remittance', count: 3, kinds: ['*Processor.java'], entry: 'remittance' }, { name: 'fx', count: 1, kinds: ['*Processor.java'], entry: 'fx' },
    { name: 'remitOut', count: 1, kinds: ['*Processor.java'], entry: 'remitOut' }]);
  // A folder of mostly other files: only its processors.
  const broad = ['b/base/OneProcessor.java', ...Array.from({ length: 12 }, (_, i) => `b/base/x/H${i}.java`)];
  assert.deepStrictEqual(helperFolders(broad, []), [{ name: 'base', count: 1, kinds: ['*Processor.java'], entry: 'base/*Processor.java' }]);
  // Names ending in Util or Utils count too, not those that only contain it.
  const utils = ['b/fee/FeeUtil.java', 'b/fee/v1/DateUtils.java', 'b/fee/UtilityBill.java', 'b/src/test/java/fee/TestUtil.java'];
  assert.deepStrictEqual(helperFolders(utils, []), [{ name: 'fee', count: 2, kinds: ['*Util.java', '*Utils.java'], entry: 'fee' }]);
  const mixed = [...broad, 'b/base/OneUtil.java'];
  assert.strictEqual(helperFolders(mixed, [])[0].entry, 'base/*Processor.java, base/*Util.java');
  assert.strictEqual(helperFolders(mixed, ['base/*Processor.java'])[0].entry, 'base/*Util.java');
  assert.deepStrictEqual(helperFolders(files, ['processor', 'util', 'remit*', 'fx']), []);
});

test('routes of several releases: newest first by number, the latest marked', () => {
  const { releaseIn, routeRelease, sortByRelease } = require('../public/shared/camel');
  const cases = {
    'R1.1_submitRoute': '1.1', 'R1.10_submitRoute': '1.10', 'R1_2_submitRoute': '1.2', 'r2.0.1-submit': '2.0.1', 'submitRoute_R1.3': '1.3', 'submitRouteR1.3': '1.3',
    'REL1.4_submit': '1.4', 'Release-2.1_submit': '2.1', 'payments.v1.submit': '1', 'V2_submit': '2', 'payment-v-1.1': '1.1', 'payment-spl-1.1': '1.1', '1.2_submit': '1.2',
    'R1.1_2ndSubmit': '1.1', 'submitRoute': null, 'error404': null, 'addr1': null, 'step2': null, 'OVER2': null, '': null,
  };
  for (const [name, want] of Object.entries(cases)) assert.strictEqual((releaseIn(name) || []).join('.') || null, want, name);

  const of = (id, uri, path) => (routeRelease({ id, uri, path }) || []).join('.');
  assert.strictEqual(of('submit', 'direct:R1.3_submit', 'routes/R1.2/a.xml'), '1.3');
  assert.strictEqual(of('submit', 'direct:submit', 'routes/R1.2/a.xml'), '1.2');
  assert.strictEqual(of('submit', 'http://10.0.0.1/x', 'banking-2.0/routes/a.xml'), '');
  assert.strictEqual(of('payments.v1.submit', '', 'routes/payment-v-1.1.xml'), '1.1');

  const sort = ids => sortByRelease(ids.map(id => ({ id }))).map(x => x.id + (x.latest ? '*' : ''));
  assert.deepStrictEqual(sort(['R1.1_s', 'R1.10_s', 's', 'R1.9_s', 'R2_s']), ['R2_s*', 'R1.10_s', 'R1.9_s', 'R1.1_s', 's']);
  assert.deepStrictEqual(sort(['R1.1_s', 'R1.2_a', 'R1.2.0_b']), ['R1.2_a*', 'R1.2.0_b*', 'R1.1_s']);
  assert.deepStrictEqual(sort(['b', 'a']), ['b', 'a']);
  assert.deepStrictEqual(sort(['R1.1_b', 'R1.1_a']), ['R1.1_b', 'R1.1_a']);
  assert.deepStrictEqual(sort(['R1.1_b']), ['R1.1_b']);
  assert.deepStrictEqual(sort([]), []);
});

test('a repository and its base: names, family, files together, what overrides what', () => {
  const F = require('../public/shared/family');
  assert.deepStrictEqual(F.parseRepo('spl-core', 'P'), { project: 'P', repo: 'spl-core' });
  assert.deepStrictEqual(F.parseRepo(' CORE / spl-core/ ', 'P'), { project: 'CORE', repo: 'spl-core' });
  assert.strictEqual(F.parseRepo('', 'P'), null);
  assert.strictEqual(F.parseRepo('a/b/c', 'P'), null);

  const bases = { 'P/pay': 'P/common', 'P/common': 'P/core', 'P/x': 'P/y', 'P/y': 'P/x' };
  const baseOf = r => F.parseRepo(bases[F.nameOf(r)], '');
  const names = repo => F.familyOf({ project: 'P', repo }, baseOf).map(r => r.repo);
  assert.deepStrictEqual([names('pay'), names('core'), names('x')], [['pay', 'common', 'core'], ['core'], ['x', 'y']]);

  const home = { project: 'P', repo: 'pay' }, core = { project: '~me', repo: 'core' };
  const named = F.nameFrom(home, core, 'src/A.java');
  assert.deepStrictEqual(F.locate(named, home), { ...core, path: 'src/A.java' });
  assert.deepStrictEqual(F.locate(F.nameFrom(home, home, 'src/A.java'), home), { ...home, path: 'src/A.java' });

  // The class both have is only there once; test classes and other files do not replace anything.
  const files = F.mergeFiles([
    { ...home, files: ['app/src/main/java/a/Limit.java', 'src/test/java/a/Audit.java', 'src/main/resources/r.xml'] },
    { ...core, files: ['src/main/java/a/Limit.java', 'src/main/java/a/Audit.java', 'src/main/resources/r.xml'] },
  ]);
  assert.deepStrictEqual(files.slice(3).map(f => F.locate(f, home).path), ['src/main/java/a/Audit.java', 'src/main/resources/r.xml']);

  const rows = F.markOverrides([
    { id: 'v', froms: ['direct:v'], level: 0 }, { id: 'v2', froms: ['direct:v?x=1'], level: 1 }, { id: 'a', froms: ['direct:a'], level: 1 }, { id: 'v', from: 'direct:z', level: 2 },
  ], F.routeKeys);
  assert.deepStrictEqual(rows.map(r => [r.overridden, r.overrides]), [[false, [1, 2]], [true, []], [false, []], [true, []]]);
  const eps = F.markOverrides([{ methods: 'GET', path: '/a/{id}', level: 0 }, { methods: 'GET, POST', path: '/a/{key}', level: 1 }, { methods: 'POST', path: '/b', level: 1 }], F.endpointKeys);
  assert.deepStrictEqual(eps.map(r => r.overridden), [false, true, false]);
});

test('demo spl-payments extends spl-core: paths, API, Controller and Processors found across both', async () => {
  const F = require('../public/shared/family');
  const { createMapper } = require('../public/shared/mappings');
  const { javaFinder } = require('../public/shared/location');
  const list = repo => {
    const root = path.join(SAMPLES, repo), out = [];
    const walk = d => { for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) (e.isDirectory() ? walk : x => out.push(x))(d ? d + '/' + e.name : e.name); };
    walk('');
    return { project: 'DEMO', repo, files: out };
  };
  const family = [list('spl-payments'), list('spl-core')];
  const read = async f => { const w = F.locate(f, family[0]); return fs.readFileSync(path.join(SAMPLES, w.repo, w.path), 'utf8'); };
  const files = F.mergeFiles(family);
  const ep = 'src/main/java/com/spl/pay/endpoint/SplPaymentEndpoint.java';
  const alone = createMapper({ files: family[0].files, read }), both = createMapper({ files, read });
  assert.deepStrictEqual((await alone.rowsOf(ep)).rows.map(r => r.path.includes('$' + '{')), [true]);
  assert.deepStrictEqual((await both.rowsOf(ep)).rows.map(r => r.path), ['/spl/payments/submit']);
  const found = await both.behindEndpoint(ep, ['submitPayment']);
  assert.deepStrictEqual([found.api, found.controller].map(x => F.locate(x.path, family[0])).map(w => w.repo + ' ' + w.path.split('/').pop()), ['spl-core SubmitApi.java', 'spl-payments SubmitController.java']);
  const fee = family[0].files.find(p => p.endsWith('PaymentFeeProcessor.java'));
  assert.deepStrictEqual([(await alone.componentsOf(fee))[0].processor, (await both.componentsOf(fee))[0].processor], [false, true]);
  // The bean is defined in spl-core; its class is the one of spl-payments.
  const xml = files.find(p => p.endsWith('core-beans.xml'));
  assert.strictEqual(F.locate(javaFinder(files)(xml, 'com.spl.core.processor.LimitProcessor').path, family[0]).repo, 'spl-payments');
});

test('Velocity templates: the velocity: steps of a route, and their .vm files', () => {
  const { parseRoutes, templateRef, routeTemplates } = require('../public/shared/camel');
  const { templateFinder, templateName, filesInFolders } = require('../public/shared/location');
  const { mergeFiles } = require('../public/shared/family');
  const of = target => { const r = templateRef({ kind: 'to', target }); return r && (r.dynamic ? 'dynamic' : r.resource); };
  assert.deepStrictEqual([
    'velocity:templates/a.vm', 'velocity:templates/a.vm?encoding=UTF-8', 'velocity://templates/a.vm', 'velocity:/templates/a.vm', 'Velocity:classpath:/templates/a.vm', 'velocity:file:./templates/a.vm',
  ].map(of), Array(6).fill('templates/a.vm'));
  assert.deepStrictEqual(['velocity:t/${header.x ? 1 : 2}.vm', 'velocity:{{mail.template}}', 'velocity:bean:x', 'velocity:', 'direct:velocity', 'bean:x'].map(of), ['dynamic', 'dynamic', null, null, null, null]);
  assert.strictEqual(templateRef({ kind: 'log', target: 'velocity:a.vm' }), null);
  assert.deepStrictEqual(templateRef({ kind: 'to', target: 'freemarker:classpath:templates/a.ftl?contentCache=true' }), { scheme: 'freemarker', resource: 'templates/a.ftl', dynamic: false });
  const [route] = parseRoutes('<routes>\n<route id="r"><from uri="direct:a"/>\n<to url="velocity:templates/a.vm"/>\n<choice><when><simple>x</simple>\n<to uri="velocity:templates/b.vm"/><to uri="velocity:templates/a.vm"/></when></choice></route></routes>');
  assert.deepStrictEqual(routeTemplates(route).map(t => [t.resource, t.line]), [['templates/a.vm', 3], ['templates/b.vm', 5]]);

  const files = ['app/src/main/resources/templates/a.vm', 'lib/src/main/resources/templates/a.vm', 'lib/src/main/resources/templates/mail/b.vm', 'app/src/test/resources/templates/b.vm',
    'app/src/main/resources/x/c.vm', 'lib/src/main/resources/y/c.vm', 'app/src/main/webapp/template/d.vm', 'app/src/main/resources/templates/a.xml'];
  const find = templateFinder(files);
  const xml = 'app/src/main/resources/routes/r.xml';
  assert.deepStrictEqual(find(xml, 'templates/a.vm'), { path: files[0], how: 'module', others: [files[1]] });
  assert.strictEqual(find('lib/src/main/resources/r.xml', 'templates/a.vm').path, files[1]);
  assert.deepStrictEqual([find(xml, 'templates/mail/b.vm').how, find(xml, 'templates/b.vm').how, find(xml, 'template/d.vm').how], ['repo', 'name', 'module']);
  assert.deepStrictEqual(find(xml, 'templates/c.vm'), { several: [files[4], files[5]] });
  assert.strictEqual(find(xml, 'templates/none.vm'), null);
  assert.deepStrictEqual([files[2], files[6], 'a/b.vm'].map(templateName), ['templates/mail/b.vm', 'template/d.vm', 'b.vm']);
  assert.strictEqual(filesInFolders(files, ['template', 'templates'], '.vm').length, 5);
  assert.strictEqual(filesInFolders(files, ['*.vm'], '.vm').length, 7);
  const mixed = ['r/templates/a.vm', 'r/template/v1/b.FTL', 'r/templates/c.html', 'r/other/d.ftl'];
  assert.deepStrictEqual(filesInFolders(mixed, ['template', 'templates'], ['.vm', '.ftl']), ['r/template/v1/b.FTL', 'r/templates/a.vm']);
  assert.deepStrictEqual(filesInFolders(mixed, ['*.ftl'], ['.vm', '.ftl']), ['r/template/v1/b.FTL', 'r/other/d.ftl']);
  // Deep under the folder, the same file name in several versions: each route gets its own.
  const deep = ['v2', 'v3'].map(v => `src/main/resources/templates/mm/qq/${v}/doSubmitPayment.ftl`);
  assert.deepStrictEqual(filesInFolders(deep, ['template', 'templates'], ['.vm', '.ftl']), deep);
  assert.strictEqual(templateName(deep[1]), 'templates/mm/qq/v3/doSubmitPayment.ftl');
  assert.deepStrictEqual(templateFinder(deep)('src/main/resources/routes/r.xml', 'templates/mm/qq/v3/doSubmitPayment.ftl'), { path: deep[1], how: 'module', others: [] });
  const ftl = 'src/main/resources/templates/a.ftl';
  assert.deepStrictEqual(mergeFiles([{ project: 'P', repo: 'pay', files: [ftl] }, { project: 'P', repo: 'core', files: [ftl] }]), [ftl]);
  // A template in both repositories: the extending one's.
  const both = mergeFiles([{ project: 'P', repo: 'pay', files: [files[0]] }, { project: 'P', repo: 'core', files: ['src/main/resources/templates/a.vm', 'src/main/resources/templates/z.vm'] }]);
  assert.deepStrictEqual(both.map(p => p.split('/').pop()), ['a.vm', 'z.vm']);
});

test('serviceVersionNumber in .vm and .ftl templates', () => {
  const { fieldValues, serviceVersions } = require('../public/shared/template');
  const all = (src, file = 'a.vm') => serviceVersions(src, file).map(v => v.value + (v.from ? ` (${v.from})` : ''));
  const cases = [
    ['{"serviceRequestHeader":{ "serviceContext":{"serviceVersionNumber":"2.3"}}}', ['2.3']],
    ['{"serviceVersionNumber" : 2.3}', ['2.3']],
    ["{'serviceVersionNumber': '2.3', 'x': 1}", ['2.3']],
    ['{"serviceVersionNumber":\n   "2.3"}', ['2.3']],
    ['"{\\"serviceVersionNumber\\":\\"2.3\\",\\"a\\":\\"b\\"}"', ['2.3']],
    ['<h:serviceVersionNumber type="x"> 2.3 </h:serviceVersionNumber>', ['2.3']],
    ['<ctx serviceVersionNumber="2.3" a="b"/>', ['2.3']],
    ['$ctx.put("serviceVersionNumber", "2.3")', ['2.3']],
    ['{"serviceVersionNumber":""}', ['']],
    ['{"serviceVersionNumber":"$!{headers.version}"}', ['$!{headers.version} (run time)']],
    ['{"serviceVersionNumber":"$headers.version"}', ['$headers.version (run time)']],
    ['#set($v = "2.3")\n{"serviceVersionNumber":"$v"}', ['2.3 (variable)']],
    ["#set( $serviceVersionNumber = '2.3' )\n{\"version\":\"$serviceVersionNumber\"}", ['2.3 (variable)']],
    ['#if($a)"serviceVersionNumber":"2.3"#else"serviceVersionNumber":"2.4"#end "serviceVersionNumber":"2.3"', ['2.3', '2.4']],
    ['## "serviceVersionNumber":"1.0"\n#* "serviceVersionNumber":"1.1" *#\n"serviceVersionNumber":"2.3"', ['2.3']],
    ['{"myserviceVersionNumber":"1","serviceVersionNumberOld":"2","v":"${headers.serviceVersionNumber}"}', []],
    ['#if($serviceVersionNumber == "2.3") x #end', []],
    ['', []],
  ];
  for (const [src, want] of cases) assert.deepStrictEqual(all(src), want, src);
  const ftl = [
    ['<#assign ver="2.3">{"serviceVersionNumber":"${ver}"}', ['2.3 (variable)']],
    ['{"serviceVersionNumber":"${(headers.v)!"2.3"}","a":"b"}', ['2.3 (default)']],
    ["{\"serviceVersionNumber\":\"${v?default('2.3')}\"}", ['2.3 (default)']],
    ['{"serviceVersionNumber":"${headers.v}"}', ['${headers.v} (run time)']],
    ['<#assign h = {"serviceVersionNumber":"2.3"}>', ['2.3']],
    ['<#-- "serviceVersionNumber":"1.0" -->\n"color":"##fff", "serviceVersionNumber":"2.3"', ['2.3']],
  ];
  for (const [src, want] of ftl) assert.deepStrictEqual(all(src, 'a.ftl'), want, src);
  assert.deepStrictEqual(fieldValues('{\n\n"serviceVersionNumber":"2.3"}', 'serviceVersionNumber'), [{ value: '2.3', line: 3, from: '' }]);
});
