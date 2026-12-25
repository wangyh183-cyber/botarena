/*
 * BotArena engine — deterministic sealed-bid delivery duels.
 * Pure logic, no DOM, no network. Runs in the browser (window.BotArena)
 * and in Node (module.exports) so the same code is unit-tested headlessly.
 *
 * Rules (first discipline: sealed-bid delivery orders)
 *   - A duel is exactly 30 delivery orders, played twice with seats swapped.
 *   - Each order needs 1..5 capacity units and has a price ceiling of 8..28.
 *   - Each bot starts every leg with 24 capacity units.
 *   - Cost is 3 points per capacity unit. A bid is valid only when it is an
 *     integer above cost, not above the ceiling, and the bot still has
 *     enough capacity for the order. Otherwise the bot passes.
 *   - The lowest valid bid wins; equal bids go to the fixed seat priority
 *     (seat 0). The winner spends the capacity and earns bid - cost.
 *   - The higher total over both legs wins the duel; equal totals draw.
 */
(function (global) {
  "use strict";

  var ORDERS_PER_DUEL = 30;
  var START_CAPACITY = 24;
  var COST_PER_UNIT = 3;
  var MIN_SIZE = 1;
  var MAX_SIZE = 5;
  var MIN_CEILING = 8;
  var MAX_CEILING = 28;
  var LOG_VERSION = 1;

  /* ---------------- deterministic randomness ---------------- */

  // xmur3-style string hash -> uint32 seed for mulberry32.
  function hashSeed(str) {
    var h = 1779033703 ^ str.length;
    for (var i = 0; i < str.length; i++) {
      h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
      h = (h << 13) | (h >>> 19);
    }
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return (h ^= h >>> 16) >>> 0;
  }

  function mulberry32(seedUint) {
    var a = seedUint >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function rngFor(parts) {
    return mulberry32(hashSeed(parts.join("|")));
  }

  /* ---------------- orders ---------------- */

  function generateOrders(seed) {
    var rng = rngFor(["botarena-orders", String(seed)]);
    var orders = [];
    for (var i = 0; i < ORDERS_PER_DUEL; i++) {
      var size = MIN_SIZE + Math.floor(rng() * (MAX_SIZE - MIN_SIZE + 1));
      var cost = size * COST_PER_UNIT;
      // Ceiling always lands in [8, 28] and always leaves a profitable
      // margin above cost, so every order is winnable in principle.
      // Margin room scales with size (1..3 points per unit plus a small
      // flat bonus), so tiny orders are not absurdly profitable per unit.
      var marginRoom = size * (1 + Math.floor(rng() * 3)) + Math.floor(rng() * 3);
      var ceiling = Math.max(MIN_CEILING, Math.min(MAX_CEILING, cost + marginRoom));
      orders.push({ index: i, size: size, ceiling: ceiling, cost: cost });
    }
    return orders;
  }

  /* ---------------- bots ----------------
   * A bot is an object { id, name, tagline, description, bid(state) }.
   * bid(state) returns an integer bid, or null to pass.
   * state is exactly what a bot may see:
   *   { order: {index,size,ceiling,cost}, capacity, score,
   *     ordersLeft (including this one), seat, leg, random() }
   * random() is a deterministic stream derived from the duel seed, so a
   * "random" bot still replays identically.
   */

  function clampBid(state, target) {
    var lo = state.order.cost + 1;
    var hi = state.order.ceiling;
    if (hi < lo || state.capacity < state.order.size) return null;
    return Math.max(lo, Math.min(hi, Math.round(target)));
  }

  var BOTS = [
    {
      id: "sprint",
      name: "Sprint",
      tagline: "Bids low to win volume",
      description:
        "Always bids one or two points above cost. Wins most orders it can " +
        "serve, burns capacity fast, and lives on thin margins.",
      bid: function (s) {
        if (s.capacity < s.order.size) return null;
        return clampBid(s, s.order.cost + (s.order.size >= 4 ? 2 : 1));
      },
    },
    {
      id: "marge",
      name: "Marge",
      tagline: "Bids for margin",
      description:
        "Targets roughly 78% of the price ceiling and passes when the " +
        "order pays under 2 points of profit per capacity unit. Patient, " +
        "sometimes left holding unused capacity.",
      bid: function (s) {
        var room = s.order.ceiling - s.order.cost;
        if (room < 4 || room / s.order.size < 2.0) return null;
        return clampBid(s, Math.max(s.order.cost + 4, s.order.ceiling * 0.78));
      },
    },
    {
      id: "taktik-v1",
      name: "Taktik v1",
      tagline: "Adapts to capacity and orders left",
      description:
        "Prices capacity scarcity: when capacity is plentiful relative to " +
        "the orders left it bids aggressively, when scarce it raises its " +
        "margin, and in the final orders it spends whatever remains.",
      bid: function (s) {
        if (s.capacity < s.order.size) return null;
        var fairShare = s.capacity / Math.max(1, s.ordersLeft); // units per order
        var roomPerUnit = (s.order.ceiling - s.order.cost) / s.order.size;
        if (s.ordersLeft > 4 && roomPerUnit < (fairShare >= 1.6 ? 1.1 : 1.9)) return null;
        var aggression = fairShare >= 1.6 ? 0.42 : fairShare >= 1.0 ? 0.62 : 0.82;
        if (s.ordersLeft <= 3) aggression = 0.08; // endgame: spend it or lose it
        var room = s.order.ceiling - s.order.cost;
        return clampBid(s, s.order.cost + 1 + room * aggression);
      },
    },
    {
      id: "taktik-v2",
      name: "Taktik v2",
      tagline: "Taktik, tuned: size-aware scarcity pricing",
      description:
        "Version 2 of Taktik. Adds order-size awareness (big orders must " +
        "pay more per unit), a profit floor that relaxes near the end, and " +
        "a sharper endgame spend-down. Use Version Comparison to diff it " +
        "against v1 on identical seeds.",
      bid: function (s) {
        if (s.capacity < s.order.size) return null;
        var fairShare = s.capacity / Math.max(1, s.ordersLeft);
        var roomPerUnit = (s.order.ceiling - s.order.cost) / s.order.size;
        if (s.ordersLeft > 4 && roomPerUnit < (fairShare >= 1.8 ? 1.0 : fairShare >= 1.2 ? 1.6 : 2.2)) return null;
        var aggression = fairShare >= 1.8 ? 0.36 : fairShare >= 1.2 ? 0.55 : fairShare >= 0.8 ? 0.72 : 0.88;
        if (s.ordersLeft <= 4) aggression = Math.min(aggression, 0.1);
        var room = s.order.ceiling - s.order.cost;
        var floor = s.ordersLeft <= 4 ? 1 : s.order.size >= 4 ? 3 : 2;
        if (room < floor) return null;
        return clampBid(s, s.order.cost + Math.max(floor, 1 + room * aggression));
      },
    },
    {
      id: "zufall-fix",
      name: "Zufall-fix",
      tagline: "Seeded pseudo-random",
      description:
        "Bids a pseudo-random point between cost+1 and the ceiling, and " +
        "passes about one order in six. The randomness is seeded by the " +
        "duel, so every replay is bit-identical.",
      bid: function (s) {
        if (s.capacity < s.order.size) return null;
        var r = s.random();
        if (r < 0.16) return null;
        var lo = s.order.cost + 1;
        var hi = s.order.ceiling;
        if (hi < lo) return null;
        return lo + Math.floor(s.random() * (hi - lo + 1));
      },
    },
    {
      id: "sparfuchs",
      name: "Sparfuchs",
      tagline: "Hoards capacity for rich orders",
      description:
        "Only serves orders whose ceiling pays at least 2.6 points of " +
        "profit per capacity unit, then bids two points under the ceiling. " +
        "Devastating when rich orders come late, idle when they do not.",
      bid: function (s) {
        if (s.capacity < s.order.size) return null;
        var profitPerUnit = (s.order.ceiling - s.order.cost) / s.order.size;
        var late = s.ordersLeft <= 5;
        if (profitPerUnit < (late ? 1.8 : 2.6)) return null;
        return clampBid(s, s.order.ceiling - 2);
      },
    },
  ];

  var BOT_BY_ID = {};
  BOTS.forEach(function (b) { BOT_BY_ID[b.id] = b; });

  function getBot(id) {
    var bot = BOT_BY_ID[id];
    if (!bot) throw new Error("Unknown bot: " + id);
    return bot;
  }

  /* ---------------- one leg ---------------- */

  function judgeBid(rawBid, order, capacity) {
    if (rawBid === null || rawBid === undefined) {
      return { bid: null, valid: false, reason: "passed" };
    }
    if (typeof rawBid !== "number" || !Number.isInteger(rawBid)) {
      return { bid: rawBid, valid: false, reason: "not an integer bid" };
    }
    if (capacity < order.size) {
      return { bid: rawBid, valid: false, reason: "not enough capacity left" };
    }
    if (rawBid <= order.cost) {
      return { bid: rawBid, valid: false, reason: "bid not above cost (" + order.cost + ")" };
    }
    if (rawBid > order.ceiling) {
      return { bid: rawBid, valid: false, reason: "bid above ceiling (" + order.ceiling + ")" };
    }
    return { bid: rawBid, valid: true, reason: "valid" };
  }

  function explainEvent(ev, seatBots) {
    var a = ev.bids[0], b = ev.bids[1];
    var nameA = seatBots[0].name, nameB = seatBots[1].name;
    if (!a.valid && !b.valid) {
      return "No winner: " + nameA + " " + a.reason + ", " + nameB + " " + b.reason + ".";
    }
    if (a.valid && !b.valid) {
      return nameA + " wins unopposed at " + a.bid + " (" + nameB + " " + b.reason + "), profit +" + ev.profit + ".";
    }
    if (!a.valid && b.valid) {
      return nameB + " wins unopposed at " + b.bid + " (" + nameA + " " + a.reason + "), profit +" + ev.profit + ".";
    }
    if (a.bid === b.bid) {
      return "Equal bids at " + a.bid + " — fixed seat priority gives the order to seat 0 (" +
        nameA + "), profit +" + ev.profit + ".";
    }
    var winner = ev.winnerSeat === 0 ? nameA : nameB;
    var loser = ev.winnerSeat === 0 ? nameB : nameA;
    var winBid = ev.winnerSeat === 0 ? a.bid : b.bid;
    var loseBid = ev.winnerSeat === 0 ? b.bid : a.bid;
    return winner + " underbids " + loser + " " + winBid + " vs " + loseBid +
      " and takes the order, profit +" + ev.profit + ".";
  }

  function playLeg(seed, orders, seatBots, legIndex) {
    var capacity = [START_CAPACITY, START_CAPACITY];
    var score = [0, 0];
    var ordersWon = [0, 0];
    var events = [];

    orders.forEach(function (order, i) {
      var judged = seatBots.map(function (bot, seat) {
        var rng = rngFor(["botarena-bot", String(seed), bot.id, "leg" + legIndex, "order" + i, "seat" + seat]);
        var state = {
          order: { index: order.index, size: order.size, ceiling: order.ceiling, cost: order.cost },
          capacity: capacity[seat],
          score: score[seat],
          ordersLeft: orders.length - i,
          seat: seat,
          leg: legIndex,
          random: rng,
        };
        var raw;
        try {
          raw = bot.bid(state);
        } catch (err) {
          raw = null;
        }
        var j = judgeBid(raw, order, capacity[seat]);
        return { botId: bot.id, bid: j.bid, valid: j.valid, reason: j.reason };
      });

      var winnerSeat = null;
      if (judged[0].valid && judged[1].valid) {
        winnerSeat = judged[0].bid <= judged[1].bid ? 0 : 1; // tie -> seat 0
      } else if (judged[0].valid) {
        winnerSeat = 0;
      } else if (judged[1].valid) {
        winnerSeat = 1;
      }

      var profit = 0;
      if (winnerSeat !== null) {
        profit = judged[winnerSeat].bid - order.cost;
        capacity[winnerSeat] -= order.size;
        score[winnerSeat] += profit;
        ordersWon[winnerSeat] += 1;
      }

      var ev = {
        orderIndex: order.index,
        size: order.size,
        ceiling: order.ceiling,
        cost: order.cost,
        bids: judged,
        winnerSeat: winnerSeat,
        winnerBotId: winnerSeat === null ? null : seatBots[winnerSeat].id,
        profit: profit,
        capacityAfter: capacity.slice(),
        scoreAfter: score.slice(),
      };
      ev.explanation = explainEvent(ev, seatBots);
      events.push(ev);
    });

    return {
      leg: legIndex,
      seats: [seatBots[0].id, seatBots[1].id],
      events: events,
      score: score.slice(),
      ordersWon: ordersWon.slice(),
      capacityLeft: capacity.slice(),
    };
  }

  /* ---------------- duel log + hash ---------------- */

  function stableStringify(value) {
    if (value === null || typeof value !== "object") return JSON.stringify(value);
    if (Array.isArray(value)) return "[" + value.map(stableStringify).join(",") + "]";
    var keys = Object.keys(value).sort();
    return "{" + keys.map(function (k) {
      return JSON.stringify(k) + ":" + stableStringify(value[k]);
    }).join(",") + "}";
  }

  // cyrb53 -> 14 hex chars; short, stable, dependency-free log fingerprint.
  function hashLog(logWithoutHash) {
    var str = stableStringify(logWithoutHash);
    var h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (var i = 0; i < str.length; i++) {
      var ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    var n = 4294967296 * (2097151 & h2) + (h1 >>> 0);
    return n.toString(16).padStart(14, "0");
  }

  function runDuel(botA, botB, seed) {
    var a = typeof botA === "string" ? getBot(botA) : botA;
    var b = typeof botB === "string" ? getBot(botB) : botB;
    var orders = generateOrders(seed);
    var leg1 = playLeg(seed, orders, [a, b], 0);
    var leg2 = playLeg(seed, orders, [b, a], 1); // same orders, seats swapped

    var totalA = leg1.score[0] + leg2.score[1];
    var totalB = leg1.score[1] + leg2.score[0];
    var winnerBotId = totalA === totalB ? null : totalA > totalB ? a.id : b.id;

    var log = {
      version: LOG_VERSION,
      seed: String(seed),
      bots: [a.id, b.id],
      orders: orders,
      legs: [leg1, leg2],
      totals: { [a.id]: totalA, [b.id]: totalB },
      totalList: [totalA, totalB],
      winnerBotId: winnerBotId,
      draw: winnerBotId === null,
    };
    log.hash = hashLog(log);
    return log;
  }

  function verifyLog(log) {
    if (!log || typeof log !== "object") return { ok: false, error: "log is not an object" };
    if (log.version !== LOG_VERSION) return { ok: false, error: "unsupported log version: " + log.version };
    if (!Array.isArray(log.bots) || log.bots.length !== 2) return { ok: false, error: "log.bots must list two bots" };
    if (!Array.isArray(log.legs) || log.legs.length !== 2) return { ok: false, error: "log.legs must contain both legs" };
    var copy = JSON.parse(JSON.stringify(log));
    var claimed = copy.hash;
    delete copy.hash;
    var recomputed = hashLog(copy);
    if (claimed !== recomputed) {
      return { ok: false, error: "hash mismatch: log says " + claimed + ", recomputed " + recomputed };
    }
    // Stronger check for built-in bots: replaying seed+bots must reproduce it.
    if (BOT_BY_ID[log.bots[0]] && BOT_BY_ID[log.bots[1]]) {
      var replay = runDuel(log.bots[0], log.bots[1], log.seed);
      if (replay.hash !== claimed) {
        return { ok: false, error: "replay from seed does not reproduce this log" };
      }
    }
    return { ok: true, hash: claimed };
  }

  /* ---------------- leaderboard ----------------
   * Round-robin of all built-in bots: every pair meets in both seat
   * orders (two duels, distinct deterministic seeds; each duel itself
   * already swaps seats between its two legs).
   */
  function runLeaderboard(baseSeed) {
    var rows = {};
    BOTS.forEach(function (bot) {
      rows[bot.id] = {
        botId: bot.id, name: bot.name, played: 0, wins: 0, draws: 0, losses: 0,
        leaguePoints: 0, totalScore: 0, averageScore: 0, ordersWon: 0,
      };
    });
    var matches = [];
    for (var i = 0; i < BOTS.length; i++) {
      for (var j = 0; j < BOTS.length; j++) {
        if (i === j) continue;
        var a = BOTS[i], b = BOTS[j];
        var seed = String(baseSeed) + ":" + a.id + "-vs-" + b.id;
        var log = runDuel(a.id, b.id, seed);
        matches.push({
          seed: seed, bots: [a.id, b.id], totals: log.totalList.slice(),
          winnerBotId: log.winnerBotId, hash: log.hash,
        });
        [a, b].forEach(function (bot, idx) {
          var row = rows[bot.id];
          row.played += 1;
          row.totalScore += log.totalList[idx];
          row.ordersWon += log.legs[0].ordersWon[log.legs[0].seats.indexOf(bot.id)] +
                           log.legs[1].ordersWon[log.legs[1].seats.indexOf(bot.id)];
          if (log.draw) { row.draws += 1; row.leaguePoints += 1; }
          else if (log.winnerBotId === bot.id) { row.wins += 1; row.leaguePoints += 3; }
          else { row.losses += 1; }
        });
      }
    }
    var table = Object.keys(rows).map(function (id) {
      var r = rows[id];
      r.averageScore = r.played ? Math.round((r.totalScore / r.played) * 10) / 10 : 0;
      return r;
    }).sort(function (x, y) {
      return y.leaguePoints - x.leaguePoints ||
             y.averageScore - x.averageScore ||
             x.name.localeCompare(y.name);
    });
    return { baseSeed: String(baseSeed), table: table, matches: matches };
  }

  /* ---------------- version comparison ----------------
   * Version X and version Y each face the same opponents on the same
   * seeds (occupying the same seat role), then every order whose result
   * changed is listed.
   */
  function compareVersions(botXId, botYId, opponentIds, seeds) {
    var perOpponent = opponentIds.map(function (oppId, oi) {
      var seed = String(seeds[oi % seeds.length]);
      var logX = runDuel(botXId, oppId, seed);
      var logY = runDuel(botYId, oppId, seed);
      var changed = [];
      for (var leg = 0; leg < 2; leg++) {
        for (var k = 0; k < ORDERS_PER_DUEL; k++) {
          var ex = logX.legs[leg].events[k];
          var ey = logY.legs[leg].events[k];
          var outcomeX = ex.winnerBotId === botXId ? "version" : ex.winnerBotId === null ? "none" : "opponent";
          var outcomeY = ey.winnerBotId === botYId ? "version" : ey.winnerBotId === null ? "none" : "opponent";
          var bidX = ex.bids[ex.bids[0].botId === botXId ? 0 : 1].bid;
          var bidY = ey.bids[ey.bids[0].botId === botYId ? 0 : 1].bid;
          if (outcomeX !== outcomeY || bidX !== bidY || ex.profit !== ey.profit) {
            changed.push({
              leg: leg, orderIndex: k, size: ex.size, ceiling: ex.ceiling,
              bidX: bidX, bidY: bidY, outcomeX: outcomeX, outcomeY: outcomeY,
              profitX: outcomeX === "version" ? ex.profit : 0,
              profitY: outcomeY === "version" ? ey.profit : 0,
            });
          }
        }
      }
      return {
        opponentId: oppId, seed: seed,
        totalX: logX.totalList[0], totalY: logY.totalList[0],
        opponentTotalX: logX.totalList[1], opponentTotalY: logY.totalList[1],
        resultX: logX.draw ? "draw" : logX.winnerBotId === botXId ? "win" : "loss",
        resultY: logY.draw ? "draw" : logY.winnerBotId === botYId ? "win" : "loss",
        hashX: logX.hash, hashY: logY.hash,
        changedOrders: changed,
      };
    });
    var sum = function (key) {
      return perOpponent.reduce(function (acc, r) { return acc + r[key]; }, 0);
    };
    return {
      botXId: botXId, botYId: botYId, perOpponent: perOpponent,
      totalX: sum("totalX"), totalY: sum("totalY"),
      difference: sum("totalY") - sum("totalX"),
      changedCount: perOpponent.reduce(function (acc, r) { return acc + r.changedOrders.length; }, 0),
    };
  }

  var api = {
    ORDERS_PER_DUEL: ORDERS_PER_DUEL,
    START_CAPACITY: START_CAPACITY,
    COST_PER_UNIT: COST_PER_UNIT,
    BOTS: BOTS,
    getBot: getBot,
    generateOrders: generateOrders,
    judgeBid: judgeBid,
    runDuel: runDuel,
    verifyLog: verifyLog,
    hashLog: hashLog,
    stableStringify: stableStringify,
    runLeaderboard: runLeaderboard,
    compareVersions: compareVersions,
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.BotArena = api;
})(typeof window !== "undefined" ? window : globalThis);
