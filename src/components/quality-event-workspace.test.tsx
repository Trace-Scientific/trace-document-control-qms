import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QualityEventWorkspace } from "./quality-event-workspace";

beforeEach(()=>vi.stubGlobal("React",React));
afterEach(()=>vi.unstubAllGlobals());
describe("personal CAPA navigation",()=>{
  it("opens the existing worklist already filtered to my assigned actions",()=>{
    const markup=renderToStaticMarkup(<QualityEventWorkspace canManage={false} today="2026-12-28" userId="synthetic-user" initialMyCapa/>);
    expect(markup).toContain('id="capa-worklist-heading"');
    expect(markup).toContain('value="mine" selected=""');
    expect(markup).not.toContain("Create event");
  });
  it("keeps the default quality register for ordinary entry",()=>{
    const markup=renderToStaticMarkup(<QualityEventWorkspace canManage={false} today="2026-12-28" userId="synthetic-user"/>);
    expect(markup).not.toContain('id="capa-worklist-heading"');
    expect(markup).toContain("Quality events");
  });
});
