'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(require.resolve('../src/index.source.js'), 'utf8');
const uuid = '11111111-1111-4111-8111-111111111111';
function generator(env = {}) {
  const sandbox = { require, module: { exports: {} }, process: { env, platform: process.platform }, console, Buffer, URL, URLSearchParams, setInterval, clearInterval, setTimeout, clearTimeout, __dirname: path.resolve(__dirname, '..') };
  vm.runInNewContext(source + '\nmodule.exports.LinkGenerator = LinkGenerator;', sandbox);
  const { BK_CONFIG, LinkGenerator } = sandbox.module.exports;
  const config = structuredClone(BK_CONFIG);
  config.xhttpPort = 10001;
  config.ssWsPort = 10002;
  return new LinkGenerator(config, { uuid, shadowsocksPassword: 'example:password/+=' }, 'proxy.example.com');
}
function exported(gen, nodes) { return JSON.parse(gen.buildXrayClientJson(nodes)); }

test('Xray export includes all seven HTTPS transports as usable client outbounds', () => {
  const gen = generator({ PUBLIC_URL: 'https://app.go.altare.global', PORT: '32591' });
  const nodes = gen.getAllNodes({ compat: 'full', allowLocalHostLinks: true });
  assert.equal(nodes.length, 7);
  const client = exported(gen, nodes);
  assert.deepEqual(client.inbounds, [{ tag: 'socks-in', listen: '127.0.0.1', port: 10808, protocol: 'socks', settings: { udp: true } }]);
  const proxies = client.outbounds.filter(outbound => outbound.protocol !== 'freedom');
  assert.equal(proxies.length, 7);
  assert.deepEqual(proxies.map(outbound => outbound.tag), Array.from(nodes, node => node.name));
  assert.equal(proxies.filter(outbound => outbound.streamSettings.network === 'ws').length, 3);
  assert.equal(proxies.filter(outbound => outbound.streamSettings.network === 'httpupgrade').length, 3);
  assert.equal(proxies.filter(outbound => outbound.streamSettings.network === 'xhttp').length, 1);
  for (const outbound of proxies) {
    const server = outbound.settings;
    assert.ok(!('vnext' in server) && !('servers' in server));
    assert.equal(server.address, 'app.go.altare.global');
    assert.equal(server.port, 443);
    assert.equal(outbound.streamSettings.security, 'tls');
    assert.equal(outbound.streamSettings.tlsSettings.serverName, 'app.go.altare.global');
    assert.equal('allowInsecure' in outbound.streamSettings.tlsSettings, false);
  }
  const xhttp = proxies.find(outbound => outbound.streamSettings.network === 'xhttp');
  assert.equal(xhttp.streamSettings.xhttpSettings.mode, 'packet-up');
  assert.deepEqual(xhttp.streamSettings.tlsSettings.alpn, ['h2']);
  assert.deepEqual(client.outbounds.at(-1), { tag: 'direct', protocol: 'freedom', settings: {} });
});

test('Xray direct export omits plaintext VLESS and Trojan and keeps Shadowsocks over WebSocket', () => {
  const gen = generator({ PUBLIC_URL: 'http://proxy.example.com:32591' });
  const nodes = gen.getAllNodes({ compat: 'full', allowLocalHostLinks: true });
  assert.equal(nodes.length, 13);
  const proxies = exported(gen, nodes).outbounds.filter(outbound => outbound.protocol !== 'freedom');
  assert.equal(proxies.length, 7);
  assert.ok(proxies.every(outbound => !['vless', 'trojan'].includes(outbound.protocol) || outbound.streamSettings.security === 'tls'));
  const ss = proxies.find(outbound => outbound.protocol === 'shadowsocks');
  assert.equal(ss.settings.method, 'aes-256-gcm');
  assert.equal(ss.settings.password, 'example:password/+=');
  assert.equal(ss.streamSettings.network, 'ws');
  assert.equal(ss.streamSettings.wsSettings.path, gen.ssWsPath);
  const grpc = proxies.filter(outbound => outbound.streamSettings.network === 'grpc');
  assert.equal(grpc.length, 1);
  assert.ok(grpc[0].streamSettings.grpcSettings.serviceName);
  assert.equal(grpc[0].streamSettings.grpcSettings.multiMode, false);
});

test('Xray TLS export uses certificate pins without deprecated allowInsecure', () => {
  const gen = generator();
  const pin = 'ab'.repeat(32);
  const nodes = [
    { name: 'vless', uri: `vless://${uuid}@proxy.example.com:32591?type=ws&security=tls&sni=proxy.example.com&pcs=${pin}&allowInsecure=1` },
    { name: 'vmess', uri: 'vmess://' + Buffer.from(JSON.stringify({ add: 'proxy.example.com', port: '32591', id: uuid, net: 'ws', tls: 'tls', pcs: pin, allowInsecure: true })).toString('base64') }
  ];
  for (const outbound of exported(gen, nodes).outbounds.filter(outbound => outbound.protocol !== 'freedom')) {
    assert.deepEqual(outbound.streamSettings.tlsSettings.pinnedPeerCertSha256, [pin]);
    assert.equal('allowInsecure' in outbound.streamSettings.tlsSettings, false);
  }
});

test('Xray export skips unsupported formats and gives duplicate node names distinct tags', () => {
  const gen = generator();
  const uri = `vless://${uuid}@proxy.example.com:443?type=ws&security=tls`;
  const nodes = [
    { name: 'direct', uri }, { name: 'direct', uri },
    { name: 'WireGuard', uri: 'wireguard://example@proxy.example.com:51820' },
    { name: 'TUIC', uri: `tuic://${uuid}:password@proxy.example.com:8443` },
    { name: 'bad', uri: 'not a URI' }
  ];
  const client = exported(gen, nodes);
  assert.equal(client.outbounds.length, 3);
  assert.deepEqual(client.outbounds.map(outbound => outbound.tag), ['direct-2', 'direct-3', 'direct']);
  assert.deepEqual(exported(gen, []).outbounds, [{ tag: 'direct', protocol: 'freedom', settings: {} }]);
});
