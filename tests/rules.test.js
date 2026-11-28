// Unit tests of the pure rules in lib/store.js (no server needed).
import { test } from "node:test";
import assert from "node:assert/strict";
import { digitSum, hasAccess, computedColor, loosePassword, niceToken, BASIC_MINIMUM } from "../lib/store.js";

test("ads in a cell are the sum of its numbers", () => {
  assert.equal(digitSum("2+3"), 5);
  assert.equal(digitSum("12"), 12);
  assert.equal(digitSum("x"), 0);
  assert.equal(digitSum(""), 0);
});

test("access needs the event's number of ads", () => {
  assert.equal(hasAccess("5", "5"), true);
  assert.equal(hasAccess("2+3", "5"), true);
  assert.equal(hasAccess("4", "5"), false);
  assert.equal(hasAccess("9", ""), false, "no number set = nobody has access");
  assert.equal(hasAccess("x", "0"), false);
});

test("automatic colours", () => {
  assert.equal(computedColor(String(BASIC_MINIMUM - 1), "5"), "red");
  assert.equal(computedColor(String(BASIC_MINIMUM), "5"), "none");
  assert.equal(computedColor("2+3", "5"), "green");
  assert.equal(computedColor("x", "5"), "none");
  assert.equal(computedColor("", "5"), "none");
});

test("temporary passwords are matched without case, accents or spaces", () => {
  assert.equal(loosePassword("Väänänen"), "vaananen");
  assert.equal(loosePassword("Aino Virtanen"), "ainovirtanen");
});

test("link tokens are 14 readable characters", () => {
  const token = niceToken(14);
  assert.match(token, /^[abcdefghjkmnpqrstuvwxyz23456789]{14}$/);
  assert.notEqual(token, niceToken(14));
});
