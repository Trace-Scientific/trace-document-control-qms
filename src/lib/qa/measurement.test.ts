import {describe,it,expect} from "vitest";
import {calculateQaMeasurement} from "./measurement";
const def={measurementType:"PERCENT",target:2,warningThreshold:3,direction:"LOWER_IS_BETTER"} as const;
describe("QA measurement calculation",()=>{
 it("calculates percentage and classification",()=>expect(calculateQaMeasurement(def,2,100)).toEqual({value:2,classification:"MEETS_TARGET"}));
 it("distinguishes no specimens from zero failures",()=>{expect(calculateQaMeasurement(def,0,0)).toEqual({value:null,classification:"NO_DATA"});expect(calculateQaMeasurement(def,0,100).value).toBe(0);});
 it("rejects invalid counts",()=>{expect(()=>calculateQaMeasurement(def,5,4)).toThrow();expect(()=>calculateQaMeasurement(def,1.5,100)).toThrow();});
 it("classifies warning and outside limit",()=>{expect(calculateQaMeasurement(def,3,100).classification).toBe("WARNING");expect(calculateQaMeasurement(def,4,100).classification).toBe("OUTSIDE_LIMIT");});
});
