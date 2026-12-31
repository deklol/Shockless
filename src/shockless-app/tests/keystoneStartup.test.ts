import assert from "node:assert/strict";
import test from "node:test";
import { latestKeystoneProfile } from "../src/main/clientLibrary.js";

function profile(revision: number, ready = true, movie = "habbo") {
  const versionId = `origins-prod-${revision}-${movie}`;
  return { versionId, profileRoot: versionId, ready };
}

test("startup upgrades a saved older revision numerically and skips incomplete profiles", () => {
  const old = profile(99);
  const current = profile(120);
  assert.equal(latestKeystoneProfile([old, profile(121, false), current], old.profileRoot), current);
  assert.equal(latestKeystoneProfile([profile(121, false)]), undefined);
});

test("startup defaults to standard and respects a prior XL movie choice", () => {
  const xl = profile(120, true, "habbo-xl");
  const old = profile(117, true, "habbo-xl");
  const standard = profile(120);
  const profiles = [xl, old, standard];
  assert.equal(latestKeystoneProfile(profiles), standard);
  assert.equal(latestKeystoneProfile(profiles, old.profileRoot), xl);
});

test("an explicitly selected Director client is left alone", () => {
  const other = { versionId: "release306", profileRoot: "classic", ready: true };
  assert.equal(latestKeystoneProfile([profile(120), other], other.profileRoot), undefined);
});
