const test = require('node:test');
const assert = require('node:assert/strict');
const { createWindowLayout, selectWindow, localOrigin } = require('../tools/window-layout');
const fs = require('node:fs');
const vm = require('node:vm');
const bounds = { left: -1800, top: 40, width: 900, height: 700 };
const candidate = (handle, extra = {}) => ({ handle, title: '文小舟', process: 'wps', bounds, work: { left: -1920, top: 0, width: 1920, height: 1040 }, ...extra });
const request = { action: 'expand', owner: 'page-1', width: 1180, height: 800, screenX: -1800, screenY: 40, viewportWidth: 600, viewportHeight: 460, devicePixelRatio: 1.5 };
test('selection excludes document titles and non-WPS processes, rejects tied candidates', () => {
  assert.throws(() => selectWindow([candidate('1', { title: '文小舟 - doc' }), candidate('2', { process: 'evil' })], request), /not_found/);
  assert.throws(() => selectWindow([candidate('1'), candidate('2')], request), /ambiguous/);
  assert.equal(selectWindow([candidate('1'), candidate('2', { foreground: true })], request).handle, '2');
  assert.equal(selectWindow([candidate('1'), candidate('2', { bounds: { ...bounds, left: 100 } })], request).handle, '1');
});
test('expand scales CSS size and clamps on negative-coordinate monitor; restore is exact', async () => {
  const calls = [];
  const layout = createWindowLayout({ platform: 'win32', runner: async data => { calls.push(data); return data.action === 'enumerate' ? [candidate('123')] : { ok: true, bounds: data.bounds }; } });
  const result = await layout(request);
  assert.equal(result.ok, true);
  assert.deepEqual(result.previous, bounds);
  assert.equal(result.handle, '123');
  assert.deepEqual(result.bounds, { left: -1800, top: 0, width: 1770, height: 1040 });
  const restored = await layout({ action: 'restore', owner: 'page-1', handle: result.handle, bounds: result.previous });
  assert.deepEqual(restored.bounds, bounds);
  assert.equal(calls.at(-1).action, 'restore');
});
test('invalid requests never run native code; unsupported platforms and runner errors are structured', async () => {
  let runs = 0;
  const layout = createWindowLayout({ platform: 'win32', runner: async () => { runs++; throw Error('timeout'); } });
  for (const invalid of [{ ...request, width: NaN }, { ...request, owner: '' }, { action: 'restore', owner: 'x', handle: '1;evil', bounds }]) assert.equal((await layout(invalid)).ok, false);
  assert.equal(runs, 0);
  assert.match((await layout(request)).error, /timeout/);
  assert.equal((await createWindowLayout({ platform: 'linux' })(request)).unsupported, true);
});
test('DPI fallback, explicit native position, and native failure preserve restoration metadata', async () => {
  let applied;
  const layout = createWindowLayout({ platform: 'win32', runner: async data => {
    if (data.action === 'enumerate') return [candidate('9', { bounds: { ...bounds, width: 100 }, work: { left: -4000, top: -2000, width: 8000, height: 4000 } })];
    applied = data;
    return { ok: false, error: 'SetWindowPos_failed' };
  } });
  const result = await layout({ ...request, left: -1000, top: -500 });
  assert.equal(result.ok, false);
  assert.equal(result.error, 'SetWindowPos_failed');
  assert.deepEqual(applied.bounds, { left: -1000, top: -500, width: 1770, height: 1200 });
  assert.equal(result.previous.width, 100);
  assert.equal(result.handle, '9');
});
test('local origin only permits HTTP loopback and absent origin', () => {
  for (const value of [undefined, 'http://localhost:3889', 'http://127.0.0.1:3889', 'http://[::1]:3889']) assert.equal(localOrigin(value), true);
  for (const value of ['null', 'https://evil.test', 'http://localhost.evil.test', 'file://x']) assert.equal(localOrigin(value), false);
});
test('native enumerate-only smoke check compiles PInvoke without changing windows', { skip: process.platform !== 'win32' }, async () => {
  const result = await require('../tools/window-layout').runNative({ action: 'enumerate' });
  assert.ok(Array.isArray(result), JSON.stringify(result));
  for (const w of result) {
    assert.equal(w.title, '文小舟');
    assert.match(w.process, /^(wps|et|wpp|wpspdf)$/i);
  }
});
test('route rejects external origins before token establishment and requires Bearer gate', async () => {
  const source = fs.readFileSync(require.resolve('../tools/proxy-server.js'), 'utf8');
  const block = source.slice(source.indexOf('  // Native dialog layout'), source.indexOf('  // CORS 预检请求直接响应'));
  let gated = 0;
  let nativeCalls = 0;
  async function route(origin, authorization, method = 'POST', body = request) {
    let response;
    await vm.runInNewContext('(async () => {' + block + '})()', {
      pathname: '/window/layout', method,
      req: { headers: { origin, authorization } }, res: { writeHead() {}, end() {} },
      require: () => ({ localOrigin, createWindowLayout: () => async () => { nativeCalls++; return { ok: true }; } }),
      mcpcTokenGate: { check: token => { gated++; return { ok: token === 'Bearer secret', reason: 'missing' }; } },
      setCorsHeaders() {}, sendJson: (_res, status, value) => { response = { status, value }; },
      readBody: async () => Buffer.from(JSON.stringify(body))
    });
    return response;
  }
  assert.equal((await route('http://evil.test', 'Bearer secret')).status, 403);
  assert.equal(gated, 0);
  assert.equal((await route('http://localhost:3889', undefined)).status, 401);
  assert.equal(nativeCalls, 0);
  assert.equal((await route('http://localhost:3889', 'Bearer secret', 'GET')).status, 405);
  assert.equal((await route('http://localhost:3889', 'Bearer secret')).value.ok, true);
  assert.equal(nativeCalls, 1);
});
