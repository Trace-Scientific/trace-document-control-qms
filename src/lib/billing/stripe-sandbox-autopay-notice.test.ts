import {expect,it} from "vitest";
import {classifySandboxAutopayNotice,sandboxNoticeText,sandboxNoticeKind} from "./stripe-sandbox-autopay-notice";
const now=new Date("2026-12-26T00:00:00.000Z"),day=86400000;
const base={dueAt:now,now,invoiceCurrent:true,mandateCurrent:true,outcome:null};
it("classifies only current reminders within seven UTC days and due rehearsals",()=>{
  expect(classifySandboxAutopayNotice(base)).toBe("DUE");
  expect(classifySandboxAutopayNotice({...base,dueAt:new Date(+now+7*day)})).toBe("UPCOMING");
  expect(classifySandboxAutopayNotice({...base,dueAt:new Date(+now+7*day+1)})).toBeNull();
  expect(classifySandboxAutopayNotice({...base,mandateCurrent:false})).toBeNull();
  expect(classifySandboxAutopayNotice({...base,invoiceCurrent:false})).toBeNull();
});
it("describes synthetic terminal outcomes without delivery or real settlement",()=>{
  expect(classifySandboxAutopayNotice({...base,outcome:"FAILED_MANUAL_FALLBACK"})).toBe("FAILED");
  expect(classifySandboxAutopayNotice({...base,outcome:"SIMULATED_SUCCESS"})).toBe("SUCCESS");
  expect(classifySandboxAutopayNotice({...base,outcome:"SIMULATED_SUCCESS",invoiceCurrent:false})).toBeNull();
  expect(classifySandboxAutopayNotice({...base,outcome:"CANCELLED",invoiceCurrent:false,mandateCurrent:false})).toBe("CANCELLED");
  for(const kind of sandboxNoticeKind.options)expect(sandboxNoticeText(kind,"SYNTHETIC-INVOICE",1200,now)).toContain("NOT SENT / NO CHARGE");
});
