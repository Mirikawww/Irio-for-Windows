const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const css = fs.readFileSync(path.join(__dirname, "../src/ProviderSettings.css"), "utf8");
function declarations(selector) {
  const start = css.indexOf(selector + " {");
  assert.ok(start >= 0, `Missing selector ${selector}`);
  return css.slice(start, css.indexOf("}", start));
}
function themeColors(rule, property) {
  const value = rule.match(new RegExp(property + ": light-dark\\((#[0-9a-f]{6}), (#[0-9a-f]{6})\\)"));
  assert.ok(value, `Missing explicit theme pair for ${property}`);
  return value.slice(1);
}
function luminance(hex) {
  const rgb = hex.slice(1).match(/../g).map((part) => parseInt(part, 16) / 255)
    .map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return rgb.reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
}
function contrast(first, second) {
  const a = luminance(first);
  const b = luminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
const selector = ".provider-delete-dialog .provider-confirm-delete.personal-button";
const normal = declarations(selector);
const foregrounds = themeColors(normal, "color");
const controls = fs.readFileSync(path.join(__dirname, "../src/components/Controls.css"), "utf8");
assert.doesNotMatch(normal, /background|border-color/, "Inherit the neutral button surface and border");
assert.ok(!css.includes(selector + ":enabled:hover {") && !css.includes(selector + ":enabled:active {"));
assert.match(controls, /\.personal-button,\s*\.personal-text-actions \{[^}]*background: transparent;/);
assert.match(controls, /\.personal-button:not\(:disabled\):hover \{\s*background: color-mix\(in srgb, CanvasText 9%, Canvas\);/);
for (const [state, backgrounds] of [
  ["normal", ["#ffffff", "#121212"]],
  ["hover", ["#e8e8e8", "#272727"]],
]) {
  for (const [index, background] of backgrounds.entries()) {
    const theme = index === 0 ? "light" : "dark";
    const [red, green, blue] = foregrounds[index].slice(1).match(/../g).map(part => parseInt(part, 16));
    assert.ok(red > green && red > blue, "Delete label must be red");
    const ratio = contrast(foregrounds[index], background);
    assert.ok(ratio >= 4.5, theme + " " + state + " text contrast " + ratio);
    console.log("PASS", theme, state, "delete text contrast", ratio.toFixed(2));
  }
}
const buttons = declarations(".provider-delete-dialog .personal-button");
assert.ok(buttons.includes("align-items: center;") && buttons.includes("justify-content: center;"));
assert.ok(buttons.includes("min-block-size: 34px;"));
assert.ok(buttons.includes("padding: 5px 8px;"));
assert.ok(!buttons.includes("min-inline-size:"));
assert.ok(declarations(".provider-delete-dialog p").includes("margin: 0;"));
assert.ok(declarations(".provider-delete-dialog .provider-form-actions").includes("margin-block-start: 8px;"));
assert.ok(css.includes("@media (forced-colors: active)"));
console.log("PASS confirmation dialog button alignment, spacing and forced-colors rules");
