"use client";

import { useEffect, useState } from "react";
import { ApprovalOperations } from "./approval-operations";

type ReviewRow = {
  id: string;
  documentVersionId: string;
  documentNumber: string;
  title: string;
  revisionLabel: string;
  dueAt: string;
  overdue: boolean;
};
type DashboardPayload = {
  capabilities: { canManageReviews: boolean; canReadDocuments: boolean };
  reviews: ReviewRow[];
};
type Section = "periodic" | "overdue" | "assignments";
const sections: { id: Section; label: string }[] = [
  { id: "periodic", label: "Periodic reviews" },
  { id: "overdue", label: "Overdue" },
  { id: "assignments", label: "Approval assignments" },
];

export function ReviewQueueWorkspace({
  active,
  documentLoading,
  onOpenDocument,
}: {
  active: boolean;
  documentLoading: boolean;
  onOpenDocument: (versionId: string) => void;
}) {
  const [section, setSection] = useState<Section>("periodic");
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!active || data) return;
    const controller = new AbortController();
    fetch("/api/workspace/dashboard", { credentials: "same-origin", signal: controller.signal })
      .then(async (response) => {
        const body = await response.json().catch(() => null);
        if (!response.ok || !body?.data) throw new Error(body?.error || "Review queue could not be loaded.");
        if (!controller.signal.aborted) setData(body.data);
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Review queue could not be loaded.");
      });
    return () => controller.abort();
  }, [active, data]);

  if (!active) return null;
  const canManage = data?.capabilities.canManageReviews ?? false;
  const canReadDocuments = data?.capabilities.canReadDocuments ?? false;
  const overdueOnly = section === "overdue";
  const rows = data?.reviews.filter((review) => !overdueOnly || review.overdue) ?? [];

  return <section className="panel documents-panel review-queue-hub">
    <div className="panel-header"><div><h2>Review queue workspace</h2></div></div>
    <nav className="section-nav" aria-label="Review queue sections">
      {sections.filter((item) => item.id !== "assignments" || canManage).map((item) => (
        <button type="button" key={item.id} className={section === item.id ? "active" : ""}
          aria-current={section === item.id ? "page" : undefined} onClick={() => setSection(item.id)}>
          {item.label}
        </button>
      ))}
    </nav>
    {!data && error && <div className="detail-error" role="alert">{error}</div>}
    {section !== "assignments" && <div className="admin-section-stack">
      <div className="section-heading">
        <h3>{overdueOnly ? "Overdue reviews" : "Periodic reviews"}</h3>
        <p>{overdueOnly ? "Periodic reviews that have passed their controlled due date." : "Current effective versions scheduled for periodic review."}</p>
      </div>
      {!data && !error && <p>Loading review queue…</p>}
      {data && !canManage && <div className="permission-state">
        <strong>Review management access required</strong>
        <span>Your account cannot view the organization-wide periodic review queue.</span>
      </div>}
      {canManage && <div className="table-wrap">
        <table>
          <thead><tr><th>Document</th><th>Version</th><th>Review due</th><th>Status</th></tr></thead>
          <tbody>{rows.map((review) => (
            <tr key={review.id}>
              <td>
                {canReadDocuments && review.documentVersionId ? (
                  <button type="button" className="document-link" disabled={documentLoading}
                    onClick={() => onOpenDocument(review.documentVersionId)}>
                    {review.title}
                  </button>
                ) : <strong>{review.title}</strong>}
                <span>{review.documentNumber}</span>
              </td>
              <td>v{review.revisionLabel}</td>
              <td className={review.overdue ? "due" : ""}>{new Date(review.dueAt).toLocaleString()}</td>
              <td>
                <span className={`status ${review.overdue ? "status-review-due" : "status-effective"}`}>
                  <span />{review.overdue ? "Overdue" : "Scheduled"}
                </span>
              </td>
            </tr>
          ))}</tbody>
        </table>
        {!rows.length && <div className="empty-state">
          <strong>{overdueOnly ? "No overdue reviews" : "No outstanding reviews"}</strong>
          <span>{overdueOnly ? "No periodic reviews are currently overdue." : "All current effective versions are within schedule."}</span>
        </div>}
      </div>}
    </div>}
    {section === "assignments" && canManage && <ApprovalOperations embedded />}
  </section>;
}
