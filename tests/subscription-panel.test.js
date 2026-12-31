'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'src/index.source.js'), 'utf8');
const webHost = 'blue-knight-gate-meow.go.altare.global';
const directHost = 'us-dal03.altare.global';
const token = 'test-subscription-token';

function load(env = {}) {
  const sandbox = {
    require: name => name === 'axios' ? { get: async () => ({ data: {} }) } : require(name),
    module: { exports: {} },
    process: { env, platform: process.platform, cwd: () => root, uptime: () => 1 },
    console, Buffer, URL, URLSearchParams, setInterval, clearInterval, setTimeout, clearTimeout, __dirname: root
  };
  vm.runInNewContext(source + '\nmodule.exports.testing = { createHttpPanel, AssetManager };', sandbox);
  return sandbox.module.exports;
}

async function panel(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-subscription-test-'));
  const app = load({ PORT: '32591', PANEL_PASSWORD: 'test-panel-password', SUB_TOKEN: token });
  const config = structuredClone(app.BK_CONFIG);
  config.paths = { dataDir };
  const manager = {
    paths: config.paths,
    state: { uuid: '11111111-1111-4111-8111-111111111111', publicHost: directHost },
    save() {}
  };
  const { server } = app.testing.createHttpPanel(config, manager, () => ({ singbox: true, xray: true }));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    assert.equal(path.dirname(dataDir), path.resolve(os.tmpdir()));
    assert.ok(path.basename(dataDir).startsWith('bk-subscription-test-'));
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  const request = (route, host = webHost) => new Promise((resolve, reject) => {
    const req = http.get({ hostname: '127.0.0.1', port: server.address().port, path: route, headers: { Host: host, Connection: 'close' } }, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
  });
  return { request, app, manager };
}

function uriEndpoint(link) {
  if (link.startsWith('vmess://')) {
    const node = JSON.parse(Buffer.from(link.slice(8), 'base64').toString());
    return { host: node.add, port: Number(node.port), tls: node.tls };
  }
  const node = new URL(link);
  return { host: node.hostname, port: Number(node.port), tls: node.searchParams.get('security') };
}

test('panel and subscription agree on HTTPS endpoint after a previous raw allocation visit', async t => {
  const { request } = await panel(t);
  const response = await request('/health?token=' + token);
  assert.equal(response.status, 200);
  const health = JSON.parse(response.body);
  assert.equal(health.host, webHost);
  assert.equal(health.publicPort, 443);
  assert.equal(health.publicBaseUrl, 'https://' + webHost);
  assert.equal(health.forceHttps, true);
  assert.equal(health.nodes.length, 7);
  for (const route of ['/knight/base64', '/knight/sub', '/sub', '/base64']) {
    const subscription = await request(route + '?token=' + token);
    assert.equal(subscription.status, 200);
    const links = Buffer.from(subscription.body, 'base64').toString().split('\n');
    assert.equal(links.length, 7);
    for (const link of links) assert.deepEqual(uriEndpoint(link), { host: webHost, port: 443, tls: 'tls' });
  }
  const unauthorized = await request('/knight/base64');
  assert.equal(unauthorized.status, 401);
});

test('direct visits keep the allocation port and exports follow the current request', async t => {
  const { request } = await panel(t);
  const direct = JSON.parse((await request('/health?token=' + token, directHost + ':32591')).body);
  assert.equal(direct.publicPort, 32591);
  assert.equal(direct.publicBaseUrl, 'http://' + directHost + ':32591');
  assert.ok(direct.nodes.some(node => node.type === 'VLESS-WS'));
  const singbox = JSON.parse((await request('/knight/sb/raw?token=' + token)).body);
  const proxies = singbox.outbounds.filter(outbound => outbound.server);
  assert.equal(proxies.length, 6);
  for (const outbound of proxies) {
    assert.equal(outbound.server, webHost);
    assert.equal(outbound.server_port, 443);
    assert.equal(outbound.tls.insecure, false);
  }
  const xray = JSON.parse((await request('/knight/xray/raw?token=' + token)).body);
  assert.equal(xray.outbounds.filter(outbound => outbound.protocol !== 'freedom').length, 7);
  assert.ok(xray.outbounds.some(outbound => outbound.streamSettings && outbound.streamSettings.network === 'xhttp'));
  const encoded = await request('/knight/xray/base64?token=' + token);
  assert.deepEqual(JSON.parse(Buffer.from(encoded.body, 'base64').toString()), xray);
  const clash = await request('/knight/clash?token=' + token);
  assert.equal(clash.status, 200);
  assert.equal((clash.body.match(/    port: 443/g) || []).length, 6);
  assert.ok(!clash.body.includes('32591'));
  assert.match(clash.body, /^  - "MATCH,🛡️ Blue Knight Net"$/m);
});

test('disabled WireGuard does not manufacture a downloadable profile', async t => {
  const { request } = await panel(t);
  const response = await request('/knight/wg.conf?token=' + token);
  assert.equal(response.status, 404);
  assert.ok(!response.body.includes('PrivateKey'));
});

test('panel copy and download controls use the canonical subscription URL and keep authentication', () => {
  const app = load();
  const script = app.testing.AssetManager.getAppJs();
  const start = script.indexOf('    const configuredBase =');
  const end = script.indexOf('    // Render node list', start);
  assert.ok(start > 0 && end > start);
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, { value: '', style: {}, classList: { toggle() {} }, removeAttribute(name) { delete this[name]; } });
    return elements.get(id);
  };
  const data = { publicBaseUrl: 'https://' + webHost, subToken: 'a+b/c?d', nodes: [] };
  const context = {
    data, URL, encodeURIComponent, pathPrefix: 'knight', showToast() {},
    window: { location: { protocol: 'https:', hostname: webHost, port: '', origin: 'https://' + webHost } },
    document: { getElementById: element, querySelector: () => element('protocolSelector') }
  };
  vm.runInNewContext(script.slice(start, end), context);
  const sub = new URL(element('urlSubCompat').value);
  assert.equal(sub.origin, 'https://' + webHost);
  assert.equal(sub.pathname, '/knight/base64');
  assert.equal(sub.searchParams.get('token'), data.subToken);
  assert.equal(element('protocolSelector').style.display, 'none');
  assert.equal(element('subRowWg').style.display, 'none');
  assert.equal(element('urlWgConf').value, '');
  data.nodes = [{ wgConf: '[Interface]' }];
  elements.clear();
  vm.runInNewContext(script.slice(start, end), { ...context });
  assert.equal(element('subRowWg').style.display, '');
  const download = new URL(element('btnDownloadWg').href);
  assert.equal(download.searchParams.get('token'), data.subToken);
});
