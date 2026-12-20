"use strict";

const csrf = document.querySelector('meta[name="csrf"]').content;
const $ = (id) => document.getElementById(id);
// The online copy (online/ Worker) serves this page with csrf "remote": it can only read.
const REMOTE = csrf === "remote";
const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });
const plainNumber = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });
const SETUPS = { breakout_20d: "20-day breakout", bull_flag: "Bull flag", reclaim_ma20: "Reclaimed 20-day avg", oversold: "Oversold", oversold_bounce: "Oversold bounce", orb: "Opening-range breakout" };
let latest = null;
let loading = false;

const money = (v) => (v === null || v === undefined ? "-" : inr.format(v));
const signed = (v) => (v === null || v === undefined ? "-" : (v > 0 ? "+" : "") + inr.format(v));
const number = (v) => (v === null || v === undefined ? "-" : plainNumber.format(v));

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function svg(tag, attrs) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  Object.entries(attrs || {}).forEach(([key, value]) => node.setAttribute(key, value));
  return node;
}

function setMessage(id, text, kind) {
  const node = $(id);
  node.textContent = text || "";
  node.className = "message" + (kind ? " " + kind : "");
}

async function post(path, body) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
    body: JSON.stringify(body || {}),
  });
  let doc = {};
  try { doc = await response.json(); } catch (_) { doc = {}; }
  return { ok: response.ok && doc.ok !== false, message: doc.message || "Request failed." };
}

function setBadge(id, state) {
  const labels = { done: "Done", wait: "Next", todo: "To do" };
  const node = $(id);
  node.textContent = labels[state];
  node.className = "badge " + state;
}

function renderSetup(status) {
  if (!status || status.error) {
    $("setupSummary").textContent = "Status unavailable";
    return;
  }
  const paired = status.allowed_users > 0;
  const locked = paired && status.policy === "allowlist";
  const steps = [
    ["badgeLogin", status.signed_in], ["badgeToken", status.token_saved], ["badgeBot", status.bot_running],
    ["badgePair", paired], ["badgeLock", locked],
  ];
  const firstOpen = steps.findIndex(([, done]) => !done);
  steps.forEach(([id, done], index) => setBadge(id, done ? "done" : index === firstOpen ? "wait" : "todo"));
  const count = steps.filter(([, done]) => done).length;
  $("setupSummary").textContent = count === 5 ? "Bot is running and locked to you" : count + " of 5 done";
  $("loginBtn").disabled = status.signed_in || !status.cli;
  $("loginBtn").textContent = status.signed_in ? "Signed in" : "Sign in";
  $("tokenInput").placeholder = status.token_saved ? "Saved. Paste a new token to replace it" : "Paste bot token";
  $("botBtn").disabled = status.bot_running || !status.signed_in || !status.token_saved || !status.bun;
  $("botBtn").textContent = status.bot_running ? "Running" : "Start bot";
  if (count === 5 && !renderSetup.closedOnce) {
    $("setupCard").open = false;
    renderSetup.closedOnce = true;
  }
}

function renderKpis(account) {
  if (!account || account.error) return;
  const report = account.report;
  $("kpiEquity").textContent = money(report.equity);
  $("kpiEquityNote").textContent = "Started at " + money(account.start);
  $("kpiNet").textContent = signed(report.net);
  $("kpiCharges").textContent = "Charges " + money(report.charges);
  $("kpiWithdraw").textContent = money(account.withdrawal.available);
  $("kpiWithdrawNote").textContent = account.withdrawal.reason || "50% of profit above " + money(account.withdrawal.protected);
  $("kpiWin").textContent = report.closed ? report.win_rate + "%" : "-";
  $("kpiAvg").textContent = report.closed ? "Average " + report.avg_r + "R per trade" : "No closed trades yet";
  $("kpiClosed").textContent = report.closed + " / 60";
}

function renderChart(curve) {
  const box = $("chart");
  box.replaceChildren();
  if (!curve || curve.length < 2) {
    box.append(el("div", "empty", "Your equity curve appears after the first closed paper trade."));
    return;
  }
  const width = Math.max(box.clientWidth, 280);
  const height = Math.max(box.clientHeight, 220);
  const pad = { left: 74, right: 14, top: 12, bottom: 28 };
  const values = curve.map((p) => p.equity);
  let min = Math.min(...values);
  let max = Math.max(...values);
  const spread = Math.max(max - min, Math.abs(max) * 0.01, 1);
  min -= spread * 0.12;
  max += spread * 0.12;
  const x = (i) => pad.left + (i / (curve.length - 1)) * (width - pad.left - pad.right);
  const y = (v) => pad.top + ((max - v) / (max - min)) * (height - pad.top - pad.bottom);
  const chart = svg("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": `Equity from ${money(values[0])} to ${money(values[values.length - 1])} over ${curve.length - 1} events` });
  for (let i = 0; i <= 4; i += 1) {
    const value = min + ((max - min) * i) / 4;
    const py = y(value);
    chart.append(svg("line", { x1: pad.left, x2: width - pad.right, y1: py, y2: py, class: "grid-line" }));
    const label = svg("text", { x: pad.left - 8, y: py + 4, "text-anchor": "end" });
    label.textContent = "₹" + plainNumber.format(Math.round(value));
    chart.append(label);
  }
  [[0, "start"], [curve.length - 1, "end"]].forEach(([index, anchor]) => {
    const label = svg("text", { x: x(index), y: height - 8, "text-anchor": anchor });
    label.textContent = index === 0 ? "Start" : "Event " + index;
    chart.append(label);
  });
  chart.append(svg("polyline", { class: "series", points: curve.map((p, i) => `${x(i).toFixed(1)},${y(p.equity).toFixed(1)}`).join(" ") }));
  chart.append(svg("circle", { class: "series-end", cx: x(curve.length - 1), cy: y(values[values.length - 1]), r: 5 }));
  const cross = svg("line", { class: "cross", y1: pad.top, y2: height - pad.bottom, visibility: "hidden" });
  const dot = svg("circle", { class: "series-end", r: 5, visibility: "hidden" });
  chart.append(cross, dot);
  const tip = $("tooltip");
  chart.addEventListener("pointermove", (event) => {
    const rect = chart.getBoundingClientRect();
    const px = ((event.clientX - rect.left) / rect.width) * width;
    const index = Math.max(0, Math.min(curve.length - 1, Math.round(((px - pad.left) / (width - pad.left - pad.right)) * (curve.length - 1))));
    const point = curve[index];
    cross.setAttribute("x1", x(index));
    cross.setAttribute("x2", x(index));
    cross.setAttribute("visibility", "visible");
    dot.setAttribute("cx", x(index));
    dot.setAttribute("cy", y(point.equity));
    dot.setAttribute("visibility", "visible");
    tip.replaceChildren(el("strong", "", money(point.equity)), el("div", "", point.label), el("div", "muted", point.at ? `${point.at} · ${signed(point.change)}` : "Starting capital"));
    tip.hidden = false;
    tip.style.left = Math.min(event.clientX + 14, window.innerWidth - 250) + "px";
    tip.style.top = Math.max(event.clientY - 70, 8) + "px";
  });
  chart.addEventListener("pointerleave", () => {
    tip.hidden = true;
    cross.setAttribute("visibility", "hidden");
    dot.setAttribute("visibility", "hidden");
  });
  box.append(chart);
}

function renderMarket(market) {
  const pill = $("marketPill");
  if (!market || market.error) {
    pill.textContent = "Market unavailable";
    pill.className = "pill";
    $("quotes").replaceChildren(el("div", "empty", "Market data could not be loaded."));
    return;
  }
  pill.textContent = market.open ? "NSE open" : "NSE closed";
  pill.className = "pill" + (market.open ? " open" : "");
  $("quoteNote").textContent = market.open ? "Delayed" : "Next open " + (market.next_open || "unknown");
  if (!market.quotes.length) {
    $("quotes").replaceChildren(el("div", "empty", "Quotes are not available right now."));
    return;
  }
  $("quotes").replaceChildren(...market.quotes.map((q) => {
    const row = el("div", "quote");
    const left = el("div");
    left.append(el("div", "small muted", q.symbol === "BANKNIFTY" ? "Bank Nifty" : "Nifty 50"), el("strong", "", number(q.price)));
    const right = el("div", "right");
    right.append(el("div", "", q.pct === null ? "-" : (q.pct > 0 ? "+" : "") + q.pct + "%"), el("div", "small muted", "Prev " + number(q.prev_close)));
    row.append(left, right);
    return row;
  }));
}

function renderPlan(plan) {
  const box = $("plan");
  if (!plan || plan.error) {
    box.replaceChildren(el("div", "empty", "No plan yet. Ask Claude to run /nse-exit."));
    return;
  }
  const list = el("dl", "kv");
  [["Symbol", plan.symbol], ["Date", plan.date], ["Entry", number(plan.entry)], ["Stop", number(plan.stop)], ["Target", number(plan.target)],
    ["Reward:risk", plan.reward_risk], ["Risk per unit", number(plan.risk_per_share)], ["Exit by", plan.flat_by]].forEach(([key, value]) => {
    const item = el("div");
    item.append(el("dt", "", key), el("dd", "", value ?? "-"));
    list.append(item);
  });
  box.replaceChildren(list);
}

function emptyRow(tbody, columns, text) {
  const row = el("tr");
  const cell = el("td", "muted", text);
  cell.colSpan = columns;
  row.append(cell);
  tbody.replaceChildren(row);
}

function renderWatchlist(data, scan) {
  const running = scan && scan.running;
  $("scanDaily").disabled = running;
  $("scanOrb").disabled = running;
  if (scan && (scan.message || running)) setMessage("scanMsg", scan.message, scan.ok === false ? "error" : scan.ok ? "ok" : "");
  if (!data || data.error || !data.exists) {
    $("scanInfo").textContent = "No scan yet";
    emptyRow($("watchRows"), 5, "Run a daily scan to fill this list.");
    return;
  }
  $("scanInfo").textContent = `${data.mode === "orb" ? "Breakout" : "Daily"} scan, ${data.as_of || "unknown time"}. ${number(data.scanned)} charts scanned, ${number(data.total)} matched.`;
  if (!data.hits.length) {
    emptyRow($("watchRows"), 5, "No chart matched this scan.");
    return;
  }
  $("watchRows").replaceChildren(...data.hits.map((h) => {
    const row = el("tr");
    row.append(el("td", "", h.symbol), el("td", "num", number(h.price)),
      el("td", "wrap-cell", (h.setups || []).map((s) => SETUPS[s] || s).join(", ")),
      el("td", "num", h.rsi ?? (h.pct_over === null || h.pct_over === undefined ? "-" : "+" + h.pct_over + "%")), el("td", "", h.at || "-"));
    return row;
  }));
}

function renderTrades(account) {
  if (!account || account.error) return;
  const rows = [...account.open, ...account.closed];
  $("tradeCount").textContent = `${account.open.length} open, ${account.report.closed} closed`;
  if (!rows.length) {
    emptyRow($("tradeRows"), 6, "No paper trades yet.");
    return;
  }
  $("tradeRows").replaceChildren(...rows.map((t) => {
    const row = el("tr");
    row.append(el("td", "", t.id), el("td", "", t.instrument), el("td", "num", t.qty), el("td", "num", number(t.entry)),
      el("td", "num", t.exit === null ? "Open" : number(t.exit)), el("td", "num", t.net_pnl === null ? "-" : signed(t.net_pnl)));
    return row;
  }));
}

function renderChecks(account, alerts) {
  if (account && !account.error) {
    $("gates").replaceChildren(...Object.entries(account.report.gates).map(([label, pass]) => {
      const item = el("li");
      item.append(el("span", "mark" + (pass ? " pass" : ""), pass ? "Pass" : "Not yet"), el("span", "", label));
      return item;
    }));
  }
  if (!Array.isArray(alerts) || !alerts.length) {
    $("alerts").replaceChildren(el("li", "muted", "No alerts set."));
    return;
  }
  $("alerts").replaceChildren(...alerts.slice(0, 8).map((rule) => {
    const item = el("li");
    const level = rule.price ?? (rule.pct ? rule.pct + "%" : rule.at || "");
    item.append(el("span", "", `${rule.symbol || "Market"} ${String(rule.type).replace("_", " ")} ${level}`), el("span", "muted small", rule.rang ? "Rang" : "Waiting"));
    return item;
  }));
}

function render(state) {
  latest = state;
  renderSetup(state.status);
  renderKpis(state.account);
  renderChart(state.account && state.account.curve);
  renderMarket(state.market);
  renderPlan(state.plan);
  renderWatchlist(state.watchlist, state.scan);
  renderTrades(state.account);
  renderChecks(state.account, state.alerts);
  $("updated").textContent = "Updated " + new Date(state.updated).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
}

async function refresh() {
  if (loading) return;
  loading = true;
  try {
    const response = await fetch("/api/state", { cache: "no-store" });
    if (REMOTE && response.status === 401) { window.location.assign("/"); return; }
    if (REMOTE && response.status === 503) { $("updated").textContent = "Your PC is offline. Start start-online.ps1 on it."; return; }
    if (!response.ok) throw new Error("state");
    render(await response.json());
  } catch (_) {
    $("updated").textContent = "Dashboard server is not responding";
  } finally {
    loading = false;
  }
}

async function runAction(button, path, body, messageId) {
  button.disabled = true;
  try {
    const result = await post(path, body);
    setMessage(messageId, result.message, result.ok ? "ok" : "error");
  } catch (_) {
    setMessage(messageId, "The dashboard server did not respond.", "error");
  } finally {
    button.disabled = false;
    await refresh();
  }
}

$("loginBtn").addEventListener("click", (event) => runAction(event.currentTarget, "/api/login", {}, "setupMsg"));
$("botBtn").addEventListener("click", (event) => runAction(event.currentTarget, "/api/bot/start", {}, "setupMsg"));
$("scanDaily").addEventListener("click", (event) => runAction(event.currentTarget, "/api/scan", { mode: "daily" }, "scanMsg"));
$("scanOrb").addEventListener("click", (event) => runAction(event.currentTarget, "/api/scan", { mode: "orb" }, "scanMsg"));
$("tokenForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const input = $("tokenInput");
  const token = input.value.trim();
  input.value = "";
  if (!token) {
    setMessage("setupMsg", "Paste the bot token first.", "error");
    return;
  }
  await runAction($("tokenBtn"), "/api/token", { token }, "setupMsg");
});
document.querySelectorAll("[data-copy]").forEach((button) => {
  button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(button.dataset.copy);
      button.textContent = "Copied";
      setTimeout(() => { button.textContent = "Copy"; }, 1400);
    } catch (_) {
      setMessage("setupMsg", "Copy failed. Select the command and copy it.", "error");
    }
  });
});
let resizeTimer;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => latest && renderChart(latest.account && latest.account.curve), 120);
});
if (REMOTE) {
  $("setupCard").hidden = true;
  $("scanDaily").hidden = true;
  $("scanOrb").hidden = true;
}
refresh();
setInterval(() => { if (!document.hidden) refresh(); }, 20000);
