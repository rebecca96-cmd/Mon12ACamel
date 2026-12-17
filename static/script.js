const $ = id => document.getElementById(id);
let S = null, picked = null, busy = false;

// ===== 3D 場景（載入失敗或沒有 WebGL 時自動用 2D 棋盤）=====
let scene3d = null, show2d = false;
const sceneLoading = (async () => {
  try {
    const m = await import("/static/js/scene.js");
    if (await m.initScene($("stage3d"))) { scene3d = m; $("stageWrap").classList.remove("hidden"); apply2d(); }
  } catch (e) { console.warn("3D 場景載入失敗，使用 2D 棋盤", e); }
})();
function apply2d() {
  $("track").classList.toggle("hidden", !!scene3d && !show2d);
  $("toggle2d").textContent = show2d ? "隱藏 2D 棋盤" : "顯示 2D 棋盤";
}
// 把狀態交給 3D 場景；instant 表示直接擺好不播動畫（開新局、重新整理）
async function sync3d(instant) {
  await sceneLoading;
  if (scene3d && S) await scene3d.updateScene(S, {instant});
}

async function api(url, body, instant = false) {
  if (busy) return;
  busy = true; lockActions();
  try {
    const r = await fetch(url, body ? {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body)} : {});
    const d = await r.json();
    $("msg").textContent = d.ok ? "" : d.message;
    if (d.state) { S = d.state; render(d.log); if (d.ok) await sync3d(instant); }
    return d;
  } finally {
    busy = false;
    if (S) { render(); if (S.over && !resultShown) showResult(); }
  }
}
function lockActions() { ["legBtn", "rollBtn", "winBtn", "loseBtn"].forEach(id => $(id).disabled = true); }
let resultShown = false;

function nameInputs() {
  const n = +$("playerCount").value, box = $("nameInputs"), old = [...box.querySelectorAll("input")].map(i => i.value);
  box.innerHTML = "";
  for (let i = 0; i < n; i++) box.insertAdjacentHTML("beforeend", `<input placeholder="玩家 ${i + 1} 名字" value="${old[i] || "玩家" + (i + 1)}">`);
}

const hex = c => S.color_hex[c];
const esc = s => String(s).replace(/[&<>"]/g, m => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[m]));

function render(log) {
  $("setup").classList.add("hidden"); $("game").classList.remove("hidden"); $("restartBtn").classList.remove("hidden");
  const cur = S.players[S.current];
  $("turnInfo").innerHTML = S.over ? "遊戲結束" : `輪到：<b>${esc(cur.name)}</b>`;
  $("diceInfo").innerHTML = "金字塔剩餘骰子：" + S.remaining_dice.map(c => `<span class="die" style="background:${hex(c)}"></span>`).join("");
  // 賽道：0 起點 … 16，>16 合併為終點格
  const cells = S.board.slice(0, S.track_length + 1); cells.push(S.board.slice(S.track_length + 1).flat());
  $("track").innerHTML = cells.map((st, i) => `<div class="cell ${i === 0 ? "start" : i > S.track_length ? "goal" : ""}">
    <span class="num">${i === 0 ? "起點" : i > S.track_length ? "終點" : i}</span>
    ${st.map(c => `<div class="camel" style="background:${hex(c)}">🐪${c}</div>`).join("")}</div>`).join("");
  $("colorPick").innerHTML = S.colors.map(c => `<button class="swatch ${picked === c ? "sel" : ""}" style="background:${hex(c)}" data-c="${c}">${c}</button>`).join("");
  document.querySelectorAll(".swatch").forEach(b => b.onclick = () => { picked = b.dataset.c; render(); });
  $("tickets").innerHTML = S.colors.map(c => `<div class="trow"><span class="tk" style="background:${hex(c)}">${c}</span>${S.leg_tickets[c].length ? S.leg_tickets[c].map(v => `<b>${v}</b>`).join(" / ") : '<span class="small">已拿完</span>'}</div>`).join("");
  $("finalBets").innerHTML = `<div class="small">總冠軍：${S.final_bets.winner.map(b => esc(b.name)).join("、") || "無"}（${S.final_bets.winner.length} 張）</div>
    <div class="small">最後一名：${S.final_bets.loser.map(b => esc(b.name)).join("、") || "無"}（${S.final_bets.loser.length} 張）</div>`;
  $("players").innerHTML = S.players.map((p, i) => `<div class="player ${i === S.current && !S.over ? "now" : ""}">
    <span class="money">💰 ${p.money}</span><b>${esc(p.name)}</b>
    <div class="small">分段賭票：${p.leg_tickets.map(([c, v]) => `<span class="tk" style="background:${hex(c)}">${c}${v}</span>`).join(" ") || "無"}</div>
    <div class="small">金字塔圖板：${p.pyramids}　剩餘下注卡：${p.final_cards.map(c => `<span class="tk" style="background:${hex(c)}">${c}</span>`).join(" ")}</div></div>`).join("");
  const noColor = !picked || S.over;
  $("legBtn").disabled = noColor || !S.leg_tickets[picked]?.length;
  $("winBtn").disabled = $("loseBtn").disabled = noColor || !cur.final_cards.includes(picked);
  $("rollBtn").disabled = S.over;
  if (busy) lockActions();
  if (log) { $("log").innerHTML = log.map(l => `<li>${esc(l)}</li>`).join(""); $("log").scrollTop = 1e9; }
}

function showResult() {
  const ps = [...S.players].sort((a, b) => b.money - a.money);
  $("resultBody").innerHTML = `<p>最終名次：${S.ranking.map(c => `<span class="tk" style="background:${hex(c)}">${c}</span>`).join(" → ")}</p>
    <p>優勝：<b>${S.winners.map(esc).join("、")}</b></p>
    <table>${ps.map((p, i) => `<tr><td>${i + 1}</td><td>${esc(p.name)}</td><td>💰 ${p.money}</td></tr>`).join("")}</table>`;
  $("result").classList.remove("hidden");
  resultShown = true;
}

function toSetup() { $("result").classList.add("hidden"); $("game").classList.add("hidden"); $("setup").classList.remove("hidden"); }

$("playerCount").onchange = nameInputs;
$("startBtn").onclick = () => { picked = null; resultShown = false; api("/api/new", {names: [...$("nameInputs").querySelectorAll("input")].map(i => i.value)}, true); };
$("legBtn").onclick = () => api("/api/action", {action: "leg_bet", color: picked});
$("rollBtn").onclick = () => api("/api/action", {action: "roll"});
$("winBtn").onclick = () => api("/api/action", {action: "final_bet", color: picked, kind: "winner"});
$("loseBtn").onclick = () => api("/api/action", {action: "final_bet", color: picked, kind: "loser"});
$("restartBtn").onclick = $("againBtn").onclick = toSetup;
$("closeResult").onclick = () => $("result").classList.add("hidden");
nameInputs();
document.querySelectorAll(".view").forEach(b => b.onclick = () => {
  document.querySelectorAll(".view").forEach(x => x.classList.remove("on")); b.classList.add("on");
  if (scene3d) scene3d.setView(b.dataset.v);
});
$("toggle2d").onclick = () => { show2d = !show2d; apply2d(); };
// 重新整理頁面時接回進行中的遊戲（已結束的不再跳結算視窗）
fetch("/api/state").then(r => r.json()).then(d => { if (d.state) { S = d.state; resultShown = S.over; render(d.log); sync3d(true); } });
