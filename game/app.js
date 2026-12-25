/* BotArena UI. All simulation lives in engine.js (window.BotArena);
   this file only renders logs and wires controls. No network requests. */
(function () {
  "use strict";
  var E = window.BotArena;
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  };

  /* ---------- tabs ---------- */
  var tabs = Array.prototype.slice.call(document.querySelectorAll(".tab"));
  function showTab(name) {
    tabs.forEach(function (t) { t.classList.toggle("active", t.dataset.tab === name); });
    ["arena", "replay", "leaderboard", "compare", "developer"].forEach(function (n) {
      $("screen-" + n).classList.toggle("active", n === name);
    });
    // Re-render viewers now that their screen is visible, so the event
    // log can scroll to the current order (rects are 0 while hidden).
    if (typeof arenaViewer !== "undefined" && arenaViewer) arenaViewer.render();
    if (typeof replayViewer !== "undefined" && replayViewer) replayViewer.render();
  }
  tabs.forEach(function (t) {
    t.addEventListener("click", function () { showTab(t.dataset.tab); });
  });

  /* ---------- bot pickers ---------- */
  function fillBotSelect(select, selectedId) {
    select.innerHTML = E.BOTS.map(function (b) {
      return '<option value="' + b.id + '"' + (b.id === selectedId ? " selected" : "") + ">" +
        esc(b.name) + " — " + esc(b.tagline) + "</option>";
    }).join("");
  }
  fillBotSelect($("arena-bot-a"), "taktik-v2");
  fillBotSelect($("arena-bot-b"), "sparfuchs");
  fillBotSelect($("replay-bot-a"), "taktik-v2");
  fillBotSelect($("replay-bot-b"), "sparfuchs");
  fillBotSelect($("compare-x"), "taktik-v1");
  fillBotSelect($("compare-y"), "taktik-v2");
  fillBotSelect($("compare-opp-1"), "sprint");
  fillBotSelect($("compare-opp-2"), "marge");
  fillBotSelect($("compare-opp-3"), "sparfuchs");

  $("arena-bot-cards").innerHTML = E.BOTS.map(function (b) {
    return '<article class="bot-card"><h3>' + esc(b.name) + '</h3>' +
      '<div class="tagline">' + esc(b.tagline) + "</div><p>" + esc(b.description) + "</p></article>";
  }).join("");

  /* ---------- duel viewer component ---------- */
  function flatEvents(log) {
    var out = [];
    log.legs.forEach(function (leg) {
      leg.events.forEach(function (ev) { out.push({ leg: leg.leg, seats: leg.seats, ev: ev }); });
    });
    return out;
  }

  // State of the duel after `step` events have been revealed.
  function stateAt(log, step) {
    var flat = flatEvents(log);
    var totals = [0, 0];           // by bot list position (A, B)
    var legScore = [0, 0];         // by seat, current leg
    var capacity = [E.START_CAPACITY, E.START_CAPACITY];
    var ordersWon = [0, 0];
    for (var i = 0; i < step; i++) {
      var item = flat[i];
      if (item.ev.orderIndex === 0) { // leg boundary: reset per-leg state
        legScore = [0, 0];
        capacity = [E.START_CAPACITY, E.START_CAPACITY];
      }
      legScore = item.ev.scoreAfter.slice();
      capacity = item.ev.capacityAfter.slice();
      if (item.ev.winnerBotId) {
        var pos = log.bots.indexOf(item.ev.winnerBotId);
        totals[pos] += item.ev.profit;
        ordersWon[pos] += 1;
      }
    }
    var currentLeg = step === 0 ? 0 : flat[Math.min(step, flat.length) - 1].leg;
    return {
      flat: flat, totals: totals, legScore: legScore, capacity: capacity,
      ordersWon: ordersWon, currentLeg: currentLeg,
      seats: log.legs[currentLeg].seats,
    };
  }

  function pips(left) {
    var html = "";
    for (var i = 0; i < E.START_CAPACITY; i++) {
      html += '<span class="pip' + (i < left ? " on" : "") + '"></span>';
    }
    return html;
  }

  function sparkline(log, step) {
    var flat = flatEvents(log);
    var diff = 0, points = [0];
    flat.forEach(function (item) {
      if (item.ev.winnerBotId === log.bots[0]) diff += item.ev.profit;
      else if (item.ev.winnerBotId === log.bots[1]) diff -= item.ev.profit;
      points.push(diff);
    });
    var max = Math.max.apply(null, points.map(Math.abs).concat([10]));
    var w = 1000, h = 74, mid = h / 2;
    var xy = points.map(function (d, i) {
      return [(i / (points.length - 1)) * w, mid - (d / max) * (mid - 6)];
    });
    var line = xy.map(function (p) { return p[0].toFixed(1) + "," + p[1].toFixed(1); }).join(" ");
    var upto = xy.slice(0, step + 1).map(function (p) {
      return p[0].toFixed(1) + "," + p[1].toFixed(1);
    }).join(" ");
    var cur = xy[step];
    return '<svg viewBox="0 0 ' + w + " " + h + '" preserveAspectRatio="none" aria-hidden="true">' +
      '<line x1="0" y1="' + mid + '" x2="' + w + '" y2="' + mid + '" stroke="#2a3852" stroke-width="1"/>' +
      '<line x1="' + (w / 2) + '" y1="0" x2="' + (w / 2) + '" y2="' + h + '" stroke="#2a3852" stroke-dasharray="4 4"/>' +
      '<polyline points="' + line + '" fill="none" stroke="#46587a" stroke-width="2"/>' +
      '<polyline points="' + upto + '" fill="none" stroke="#f5b942" stroke-width="2.5"/>' +
      '<circle cx="' + cur[0] + '" cy="' + cur[1] + '" r="4.5" fill="#f5b942"/></svg>';
  }

  function createViewer(container, opts) {
    var viewer = {
      log: null, step: 0, playing: false, timer: null, speed: 1,
      verified: !!opts.verified,
    };

    // The transport (buttons + progress slider) is built once and never
    // re-rendered, so dragging the slider is not interrupted by renders.
    container.innerHTML =
      '<div class="panel"><div class="v-main"></div>' +
      '<div class="transport">' +
        '<button class="btn v-restart" title="Back to start">⏮</button>' +
        '<button class="btn v-back" title="Step back">◀ Step</button>' +
        '<button class="btn primary v-play">▶ Play</button>' +
        '<button class="btn v-fwd" title="Step forward">Step ▶</button>' +
        '<input type="range" class="v-slider" min="0" max="60" step="1" value="0" aria-label="Duel progress">' +
        '<span class="step-label">0 / 60 orders</span>' +
        '<select class="v-speed" aria-label="Playback speed">' +
          [0.5, 1, 2, 4].map(function (sp) {
            return '<option value="' + sp + '"' + (sp === 1 ? " selected" : "") + ">" + sp + "×</option>";
          }).join("") +
        "</select></div>" +
      '<div class="v-rest"></div></div>';

    var mainEl = container.querySelector(".v-main");
    var restEl = container.querySelector(".v-rest");
    var playBtn = container.querySelector(".v-play");
    var slider = container.querySelector(".v-slider");
    var stepLabel = container.querySelector(".step-label");

    function stop() {
      viewer.playing = false;
      if (viewer.timer) { clearInterval(viewer.timer); viewer.timer = null; }
      playBtn.textContent = "▶ Play";
    }
    function play() {
      if (!viewer.log) return;
      if (viewer.step >= 60) viewer.step = 0;
      viewer.playing = true;
      playBtn.textContent = "⏸ Pause";
      viewer.timer = setInterval(function () {
        if (viewer.step >= 60) { stop(); render(); return; }
        viewer.step += 1;
        render();
        if (viewer.step >= 60) stop();
      }, 900 / viewer.speed);
    }
    function setStep(n) {
      stop();
      viewer.step = Math.max(0, Math.min(60, n));
      render();
    }

    playBtn.addEventListener("click", function () {
      viewer.playing ? stop() : play();
      render();
    });
    container.querySelector(".v-back").addEventListener("click", function () { setStep(viewer.step - 1); });
    container.querySelector(".v-fwd").addEventListener("click", function () { setStep(viewer.step + 1); });
    container.querySelector(".v-restart").addEventListener("click", function () { setStep(0); });
    slider.addEventListener("input", function () { setStep(parseInt(slider.value, 10)); });
    container.querySelector(".v-speed").addEventListener("change", function (e) {
      viewer.speed = parseFloat(e.target.value);
      if (viewer.playing) { stop(); play(); }
    });

    function botPanel(pos, st, currentItem) {
      var bot = E.getBot(viewer.log.bots[pos]);
      var seat = st.seats.indexOf(bot.id);
      var cls = pos === 0 ? "a" : "b";
      var isWinner = viewer.step === 60 && viewer.log.winnerBotId === bot.id;
      var bidHtml = '<span class="lost">sealed bid…</span>';
      if (currentItem) {
        var bidSeat = currentItem.seats.indexOf(bot.id);
        var bid = currentItem.ev.bids[bidSeat];
        if (bid.valid) {
          var won = currentItem.ev.winnerSeat === bidSeat;
          bidHtml = 'bid <span class="bid-value">' + bid.bid + "</span> " +
            (won ? '<span class="won">won +' + currentItem.ev.profit + "</span>"
                 : '<span class="lost">lost the order</span>');
        } else {
          bidHtml = '<span class="lost">' + esc(bid.reason) +
            (bid.bid !== null && bid.bid !== undefined ? " (" + esc(bid.bid) + ")" : "") + "</span>";
        }
      }
      return '<div class="bot-panel ' + cls + (isWinner ? " winner" : "") + '">' +
        '<div class="bot-name">' + esc(bot.name) + (isWinner ? " 🏆" : "") + "</div>" +
        '<div class="bot-tag">' + esc(bot.tagline) + " · seat " + seat +
          (seat === 0 ? " (wins ties)" : "") + "</div>" +
        '<div class="bot-stats">' +
          '<div class="stat"><div class="num">' + st.totals[pos] + '</div><div class="lbl">duel score</div></div>' +
          '<div class="stat"><div class="num">' + st.legScore[seat] + '</div><div class="lbl">leg score</div></div>' +
          '<div class="stat"><div class="num">' + st.ordersWon[pos] + '</div><div class="lbl">orders won</div></div>' +
          '<div class="stat"><div class="num">' + st.capacity[seat] + '</div><div class="lbl">capacity left</div></div>' +
        "</div>" +
        '<div class="pips" title="capacity">' + pips(st.capacity[seat]) + "</div>" +
        '<div class="bid-box">' + bidHtml + "</div></div>";
    }

    function render() {
      if (!viewer.log) { mainEl.innerHTML = ""; restEl.innerHTML = ""; return; }
      var log = viewer.log, step = viewer.step;
      var st = stateAt(log, step);
      var currentItem = step > 0 ? st.flat[step - 1] : null;
      var nextItem = step < 60 ? st.flat[step] : null;
      var shownOrder = currentItem ? currentItem.ev : nextItem.ev;
      var shownLeg = currentItem ? currentItem.leg : nextItem.leg;
      var botA = E.getBot(log.bots[0]), botB = E.getBot(log.bots[1]);

      var banner = "";
      if (step === 60) {
        banner = '<div class="result-banner">' + (log.draw
          ? "Draw — " + log.totalList[0] + " : " + log.totalList[1]
          : "🏆 " + esc(E.getBot(log.winnerBotId).name) + " wins the duel " +
            log.totalList[0] + " : " + log.totalList[1]) + "</div>";
      }

      mainEl.innerHTML =
        '<div class="viewer-head">' +
          '<div class="viewer-title"><span class="a">' + esc(botA.name) + '</span> vs ' +
            '<span class="b">' + esc(botB.name) + "</span></div>" +
          '<div class="seed-hash">' +
            '<span class="chip">seed <b>' + esc(log.seed) + "</b></span>" +
            '<span class="chip">log hash <b>' + esc(log.hash) + "</b></span>" +
            (viewer.verified ? '<span class="chip verified">✓ hash verified</span>' : "") +
          "</div></div>" +
        banner +
        '<div class="scoreboard">' + botPanel(0, st, currentItem) +
          '<div class="order-card">' +
            '<div class="leg">Leg ' + (shownLeg + 1) + " of 2 · seats " +
              (shownLeg === 0 ? "as listed" : "swapped") + "</div>" +
            '<div class="big">Order ' + (shownOrder.orderIndex + 1) + " / 30</div>" +
            '<div class="sub">needs <b>' + shownOrder.size + " capacity</b> · ceiling <b>" +
              shownOrder.ceiling + "</b> · cost " + shownOrder.cost + "</div>" +
            '<div class="sub">' + (currentItem ? "bids revealed" : "bids sealed — press play or step") + "</div>" +
          "</div>" + botPanel(1, st, currentItem) +
        "</div>" +
        '<div class="explanation">' + (currentItem
          ? esc(currentItem.ev.explanation)
          : "Both bots bid blind on each order. Lowest valid bid wins; seat 0 takes ties. " +
            "The same 30 orders are then replayed with seats swapped.") + "</div>";

      var strip = [0, 1].map(function (leg) {
        var cells = "";
        for (var i = 0; i < 30; i++) {
          var idx = leg * 30 + i;
          var item = st.flat[idx];
          var cls = "strip-cell";
          if (idx < step) {
            cls += item.ev.winnerBotId === log.bots[0] ? " a"
                 : item.ev.winnerBotId === log.bots[1] ? " b" : " none";
          }
          if (idx === step - 1) cls += " current";
          cells += '<button class="' + cls + '" data-step="' + (idx + 1) +
            '" title="Leg ' + (leg + 1) + " order " + (i + 1) + '">' + (i + 1) + "</button>";
        }
        return '<div class="order-strip">' + cells + "</div>";
      }).join("");

      var rows = st.flat.map(function (item, idx) {
        var ev = item.ev;
        var winner = ev.winnerBotId
          ? '<span class="tag-' + (ev.winnerBotId === log.bots[0] ? "a" : "b") + '">' +
            esc(E.getBot(ev.winnerBotId).name) + " +" + ev.profit + "</span>"
          : '<span class="muted">no winner</span>';
        var bidText = function (seat) {
          var b = ev.bids[seat];
          return b.valid ? String(b.bid) : esc(b.reason);
        };
        return '<tr data-step="' + (idx + 1) + '" class="' +
          (idx === step - 1 ? "current" : idx >= step ? "future" : "") + '">' +
          "<td>" + (item.leg + 1) + "</td><td>" + (ev.orderIndex + 1) + "</td>" +
          "<td>" + ev.size + "u · ≤" + ev.ceiling + "</td>" +
          "<td>" + esc(E.getBot(item.seats[0]).name) + ": " + bidText(0) + "</td>" +
          "<td>" + esc(E.getBot(item.seats[1]).name) + ": " + bidText(1) + "</td>" +
          "<td>" + winner + "</td>" +
          "<td>" + ev.capacityAfter[0] + " / " + ev.capacityAfter[1] + "</td>" +
          '<td class="why">' + esc(ev.explanation) + "</td></tr>";
      }).join("");

      restEl.innerHTML =
        strip +
        '<div class="strip-legend"><span><span class="sw" style="background:var(--bot-a)"></span>' +
          esc(botA.name) + ' won</span><span><span class="sw" style="background:var(--bot-b)"></span>' +
          esc(botB.name) + ' won</span><span>top row leg 1 · bottom row leg 2 (seats swapped) · click any order to jump</span></div>' +
        '<div class="spark-wrap">' + sparkline(log, step) +
          '<div class="spark-caption">Cumulative score difference (' + esc(botA.name) +
          " minus " + esc(botB.name) + "); dashed line = leg boundary.</div></div>" +
        '<div class="event-log"><table><thead><tr><th>Leg</th><th>#</th><th>Order</th>' +
          "<th>Seat 0 bid</th><th>Seat 1 bid</th><th>Winner</th><th>Capacity after</th><th>Why</th>" +
          "</tr></thead><tbody>" + rows + "</tbody></table></div>";

      if (document.activeElement !== slider) slider.value = String(step);
      stepLabel.textContent = step + " / 60 orders";
      playBtn.textContent = viewer.playing ? "⏸ Pause" : "▶ Play";

      Array.prototype.forEach.call(restEl.querySelectorAll("[data-step]"), function (el) {
        el.addEventListener("click", function () { setStep(parseInt(el.dataset.step, 10)); });
      });
      var logEl = restEl.querySelector(".event-log");
      var cur = restEl.querySelector(".event-log tr.current");
      if (logEl && cur) logEl.scrollTop += cur.getBoundingClientRect().top - logEl.getBoundingClientRect().top - 120;
    }

    viewer.load = function (log, step, verified) {
      stop();
      viewer.log = log;
      viewer.step = Math.max(0, Math.min(60, step || 0));
      if (typeof verified === "boolean") viewer.verified = verified;
      render();
    };
    viewer.render = render;
    return viewer;
  }

  var arenaViewer = createViewer($("arena-viewer"), {});
  var replayViewer = createViewer($("replay-viewer"), { verified: true });

  /* ---------- arena ---------- */
  function runArena(step) {
    var log = E.runDuel($("arena-bot-a").value, $("arena-bot-b").value, $("arena-seed").value || "arena-42");
    arenaViewer.load(log, step || 0, true);
    return log;
  }
  $("arena-new").addEventListener("click", function () { runArena(0); });
  ["arena-bot-a", "arena-bot-b"].forEach(function (id) {
    $(id).addEventListener("change", function () { runArena(0); });
  });
  $("arena-seed").addEventListener("change", function () { runArena(0); });
  $("arena-random-seed").addEventListener("click", function () {
    $("arena-seed").value = "seed-" + Math.floor(Math.random() * 100000);
    runArena(0);
  });

  /* ---------- replay ---------- */
  function runReplay(step) {
    var log = E.runDuel($("replay-bot-a").value, $("replay-bot-b").value, $("replay-seed").value || "arena-42");
    var check = E.verifyLog(log);
    replayViewer.load(log, step || 0, check.ok);
    return log;
  }
  $("replay-load").addEventListener("click", function () { runReplay(0); });

  function openReplay(botA, botB, seed, step) {
    $("replay-bot-a").value = botA;
    $("replay-bot-b").value = botB;
    $("replay-seed").value = seed;
    runReplay(step || 0);
    showTab("replay");
  }

  /* ---------- leaderboard ---------- */
  function runLeague() {
    var result = E.runLeaderboard($("league-seed").value || "league-1");
    var medals = ["🥇", "🥈", "🥉"];
    $("league-table").innerHTML =
      '<table class="data-table"><thead><tr><th>#</th><th>Bot</th><th>Played</th><th>W</th><th>D</th><th>L</th>' +
      "<th>League points</th><th>Average score</th><th>Orders won</th></tr></thead><tbody>" +
      result.table.map(function (r, i) {
        return "<tr><td>" + (medals[i] ? '<span class="rank-medal">' + medals[i] + "</span>" : i + 1) +
          "</td><td>" + esc(r.name) + "</td><td>" + r.played + "</td><td>" + r.wins + "</td><td>" +
          r.draws + "</td><td>" + r.losses + "</td><td><b>" + r.leaguePoints + "</b></td><td>" +
          r.averageScore + "</td><td>" + r.ordersWon + "</td></tr>";
      }).join("") + "</tbody></table>";
    $("league-matches").innerHTML = result.matches.map(function (m) {
      var a = E.getBot(m.bots[0]), b = E.getBot(m.bots[1]);
      var verdict = m.winnerBotId === null ? "draw"
        : esc(E.getBot(m.winnerBotId).name) + " wins";
      return '<button class="match-card" data-a="' + m.bots[0] + '" data-b="' + m.bots[1] +
        '" data-seed="' + esc(m.seed) + '">' + esc(a.name) + ' <span class="score">' +
        m.totals[0] + " : " + m.totals[1] + "</span> " + esc(b.name) + " · " + verdict +
        '<span class="seed">seed ' + esc(m.seed) + " · hash " + esc(m.hash) + "</span></button>";
    }).join("");
    Array.prototype.forEach.call($("league-matches").querySelectorAll(".match-card"), function (card) {
      card.addEventListener("click", function () {
        openReplay(card.dataset.a, card.dataset.b, card.dataset.seed, 60);
      });
    });
    return result;
  }
  $("league-run").addEventListener("click", runLeague);

  /* ---------- version comparison ---------- */
  function runCompare() {
    var x = $("compare-x").value, y = $("compare-y").value;
    var opponents = [$("compare-opp-1").value, $("compare-opp-2").value, $("compare-opp-3").value];
    var base = $("compare-seed").value || "cmp";
    var seeds = opponents.map(function (_, i) { return base + "-" + (i + 1); });
    var result = E.compareVersions(x, y, opponents, seeds);
    var nameX = E.getBot(x).name, nameY = E.getBot(y).name;
    var diffCls = result.difference > 0 ? "positive" : result.difference < 0 ? "negative" : "";
    var diffText = (result.difference > 0 ? "+" : "") + result.difference;

    var perOpponent = result.perOpponent.map(function (r) {
      return "<tr><td>" + esc(E.getBot(r.opponentId).name) + "</td><td><code>" + esc(r.seed) + "</code></td>" +
        "<td>" + r.totalX + " (" + r.resultX + ")</td><td>" + r.totalY + " (" + r.resultY + ")</td>" +
        "<td>" + (r.totalY - r.totalX > 0 ? "+" : "") + (r.totalY - r.totalX) + "</td>" +
        "<td>" + r.changedOrders.length + "</td></tr>";
    }).join("");

    var changedRows = [];
    result.perOpponent.forEach(function (r) {
      r.changedOrders.forEach(function (c) {
        changedRows.push("<tr><td>" + esc(E.getBot(r.opponentId).name) + "</td><td>" + (c.leg + 1) +
          "</td><td>" + (c.orderIndex + 1) + "</td><td>" + c.size + "u · ≤" + c.ceiling + "</td>" +
          "<td>" + (c.bidX === null ? "pass" : c.bidX) + " → " + c.outcomeX + "</td>" +
          "<td>" + (c.bidY === null ? "pass" : c.bidY) + " → " + c.outcomeY + "</td>" +
          "<td>" + c.profitX + " → " + c.profitY + "</td></tr>");
      });
    });

    $("compare-results").innerHTML =
      '<div class="compare-summary">' +
        '<div class="summary-card"><div class="num">' + result.totalX + '</div><div class="lbl">' +
          esc(nameX) + " total (3 duels)</div></div>" +
        '<div class="summary-card"><div class="num">' + result.totalY + '</div><div class="lbl">' +
          esc(nameY) + " total (3 duels)</div></div>" +
        '<div class="summary-card ' + diffCls + '"><div class="num">' + diffText +
          '</div><div class="lbl">' + esc(nameY) + " minus " + esc(nameX) + "</div></div>" +
        '<div class="summary-card"><div class="num">' + result.changedCount +
          '</div><div class="lbl">orders changed (of 180)</div></div>' +
      "</div>" +
      '<div class="panel"><h2>Per opponent, same seeds</h2>' +
        '<table class="data-table"><thead><tr><th>Opponent</th><th>Seed</th><th>' + esc(nameX) +
        "</th><th>" + esc(nameY) + "</th><th>Difference</th><th>Changed orders</th></tr></thead><tbody>" +
        perOpponent + "</tbody></table></div>" +
      '<div class="panel"><h2>Orders where the result changed</h2>' +
        '<div class="changed-scroll"><table class="data-table"><thead><tr><th>Opponent</th><th>Leg</th><th>#</th>' +
        "<th>Order</th><th>" + esc(nameX) + " bid → outcome</th><th>" + esc(nameY) +
        " bid → outcome</th><th>Profit X → Y</th></tr></thead><tbody>" +
        (changedRows.join("") || '<tr><td colspan="7">No orders changed — the versions behave identically on these seeds.</td></tr>') +
        "</tbody></table></div></div>";
    return result;
  }
  $("compare-run").addEventListener("click", runCompare);

  /* ---------- developer: export / import ---------- */
  $("export-arena").addEventListener("click", function () {
    if (!arenaViewer.log) runArena(0);
    $("export-text").value = JSON.stringify(arenaViewer.log, null, 2);
  });
  $("export-download").addEventListener("click", function () {
    if (!arenaViewer.log) runArena(0);
    var blob = new Blob([JSON.stringify(arenaViewer.log, null, 2)], { type: "application/json" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "botarena-" + arenaViewer.log.seed + "-" + arenaViewer.log.hash + ".json";
    a.click();
    URL.revokeObjectURL(a.href);
  });
  function importLog(text) {
    var status = $("import-status");
    try {
      var log = JSON.parse(text);
      var check = E.verifyLog(log);
      if (!check.ok) {
        status.className = "import-status err";
        status.textContent = "✗ Import rejected: " + check.error;
        return;
      }
      status.className = "import-status ok";
      status.textContent = "✓ Log verified (hash " + check.hash + "). Opening in Replay…";
      $("replay-bot-a").value = log.bots[0];
      $("replay-bot-b").value = log.bots[1];
      $("replay-seed").value = log.seed;
      replayViewer.load(log, 0, true);
      showTab("replay");
    } catch (err) {
      status.className = "import-status err";
      status.textContent = "✗ Import failed: " + err.message;
    }
  }
  $("import-run").addEventListener("click", function () { importLog($("import-text").value); });
  $("import-file").addEventListener("change", function (e) {
    var file = e.target.files[0];
    if (!file) return;
    file.text().then(function (text) {
      $("import-text").value = text;
      importLog(text);
    });
  });

  /* ---------- deep links (also used for screenshots) ----------
     #arena?seed=arena-42&a=taktik-v2&b=sparfuchs&step=17
     #replay?seed=arena-42&a=…&b=…&step=41   #leaderboard?seed=league-1
     #compare?x=taktik-v1&y=taktik-v2        #developer                     */
  function applyHash() {
    var raw = location.hash.replace(/^#/, "");
    var parts = raw.split("?");
    var screen = parts[0] || "arena";
    var params = new URLSearchParams(parts[1] || "");
    if (["arena", "replay", "leaderboard", "compare", "developer"].indexOf(screen) === -1) screen = "arena";
    if (params.get("seed") && screen === "arena") $("arena-seed").value = params.get("seed");
    if (params.get("seed") && screen === "replay") $("replay-seed").value = params.get("seed");
    if (params.get("seed") && screen === "leaderboard") $("league-seed").value = params.get("seed");
    if (params.get("a")) { $("arena-bot-a").value = params.get("a"); $("replay-bot-a").value = params.get("a"); }
    if (params.get("b")) { $("arena-bot-b").value = params.get("b"); $("replay-bot-b").value = params.get("b"); }
    if (params.get("x")) $("compare-x").value = params.get("x");
    if (params.get("y")) $("compare-y").value = params.get("y");
    var step = parseInt(params.get("step") || "0", 10) || 0;
    runArena(screen === "arena" ? step : 0);
    runReplay(screen === "replay" ? step : 0);
    runLeague();
    runCompare();
    showTab(screen);
  }
  window.addEventListener("hashchange", applyHash);
  applyHash();
})();
