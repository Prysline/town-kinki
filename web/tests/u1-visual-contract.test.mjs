import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = name => readFileSync(new URL("../public/" + name, import.meta.url), "utf8");
test("U1a 視覺試點：保留既有 CSS 入口、時間主題、登入原生表單及限定樣式", () => {
  const legacy = read("style.css");
  const shell = read("ui-shell.css");
  const html = read("index.html");
  assert.match(legacy, /^@import url\("\.\/ui-shell\.css"\);/);
  assert.match(html, /<link rel="stylesheet" href="\/static\/style\.css">/);
  for (const phase of ["morning", "sunset", "evening", "night"]) {
    assert.ok(legacy.includes(':root[data-town-time="' + phase + '"]'));
  }
  assert.match(legacy, /\[hidden\]\{display:none!important\}/);
  for (const [id, autocomplete] of [["login-form", "current-password"], ["register-form", "new-password"]]) {
    const form = html.match(new RegExp('<form id="' + id + '"[^>]*>([\\s\\S]*?)<\\/form>'))?.[1];
    assert.ok(form, id);
    assert.ok(form.includes('autocomplete="' + autocomplete + '"'));
    assert.match(form, /type="submit"/);
  }
  assert.match(shell, /min-height: 44px/);
  assert.match(shell, /:focus-visible/);
  assert.doesNotMatch(shell, /--town-|!important|display\s*:|position\s*:|z-index\s*:/);
  assert.doesNotMatch(shell, /#(?:compact-status|map-editor|body-energy|brain-energy|solo-delete-submit)\b/);
});
