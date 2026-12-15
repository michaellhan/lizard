import { describe, expect, it } from "vitest";
import { icmDemandRefusal } from "./pfIcmOnDemand";

describe("a tournament's preflop solved on demand", () => {
  it("refuses in words what the solve can't take, before asking", () => {
    expect(icmDemandRefusal(6, [20, 20, 20, 20, 20, 20], 0.12)).toBeNull();
    expect(icmDemandRefusal(10, Array(10).fill(20))).toBe("a tournament's preflop is solved for 2 to 9 players");
    expect(icmDemandRefusal(6, [20, 20, 20, 20, 20, 20], 0, true)).toBe("a tournament's preflop is solved without a straddle");
    expect(icmDemandRefusal(3, [1.6, 20, 20], 0.2)).toBe("a stack of 1.6bb is too short to solve: at least 1.5bb after the ante");
    expect(icmDemandRefusal(2, [300, 20])).toBe("the solve takes stacks up to 250bb (one has 300bb)");
    expect(icmDemandRefusal(3, [20, 20])).toBe("every seat needs a stack");
  });
});
