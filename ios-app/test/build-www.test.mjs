/* アプリ用の画面の書き出し（ios-app/build-www.mjs）のテスト。実行：node --test ios-app/test/build-www.test.mjs */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { preprocess, stripCss, build, FORBIDDEN, EXCLUDE_FILES, stripComments, APP_PAGES, appPage } from "../build-www.mjs";

test("preprocess：WEB 側を取り除き、#else 側を残す（JS・HTML・入れ子）", () => {
  const js = ["a", "//#if WEB", "web", "//#else", "app", "//#endif", "b"].join("\n");
  assert.equal(preprocess(js), "a\napp\nb");
  const html = ["<!--#if WEB-->", "<p>w</p>", "<!--#endif-->", "<i>x</i>"].join("\n");
  assert.equal(preprocess(html), "<i>x</i>");
  const nested = ["//#if WEB", "//#if WEB", "x", "//#else", "y", "//#endif", "//#else", "z", "//#endif"].join("\n");
  assert.equal(preprocess(nested), "z");
  assert.equal(preprocess(js, "t", true).split("\n").length, 7, "keepLines：行数が元と同じ");
  assert.throws(() => preprocess("//#if WEB\nx"), /閉じていません/);
  assert.throws(() => preprocess("//#endif"), /#if/);
});

test("stripCss：賭けの言葉を含むルール・セレクタだけ取り、ほかは残す", () => {
  const out = stripCss(".a{color:red}.derby-x{color:blue}.b,.kaku-y{margin:0}@media (max-width:1px){.lottery-z{top:0}.c{top:1px}}");
  assert.ok(out.includes(".a{color:red}") && out.includes(".b{margin:0}") && out.includes(".c{top:1px}"));
  assert.ok(!FORBIDDEN.test(out));
});

test("build：賭けの言葉がどのファイルにも残らず、賭け系のファイルは入らず、JS の文法が正しい", async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "www-"));
  const { files, problems } = await build(out);
  assert.deepEqual(problems, []);
  for (const f of EXCLUDE_FILES) assert.equal(fs.existsSync(path.join(out, f)), false, f);
  assert.ok(files.includes("index.html") && files.includes("script.js"));
  for (const f of files.filter((x) => x.endsWith(".js") && !x.startsWith("vendor"))) {
    const r = spawnSync(process.execPath, ["--check", "--input-type=module"], { input: fs.readFileSync(path.join(out, f), "utf8") });
    assert.equal(r.status, 0, `${f}: ${r.stderr}`);
  }
  fs.rmSync(out, { recursive: true, force: true });
});

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

test("サイト（元のファイルのまま配る）：JS が文法エラーにならない（#else 側のコードが二重に読み込まれない）", () => {
  const jsFiles = fs.readdirSync(ROOT).filter((f) => f.endsWith(".js") && f !== "firebase-messaging-sw.js");
  assert.ok(jsFiles.length > 20);
  for (const f of jsFiles) {
    const r = spawnSync(process.execPath, ["--check", "--input-type=module"], { input: fs.readFileSync(path.join(ROOT, f), "utf8") });
    assert.equal(r.status, 0, `${f}: ${r.stderr}`);
  }
});

test("#else 側の行は、元のファイルではコメントになっていて、アプリ用に書き出すとコメントが外れる", async () => {
  assert.equal(preprocess(["//#if WEB", "a", "//#else", "//@   b();", "//#endif"].join("\n")), "  b();");
  assert.equal(preprocess(["<!--#if WEB-->", "<p>w</p>", "<!--#else-->", "<!--@ <p>a</p> @-->", "<!--#endif-->"].join("\n")), "<p>a</p>");
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "www-"));
  const { files } = await build(out);
  for (const f of files.filter((x) => /\.(js|html)$/.test(x) && !x.startsWith("vendor"))) {
    const t = fs.readFileSync(path.join(out, f), "utf8");
    assert.ok(!/^\s*\/\/@ /m.test(t) && !/<!--@ /.test(t), `${f}: コメントが残っている`);
  }
  fs.rmSync(out, { recursive: true, force: true });
});

test("アプリ用の書き出し：コメントが残らない。サポーター・管理者の画面・アプリかどうかの見分けが入っていない", async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "www-"));
  const { files } = await build(out);
  const html = fs.readFileSync(path.join(out, "index.html"), "utf8");
  assert.ok(!html.includes("<!--"), "HTML のコメントが残っていない");
  for (const id of ["userManageView", "userManageTabButton", "announcementAdminPanel", "supporterCard", "googleLoginButton"]) assert.ok(!html.includes(`id="${id}"`), id);
  assert.ok(!files.includes("yusupporter.js"));
  assert.ok(!files.includes("invite.html"));
  for (const f of files.filter((x) => /\.(js|html)$/.test(x) && !x.startsWith("vendor"))) assert.ok(!/href="\.\/[^"]*"\s+target="_blank"/.test(fs.readFileSync(path.join(out, f), "utf8")), `${f}: アプリの中のページを、別の窓で開こうとしている`);
  for (const f of files.filter((x) => x.endsWith(".js") && !x.startsWith("vendor"))) {
    const t = fs.readFileSync(path.join(out, f), "utf8");
    assert.ok(!/^\s*\/\//m.test(t) && !/\/\*\s/.test(t), `${f}: コメントが残っている`);
  }
  fs.rmSync(out, { recursive: true, force: true });
});

test("サイト（元のファイル）：#if WEB などの印が、文字列やテンプレートの中に入っていない（画面に印の文字が出ない）", async () => {
  for (const f of fs.readdirSync(ROOT).filter((x) => x.endsWith(".js"))) {
    const code = await stripComments(fs.readFileSync(path.join(ROOT, f), "utf8"), ".js");   // コメントを消したあとに残っていたら、文字列の中にある
    assert.ok(!/#if WEB|\/\/#else|\/\/#endif|\/\/@ /.test(code), `${f}: 印が文字列の中にある`);
  }
  for (const f of fs.readdirSync(ROOT).filter((x) => x.endsWith(".html"))) {
    const html = fs.readFileSync(path.join(ROOT, f), "utf8");
    for (const m of html.matchAll(/<(script|style)\b[^>]*>([\s\S]*?)<\/\1>/g)) assert.ok(!/<!--[#@]/.test(m[2]), `${f}: <${m[1]}> の中に印がある`);
  }
});

test("ゆうマートの画像：MART_IMAGES に書いた画像は、mart-img/ に本当にある（無い画像を読みに行かない）", () => {
  const src = fs.readFileSync(path.join(ROOT, "yumart.js"), "utf8");
  const m = /const MART_IMAGES = new Set\(\[([^\]]*)\]\)/.exec(src);
  assert.ok(m, "MART_IMAGES が見つからない");
  for (const name of [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1])) assert.ok(fs.existsSync(path.join(ROOT, "mart-img", `${name}.png`)), name);
});

test("App Store に登録するページ（app/）：アプリ版の内容と同じで、アプリに無い機能の説明が無い", () => {
  for (const n of APP_PAGES) {
    const committed = fs.readFileSync(path.join(ROOT, "app", n), "utf8");
    assert.equal(committed, appPage(n), `app/${n} が古い（node ios-app/build-www.mjs --pages で作り直す）`);
  }
  for (const n of [...APP_PAGES, "index.html"]) {
    const t = fs.readFileSync(path.join(ROOT, "app", n), "utf8").replace(/<!--[\s\S]*?-->/g, "");
    t.split("\n").forEach((line, i) => assert.ok(!FORBIDDEN.test(line), `app/${n}:${i + 1} ${line.slice(0, 80)}`));
  }
});

test("アプリ：Firebase をネットから読み込まない（vendor/firebase.js を中に入れる）", async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "www-"));
  const { files } = await build(out);
  assert.ok(files.includes("vendor/firebase.js") && fs.statSync(path.join(out, "vendor/firebase.js")).size > 100000);
  for (const f of files.filter((x) => /\.(js|html)$/.test(x) && !x.startsWith("vendor"))) {
    const t = fs.readFileSync(path.join(out, f), "utf8");
    assert.ok(!/https:\/\/[^"'`]*\.js["'`]/.test(t.replace(/https:\/\/[^"'`]*workers\.dev[^"'`]*/g, "")), `${f}: ネットの JS を読み込んでいる`);
  }
  fs.rmSync(out, { recursive: true, force: true });
});
