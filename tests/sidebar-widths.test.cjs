const assert = require('node:assert/strict');
const test = require('node:test');
const ts = require('typescript');
const source = require('node:fs').readFileSync('src/sidebarWidths.ts','utf8');
const api = {};
new Function('exports', ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(api);

test('starts at the default and learns a cluster without snapping to one stray drag', () => {
  assert.equal(api.frequentWidth([], 144, 480), 260);
  assert.equal(api.frequentWidth([390], 144, 480), 260);
  const peak = api.frequentWidth([301, 400, 299, 300], 144, 480);
  assert.ok(Math.abs(peak - 300) <= 1);
  assert.equal(api.frequentWidth([290, 290, 350, 350], 144, 480), 350);
  assert.equal(api.frequentWidth([290, 290, 290, 350, 350], 144, 480), 290);
});
test('snap has a release threshold, Alt bypasses it, and bounds stay valid', () => {
  assert.equal(api.snapWidth(266,260,false,false),260);
  assert.equal(api.snapWidth(269,260,true,false),260);
  assert.equal(api.snapWidth(269,260,false,false),269);
  assert.equal(api.snapWidth(274,260,true,false),274);
  assert.equal(api.snapWidth(262,260,true,true),262);
  assert.equal(api.frequentWidth([470,472,473],144,400),260);
  assert.equal(api.frequentWidth([],90,90),90);
});
test('invalid stored values are ignored and the history is bounded', () => {
  assert.deepEqual(api.parseWidths('oops'), []);
  assert.deepEqual(api.parseWidths('[null,"220",-1,220,999]'), [220]);
  assert.equal(api.parseWidths(JSON.stringify(Array(80).fill(260))).length,24);
});
