import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import { RecordRetentionPanel,retentionLabels,retentionBlock } from "./record-retention-panel";
import { RetentionAdministration } from "./retention-administration";

describe("record retention workflow",()=>{
  beforeEach(()=>vi.stubGlobal("React",React));afterEach(()=>vi.unstubAllGlobals());
  it("distinguishes no policy from elapsed policy and blocks held/retained archive actions",()=>{
    expect(retentionLabels.NO_POLICY).toBe("No matching active policy");
    expect(retentionLabels.ELIGIBLE).toBe("Recorded policy period elapsed");
    expect(retentionBlock("HELD")).toBe(true);expect(retentionBlock("RETAINED")).toBe(true);
    expect(retentionBlock("NO_POLICY")).toBe(false);expect(retentionBlock("ELIGIBLE")).toBe(false);
  });
  it("loads exact record details before showing hold mutation controls",()=>{
    const html=renderToStaticMarkup(<RecordRetentionPanel recordId="selected" disabled={false} onChange={vi.fn()}/>);
    expect(html).toContain("Loading record retention");expect(html).not.toContain("Place legal hold on this record");
  });
  it("uses a normal document tool launcher rather than overlapping fixed buttons",()=>{
    const html=renderToStaticMarkup(<RetentionAdministration/>);
    expect(html).toContain("Retention &amp; legal holds");expect(html).not.toContain("position:fixed");
  });
});
