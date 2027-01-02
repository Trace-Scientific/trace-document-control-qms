import {describe,it,expect} from "vitest";
import {periodicReviewNotificationTarget} from "./periodic-review-navigation";
const taskId="11111111-1111-4111-8111-111111111111";
const payload={reviewTaskId:taskId};
describe("periodic review notifications reuse the exact governed queue",()=>{
  it("routes direct assignments only to the personal queue",()=>{
    expect(periodicReviewNotificationTarget("DOCUMENT_PERIODIC_REVIEW_ASSIGNED",payload,{personal:true,organization:true})).toEqual({taskId,section:"mine"});
    expect(periodicReviewNotificationTarget("DOCUMENT_PERIODIC_REVIEW_ASSIGNED",payload,{personal:false,organization:true})).toBeNull();
  });
  it.each(["DOCUMENT_REVIEW_DUE_SOON","DOCUMENT_REVIEW_OVERDUE"])("routes %s to management or personal queues according to current authority",template=>{
    expect(periodicReviewNotificationTarget(template,payload,{personal:true,organization:true})).toEqual({taskId,section:"periodic"});
    expect(periodicReviewNotificationTarget(template,payload,{personal:false,organization:true})).toEqual({taskId,section:"periodic"});
    expect(periodicReviewNotificationTarget(template,payload,{personal:true,organization:false})).toEqual({taskId,section:"mine"});
    expect(periodicReviewNotificationTarget(template,payload,{personal:false,organization:false})).toBeNull();
  });
  it.each([null,[],{}, {reviewTaskId:"../other"},{reviewTaskId:111},{documentVersionId:taskId}])("rejects malformed or unrelated payload %j",invalid=>{
    expect(periodicReviewNotificationTarget("DOCUMENT_REVIEW_OVERDUE",invalid,{personal:true,organization:true})).toBeNull();
  });
  it("does not reinterpret unrelated notification templates",()=>{
    expect(periodicReviewNotificationTarget("DOCUMENT_REVIEW_ASSIGNED",payload,{personal:true,organization:true})).toBeNull();
  });
});
