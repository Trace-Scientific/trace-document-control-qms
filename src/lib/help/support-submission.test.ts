import {describe,expect,it,vi} from "vitest";
import {browserFamilyFromUserAgent,sendSupportSubmission,supportSubmissionBody,type SupportSubmissionFields} from "./support-submission";
const id="a8d2e60f-cc0c-4f88-9ceb-b81ac678d120",invoice="4b6d356a-6c93-4d72-9f52-39e2b72bce53",payment="42afbc27-e119-4060-a549-66af19f894d2";
const fields:SupportSubmissionFields={subject:"Receipt question",description:"Please explain this synthetic receipt.",category:"BILLING",priority:"NORMAL",pageContext:"billing",browserFamily:"Chrome",billingInvoiceId:invoice,billingTransaction:{kind:"receipt",id:payment}};
const body=supportSubmissionBody(fields,id);
const response=(status:number,payload:unknown)=>new Response(JSON.stringify(payload),{status});
describe("shared support submission protocol",()=>{
  it("captures exact references and safe diagnostic family without a raw user agent",()=>{
    expect(JSON.parse(body)).toEqual({...fields,submissionKey:id});
    expect(browserFamilyFromUserAgent("Mozilla Chrome/120 Edg/120 Safari/537")).toBe("Edge");
    expect(browserFamilyFromUserAgent("Mozilla Chrome/120 Safari/537")).toBe("Chrome");
    expect(browserFamilyFromUserAgent("Mozilla Firefox/120")).toBe("Firefox");
    expect(browserFamilyFromUserAgent("Mozilla Safari/537")).toBe("Safari");
    expect(browserFamilyFromUserAgent("private custom value")).toBe("Other");
  });
  it.each([200,201])("accepts only a confirmed request response (%s)",async status=>{
    const send=vi.fn<typeof fetch>().mockResolvedValue(response(status,{data:{id}}));
    expect(await sendSupportSubmission(body,send)).toEqual({kind:"confirmed",id});
    expect(send).toHaveBeenCalledWith("/api/help/support-requests",{method:"POST",credentials:"same-origin",cache:"no-store",headers:{"content-type":"application/json"},body});
  });
  it.each([400,403,404,409,422])("reports a definite rejection (%s)",async status=>{
    const send=vi.fn<typeof fetch>().mockResolvedValue(response(status,{error:"Rejected"}));
    expect(await sendSupportSubmission(body,send)).toEqual({kind:"rejected",status,message:"Rejected"});
  });
  it.each([408,429,500,503])("handles unsuccessful delivery status (%s)",async status=>{
    const send=vi.fn<typeof fetch>().mockResolvedValue(response(status,{}));
    expect((await sendSupportSubmission(body,send)).kind).toBe(status===429?"rejected":"uncertain");
  });
  it("retries an ambiguous result with identical immutable bytes and key",async()=>{
    const send=vi.fn<typeof fetch>().mockRejectedValueOnce(new Error("Lost response")).mockResolvedValueOnce(response(200,{data:{id}}));
    expect(await sendSupportSubmission(body,send)).toEqual({kind:"uncertain"});
    const edited={...fields,description:"A new description"};
    expect(supportSubmissionBody(edited,id)).not.toBe(body);
    expect(await sendSupportSubmission(body,send)).toEqual({kind:"confirmed",id});
    expect(send.mock.calls[0]).toEqual(send.mock.calls[1]);
  });
  it("does not claim success for unreadable or invalid response",async()=>{
    for(const reply of [response(200,{data:{id:"not-a-uuid"}}),new Response("not json",{status:201})]){
      const send=vi.fn<typeof fetch>().mockResolvedValue(reply);
      expect(await sendSupportSubmission(body,send)).toEqual({kind:"uncertain"});
    }
  });
});
