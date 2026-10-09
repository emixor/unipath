import { describe, expect, test } from "bun:test";
import { decideSeedAction } from "../src/lib/seed";

/**
 * R18-OPS (deployed-URL round): fresh platform deployments came up with an
 * empty database, leaving every demo door 404. The self-provisioning hook
 * must seed ONLY a genuinely empty database, be disableable, and never
 * touch operator data. A seeded-before marker over an empty database is a
 * data-loss signature — the gate must refuse, not refill.
 */
describe("self-provisioning seed gate", () => {
  test("empty database, no marker → seed", () => {
    expect(decideSeedAction(0, undefined, false)).toBe("seed");
  });

  test("populated database → never touched (marker irrelevant)", () => {
    expect(decideSeedAction(1, undefined, false)).toBe("skip-populated");
    expect(decideSeedAction(12, undefined, true)).toBe("skip-populated");
    expect(decideSeedAction(5000, undefined, false)).toBe("skip-populated");
  });

  test("UNIPATH_BOOT_SEED=false disables provisioning (absolute opt-out)", () => {
    expect(decideSeedAction(0, "false", false)).toBe("skip-disabled");
    expect(decideSeedAction(12, "false", true)).toBe("skip-disabled");
  });

  test("empty database WITH seeded-before marker → refuse (data-loss signature)", () => {
    expect(decideSeedAction(0, undefined, true)).toBe("refuse-marked-empty");
    expect(decideSeedAction(0, "true", true)).toBe("refuse-marked-empty");
  });

  test("any other flag value does not disable", () => {
    expect(decideSeedAction(0, "1", false)).toBe("seed");
    expect(decideSeedAction(0, "", false)).toBe("seed");
  });
});
