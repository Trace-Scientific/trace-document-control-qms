import {describe,it,expect} from "vitest";
import {nextQaStatus,qaTransitionPermission,transitionInput} from "./plan-lifecycle";
describe("QA lifecycle",()=>{
 it("supports review, return and approval",()=>{expect(nextQaStatus("DRAFT","SUBMIT")).toBe("IN_REVIEW");expect(nextQaStatus("IN_REVIEW","RETURN")).toBe("DRAFT");expect(nextQaStatus("IN_REVIEW","APPROVE")).toBe("APPROVED");});
 it("prevents bypass and reopening",()=>{expect(nextQaStatus("DRAFT","APPROVE")).toBeNull();expect(nextQaStatus("APPROVED","RETURN")).toBeNull();expect(nextQaStatus("CANCELLED","SUBMIT")).toBeNull();});
 it("separates approval permission",()=>{expect(qaTransitionPermission("APPROVE")).toBe("qa.approve");expect(qaTransitionPermission("RETURN")).toBe("qa.approve");expect(qaTransitionPermission("SUBMIT")).toBe("qa.manage");});
 it("requires a reason and version",()=>{expect(transitionInput.safeParse({action:"APPROVE",expectedLockVersion:0,reason:"Reviewed objectives"}).success).toBe(true);expect(transitionInput.safeParse({action:"APPROVE",expectedLockVersion:0,reason:" "}).success).toBe(false);});
});
