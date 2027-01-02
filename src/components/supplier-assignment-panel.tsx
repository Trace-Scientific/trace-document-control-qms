"use client";
import type { FormEvent } from "react";
import type { SupplierAssignmentDetail } from "@/lib/inventory/supplier-qualification-assignment";

export function SupplierAssignmentPanel({assignment,active,canManage,disabled,onSubmit}:{assignment:SupplierAssignmentDetail|null;active:boolean;canManage:boolean;disabled:boolean;onSubmit:(event:FormEvent<HTMLFormElement>)=>void}){
  return <section aria-label="Supplier review accountability">
          <h4>Qualification review owner</h4>
          <p>{assignment?.history[0]?assignment.history[0].ownerName+(assignment.history[0].ownerActive?"":" · unavailable; reassignment required"):"Unassigned"}</p>
          <p>Ownership tracks the existing qualification review; it does not grant procurement authority or change purchasing eligibility.</p>
          {canManage&&active&&assignment&&<details className="workspace-disclosure">
            <summary>{assignment.history.length?"Reassign owner":"Assign owner"}</summary>
            <form className="admin-form" onSubmit={onSubmit}>
              <fieldset disabled={disabled}>
                <label>Accountable owner<select name="ownerUserId" required defaultValue="">
                  <option value="">Select active user</option>
                  {assignment.owners.filter(owner=>owner.id!==assignment?.history[0]?.ownerUserId).map(owner=>
                    <option key={owner.id} value={owner.id}>{owner.firstName} {owner.lastName}</option>)}
                </select></label>
                <label>Assignment reason<textarea name="reason" required maxLength={1000}/></label>
                <button type="submit">Record owner assignment</button>
              </fieldset>
            </form>
          </details>}
          {!!assignment?.history.length&&<details className="workspace-disclosure"><summary>Owner assignment history (most recent 50)</summary>
            <div className="table-wrap"><table><thead><tr><th>Version</th><th>Owner</th><th>Reason</th><th>Recorded by</th><th>Recorded (UTC)</th></tr></thead>
              <tbody>{assignment.history.map(a=><tr key={a.version}><td>{a.version}</td><td>{a.ownerName}</td><td>{a.reason}</td><td>{a.actorName}</td><td>{new Date(a.recordedAt).toISOString()}</td></tr>)}</tbody></table></div>
          </details>}
        </section>;
}
