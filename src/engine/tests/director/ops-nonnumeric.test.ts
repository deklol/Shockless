import { afterEach, describe, expect, it } from "vitest";
import * as ops from "../../src/director/ops";

describe("non-numeric strings in arithmetic", () => {
  afterEach(() => ops.setNonNumericStringsCoerce(false));

  it("are a script error by default", () => {
    expect(() => ops.sub("foo\r\r1", 1)).toThrow(/expected a number/);
  });

  it("give 0 before Director 11 (v13's trade window)", () => {
    ops.setNonNumericStringsCoerce(true);
    expect(ops.sub("foo\r\r1", 1)).toBe(-1);
    expect(ops.sub("\r5", 1)).toBe(4);
  });
});
