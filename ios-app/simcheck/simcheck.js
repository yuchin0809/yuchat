/* iPhone シミュレーターでの動作確認（ビルドのときだけ入れる。App Store に送るアプリには入らない）。
   起動 → ログイン画面 → ゲストで始める → 規約に同意 → 各タブ・ゆうワールドのお店を開く → アカウント削除 → ログイン画面、まで自動で動かす。
   途中で止まる・エラーが出たら「SIMCHECK RESULT NG」を出す（ワークフローが失敗し、App Store には送らない） */
(() => {
  // 結果は console と、Mac 側の受け口（127.0.0.1:8899。ワークフローが立てる）の両方に出す
  const log = (...a) => {
    const line = `SIMCHECK ${a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ")}`;
    console.log(line);
    try { fetch("http://127.0.0.1:8899/", { method: "POST", mode: "no-cors", body: line }).catch(() => {}); } catch (_) { /* 送れなくても続ける */ }
  };
  // 5秒ごとに、いまどの画面か（止まったときに、どこで止まったか分かるように）
  setInterval(() => {
    const shown = ["authLoadingScreen", "loginScreen", "nameScreen", "app"].filter((id) => { const e = document.getElementById(id); return e && !e.classList.contains("hidden"); });
    log("state", shown.join(","), (document.getElementById("authLoadingText") || {}).textContent?.trim().slice(0, 60) || "", document.body.dataset.view || "");
  }, 5000);
  const errors = [];
  addEventListener("error", (e) => errors.push(`error: ${e.message || (e.target && (e.target.src || e.target.href)) || e.type} ${e.filename || ""}:${e.lineno || ""}`), true);
  addEventListener("unhandledrejection", (e) => errors.push(`rejection: ${(e.reason && (e.reason.stack || e.reason.message)) || e.reason}`.slice(0, 400)));
  const origError = console.error;
  console.error = (...a) => { errors.push(`console.error: ${a.map((x) => (x && x.stack) || String(x)).join(" ")}`.slice(0, 400)); origError.apply(console, a); };
  const NAME = `simtest${Math.floor(Math.random() * 90000 + 10000)}`;
  window.confirm = () => true;
  window.alert = (m) => log("alert:", String(m).slice(0, 160));
  window.prompt = () => NAME;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const el = (id) => document.getElementById(id);
  const vis = (id) => { const e = el(id); return Boolean(e && !e.classList.contains("hidden") && e.getClientRects().length); };
  async function wait(fn, ms, label) {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) { try { if (fn()) return; } catch (_) { /* まだ */ } await sleep(300); }
    throw new Error(`止まった：${label}（${ms / 1000}秒）`);
  }
  // ストア用の画面：ワークフローが「SHOT 名前」を見て撮る。そのあいだ待つ
  // 撮る前に、人と同じように案内（パスワードの設定など）を「あとで」で閉じる。撮り終わるまで（Mac 側の受け口が「撮った」と返すまで）待つ
  function closeDialogs() { el("setPasswordSkipButton")?.click(); }
  async function shot(name) {
    closeDialogs(); await sleep(2500); closeDialogs(); await sleep(500);
    log("SHOT", name);
    for (let i = 0; i < 60; i++) {
      await sleep(500);
      try { const r = await fetch(`http://127.0.0.1:8899/ack/${name}`); if (r.ok) return; } catch (_) { /* まだ */ }
    }
    log("shot timeout", name);
  }
  // 審査で「未完成」に見える表示が出ていないか
  function checkNotPreparing(where) {
    const text = document.body.innerText || "";
    if (/準備中|ベータ|β/.test(text)) errors.push(`未完成に見える表示（${where}）：${(text.match(/.{0,20}(準備中|ベータ|β).{0,20}/) || [""])[0]}`);
  }
  function overlay(text, ok) {
    const d = document.createElement("div");
    d.style.cssText = `position:fixed;left:8px;right:8px;bottom:8px;z-index:2147483647;padding:10px;border-radius:10px;font:12px/1.4 -apple-system,sans-serif;white-space:pre-wrap;color:#fff;background:${ok ? "#0a7d32" : "#b00020"}`;
    d.textContent = text;
    document.body.appendChild(d);
  }
  async function run() {
    log("start", location.href);
    await wait(() => vis("loginScreen") || vis("app"), 40000, "「読み込み中」から進まない（ログインの初期化）");
    log("step: ログイン画面");
    el("guestLoginButton").click();
    await wait(() => vis("nameScreen"), 20000, "名前の画面が出ない");
    const input = el("nameInput");
    input.value = NAME;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    el("startChatButton").click();
    await wait(() => vis("app"), 40000, "ゲストで始められない（アプリの画面が出ない）");
    log("step: アプリの画面", NAME);
    // 規約の同意の画面（少しあとに出る）。人と同じように「同意して使う」を押す
    try { await wait(() => el("termsYes"), 15000, "規約の画面"); el("termsYes").click(); await wait(() => !el("termsOverlay"), 20000, "規約の同意が保存できない"); log("step: 規約に同意"); }
    catch (e) { if (el("termsOverlay")) throw e; log("規約の画面は出なかった"); }
    await sleep(2000);
    for (const v of ["chat", "play", "yuworld", "mart", "economy", "announcements", "yureal", "mypage"]) {
      const b = document.querySelector(`button[data-view="${v}"]`);
      if (!b || !b.getClientRects().length) { log("tab skip", v); continue; }
      b.click();
      await sleep(3000);
      log("tab", v, "→", document.body.dataset.view);
      checkNotPreparing(`タブ ${v}`);
      if (v === "chat") await shot("chat");
      if (v === "mart") await shot("mart");
      if (v === "yureal") await shot("yusnap");
      if (v === "yuworld") {
        const games = [...document.querySelectorAll("[data-game]")].map((x) => x.dataset.game);
        for (const g of [...new Set(games)]) {
          const card = document.querySelector(`[data-game="${g}"]`);
          if (!card) continue;
          card.click();
          await sleep(3000);
          log("yuworld", g);
          checkNotPreparing(`ゆうワールド ${g}`);
          if (g === "#ywOpenKeshi") await shot("keshi");
          const back = document.querySelector(".yw-back, [data-back], #ywBack");
          if (back) back.click(); else b.click();
          await sleep(1500);
        }
      }
    }
    // 「あそぶ」画面のボタン（ゆうワールド・消しバト・ゆう経済など）も、全部押す
    const playTab = document.querySelector('button[data-view="play"]');
    const tiles = [...document.querySelectorAll(".play-tile[data-goto]")].map((t) => [t.dataset.goto, t.dataset.gameOpen || ""]);
    for (const [goto, game] of tiles) {
      playTab.click(); await sleep(1500);
      const t = document.querySelector(`.play-tile[data-goto="${goto}"]${game ? `[data-game-open="${game}"]` : ":not([data-game-open])"}`);
      if (!t || !t.getClientRects().length) { log("tile skip", goto, game); continue; }
      t.click(); await sleep(3500);
      log("tile", goto, game, "→", document.body.dataset.view);
      checkNotPreparing(`あそぶ ${goto} ${game}`);
      if (goto === "yuworld" && !game) await shot("yuworld");

      if (goto === "yuworld" && !game) {
        const games = [...new Set([...document.querySelectorAll("#yuworldView [data-game], #yuworldView .yw-shop-card[id]")].map((x) => x.dataset.game || `#${x.id}`))];
        for (const g of games) {
          playTab.click(); await sleep(1200);
          document.querySelector('.play-tile[data-goto="yuworld"]:not([data-game-open])').click(); await sleep(2500);
          const card = g.startsWith("#") ? document.querySelector(g) : document.querySelector(`#yuworldView [data-game="${g}"]`);
          if (!card) { log("yuworld skip", g); continue; }
          card.click(); await sleep(3500);
          log("yuworld", g);
          checkNotPreparing(`ゆうワールド ${g}`);
          if (g === "#ywOpenKeshi") await shot("keshi");
          document.querySelectorAll(".modal-overlay .modal-close, .group-modal [data-close], .yw-back").forEach((b) => { try { b.click(); } catch (_) { /* なし */ } });
        }
      }
    }
    document.querySelector('button[data-view="mypage"]').click();
    await sleep(1500);
    el("deleteAccountButton").click();
    await wait(() => vis("loginScreen"), 40000, "アカウント削除のあと、ログイン画面に戻らない");
    log("step: アカウント削除");
    if (el("termsOverlay")) throw new Error("ログアウトのあとも、規約の画面が残っている");
  }
  run().then(() => {
    const ok = errors.length === 0;
    log(ok ? "RESULT OK" : "RESULT NG", JSON.stringify(errors.slice(0, 30)));
    overlay(ok ? "SIMCHECK OK" : `SIMCHECK NG\n${errors.slice(0, 8).join("\n")}`, ok);
  }).catch((e) => {
    log("RESULT NG", e.message, JSON.stringify(errors.slice(0, 30)));
    overlay(`SIMCHECK NG\n${e.message}\n${errors.slice(0, 6).join("\n")}`, false);
  }).finally(() => log("DONE"));
})();
