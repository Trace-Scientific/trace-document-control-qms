import {describe,it,expect} from "vitest";
import {classifyIndicator} from "./indicator-input";
describe("QA indicator thresholds",()=>{
 it("classifies lower-is-better boundaries",()=>{expect(classifyIndicator(2,2,4,"LOWER_IS_BETTER")).toBe("MEETS_TARGET");expect(classifyIndicator(4,2,4,"LOWER_IS_BETTER")).toBe("WARNING");expect(classifyIndicator(5,2,4,"LOWER_IS_BETTER")).toBe("OUTSIDE_LIMIT");});
 it("classifies higher-is-better boundaries",()=>{expect(classifyIndicator(95,95,90,"HIGHER_IS_BETTER")).toBe("MEETS_TARGET");expect(classifyIndicator(90,95,90,"HIGHER_IS_BETTER")).toBe("WARNING");expect(classifyIndicator(89,95,90,"HIGHER_IS_BETTER")).toBe("OUTSIDE_LIMIT");});
 it("rejects invalid values and reversed thresholds",()=>{expect(classifyIndicator(NaN,2,4,"LOWER_IS_BETTER")).toBe("INVALID");expect(classifyIndicator(1,4,2,"LOWER_IS_BETTER")).toBe("INVALID");});
});
