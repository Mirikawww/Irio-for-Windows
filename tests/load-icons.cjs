const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

function load(name, imports = {}) {
  const source = fs.readFileSync(path.join(__dirname, '../src/icons', name), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
  }});
  const out = {};
  new Function('exports', 'require', outputText)(out, id => imports[id] ?? require(id));
  return out;
}

module.exports = { load, icons: load('index.tsx', { './settingsPaths': load('settingsPaths.ts') }) };
