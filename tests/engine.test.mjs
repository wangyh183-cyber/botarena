import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const E = require("../game/engine.js");

test("orders: exactly 30, sizes 1-5, ceilings 8-28, cost = 3 x size", () => {
  for (const seed of ["a", "arena-42", "12345", ""]) {
    const orders = E.generateOrders(seed);
    assert.equal(orders.length, 30);
    for (const o of orders) {
      assert.ok(o.size >= 1 && o.size <= 5, `size ${o.size}`);
      assert.ok(o.ceiling >= 8 && o.ceiling <= 28, `ceiling ${o.ceiling}`);
      assert.equal(o.cost, o.size * 3);
      assert.ok(o.ceiling > o.cost, "every order is profitable in principle");
    }
  }
});

test("determinism: same seed + bots produce identical log and hash", () => {
  const a = E.runDuel("taktik-v2", "sparfuchs", "arena-42");
  const b = E.runDuel("taktik-v2", "sparfuchs", "arena-42");
  assert.deepEqual(a, b);
  assert.equal(a.hash, b.hash);
  assert.match(a.hash, /^[0-9a-f]{14}$/);
  const c = E.runDuel("taktik-v2", "sparfuchs", "arena-43");
  assert.notEqual(c.hash, a.hash);
});

test("duel structure: two legs, same orders, seats swapped", () => {
  const log = E.runDuel("marge", "sprint", "swap-check");
  assert.equal(log.legs.length, 2);
  assert.deepEqual(log.legs[0].seats, ["marge", "sprint"]);
  assert.deepEqual(log.legs[1].seats, ["sprint", "marge"]);
  assert.equal(log.legs[0].events.length, 30);
  assert.equal(log.legs[1].events.length, 30);
  for (let i = 0; i < 30; i++) {
    assert.equal(log.legs[0].events[i].size, log.legs[1].events[i].size);
    assert.equal(log.legs[0].events[i].ceiling, log.legs[1].events[i].ceiling);
  }
  assert.equal(log.totalList[0], log.legs[0].score[0] + log.legs[1].score[1]);
  assert.equal(log.totalList[1], log.legs[0].score[1] + log.legs[1].score[0]);
});

test("rules: capacity never negative, winner profit = bid - cost, scores add up", () => {
  for (const seed of ["s1", "s2", "s3", "s4", "s5"]) {
    for (const a of E.BOTS) {
      for (const b of E.BOTS) {
        if (a.id === b.id) continue;
        const log = E.runDuel(a.id, b.id, seed);
        for (const leg of log.legs) {
          let spent = [0, 0];
          for (const ev of leg.events) {
            assert.ok(ev.capacityAfter[0] >= 0 && ev.capacityAfter[1] >= 0);
            if (ev.winnerSeat !== null) {
              assert.equal(ev.profit, ev.bids[ev.winnerSeat].bid - ev.cost);
              spent[ev.winnerSeat] += ev.size;
            } else {
              assert.equal(ev.profit, 0);
            }
            assert.equal(ev.capacityAfter[0], 24 - spent[0]);
            assert.equal(ev.capacityAfter[1], 24 - spent[1]);
            assert.ok(ev.explanation.length > 0);
          }
          assert.equal(leg.score[0], leg.events.at(-1).scoreAfter[0]);
          assert.equal(leg.score[1], leg.events.at(-1).scoreAfter[1]);
        }
      }
    }
  }
});

test("bid judging: validity window and reasons", () => {
  const order = { index: 0, size: 2, ceiling: 14, cost: 6 };
  assert.deepEqual(E.judgeBid(null, order, 24), { bid: null, valid: false, reason: "passed" });
  assert.equal(E.judgeBid(6, order, 24).valid, false); // not above cost
  assert.equal(E.judgeBid(15, order, 24).valid, false); // above ceiling
  assert.equal(E.judgeBid(10.5, order, 24).valid, false); // not integer
  assert.equal(E.judgeBid(10, order, 1).valid, false); // not enough capacity
  assert.equal(E.judgeBid(7, order, 24).valid, true);
  assert.equal(E.judgeBid(14, order, 24).valid, true);
});

test("tie goes to seat 0; invalid bids count as passes; all-pass is a draw", () => {
  const fixed = (id, bid) => ({ id, name: id, bid: () => bid });
  const tie = E.runDuel(fixed("tie-a", 10), fixed("tie-b", 10), "tie-seed");
  for (const leg of tie.legs) {
    for (const ev of leg.events) {
      if (ev.bids[0].valid && ev.bids[1].valid) assert.equal(ev.winnerSeat, 0);
    }
  }
  const passer = { id: "passer", name: "Passer", bid: () => null };
  const draw = E.runDuel(passer, { ...passer, id: "passer-2", name: "Passer 2" }, "draw-seed");
  assert.equal(draw.draw, true);
  assert.deepEqual(draw.totalList, [0, 0]);
  const cheat = { id: "cheat", name: "Cheat", bid: () => 999 };
  const log = E.runDuel(cheat, passer, "cheat-seed");
  assert.deepEqual(log.totalList, [0, 0]);
  assert.match(log.legs[0].events[0].explanation, /above ceiling/);
});

test("built-in bots: at least four, deterministic, never bid invalidly", () => {
  assert.ok(E.BOTS.length >= 4);
  for (const bot of E.BOTS) {
    const log1 = E.runDuel(bot.id, "sprint", "bot-check");
    const log2 = E.runDuel(bot.id, "sprint", "bot-check");
    assert.deepEqual(log1, log2, bot.id);
    for (const leg of log1.legs) {
      for (const ev of leg.events) {
        for (const bid of ev.bids) {
          assert.ok(bid.valid || bid.reason === "passed",
            `${bot.id} produced invalid bid: ${JSON.stringify(bid)}`);
        }
      }
    }
  }
});

test("log verification: genuine log passes, tampered log fails", () => {
  const log = E.runDuel("taktik-v1", "zufall-fix", "verify-me");
  assert.equal(E.verifyLog(log).ok, true);
  const roundTripped = JSON.parse(JSON.stringify(log));
  assert.equal(E.verifyLog(roundTripped).ok, true);
  const tampered = JSON.parse(JSON.stringify(log));
  tampered.totalList[0] += 100;
  assert.equal(E.verifyLog(tampered).ok, false);
  assert.equal(E.verifyLog(null).ok, false);
  assert.equal(E.verifyLog({ version: 99 }).ok, false);
});

test("leaderboard: round-robin both seat orders, points 3/1, averages", () => {
  const { table, matches } = E.runLeaderboard("league-test");
  const n = E.BOTS.length;
  assert.equal(matches.length, n * (n - 1)); // every ordered pair
  assert.equal(table.length, n);
  for (const row of table) {
    assert.equal(row.played, 2 * (n - 1));
    assert.equal(row.wins + row.draws + row.losses, row.played);
    assert.equal(row.leaguePoints, row.wins * 3 + row.draws);
    assert.ok(Math.abs(row.averageScore - row.totalScore / row.played) < 0.06);
  }
  for (let i = 1; i < table.length; i++) {
    assert.ok(table[i - 1].leaguePoints >= table[i].leaguePoints, "sorted by points");
  }
  // Deterministic: same league seed, same table.
  assert.deepEqual(E.runLeaderboard("league-test").table, table);
});

test("version comparison: same opponents/seeds, changed orders listed", () => {
  const result = E.compareVersions(
    "taktik-v1", "taktik-v2",
    ["sprint", "marge", "sparfuchs"],
    ["cmp-1", "cmp-2", "cmp-3"],
  );
  assert.equal(result.perOpponent.length, 3);
  assert.equal(result.difference, result.totalY - result.totalX);
  // Cross-check totals against direct duels on the same seeds.
  const direct = E.runDuel("taktik-v1", "sprint", "cmp-1");
  assert.equal(result.perOpponent[0].totalX, direct.totalList[0]);
  assert.equal(result.perOpponent[0].hashX, direct.hash);
  for (const r of result.perOpponent) {
    for (const c of r.changedOrders) {
      assert.ok(c.leg === 0 || c.leg === 1);
      assert.ok(c.orderIndex >= 0 && c.orderIndex < 30);
    }
  }
  // Identical versions change nothing.
  const same = E.compareVersions("marge", "marge", ["sprint"], ["cmp-1"]);
  assert.equal(same.difference, 0);
  assert.equal(same.changedCount, 0);
});
