"use client";

import { ReviewDecisionForm } from "./review-decision-form";
import { ReviewAssignmentActions, type ReviewAssignmentCommand, type ReviewAssignmentResult } from "./review-assignment-actions";
import { DocumentRevisionAttachment } from "./document-revision-attachment";
import type { DocumentDetailVersion } from "@/lib/documents/query";
import { reviewOutcomeMessage } from "../lib/documents/review-outcome-message";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Icon, type IconName } from "./icon";
import {
  filterDashboardDocuments,
  summarizeOperationalData,
} from "@/lib/documents/dashboard";
import { diffLines } from "@/lib/documents/diff";
import { AccessAdministration } from "./access-administration";
import { ControlledFiles } from "./controlled-files";
import {DocumentFolderDetail} from "./document-folder-detail";
import {DraftFolderField} from "./draft-folder-field";
import {DocumentFolderNavigation} from "./document-folder-navigation";
import {DocumentRegisterDownload} from "./document-register-download";
import {documentLibraryParams} from "@/lib/documents/library-scope";
import {allDocuments,unfiledDocuments,type FolderSelection} from "@/lib/folders/library-tree";
import { DocumentsContentTabs, type DocumentContentSection } from "./documents-content-tabs";
import { AcknowledgmentDistribution } from "./acknowledgment-distribution";
import { AcknowledgmentOversight } from "./acknowledgment-oversight";
import { periodicReviewNotificationTarget } from "@/lib/notifications/periodic-review-navigation";
import { ReviewQueueWorkspace, type ReviewQueueJump, type ReviewQueueSection } from "./review-queue-workspace";
import { DashboardVisibilityGate } from "./dashboard-visibility-gate";
import { supportRequestNotificationUrl } from "@/lib/help/support-request-notification";
import { reviewFollowUpNotificationUrl } from "@/lib/audits/management-review-workspace";

type ApiStatus =
  | "DRAFT"
  | "IN_REVIEW"
  | "APPROVED"
  | "EFFECTIVE"
  | "SUPERSEDED"
  | "RETIRED";
type Status =
  | "Draft"
  | "In review"
  | "Approved"
  | "Effective"
  | "Superseded"
  | "Retired"
  | "Review due";
type DocumentRow = {
  versionId?: string;
  id: string;
  title: string;
  type: string;
  version: string;
  status: Status;
  owner: string;
  effective: string;
  due: string;
};
type DocumentTypeOption = { id: string; code: string; name: string };
type DocumentApiRow = {
  id: string;
  documentNumber: string;
  title: string;
  type: string;
  revisionLabel: string;
  status: ApiStatus;
  owner: string;
  effectiveAt: string | null;
  reviewDueAt: string | null;
};
type DocumentPage = {
  items: DocumentApiRow[];
  nextCursor: string | null;
  types: DocumentTypeOption[];
};
type ReviewRow = {
  id: string;
  documentNumber: string;
  title: string;
  revisionLabel: string;
  dueAt: string;
  overdue: boolean;
};
type NotificationRow = {
  id: string;
  templateKey: string;
  topicKey?: string | null;
  payload: unknown;
  sentAt: string | null;
  readAt: string | null;
};
type FailureRow = {
  id: string;
  status: string;
  attempts: number;
  lastError: string | null;
  availableAt: string;
};
type DetailVersion = {
  id: string;
  documentId: string;
  documentNumber: string;
  title: string;
  type: string;
  versionNumber: number;
  revisionLabel: string;
  status: ApiStatus;
  lockVersion: number;
  owner: string;
  contentText: string | null;
  contentHash: string;
  file: DocumentDetailVersion["file"];
  changeSummary: string;
  effectiveAt: string | null;
  reviewDueAt: string | null;
  createdAt: string;
};
type ReviewAssignment = {
  id: string;
  stepKey: string;
  versionId: string;
  status: string;
  dueAt: string | null;
  decision: string | null;
  comments: string | null;
  assignee: { id: string; name: string } | null;
  createdAt: string;
};
type DocumentDetail = {
  selected: DetailVersion;
  versions: DetailVersion[];
  assignments: ReviewAssignment[];
  reviewers: Array<{ id: string; name: string }>;
};
type LiveData = {
  organizationId: string;
  userId: string;
  user: { firstName: string; lastName: string; email: string };
  capabilities: {
    canReadDocuments: boolean;
    canExportDocumentRegister?: boolean;
    canDistributeDocuments?: boolean;
    canCreateDocuments: boolean;
    canSubmitDocuments: boolean;
    canReviewDocuments: boolean;
    canApproveDocuments: boolean;
    canMakeDocumentsEffective: boolean;
    canManageReviews: boolean;
    canCompletePeriodicReviews: boolean;
    canManageNotifications: boolean;
    canManageAccess: boolean;
  };
  notifications: NotificationRow[];
  reviews: ReviewRow[];
  failures: FailureRow[];
};
type WorkflowTemplate = {
  id: string;
  key: string;
  version: number;
  name: string;
  active: boolean;
  stages: Array<{ name: string; dueDays: number }>;
};
type View = "Documents" | "Review queue" | "Administration";

const initialDocuments: DocumentRow[] = [
  {
    id: "SOP-001",
    title: "Specimen Collection and Handling",
    type: "Standard Operating Procedure",
    version: "4.2",
    status: "Effective",
    owner: "Quality Systems",
    effective: "Aug 12, 2026",
    due: "Aug 12, 2027",
  },
  {
    id: "POL-014",
    title: "Document and Record Control",
    type: "Quality Policy",
    version: "3.0",
    status: "In review",
    owner: "James Ramsey",
    effective: "—",
    due: "Aug 28, 2026",
  },
  {
    id: "WI-032",
    title: "Daily Temperature Monitoring",
    type: "Work Instruction",
    version: "2.1",
    status: "Review due",
    owner: "Laboratory Operations",
    effective: "Sep 3, 2025",
    due: "Sep 3, 2026",
  },
  {
    id: "FRM-022",
    title: "Corrective Action Investigation",
    type: "Controlled Form",
    version: "1.0",
    status: "Draft",
    owner: "Quality Systems",
    effective: "—",
    due: "—",
  },
];
const nav: { label: string; icon: IconName }[] = [
  { label: "Documents", icon: "file" },
  { label: "Review queue", icon: "review" },
  { label: "Administration", icon: "settings" },
];
const statusLabel: Record<ApiStatus, Status> = {
  DRAFT: "Draft",
  IN_REVIEW: "In review",
  APPROVED: "Approved",
  EFFECTIVE: "Effective",
  SUPERSEDED: "Superseded",
  RETIRED: "Retired",
};
const date = (value: string | null) =>
  value
    ? new Intl.DateTimeFormat("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
      }).format(new Date(value))
    : "—";
function StatusBadge({ status }: { status: Status }) {
  return (
    <span
      className={`status status-${status.toLowerCase().replaceAll(" ", "-")}`}
    >
      <span />
      {status}
    </span>
  );
}
function payloadSummary(payload: unknown) {
  if (!payload || typeof payload !== "object")
    return "Quality system notification";
  const p = payload as Record<string, unknown>;
  if (typeof p.supportRequestId === "string" && typeof p.status === "string") {
    return `Support request ${String(p.reference ?? p.supportRequestId.slice(0, 8))} · ${p.status === "ACKNOWLEDGED" ? "Acknowledged" : p.status === "CLOSED" ? "Closed" : p.status}`;
  }
  return typeof p.documentId === "string"
    ? `Document ${p.documentId.slice(0, 8)} · escalation level ${String(p.level ?? 1)}`
    : "Quality system notification";
}
const documentWorkflowNotifications = new Set([
  "DOCUMENT_REVIEW_ASSIGNED",
  "DOCUMENT_REVIEW_STAGE_READY",
  "DOCUMENT_REVIEW_DELEGATED",
  "DOCUMENT_REVIEW_REASSIGNED",
  "DOCUMENT_REVIEW_ASSIGNMENT_OVERDUE",
  "DOCUMENT_APPROVAL_ASSIGNED",
]);

function workflowNotificationVersionId(item: NotificationRow) {
  const { payload } = item;
  if (!documentWorkflowNotifications.has(item.templateKey) || !payload || typeof payload !== "object") return null;
  const versionId = "documentVersionId" in payload ? payload.documentVersionId : null;
  return typeof versionId === "string" && versionId.trim() ? versionId : null;
}
function mapDocument(row: DocumentApiRow): DocumentRow {
  const mappedStatus =
    row.reviewDueAt &&
    new Date(row.reviewDueAt) < new Date() &&
    row.status === "EFFECTIVE"
      ? "Review due"
      : statusLabel[row.status];
  return {
    versionId: row.id,
    id: row.documentNumber,
    title: row.title,
    type: row.type,
    version: row.revisionLabel,
    status: mappedStatus,
    owner: row.owner,
    effective: date(row.effectiveAt),
    due: date(row.reviewDueAt),
  };
}

export function DocumentControlDashboard({
  developmentPreview = false,
  trainingHome = false,
  operationalWorkspaces,
  personalActions,
  canReadManagementReviews = false,
  canOpenBilling = false,
  canOpenQa = false,
  initialAdministration,
  initialPeriodicReviewTask,
  initialOrganizationReviews=false,
  initialOrganizationReviewTask,
  initialAcknowledgmentOversight,
  initialDocumentId,
}: Readonly<{ developmentPreview?: boolean; trainingHome?: boolean; operationalWorkspaces?: ReactNode; personalActions?: ReactNode;
  canReadManagementReviews?: boolean; canOpenBilling?: boolean; canOpenQa?: boolean;initialAdministration?:"organization"|"access"; initialPeriodicReviewTask?:string;initialOrganizationReviews?:boolean; initialOrganizationReviewTask?:string; initialAcknowledgmentOversight?:string;initialDocumentId?:string }>) {
  const router = useRouter();
  const [documents, setDocuments] = useState(initialDocuments),
    [documentTypes, setDocumentTypes] = useState<DocumentTypeOption[]>([]),
    [nextCursor, setNextCursor] = useState<string | null>(null),
    [cursor, setCursor] = useState<string | null>(null),
    [cursorHistory, setCursorHistory] = useState<Array<string | null>>([]),
    [documentsLoading, setDocumentsLoading] = useState(false),
    [documentsError, setDocumentsError] = useState("");
  const [focusedDocumentId,setFocusedDocumentId]=useState(initialDocumentId??"");
  const [folderSelection,setFolderSelection]=useState<FolderSelection>(allDocuments);
  const [includeSubfolders,setIncludeSubfolders]=useState(false);
  const [documentResultKey,setDocumentResultKey]=useState(""),[documentErrorKey,setDocumentErrorKey]=useState("");
  const [query, setQuery] = useState(""),
    [filter, setFilter] = useState("ALL"),
    [dialog, setDialog] = useState(false),
    [submitting, setSubmitting] = useState(false),
    [mobileNav, setMobileNav] = useState(false),
    [notice, setNotice] = useState(""),
    [view, setView] = useState<View>((initialPeriodicReviewTask||initialOrganizationReviews||initialOrganizationReviewTask)?"Review queue":initialAdministration?"Administration":"Documents"),
    [live, setLive] = useState<LiveData | null>(null),
    [inboxOpen, setInboxOpen] = useState(false),
    [loading, setLoading] = useState(true),
    [documentReload, setDocumentReload] = useState(0);
  const [detail, setDetail] = useState<DocumentDetail | null>(null),
    [detailLoading, setDetailLoading] = useState(false),
    [detailError, setDetailError] = useState(""),
    [reviewAssignmentNotice, setReviewAssignmentNotice] = useState(""),
    [compareId, setCompareId] = useState(""),
    [approvalOpen, setApprovalOpen] = useState(false),
    [showApprovalPassword, setShowApprovalPassword] = useState(false),
    [revisionOpen, setRevisionOpen] = useState(false),
    [templates, setTemplates] = useState<WorkflowTemplate[]>([]),
    [templatesError, setTemplatesError] = useState(""),
    [templateStageCount, setTemplateStageCount] = useState(2);
  const [documentSection, setDocumentSection] = useState<DocumentContentSection>("library");
  const [showReadNotifications, setShowReadNotifications] = useState(false);
  const [readingNotificationIds, setReadingNotificationIds] = useState<string[]>([]);
  const [openingNotificationId, setOpeningNotificationId] = useState<string | null>(null);
  const [inboxError, setInboxError] = useState("");
  const [reviewSection, setReviewSection] = useState<ReviewQueueSection | null>(initialPeriodicReviewTask?"mine":(initialOrganizationReviews||initialOrganizationReviewTask)?"periodic":null);
  const [personalReviewJump, setReviewQueueJump] = useState<ReviewQueueJump | null>(initialPeriodicReviewTask?{taskId:initialPeriodicReviewTask,section:"mine"}:initialOrganizationReviewTask?{taskId:initialOrganizationReviewTask,section:"periodic"}:null);
  const [documentSearchJump, setDocumentSearchJump] = useState(0);
  const [notificationDetailJump, setNotificationDetailJump] = useState(0);
  const [uploadFocusRequest, setUploadFocusRequest] = useState(0);
  const [draftError, setDraftError] = useState("");
  const [draftFolder,setDraftFolder]=useState<FolderSelection>(unfiledDocuments),[draftFolderReady,setDraftFolderReady]=useState(true);
  const [draftNeedsRefresh, setDraftNeedsRefresh] = useState(false);
  const [attachmentDraft, setAttachmentDraft] = useState<Pick<DetailVersion, "id" | "documentNumber" | "title" | "revisionLabel"> | null>(null);
  const uploadInput = useRef<HTMLInputElement>(null);
  const documentSearch = useRef<HTMLInputElement>(null);
  const draftEditor = useRef<HTMLFormElement>(null);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const returningToDraft = useRef(false);
  const addDocumentMenu = useRef<HTMLDetailsElement>(null);
  const myWorkMenu = useRef<HTMLDetailsElement>(null);
  const inboxButton = useRef<HTMLButtonElement>(null);
  const inboxFilter = useRef<HTMLSelectElement>(null);
  const inboxDocumentRequest = useRef<AbortController | null>(null);
  const returnFromNotificationDetail = useRef(false);
  const pageHeading = useRef<HTMLHeadingElement>(null);
  const savingDraft = useRef(false);
  const savingReviewAssignment = useRef(false);

  useEffect(() => {
    if (uploadFocusRequest) uploadInput.current?.focus();
  }, [uploadFocusRequest]);
  useEffect(() => {
    if (personalReviewJump) pageHeading.current?.focus();
  }, [personalReviewJump]);
  useEffect(() => {
    if (documentSearchJump) documentSearch.current?.focus();
  }, [documentSearchJump]);
  useEffect(() => {
    if (inboxOpen) inboxFilter.current?.focus();
  }, [inboxOpen]);
  useEffect(() => {
    if (notificationDetailJump) detailHeading.current?.focus();
  }, [notificationDetailJump]);
  useEffect(() => {
    if (detail && documentSection === "library" && returningToDraft.current) {
      returningToDraft.current = false;
      detailHeading.current?.focus();
    }
  }, [detail, documentSection]);
  const documentScopeKey=JSON.stringify([live?.organizationId,folderSelection.id,includeSubfolders,focusedDocumentId,query,filter,cursor,documentReload]);
  const documentsPending=Boolean(live?.capabilities.canReadDocuments&&documentResultKey!==documentScopeKey&&documentErrorKey!==documentScopeKey)||documentsLoading;
  const scopedError=documentErrorKey===documentScopeKey?documentsError:"";
  const visible = useMemo(
    () =>
      live
        ? documentResultKey===documentScopeKey&&!scopedError?documents:[]
        : focusedDocumentId ? [] : filterDashboardDocuments(
            documents,
            query,
            filter === "ALL"
              ? "All documents"
              : statusLabel[filter as ApiStatus],
          ),
    [documents, query, filter, live,documentResultKey,documentScopeKey,scopedError,focusedDocumentId],
  );
  const summary = summarizeOperationalData({
      notifications: live?.notifications ?? [],
      reviews: live?.reviews ?? [],
      failures: live?.failures ?? [],
    }),
    unread = summary.unread,
    overdue = summary.overdue;
  const deliveryFailures = live?.capabilities.canManageNotifications ? summary.failures : 0;
  const updateOrganizationReviews = useCallback((organizationId: string, reviews: ReviewRow[]) => {
    setLive(current => current?.organizationId === organizationId ? { ...current, reviews } : current);
  }, []);
  const initials = live ? `${live.user.firstName[0] ?? ""}${live.user.lastName[0] ?? ""}` : "";
  const canOpenPersonalReviews = !trainingHome && live?.capabilities.canCompletePeriodicReviews;
  const visibleNotifications = live?.notifications.filter(item => showReadNotifications || !item.readAt) ?? [];

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.replace("/login");
    router.refresh();
  }

  useEffect(() => {
    let active = true;
    fetch("/api/workspace/dashboard", { credentials: "same-origin" })
      .then(async (response) => (response.ok ? response.json() : null))
      .then((body) => {
        if (active && body?.data) setLive(body.data);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    if (view !== "Administration" || !live?.capabilities.canManageReviews)
      return;
    loadTemplates();
  }, [view, live?.capabilities.canManageReviews]);
  async function loadTemplates() {
    setTemplatesError("");
    const response = await fetch("/api/documents/workflow/templates"),
      body = await response.json().catch(() => null);
    if (response.ok) setTemplates(body.data);
    else setTemplatesError(body?.error || "Workflow templates could not be loaded.");
  }
  useEffect(() => {
    if (!live?.capabilities.canReadDocuments) return;
    const controller = new AbortController(),
      timer = setTimeout(() => {
        setDocumentsLoading(true);
        setDocumentsError("");
        const params = documentLibraryParams({folderId:folderSelection.id,documentId:focusedDocumentId,query,filter,includeSubfolders});
        params.set("limit","25");
        if (cursor) params.set("cursor", cursor);
        fetch(`/api/documents?${params}`, {
          credentials: "same-origin",
          cache:"no-store",
          signal: controller.signal,
        })
          .then(async (response) => {
            const body = await response.json();
            if (!response.ok)
              throw new Error(body.error || "Unable to load documents");
            return body.data as DocumentPage;
          })
          .then((page) => {
            if (controller.signal.aborted) return;
            setDocumentResultKey(documentScopeKey);setDocumentErrorKey("");
            setDocuments(page.items.map(mapDocument));
            setDocumentTypes(page.types);
            setNextCursor(page.nextCursor);
          })
          .catch((error) => {
            if (!controller.signal.aborted && error instanceof Error){
              setDocumentErrorKey(documentScopeKey);setDocumentsError("Controlled documents could not be loaded.");setNextCursor(null);
            }
          })
          .finally(() => {
            if (!controller.signal.aborted) setDocumentsLoading(false);
          });
      }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [
    live?.capabilities.canReadDocuments,
    documentScopeKey,folderSelection.id,includeSubfolders,focusedDocumentId,
    query,
    filter,
    cursor,
    documentReload,
  ]);
  const selectDocumentFolder=useCallback((folder:FolderSelection)=>{
    setFolderSelection(folder);
    if(folderSelection.id!==folder.id){setIncludeSubfolders(false);setCursor(null);setCursorHistory([]);setNextCursor(null);}
  },[folderSelection.id]);
  const changeFolderScope=useCallback((value:boolean)=>{
    setIncludeSubfolders(value);setCursor(null);setCursorHistory([]);setNextCursor(null);
  },[]);
  const foldersChanged=useCallback(()=>{
    setDocumentReload(n=>n+1);setCursor(null);setCursorHistory([]);setNextCursor(null);
  },[]);
  function resetDocumentQuery(nextQuery?: string, nextFilter?: string) {
    if (nextQuery !== undefined) setQuery(nextQuery);
    if (nextFilter !== undefined) setFilter(nextFilter);
    setCursor(null);
    setCursorHistory([]);
    setNextCursor(null);
  }
  async function loadDetail(versionId: string, options?: {
    signal?: AbortSignal;
    onError?: (message: string) => void;
  }) {
    const reportError = options?.onError ?? setDetailError;
    setDetailLoading(true);
    setDetailError("");
    try {
      const response = await fetch(`/api/documents/${encodeURIComponent(versionId)}`, {
        credentials: "same-origin",
        signal: options?.signal,
      });
      const body = await response.json().catch(() => null);
      if (options?.signal?.aborted) return false;
      if (!response.ok || !body?.data) {
        reportError(body?.error || "Unable to load document detail");
        return false;
      }
      setDetail(body.data);
      setCompareId(
        body.data.versions.find((row: DetailVersion) => row.id !== versionId)
          ?.id || "",
      );
      return true;
    } catch {
      if (!options?.signal?.aborted) reportError("Unable to load document detail");
      return false;
    } finally {
      setDetailLoading(false);
    }
  }
  async function runCommand(
    command: "SUBMIT" | "MAKE_EFFECTIVE",
    reason?: string,
  ) {
    if (!detail || submitting) return;
    const revisionId = detail.selected.id;
    if (command === "MAKE_EFFECTIVE" && (detail.selected.status !== "APPROVED" || detail.selected.effectiveAt)) return;
    setDetailError("");
    setSubmitting(true);
    const response = await fetch("/api/documents/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          operation: "TRANSITION",
          versionId: detail.selected.id,
          command,
          expectedLockVersion: detail.selected.lockVersion,
          reason,
        }),
      }).catch(() => null),
      body = await response?.json().catch(() => null);
    setSubmitting(false);
    if (!response || response.status >= 500 || (response.ok && !body?.data)) {
      setDetailError("Lifecycle outcome could not be confirmed. Reopen the revision and verify its status before retrying.");
      return;
    }
    if (!response.ok) {
      setDetailError(body?.error || "The lifecycle action failed.");
      return;
    }
    await loadDetail(revisionId);
    setDocumentReload((value) => value + 1);
    setNotice(
      command === "MAKE_EFFECTIVE" ? "Revision made effective. Use acknowledgment distribution to assign employees who must read it." : "Document submitted with audit evidence.",
    );
  }
  function browseDetailFolder(folder:FolderSelection) {
    if(!detail||submitting||detailLoading||savingReviewAssignment.current)return;
    const fields=detail.selected.status==="DRAFT"&&draftEditor.current&&new FormData(draftEditor.current);
    if(fields&&(fields.get("detailContent")!==(detail.selected.contentText??"")||fields.get("detailSummary")!==detail.selected.changeSummary)){
      setDetailError("Save your draft edits before browsing the folder.");return;
    }
    setDetail(null);setDetailError("");setApprovalOpen(false);setRevisionOpen(false);setReviewAssignmentNotice("");
    returnFromNotificationDetail.current=false;
    setAttachmentDraft(null);setFocusedDocumentId("");selectDocumentFolder(folder);setIncludeSubfolders(false);resetDocumentQuery("","ALL");
    setDocumentSection("library");setView("Documents");setDocumentSearchJump(value=>value+1);
  }
  function openFilesForDraft() {
    if (!detail || submitting || detail.selected.status !== "DRAFT") return;
    const fields = draftEditor.current && new FormData(draftEditor.current);
    if (fields && (fields.get("detailContent") !== (detail.selected.contentText ?? "") ||
      fields.get("detailSummary") !== detail.selected.changeSummary)) {
      setDetailError("Save your draft edits before opening controlled files.");
      return;
    }
    setAttachmentDraft(detail.selected);
    setDocumentSection("files");
    setDetail(null);
    setDetailError("");
    setUploadFocusRequest(value => value + 1);
  }

  async function returnToAttachmentDraft(versionId: string) {
    if (returningToDraft.current || detailLoading) return;
    returningToDraft.current = true;
    if (!await loadDetail(versionId)) {
      returningToDraft.current = false;
      setNotice("Unable to reopen the draft. Try returning again.");
      return;
    }
    setNotice("");
    setAttachmentDraft(null);
    setDocumentSection("library");
  }

  async function saveDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!detail) return;
    const form = new FormData(event.currentTarget);
    setSubmitting(true);
    const response = await fetch("/api/documents/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          operation: "UPDATE_DRAFT",
          versionId: detail.selected.id,
          expectedLockVersion: detail.selected.lockVersion,
          contentText: String(form.get("detailContent")),
          changeSummary: String(form.get("detailSummary")),
        }),
      }),
      body = await response.json().catch(() => null);
    setSubmitting(false);
    if (!response.ok) {
      setDetailError(body?.error || "The draft could not be saved.");
      return;
    }
    await loadDetail(detail.selected.id);
    setDocumentReload((value) => value + 1);
    setNotice("Draft changes were saved, rehashed, and audited.");
  }
  async function approve(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!detail || submitting) return;
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const revisionId = detail.selected.id;
    setSubmitting(true);
    setDetailError("");
    const response = await fetch("/api/documents/signatures/approve", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        versionId: revisionId,
        expectedLockVersion: detail.selected.lockVersion,
        password: String(form.get("password")),
        confirmed: true,
      }),
    }).catch(() => null);
    const body = await response?.json().catch(() => null);
    formElement.reset();
    setShowApprovalPassword(false);
    if (!response || response.status >= 500 || (response.ok && !body?.data)) {
      setApprovalOpen(false);
      setSubmitting(false);
      setDetailError("Signature outcome could not be confirmed. Reopen this revision and verify its status before signing again.");
      return;
    }
    if (!response.ok) {
      setSubmitting(false);
      setDetailError(response.status === 401 ? "Password verification failed or your session expired. Verify your credentials before retrying." : body?.error || "Approval signature failed.");
      return;
    }
    setApprovalOpen(false);
    await loadDetail(revisionId);
    setDocumentReload((value) => value + 1);
    setSubmitting(false);
    setNotice("Approval signature recorded and bound to the document content. Making the revision effective is a separate controlled action.");
  }
  async function createRevision(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!detail) return;
    const form = new FormData(event.currentTarget);
    setSubmitting(true);
    const response = await fetch("/api/documents/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          operation: "CREATE_REVISION",
          sourceVersionId: detail.selected.id,
          revisionLabel: String(form.get("revisionLabel")),
          contentText: String(form.get("revisionContent")),
          changeSummary: String(form.get("revisionSummary")),
        }),
      }),
      body = await response.json().catch(() => null);
    setSubmitting(false);
    if (!response.ok) {
      setDetailError(
        body?.error || "The successor revision could not be created.",
      );
      return;
    }
    setRevisionOpen(false);
    setDocumentReload((value) => value + 1);
    await loadDetail(body.data.id);
    setNotice(
      "Successor revision created from the selected controlled version.",
    );
  }
  async function changeReviewAssignment(taskId: string, command: ReviewAssignmentCommand): Promise<ReviewAssignmentResult> {
    if (!detail || submitting || savingReviewAssignment.current) {
      return { status: "rejected", message: "Wait for the current action to finish." };
    }
    const revisionId = detail.selected.id;
    const correction = command.operation === "CORRECT_LAST_REVIEW";
    const unconfirmed = { status: "check-history", message: "The change could not be confirmed. Reopen the revision and check its review history before retrying." } as const;
    savingReviewAssignment.current = true;
    setSubmitting(true);
    setReviewAssignmentNotice("");
    try {
      const response = await fetch("/api/documents/workflow", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ taskId, ...command }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok && response.status >= 400 && response.status < 500 && response.status !== 408) {
        return { status: "rejected", message: body?.error || "Unable to change the review assignment." };
      }
      if (!response.ok || !body || typeof body !== "object" || Array.isArray(body) ||
        (correction && body.data?.result !== "AWAITING_APPROVAL")) return unconfirmed;
      setDocumentReload(value => value + 1);
      const message = correction
        ? "Review assignment corrected. The designated final approver can now sign."
        : command.operation === "DELEGATE" ? "Review stage delegated." : "Reviewer reassigned.";
      const refreshed = await loadDetail(revisionId);
      setReviewAssignmentNotice(message);
      if (!refreshed) {
        return { status: "check-history", message: "The change was saved. Reopen the revision to see the latest assignments." };
      }
      return { status: "saved" };
    } catch {
      return unconfirmed;
    } finally {
      savingReviewAssignment.current = false;
      setSubmitting(false);
    }
  }
  async function createWorkflowTemplate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget),
      stageNames = form.getAll("templateStageName").map(String),
      dueDays = form.getAll("templateDueDays").map(Number);
    setSubmitting(true);
    const response = await fetch("/api/documents/workflow/templates", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          operation: "CREATE_VERSION",
          key: String(form.get("templateKey")),
          name: String(form.get("templateName")),
          stages: stageNames.map((name, index) => ({ name, dueDays: dueDays[index] })),
        }),
      }),
      body = await response.json().catch(() => null);
    setSubmitting(false);
    if (!response.ok) {
      setTemplatesError(body?.error || "The workflow template could not be created.");
      return;
    }
    event.currentTarget.reset();
    await loadTemplates();
    setNotice("A new immutable workflow-template version was activated.");
  }
  async function setTemplateActive(template: WorkflowTemplate, active: boolean) {
    const reason = window.prompt(active ? "Reason for activation" : "Reason for deactivation");
    if (!reason?.trim()) return;
    setSubmitting(true);
    const response = await fetch("/api/documents/workflow/templates", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ operation: "SET_ACTIVE", templateId: template.id, active, reason }),
    });
    setSubmitting(false);
    if (response.ok) {
      await loadTemplates();
      setNotice(`Workflow template ${active ? "activated" : "deactivated"}.`);
    } else setTemplatesError("The workflow-template state could not be changed.");
  }
  async function decideReview(
    taskId: string,
    decision: "ACCEPT" | "REQUEST_CHANGES",
    comment: string,
  ) {
    if (!detail || submitting || !comment.trim()) return;
    const revisionId = detail.selected.id;
    setSubmitting(true);
    setDetailError("");
    const response = await fetch("/api/documents/workflow", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ operation: "DECIDE", taskId, decision, comment: comment.trim() }),
    }).catch(() => null);
    const body = await response?.json().catch(() => null);
    setSubmitting(false);
    if (!response || response.status >= 500 || (response.ok && !body?.data?.result)) {
      setDetailError("Review outcome could not be confirmed. Reopen the revision and check its review history before retrying.");
      return;
    }
    if (!response.ok) {
      setDetailError(body?.error || "The review decision could not be recorded.");
      return;
    }
    await loadDetail(revisionId);
    setDocumentReload((value) => value + 1);
    setNotice(reviewOutcomeMessage(body.data.result));
  }
  async function monitorWorkflowOverdue() {
    setSubmitting(true);
    const response = await fetch("/api/documents/workflow", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ operation: "MONITOR_OVERDUE" }),
      }),
      body = await response.json().catch(() => null);
    setSubmitting(false);
    setNotice(
      response.ok
        ? `${body.data.created} overdue review notification${body.data.created === 1 ? "" : "s"} queued.`
        : body?.error || "Unable to monitor overdue assignments.",
    );
  }
  function closeDraft() {
    if (savingDraft.current) return;
    setDialog(false);
    addDocumentMenu.current?.querySelector("summary")?.focus();
  }

  async function createDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!live?.capabilities.canCreateDocuments || submitting || savingDraft.current || draftNeedsRefresh||!draftFolderReady) return;
    const form = new FormData(event.currentTarget);
    const documentNumber = String(form.get("number"));
    setDraftError("");
    setNotice("");
    setSubmitting(true);
    savingDraft.current = true;
    const unconfirmed = "The draft save could not be confirmed. Close this form and check the Library before retrying.";
    try {
      const response = await fetch("/api/documents/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          operation: "CREATE_DRAFT",
          documentTypeId: String(form.get("type")),
          documentNumber,
          title: String(form.get("title")),
          versionNumber: 1,
          revisionLabel: "0.1",
          contentText: String(form.get("content")),
          changeSummary: String(form.get("summary")),
          folderId:live.capabilities.canReadDocuments&&draftFolder.id!=="unfiled"?draftFolder.id||null:null,
        }),
      });
      const body = await response.json().catch(() => null);
      if (response.status >= 400 && response.status < 500 && response.status !== 408) {
        setDraftError(body?.error || "The draft could not be created.");
        return;
      }
      if (!response.ok || typeof body?.data?.id !== "string" || !body.data.id) {
        throw new Error(unconfirmed);
      }
      setDialog(false);
      setDocumentSection("library");
      window.dispatchEvent(new CustomEvent("trace-qms:open-controlled-submission", {
        detail: { documentNumber, versionId: body.data.id },
      }));
      selectDocumentFolder(draftFolder.id&&draftFolder.id!=="unfiled"?draftFolder:allDocuments);setFocusedDocumentId("");resetDocumentQuery("", "ALL");
      setDocumentReload(value => value + 1);
      setNotice(`${documentNumber} was saved as draft v0.1. Choose reviewers and a final approver when you’re ready to submit it.`);
    } catch {
      setDraftNeedsRefresh(true);
      setDraftError(unconfirmed);
      setDocumentSection("library");
      setDocumentReload(value => value + 1);
    } finally {
      savingDraft.current = false;
      setSubmitting(false);
    }
  }
  function closeInbox() {
    inboxDocumentRequest.current?.abort();
    setInboxOpen(false);
    inboxButton.current?.focus();
  }

  function openPersonalReviews(taskId: string | null) {
    if (myWorkMenu.current) myWorkMenu.current.open = false;
    closeInbox();
    setReviewSection("mine");
    setView("Review queue");
    setReviewQueueJump({ taskId, section:"mine" });
  }

  function openOrganizationReviews(taskId: string) {
    closeInbox();
    setReviewSection("periodic");
    setView("Review queue");
    setReviewQueueJump({taskId,section:"periodic"});
  }

  async function openNotificationRevision(notificationId: string, versionId: string) {
    if (!live?.capabilities.canReadDocuments || detailLoading || inboxDocumentRequest.current) return;
    const controller = new AbortController();
    inboxDocumentRequest.current = controller;
    setOpeningNotificationId(notificationId);
    setInboxError("");
    try {
      const opened = await loadDetail(versionId, {
        signal: controller.signal,
        onError: () => setInboxError("This document revision could not be opened. Check your access or try again."),
      });
      if (opened) {
        returnFromNotificationDetail.current = true;
        setInboxOpen(false);
        setNotificationDetailJump(value => value + 1);
      }
    } finally {
      inboxDocumentRequest.current = null;
      setOpeningNotificationId(null);
    }
  }

  async function markRead(item: NotificationRow, button: HTMLButtonElement) {
    if (!live || item.readAt || readingNotificationIds.includes(item.id)) return;
    const organizationId = live.organizationId;
    setReadingNotificationIds(ids => [...ids, item.id]);
    setInboxError("");
    try {
      const response = await fetch("/api/notifications", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ operation: "READ", organizationId, notificationId: item.id }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || body?.data?.read !== true) throw new Error("Read was not confirmed");
      if (document.activeElement === button) inboxFilter.current?.focus();
      const readAt = new Date().toISOString();
      setLive(current => current?.organizationId === organizationId ? {
        ...current,
        notifications: current.notifications.map(row => row.id === item.id ? { ...row, readAt } : row),
      } : current);
    } catch {
      setInboxError("Could not mark the notification as read. Try again.");
    } finally {
      setReadingNotificationIds(ids => ids.filter(id => id !== item.id));
    }
  }
  async function requeue(item: FailureRow) {
    if (!live) return;
    const response = await fetch("/api/notifications", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        operation: "REQUEUE",
        organizationId: live.organizationId,
        notificationId: item.id,
      }),
    });
    if (response.ok) {
      setLive(current => current?.organizationId === live.organizationId ? {
        ...current,
        failures: current.failures.filter(row => row.id !== item.id),
      } : current);
      setNotice(
        "Dead-letter notification was requeued and the action was audited.",
      );
    }
  }
  const revisionAssignments = detail?.assignments.filter(item => item.versionId === detail.selected.id) ?? [];
  const outstandingReviews = revisionAssignments.filter(item =>
    item.stepKey.startsWith("REVIEW_") && (item.status === "PENDING" || item.status === "IN_PROGRESS"),
  );
  const finalApproval = revisionAssignments.find(item =>
    item.stepKey === "APPROVAL" && (item.status === "PENDING" || item.status === "IN_PROGRESS"),
  );
  const hasAcceptedReview = revisionAssignments.some(item =>
    item.stepKey.startsWith("REVIEW_") && item.status === "COMPLETED" && item.decision === "ACCEPT",
  );
  const comparison = detail?.versions.find((row) => row.id === compareId);
  const redline =
    detail && comparison
      ? diffLines(
          comparison.contentText ?? "",
          detail.selected.contentText ?? "",
        )
      : [];
  return (
    <div className="app-shell">
      {!trainingHome && <DashboardVisibilityGate activeView={view} />}
      <aside className={`sidebar ${mobileNav ? "sidebar-open" : ""}`}>
        <div className="brand">
          <div className="brand-mark">
            <Icon name="shield" />
          </div>
          <div>
            <strong>TRACE</strong>
            <span>QUALITY SYSTEMS</span>
          </div>
        </div>
        <button
          className="sidebar-close"
          aria-label="Close navigation"
          onClick={() => setMobileNav(false)}
        >
          <Icon name="close" />
        </button>
        <div className="workspace">
          <span>WORKSPACE</span>
          <button>
            Trace Scientific
            <Icon name="chevron" />
          </button>
        </div>
        {!trainingHome && <nav aria-label="Primary navigation">
          {nav.map((item) => (
            <button
              key={item.label}
              className={view === item.label ? "active" : ""}
              onClick={() => {
                setView(item.label as View);
                setMobileNav(false);
              }}
            >
              <Icon name={item.icon} />
              <span>{item.label}</span>
              {item.label === "Review queue" && overdue > 0 && <b>{overdue}</b>}
            </button>
          ))}
          {canOpenQa && <a className="sidebar-nav-link" href="/qa">
            <Icon name="chart" />
            <span>Quality assurance</span>
          </a>}
        </nav>}
        <div className="sidebar-foot">
          {canOpenBilling && <a className="sidebar-billing-link" href="/billing">Billing &amp; subscription</a>}
          <a
            className="sidebar-help-link"
            href={`/help?context=${trainingHome ? "training" : encodeURIComponent(view.toLowerCase().replaceAll(" ", "-"))}`}
          >
            Help Center
          </a>
          <div className="compliance">
            <Icon name="shield" />
            <div>
              <strong>Audit controls active</strong>
              <span>Evidence is append-only</span>
            </div>
          </div>
          <div className="user-card">
            <div className="avatar">{initials}</div>
            <div>
              <strong>{live ? `${live.user.firstName} ${live.user.lastName}` : "Loading account"}</strong>
              <span>{live?.user.email ?? "Authenticated user"}</span>
            </div>
            <button type="button" className="sidebar-sign-out" onClick={logout}>
              Sign out
            </button>
          </div>
        </div>
      </aside>
      <div className="main-column">
        <header className="topbar">
          <button
            className="mobile-menu"
            aria-label="Open navigation"
            onClick={() => setMobileNav(true)}
          >
            <Icon name="menu" />
          </button>
          {!trainingHome && live?.capabilities.canReadDocuments && (view !== "Documents" || documentSection !== "library") && (
            <button type="button" className="document-search-shortcut" aria-label="Find documents" onClick={() => {
              setAttachmentDraft(null);
              selectDocumentFolder(allDocuments);
              setDocumentSection("library");
              setView("Documents");
              setDocumentSearchJump(value => value + 1);
            }}>
              <Icon name="search" />
              <span>Find documents</span>
            </button>
          )}
          {(personalActions || canOpenPersonalReviews) && <details className="my-work-menu" ref={myWorkMenu} onKeyDown={event => {
            if (event.key !== "Escape" || !event.currentTarget.open ||
              (event.target instanceof Element && event.target.closest("dialog"))) return;
            event.preventDefault();
            event.currentTarget.open = false;
            event.currentTarget.querySelector("summary")?.focus();
          }}>
            <summary>My work</summary>
            <nav aria-label="Personal assignments" className="my-work-actions">
              {personalActions}
              {canOpenPersonalReviews && <button type="button" onClick={() => openPersonalReviews(null)}>My periodic reviews</button>}
            </nav>
          </details>}
          <button
            ref={inboxButton}
            type="button"
            className="icon-button"
            aria-label={`${unread} unread notifications`}
            aria-expanded={inboxOpen}
            aria-controls={inboxOpen ? "notification-drawer" : undefined}
            onClick={() => {
              if (inboxOpen) closeInbox();
              else {
                setShowReadNotifications(false);
                setInboxOpen(true);
              }
            }}
          >
            <Icon name="bell" />
            {unread > 0 && <span className="notification-count">{unread}</span>}
          </button>
          <div className="top-avatar">{initials}</div>
        </header>
        {inboxOpen && (
          <aside id="notification-drawer" className="notification-drawer" aria-labelledby="notification-heading" onKeyDown={event => {
            if (event.key === "Escape") {
              event.preventDefault();
              closeInbox();
            }
          }}>
            <div className="drawer-head">
              <div>
                <h2 id="notification-heading">Notifications</h2>
                <p aria-live="polite">{unread} unread</p>
              </div>
              <button
                type="button"
                aria-label="Close notifications"
                onClick={closeInbox}
              >
                <Icon name="close" />
              </button>
            </div>
            <label className="notification-filter">Show
              <select ref={inboxFilter} value={showReadNotifications ? "all" : "unread"}
                onChange={event => setShowReadNotifications(event.target.value === "all")}>
                <option value="unread">Unread</option>
                <option value="all">All recent</option>
              </select>
            </label>
            {inboxError && <p className="notification-error" role="alert">{inboxError}</p>}
            {visibleNotifications.length ? (
              <ul className="notification-list">
                {visibleNotifications.map(item => {
                  const followUpUrl = canReadManagementReviews ? reviewFollowUpNotificationUrl(item.topicKey, item.payload) : null;
                  const supportUrl = supportRequestNotificationUrl(item.templateKey, item.payload);
                  const title = followUpUrl ? "Management review follow-up" : item.templateKey.toLowerCase().replaceAll("_", " ");
                  const saving = readingNotificationIds.includes(item.id);
                  const reviewTarget = periodicReviewNotificationTarget(item.templateKey,item.payload,{
                    personal:Boolean(canOpenPersonalReviews),
                    organization:!trainingHome&&Boolean(live?.capabilities.canReadDocuments&&live?.capabilities.canManageReviews),
                  });
                  const versionId = !trainingHome && live?.capabilities.canReadDocuments ? workflowNotificationVersionId(item) : null;
                  return <li key={item.id} className={`notification-item ${item.readAt ? "" : "unread"}`}>
                    <div>
                      <strong>{title}</strong>
                      {!followUpUrl && item.templateKey !== "DOCUMENT_PERIODIC_REVIEW_ASSIGNED" && <small>{payloadSummary(item.payload)}</small>}
                      <small>{showReadNotifications && (item.readAt ? "Read" : "Unread")}
                        {showReadNotifications && item.sentAt && " · "}
                        {item.sentAt && <time dateTime={item.sentAt}>{date(item.sentAt)}</time>}
                      </small>
                    </div>
                    {(reviewTarget || versionId || followUpUrl || supportUrl || !item.readAt) && <span className="notification-actions">
                      {followUpUrl && <button type="button" onClick={() => {
                        closeInbox();
                        router.push(followUpUrl);
                      }}>Open follow-up</button>}
                      {supportUrl && <button type="button" onClick={() => {
                        closeInbox();
                        router.push(supportUrl);
                      }}>Open support request</button>}
                      {reviewTarget && <button type="button" onClick={() => reviewTarget.section==="mine"?openPersonalReviews(reviewTarget.taskId):openOrganizationReviews(reviewTarget.taskId)}>
                        {reviewTarget.section==="mine"?"Open assigned review":"Open organization review"}</button>}
                      {versionId && <button type="button" aria-disabled={detailLoading}
                        onClick={() => void openNotificationRevision(item.id, versionId)}>
                        {openingNotificationId === item.id ? "Opening revision…" : "Open revision"}
                      </button>}
                      {!item.readAt && <button type="button" aria-disabled={saving}
                        aria-label={`Mark as read: ${title}`}
                        onClick={event => void markRead(item, event.currentTarget)}>
                        {saving ? "Marking as read…" : "Mark as read"}
                      </button>}
                    </span>}
                  </li>;
                })}
              </ul>
            ) : (
              <div className="drawer-empty">
                <Icon name="bell" />
                <strong>{loading ? "Loading your inbox…" : !live ? "Inbox unavailable"
                  : showReadNotifications ? "No recent notifications" : "No unread notifications"}</strong>
              </div>
            )}
          </aside>
        )}
        <main className="workspace-main">
          {developmentPreview && (
            <div className="environment-warning" role="status">
              DEVELOPMENT PREVIEW — SYNTHETIC DATA ONLY — NOT VALIDATED FOR
              REGULATED USE
            </div>
          )}
          {!trainingHome && <>
          <div className="preview-banner">
            <span>
              {live ? "AUTHENTICATED WORKSPACE" : "VALIDATION WORKSPACE"}
            </span>
            {live
              ? "Live tenant-scoped documents, reviews, and notifications"
              : "Demonstration records only — sign in to load live records"}
          </div>
          <div className="page-heading">
            <div>
              <p className="eyebrow">QMS WORKSPACE</p>
              <h1 ref={pageHeading} tabIndex={-1}>{view}</h1>
              <p>
                {view === "Documents"
                  ? "Manage controlled content, approvals, effective versions, and review schedules."
                  : view === "Review queue"
                    ? "Monitor current-version periodic reviews and overdue work."
                    : "Manage your organization, access, workflow templates, and audit history."}
              </p>
            </div>
            {view === "Documents" && live?.capabilities.canCreateDocuments && (
              <details className="document-add-menu" ref={addDocumentMenu}>
                <summary>Add document</summary>
                <div className="document-add-options">
                  <button type="button" onClick={() => {
                    if (addDocumentMenu.current) addDocumentMenu.current.open = false;
                    setDraftError("");
                    setDraftNeedsRefresh(false);
                    const selected=live.capabilities.canReadDocuments&&folderSelection.id?folderSelection:unfiledDocuments;
                    setDraftFolder(selected);setDraftFolderReady(selected.id==="unfiled");
                    setDialog(true);
                  }}>Write a draft</button>
                  {live.capabilities.canReadDocuments && <button type="button" onClick={() => {
                    if (addDocumentMenu.current) addDocumentMenu.current.open = false;
                    setAttachmentDraft(null);
                    setDocumentSection("files");
                    setUploadFocusRequest(value => value + 1);
                  }}>Upload a file</button>}
                </div>
              </details>
            )}
          </div>
          {notice && (
            <div className="notice" role="status">
              <Icon name="check" />
              <span>{notice}</span>
              <button
                aria-label="Dismiss notification"
                onClick={() => setNotice("")}
              >
                <Icon name="close" />
              </button>
            </div>
          )}
          {view === "Documents" && live && (live.capabilities.canManageReviews || deliveryFailures > 0) && (
            <section className="document-workspace-summary" aria-label="Document workspace summary">
              {live.capabilities.canManageReviews && <>
                <div>
                  <h2>Periodic document reviews</h2>
                  <p>{live.reviews.length} open · {overdue} overdue</p>
                </div>
                <button type="button" className="text-button" onClick={() => {
                  setReviewSection("periodic");
                  setReviewQueueJump(null);
                  setView("Review queue");
                }}>View organization reviews</button>
              </>}
              {deliveryFailures > 0 && <p>{deliveryFailures} notification delivery {deliveryFailures === 1 ? "failure" : "failures"}</p>}
            </section>
          )}
          {view === "Documents" && (
            <>
            {initialAcknowledgmentOversight && <AcknowledgmentOversight key={initialAcknowledgmentOversight}
              assignmentId={initialAcknowledgmentOversight} onOpenDocument={loadDetail} documentLoading={detailLoading} />}
            {live?.capabilities.canReadDocuments && <>
              <DocumentsContentTabs section={documentSection} onSelect={section => {
                if (section === "library") setAttachmentDraft(null);
                setDocumentSection(section);
              }} />
              <ControlledFiles canCreate={live.capabilities.canCreateDocuments} hidden={documentSection !== "files"}
                uploadInputRef={uploadInput} draftRevision={documentReload}
                targetDraft={attachmentDraft} onReturnToDraft={returnToAttachmentDraft} onAttachmentChanged={foldersChanged} />
            </>}
            <div className={"document-library-layout"+(live?.capabilities.canReadDocuments?" has-folder-navigation":"")} hidden={documentSection==="files"&&Boolean(live?.capabilities.canReadDocuments)}>
              {live?.capabilities.canReadDocuments&&<DocumentFolderNavigation key={live.organizationId} organizationId={live.organizationId} selection={folderSelection}
                canManage={live.capabilities.canCreateDocuments} revision={documentReload} onSelect={selectDocumentFolder} onChanged={foldersChanged}
                includeSubfolders={includeSubfolders} onIncludeSubfolders={changeFolderScope}/>}
            <section className="panel documents-panel" id="controlled-document-library">
              <div className="panel-header">
                <div>
                  <h2>{folderSelection.id?folderSelection.label:"Controlled documents"}</h2>
                  <p>
                    {live
                      ? folderSelection.id?(includeSubfolders?"Matching revisions in this folder and its subfolders":"Matching revisions in this folder"):"Matching tenant-scoped controlled revisions"
                      : "Demonstration current and in-process versions"}
                  </p>
                </div>
              </div>
              {live?.capabilities.canExportDocumentRegister&&<DocumentRegisterDownload key={documentScopeKey} params={documentLibraryParams({folderId:folderSelection.id,documentId:focusedDocumentId,query,filter,includeSubfolders}).toString()} disabled={documentsPending||!!scopedError}/>}
              {live?.capabilities.canReadDocuments&&focusedDocumentId&&<div className="notice" role="status"><strong>Linked document</strong><p>Showing revisions of the exact document from your report. Clear the linked document to browse the full library.</p><button type="button" className="secondary-button" onClick={()=>{setFocusedDocumentId("");resetDocumentQuery("","ALL");documentSearch.current?.focus();}}>Clear linked document</button></div>}
              {(!live || live.capabilities.canReadDocuments) && <div className="toolbar document-library-toolbar">
                <div className="table-search">
                  <Icon name="search" />
                  <input
                    ref={documentSearch}
                    type="search"
                    value={query}
                    maxLength={100}
                    onChange={(e) =>
                      resetDocumentQuery(e.target.value, undefined)
                    }
                    placeholder="Search title, number, or type"
                    aria-label="Search documents"
                  />
                </div>
                <select
                  value={filter}
                  onChange={(e) =>
                    resetDocumentQuery(undefined, e.target.value)
                  }
                  aria-label="Filter by status"
                >
                  <option value="ALL">All revisions</option>
                  {live&&<option value="CURRENT">Current and in-process</option>}
                  {live&&<option value="REVIEW_DUE">Review date passed</option>}
                  <option value="EFFECTIVE">Effective</option>
                  <option value="IN_REVIEW">In review</option>
                  <option value="APPROVED">Approved</option>
                  <option value="DRAFT">Draft</option>
                  <option value="SUPERSEDED">Superseded</option>
                  <option value="RETIRED">Retired</option>
                </select>
                {(query !== "" || filter !== "ALL") && (
                  <button className="document-filter-clear" type="button" onClick={() => {
                    resetDocumentQuery("", "ALL");
                    documentSearch.current?.focus();
                  }}>Clear search and filters</button>
                )}
              </div>}
              {live&&filter==="REVIEW_DUE"&&<p className="folder-count-note">Effective revisions with a recorded review date before now. Use Review queue for assignment and completion status.</p>}
              {scopedError && (
                <div className="permission-state">
                  <Icon name="shield" />
                  <strong>Documents unavailable</strong>
                  <span>{scopedError}</span>
                </div>
              )}
              {live && !live.capabilities.canReadDocuments ? (
                <div className="permission-state">
                  <Icon name="shield" />
                  <strong>Document access required</strong>
                  <span>
                    Your account cannot view controlled document versions.
                  </span>
                </div>
              ) : (
                <>
                  <div className="table-wrap" aria-busy={documentsPending}>
                    <table className="controlled-document-table">
                      <thead>
                        <tr>
                          <th>Document</th>
                          <th>Status</th>
                          <th>Version</th>
                          <th>Owner</th>
                          <th>Effective</th>
                          <th>Review due</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visible.map((document) => (
                          <tr key={`${document.id}-${document.version}`}>
                            <td>
                              <button
                                className="document-link"
                                disabled={!document.versionId}
                                onClick={() =>
                                  document.versionId &&
                                  loadDetail(document.versionId)
                                }
                              >
                                {document.title}
                              </button>
                              <span>
                                {document.id} · {document.type}
                              </span>
                            </td>
                            <td>
                              <StatusBadge status={document.status} />
                            </td>
                            <td>v{document.version}</td>
                            <td>{document.owner}</td>
                            <td>{document.effective}</td>
                            <td
                              className={
                                document.status === "Review due" ? "due" : ""
                              }
                            >
                              {document.due}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {!documentsPending && !scopedError && !visible.length && (
                      <div className="empty-state">
                        <Icon name="file" />
                        <strong>No documents found</strong>
                        <span>{focusedDocumentId?"No revisions of the linked document are available within these filters.":folderSelection.id?(includeSubfolders?"This folder and its subfolders have no matching revisions. Try a different folder or filter.":"This folder has no matching revisions. Try a different folder or filter."):"Adjust the search or status filter."}</span>
                      </div>
                    )}
                  </div>
                  {live && (
                    <div className="table-footer">
                      <span>
                        {documentsPending
                          ? "Loading controlled documents…"
                          : scopedError?"Documents unavailable":`${visible.length} result${visible.length === 1 ? "" : "s"} on this page`}
                      </span>
                      <div>
                        <button
                          disabled={!cursor || documentsPending||!!scopedError}
                          onClick={() => {
                            const history = [...cursorHistory];
                            setCursor(history.pop() ?? null);
                            setCursorHistory(history);
                          }}
                        >
                          Previous
                        </button>
                        <button
                          disabled={!nextCursor || documentsPending||!!scopedError}
                          onClick={() => {
                            setCursorHistory((history) => [...history, cursor]);
                            setCursor(nextCursor);
                          }}
                        >
                          Next
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </section>
            </div>
            </>
          )}
          <ReviewQueueWorkspace
            active={view === "Review queue"}
            selectedSection={reviewSection}
            onSelectSection={section=>{setReviewQueueJump(null);setReviewSection(section);}}
            onOpenPersonalReview={openPersonalReviews}
            onOrganizationReviewsLoaded={updateOrganizationReviews}
            personalReviewJump={personalReviewJump}
            documentLoading={detailLoading}
            onOpenDocument={loadDetail}
          />
          {view === "Administration" && (
            <div className="admin-stack">
            {live?.capabilities.canManageAccess && <AccessAdministration initialSection={initialAdministration} />}
            {live?.capabilities.canManageReviews && (
              <section className="panel documents-panel">
                <div className="panel-header">
                  <div><h2>Review workflow templates</h2><p>Immutable, versioned stage definitions</p></div>
                  <span className="count-pill">{templates.length}</span>
                </div>
                {templatesError && <div className="detail-error" role="alert">{templatesError}</div>}
                <div className="template-layout">
                  <div className="template-list">
                    {templates.map((template) => (
                      <article key={template.id}>
                        <div><strong>{template.name}</strong><span>{template.key} · v{template.version}</span></div>
                        <ol>{template.stages.map((stage) => <li key={`${stage.name}-${stage.dueDays}`}>{stage.name} <span>{stage.dueDays} day target</span></li>)}</ol>
                        <button className="text-button" disabled={submitting} onClick={() => setTemplateActive(template, !template.active)}>
                          {template.active ? "Deactivate" : "Activate"}
                        </button>
                      </article>
                    ))}
                    {!templates.length && <div className="empty-state"><Icon name="review" /><strong>No workflow templates</strong><span>Create the first reusable review path.</span></div>}
                  </div>
                  <form className="template-form" onSubmit={createWorkflowTemplate}>
                    <strong>Create template version</strong>
                    <label>Template key<input name="templateKey" required pattern="[a-z][a-z0-9_-]{1,49}" placeholder="document-approval" /></label>
                    <label>Display name<input name="templateName" required maxLength={100} /></label>
                    {Array.from({ length: templateStageCount }, (_, index) => index + 1).map((stage) => <div className="template-stage" key={stage}>
                      <label>Stage {stage}<input name="templateStageName" required placeholder={stage === 1 ? "Quality review" : "Operations review"} /></label>
                      <label>Target days<input name="templateDueDays" type="number" min={1} max={365} required /></label>
                    </div>)}
                    <div className="template-stage-actions">
                      <button type="button" disabled={templateStageCount >= 10} onClick={() => setTemplateStageCount((count) => count + 1)}>Add stage</button>
                      <button type="button" disabled={templateStageCount <= 1} onClick={() => setTemplateStageCount((count) => count - 1)}>Remove last</button>
                    </div>
                    <button className="primary-button" disabled={submitting} type="submit">Create and activate</button>
                  </form>
                </div>
              </section>
            )}
            <section className="panel documents-panel">
              <div className="panel-header">
                <div>
                  <h2>Notification delivery monitoring</h2>
                  <p>Failed and dead-letter deliveries only</p>
                </div>
                <div>
                  <span className="count-pill">
                    {live?.failures.length ?? 0}
                  </span>
                  {live?.capabilities.canManageReviews && (
                    <button
                      className="text-button"
                      disabled={submitting}
                      onClick={monitorWorkflowOverdue}
                    >
                      Queue overdue reviews
                    </button>
                  )}
                </div>
              </div>
              {live?.capabilities.canManageNotifications ? (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Status</th>
                        <th>Attempts</th>
                        <th>Next attempt</th>
                        <th>Last error</th>
                        <th>Recovery</th>
                      </tr>
                    </thead>
                    <tbody>
                      {live.failures.map((item) => (
                        <tr key={item.id}>
                          <td>
                            <span className="status status-review-due">
                              <span />
                              {item.status.replace("_", " ")}
                            </span>
                          </td>
                          <td>{item.attempts}</td>
                          <td>{date(item.availableAt)}</td>
                          <td className="error-cell">
                            {item.lastError ?? "—"}
                          </td>
                          <td>
                            <button
                              className="text-button"
                              disabled={item.status !== "DEAD_LETTER"}
                              onClick={() => requeue(item)}
                            >
                              Requeue
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {!live.failures.length && (
                    <div className="empty-state">
                      <Icon name="check" />
                      <strong>Delivery queue healthy</strong>
                      <span>No failed or dead-letter notifications.</span>
                    </div>
                  )}
                </div>
              ) : (
                <div className="permission-state">
                  <Icon name="shield" />
                  <strong>Administrator access required</strong>
                  <span>Your account cannot view delivery diagnostics.</span>
                </div>
              )}
            </section>
            </div>
          )}
          </>}
          {operationalWorkspaces}
        </main>
      </div>
      {detail && (
        <div className="modal-backdrop detail-backdrop" role="presentation">
          <div
            className="modal detail-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="detail-title"
          >
            <div className="modal-head">
              <div>
                <span className="modal-icon">
                  <Icon name="file" />
                </span>
                <div>
                  <h2 id="detail-title" ref={detailHeading} tabIndex={-1}>{detail.selected.title}</h2>
                  <p>
                    {detail.selected.documentNumber} · {detail.selected.type} ·
                    Version {detail.selected.revisionLabel}
                  </p>
                </div>
              </div>
              <button
                aria-label="Close document detail"
                onClick={() => {
                  if (savingReviewAssignment.current) return;
                  setDetail(null);
                  setApprovalOpen(false);
                  setRevisionOpen(false);
                  setDetailError("");
                  setReviewAssignmentNotice("");
                  if (returnFromNotificationDetail.current) {
                    returnFromNotificationDetail.current = false;
                    inboxButton.current?.focus();
                  }
                }}
              >
                <Icon name="close" />
              </button>
            </div>
            <div className="detail-body">
              {detailError && (
                <div className="detail-error" role="alert">
                  {detailError}
                </div>
              )}
              <div className="detail-meta">
                <StatusBadge status={statusLabel[detail.selected.status]} />
                <span>Owner: {detail.selected.owner}</span>
                <span>Lock: {detail.selected.lockVersion}</span>
                <span>
                  SHA-256: {detail.selected.contentHash.slice(0, 12)}…
                </span>
              </div>
              {live?.capabilities.canReadDocuments&&<DocumentFolderDetail key={live.organizationId+":"+detail.selected.documentId}
                organizationId={live.organizationId} documentId={detail.selected.documentId} revision={documentReload}
                canManage={live.capabilities.canCreateDocuments} disabled={submitting||detailLoading}
                onChanged={foldersChanged} onBrowse={browseDetailFolder}/>}
              {detail.selected.status === "DRAFT" &&
              live?.capabilities.canCreateDocuments ? (
                <form
                  className="detail-edit"
                  ref={draftEditor}
                  key={`${detail.selected.id}-${detail.selected.lockVersion}`}
                  onSubmit={saveDraft}
                >
                  <label>
                    Controlled content
                    <textarea
                      name="detailContent"
                      required
                      maxLength={1000000}
                      defaultValue={detail.selected.contentText ?? ""}
                    />
                  </label>
                  <label>
                    Change summary
                    <textarea
                      name="detailSummary"
                      required
                      maxLength={4000}
                      defaultValue={detail.selected.changeSummary}
                    />
                  </label>
                  <button
                    className="primary-button"
                    type="submit"
                    disabled={submitting}
                  >
                    {submitting ? "Saving…" : "Save audited draft"}
                  </button>
                </form>
              ) : (
                <section className="content-card">
                  <h3>Controlled content</h3>
                  {(detail.selected.contentText || !detail.selected.file) && (
                    <pre>
                      {detail.selected.contentText ||
                        "No text content is stored for this legacy version."}
                    </pre>
                  )}
                  <small>{detail.selected.changeSummary}</small>
                </section>
              )}
              <DocumentRevisionAttachment key={detail.selected.id} file={detail.selected.file} />
              {detail.selected.status === "DRAFT" && !detail.selected.file && live?.capabilities.canReadDocuments &&
                live.capabilities.canCreateDocuments && <button type="button" className="secondary-button"
                  disabled={submitting || detailLoading} onClick={openFilesForDraft}>Attach controlled file</button>}
              {detail.versions.some(row => row.id !== detail.selected.id) && <details key={detail.selected.id} className="workspace-disclosure">
                <summary>Compare versions</summary>
                <div className="comparison workspace-disclosure-content">
                  <div className="comparison-head">
                    <select
                      aria-label="Comparison version"
                      value={compareId}
                      onChange={(event) => setCompareId(event.target.value)}
                    >
                      <option value="">Select a version</option>
                      {detail.versions
                        .filter((row) => row.id !== detail.selected.id)
                        .map((row) => (
                          <option key={row.id} value={row.id}>
                            v{row.revisionLabel} · {statusLabel[row.status]}
                          </option>
                        ))}
                    </select>
                  </div>
                  {comparison ? (
                    <div className="redline-card">
                      <div className="redline-legend">
                        <span className="diff-added">Added</span>
                        <span className="diff-removed">Removed</span>
                        <span>Unchanged</span>
                      </div>
                      <pre>
                        {redline.map((line, index) => (
                          <span
                            className={`diff-${line.kind}`}
                            key={`${index}-${line.text}`}
                          >
                            {line.kind === "added"
                              ? "+ "
                              : line.kind === "removed"
                                ? "- "
                                : "  "}
                            {line.text}
                            {"\n"}
                          </span>
                        ))}
                      </pre>
                      <small>
                        Comparing v{comparison.revisionLabel} to v
                        {detail.selected.revisionLabel} ·{" "}
                        {comparison.changeSummary}
                      </small>
                    </div>
                  ) : (
                    <div className="comparison-empty">
                      Select a version to compare.
                    </div>
                  )}
                </div>
              </details>}
              <section className="assignment-history">
                <h3>Revision review history</h3>
                {reviewAssignmentNotice && <div className="notice" role="status">{reviewAssignmentNotice}</div>}
                {revisionAssignments.map(item => {
                  const isTechnicalReview = item.stepKey.startsWith("REVIEW_");
                  const ownActiveReview = Boolean(isTechnicalReview && item.status === "IN_PROGRESS" && live && item.assignee?.id === live.userId);
                  const canReassign = Boolean(live?.capabilities.canManageReviews && outstandingReviews.includes(item));
                  const correctionApprover = canReassign && item.status === "IN_PROGRESS" && outstandingReviews.length === 1 &&
                    hasAcceptedReview && finalApproval?.status === "PENDING" ? finalApproval.assignee?.name : undefined;
                  const reviewers = detail.reviewers.filter(reviewer =>
                    reviewer.id !== item.assignee?.id && reviewer.id !== live?.userId && reviewer.id !== finalApproval?.assignee?.id,
                  );
                  return <article className="review-assignment" key={`${item.id}:${item.assignee?.id ?? ""}`}>
                    <div className="review-assignment-summary">
                      <div>
                        <strong>
                          {item.assignee?.name || "Unassigned workflow task"} · {item.stepKey === "APPROVAL" ? "Final approval" : isTechnicalReview ? "Technical review" : item.stepKey}
                        </strong>
                        <span>{item.status.replaceAll("_", " ")} · Due {date(item.dueAt)}</span>
                      </div>
                      <p>{item.comments || item.decision || "No reviewer comment recorded."}</p>
                    </div>
                    {ownActiveReview && <div className="review-decisions">
                      <ReviewDecisionForm busy={submitting} onDecide={(decision, comment) => decideReview(item.id, decision, comment)} />
                    </div>}
                    {(ownActiveReview || canReassign) && <ReviewAssignmentActions
                      canDelegate={Boolean(ownActiveReview && live?.capabilities.canReviewDocuments)}
                      canReassign={canReassign}
                      correctionApprover={correctionApprover}
                      reviewers={reviewers}
                      busy={submitting}
                      onSubmit={command => changeReviewAssignment(item.id, command)}
                    />}
                  </article>;
                })}
                {revisionAssignments.length === 0 && <div className="comparison-empty">
                  No review assignment exists for this revision.
                </div>}
              </section>
              {detail.selected.status === "APPROVED" && <div className="notice"><strong>{detail.selected.effectiveAt ? "Scheduled for release" : "Approved — awaiting controlled release"}</strong><p>{detail.selected.effectiveAt ? `Scheduled effective date: ${new Date(detail.selected.effectiveAt).toLocaleString()}` : "Making this revision effective releases it for operational use and supersedes any prior current revision. Employee acknowledgment distribution is a separate action."}</p></div>}
              {detail.selected.status === "EFFECTIVE" && <div className="notice"><strong>Effective controlled revision</strong><p>Effective: {detail.selected.effectiveAt ? new Date(detail.selected.effectiveAt).toLocaleString() : "Date not recorded"}. Use acknowledgment distribution for required employee read-and-understand assignments.</p>{live?.capabilities.canDistributeDocuments && <AcknowledgmentDistribution key={detail.selected.id} fixedVersionId={detail.selected.id} />}</div>}
              <div className="detail-actions">
                <span>
                  Only actions valid for this state and your permissions are
                  available.
                </span>
                <div>
                  {detail.selected.status === "DRAFT" &&
                    live?.capabilities.canSubmitDocuments && (
                      <button
                        disabled={submitting}
                        onClick={() => {
                          const versionId = detail.selected.id;
                          setDetail(null);
                          window.dispatchEvent(new CustomEvent("trace-qms:open-controlled-submission", {
                            detail: { versionId },
                          }));
                        }}
                      >
                        Submit for review
                      </button>
                    )}
                  {["EFFECTIVE", "SUPERSEDED"].includes(
                    detail.selected.status,
                  ) &&
                    live?.capabilities.canCreateDocuments && (
                      <button
                        disabled={submitting}
                        onClick={() => setRevisionOpen(true)}
                      >
                        Create successor revision
                      </button>
                    )}
                  {detail.selected.status === "IN_REVIEW" &&
                    detail.assignments.some(
                      (item) =>
                        item.versionId === detail.selected.id &&
                        item.stepKey === "APPROVAL" &&
                        item.status === "IN_PROGRESS" &&
                        item.assignee?.id === live?.userId,
                    ) &&
                    live?.capabilities.canApproveDocuments && (
                      <button
                        className="primary-button"
                        disabled={submitting}
                        onClick={() => { setShowApprovalPassword(false); setApprovalOpen(true); }}
                      >
                        Approve with signature
                      </button>
                    )}
                  {detail.selected.status === "APPROVED" &&
                    live?.capabilities.canMakeDocumentsEffective && (
                      <button
                        className="primary-button"
                        disabled={submitting || Boolean(detail.selected.effectiveAt)}
                        onClick={() => runCommand("MAKE_EFFECTIVE")}
                      >
                        {detail.selected.effectiveAt ? "Effectiveness scheduled" : "Make effective now"}
                      </button>
                    )}
                </div>
              </div>
              {revisionOpen && (
                <form className="approval-box" onSubmit={createRevision}>
                  <strong>Create successor revision</strong>
                  <p>
                    The new draft is linked to this source version and receives
                    the next internal version number.
                  </p>
                  <label>
                    Revision label
                    <input
                      name="revisionLabel"
                      required
                      maxLength={50}
                      placeholder="2.0"
                    />
                  </label>
                  <label>
                    Controlled content
                    <textarea
                      name="revisionContent"
                      required
                      maxLength={1000000}
                      defaultValue={detail.selected.contentText ?? ""}
                    />
                  </label>
                  <label>
                    Change summary
                    <textarea
                      name="revisionSummary"
                      required
                      maxLength={4000}
                    />
                  </label>
                  <div>
                    <button
                      type="button"
                      onClick={() => setRevisionOpen(false)}
                    >
                      Cancel
                    </button>
                    <button
                      className="primary-button"
                      type="submit"
                      disabled={submitting}
                    >
                      {submitting ? "Creating…" : "Create successor"}
                    </button>
                  </div>
                </form>
              )}
              {approvalOpen && detail.selected.status === "IN_REVIEW" && live?.capabilities.canApproveDocuments && detail.assignments.some(item => item.versionId === detail.selected.id && item.stepKey === "APPROVAL" && item.status === "IN_PROGRESS" && item.assignee?.id === live.userId) && (
                <form method="post" key={detail.selected.id} className="approval-box" onSubmit={approve}>
                  <strong>Electronic approval signature</strong>
                  <p>
                    You are signing approval of this exact controlled revision. Approval does not make the revision effective.
                  </p>
                  <strong>{detail.selected.documentNumber} · v{detail.selected.revisionLabel} · {detail.selected.title}</strong>
                  <div>
                    <strong>Technical review evidence</strong>
                    {detail.assignments.filter(item => item.versionId === detail.selected.id && item.stepKey.startsWith("REVIEW_") && item.status === "COMPLETED" && item.decision === "ACCEPT").map(item => <p key={item.id}>{item.assignee?.name || "Reviewer"} · Accepted{item.comments ? ` · ${item.comments}` : ""}</p>)}
                    {!detail.assignments.some(item => item.versionId === detail.selected.id && item.stepKey.startsWith("REVIEW_") && item.status === "COMPLETED" && item.decision === "ACCEPT") && <small>No accepted technical review stages recorded for this revision. See revision review history for routing details.</small>}
                  </div>
                  <label>
                    Re-enter your password to sign
                    <span style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                      <input
                        name="password"
                        disabled={submitting}
                        type={showApprovalPassword ? "text" : "password"}
                        required
                        maxLength={1024}
                        autoComplete="current-password"
                        autoFocus
                      />
                      <button
                        type="button"
                        aria-label={showApprovalPassword ? "Hide password" : "Show password"}
                        aria-pressed={showApprovalPassword}
                        title={showApprovalPassword ? "Hide password" : "Show password"}
                        onClick={() => setShowApprovalPassword((visible) => !visible)}
                      >
                        <Icon name={showApprovalPassword ? "eye-off" : "eye"} />
                      </button>
                    </span>
                  </label>
                  <div>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => { setShowApprovalPassword(false); setApprovalOpen(false); }}
                    >
                      Cancel
                    </button>
                    <button
                      className="primary-button"
                      type="submit"
                      disabled={submitting}
                    >
                      {submitting ? "Signing…" : "Sign and approve revision"}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}
      {!detail && detailError && (
        <div className="loading-toast" role="alert">{detailError}</div>
      )}
      {detailLoading && !detail && (
        <div className="loading-toast" role="status">
          Loading controlled document…
        </div>
      )}
      {dialog && (
        <div
          className="modal-backdrop"
          role="presentation"
          onMouseDown={event => { if (event.target === event.currentTarget) closeDraft(); }}
        >
          <div
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="new-title"
          >
            <div className="modal-head">
              <div>
                <span className="modal-icon">
                  <Icon name="file" />
                </span>
                <div>
                  <h2 id="new-title">Write a controlled draft</h2>
                  <p>Save the draft first, then choose reviewers and a final approver.</p>
                </div>
              </div>
              <button
                aria-label="Close dialog"
                disabled={submitting}
                onClick={closeDraft}
              >
                <Icon name="close" />
              </button>
            </div>
            {live?.capabilities.canCreateDocuments ? (
              <form onSubmit={createDraft}>
                {draftError && <div className="detail-error" role="alert">{draftError}</div>}
                <label>
                  Document title
                  <input name="title" required maxLength={500} autoFocus />
                </label>
                <div className="form-row">
                  <label>
                    Document number
                    <input
                      name="number"
                      required
                      maxLength={100}
                      placeholder="SOP-000"
                    />
                  </label>
                  <label>
                    Document type
                    <select name="type" required>
                      {documentTypes.map((type) => (
                        <option value={type.id} key={type.id}>
                          {type.code} · {type.name}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                {live.capabilities.canReadDocuments&&<DraftFolderField organizationId={live.organizationId} selection={draftFolder}
                  onSelection={selection=>{setDraftFolder(selection);setDraftFolderReady(true);}} onReady={setDraftFolderReady} disabled={submitting}/>}
                <label>
                  Initial document content
                  <textarea name="content" required maxLength={1000000} />
                </label>
                <label>
                  Change summary
                  <textarea name="summary" required maxLength={4000} />
                </label>
                <div className="modal-actions">
                  <button type="button" disabled={submitting} onClick={closeDraft}>
                    Cancel
                  </button>
                  <button
                    className="primary-button"
                    type="submit"
                    disabled={submitting || draftNeedsRefresh || !documentTypes.length || !draftFolderReady}
                  >
                    {submitting ? "Creating…" : "Create draft"}
                  </button>
                </div>
              </form>
            ) : (
              <div className="permission-state">
                <Icon name="shield" />
                <strong>Authenticated creation access required</strong>
                <span>
                  Sign in with document creation permission to start a
                  controlled draft.
                </span>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
