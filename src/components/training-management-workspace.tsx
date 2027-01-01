"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { GovernedEvidenceFilePicker } from "./governed-evidence-file-picker";
import { DemoTrainingLesson } from "./demo-training-lesson";
import { TrainingEvidenceHistory, type TrainingEvidenceTarget } from "./training-evidence-history";
import { AssignedTrainingVersionDisclosure, AssignedTrainingVersionPreview } from "./assigned-training-version-preview";
import type { RemediationCoverage } from "@/lib/training/competency-remediation";
import type { CompetencyCoverage } from "@/lib/training/competency-coverage";
import { TrainingRenewalForecast } from "./training-renewal-forecast";
import {assignmentRegisterPageCount,type AssignmentRegisterFilters,type AssignmentRegisterStatus} from "@/lib/training/assignment-register-scope";
import {useTrainingAssignmentRegister,trainingAssignmentRegisterEndpoint} from "./use-training-assignment-register";
import {downloadCommercialCsvFile} from "@/lib/platform/commercial-csv";

type Employee = { id: string; employeeNumber: string; firstName: string; lastName: string; status: "ACTIVE" | "INACTIVE" | "TERMINATED" };
type Course = { id: string; code: string; title: string; active: boolean };
type RenewalPolicy = { courseId: string; intervalMonths: number };
type Assignment = { id: string; employeeId: string; courseId: string; assignedAt: string; dueAt: string | null; status: "ASSIGNED" | "COMPLETED" | "CANCELLED"; cancelReason?: string | null; publishedVersionId?: string | null; dueDateVersion?: number };
type LearnerCourseContent = { publicationId: string; version: number; lessons: { heading: string; content: string }[]; assessment: { passingScorePercent: number; questions: { prompt: string; choices: string[] }[] } };
type ReviewContent = { lessons: { heading: string; content: string }[]; assessment: { passingScorePercent: number; questions: { prompt: string; choices: string[]; correctIndex: number; explanation: string }[] } };
type CourseReview = { id: string; courseId: string; draftRevision: number; status: string; submittedAt: string; submittedByUserId?: string };
type CoursePublication = { id: string; courseId: string; version: number; publishedAt: string };
type AssessmentResult = { assignmentId: string; submittedAt: string; passed: boolean; scorePercent: number };
const courseCategories = ["All categories", "Safety & OSHA", "HIPAA & Compliance", "Quality Management", "Laboratory Operations", "Clinical Disciplines", "Leadership & Personnel", "Uncategorized"] as const;
type CourseCategory = (typeof courseCategories)[number];

function courseCategory(course: Course): CourseCategory {
  // Classification is only for the two explicitly authored demo courses; do not infer regulated categories from titles.
  if (course.code === "DEMO-HIPAA") return "HIPAA & Compliance";
  if (course.code === "DEMO-BBP") return "Safety & OSHA";
  return "Uncategorized";
}

type Section = "assignments" | "assign" | "complete" | "history" | "lifecycle" | "courses";
const sections = [
  { id: "assignments", label: "Training assignments" },
  { id: "history", label: "Training evidence history" },
  { id: "courses", label: "Course configuration" },
] as const;
const trainingActions = [
  { id: "assign", label: "Assign training" },
  { id: "complete", label: "Record completion" },
  { id: "lifecycle", label: "Manage assignments" },
] as const;

function formatDateOnly(value: string | null) {
  if (!value) return "—";
  const calendar = value.slice(0, 10);
  const [year, month, day] = calendar.split("-").map(Number);
  if (!year || !month || !day) return calendar;
  return `${month}/${day}/${year}`;
}

function TrainingDueDateHistory({ assignmentId }: { assignmentId: string }) {
  type Change = { id:string; version:number; previousDueAt:string|null; nextDueAt:string|null; reason:string; actorName:string; createdAt:string };
  const [changes,setChanges] = useState<Change[] | null>(null);
  const [open,setOpen] = useState(false);
  const [loading,setLoading] = useState(false);
  const [error,setError] = useState("");
  async function toggle() {
    if (open) { setOpen(false); return; }
    setOpen(true);
    if (changes || loading) return;
    setLoading(true); setError("");
    try {
      const response = await fetch("/api/training/lifecycle?assignmentId="+encodeURIComponent(assignmentId));
      const body = await response.json();
      if (!response.ok || !Array.isArray(body.data)) throw new Error("Unavailable");
      setChanges(body.data);
    } catch { setError("Unable to load deadline history. Close and reopen to retry."); }
    finally { setLoading(false); }
  }
  return <div>
    <button type="button" aria-expanded={open} onClick={() => void toggle()}>{open ? "Hide due-date history" : "View due-date history"}</button>
    {open && <div>{loading ? "Loading deadline history…" : error ? <p role="alert">{error}</p> :
      <ul>{changes?.map(change => <li key={change.id}>{formatDateOnly(change.previousDueAt)} → {formatDateOnly(change.nextDueAt)} · {change.actorName} · {formatDateOnly(change.createdAt)}<div>{change.reason}</div></li>)}</ul>}
    </div>}
  </div>;
}

function localDateTimeInputValue(date: Date) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

function dateOnlyTime(value: string | null) {
  if (!value) return null;
  const calendar = value.slice(0, 10);
  const [year, month, day] = calendar.split("-").map(Number);
  if (!year || !month || !day) return null;
  return Date.UTC(year, month - 1, day);
}

export function TrainingManagementWorkspace({ canManage, today, initialAssignmentId }: { canManage: boolean; today: string; initialAssignmentId?: string }) {
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [renewalPolicies, setRenewalPolicies] = useState<RenewalPolicy[]>([]);
  const [renewalCourseId, setRenewalCourseId] = useState("");
  const [renewalMonths, setRenewalMonths] = useState("12");
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [assessmentResults, setAssessmentResults] = useState<AssessmentResult[]>([]);
  const [overviewStatus, setOverviewStatus] = useState<"loading" | "ready" | "error">("loading");
  const [assessmentReportStatus, setAssessmentReportStatus] = useState<"loading" | "ready" | "error">("loading");
  const [assessmentEvidenceRevision, setAssessmentEvidenceRevision] = useState(0);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const submissionLock = useRef(false);
  const [assignmentFeedback, setAssignmentFeedback] = useState("");
  const [assignmentFormVersion, setAssignmentFormVersion] = useState(0);
  const [assignmentEmployeeQuery, setAssignmentEmployeeQuery] = useState("");
  const [selectedAssignmentEmployees, setSelectedAssignmentEmployees] = useState<string[]>([]);
  const assignmentSubmission = useRef<{ signature: string; submissionId: string } | null>(null);
  const [renewalForecastOpened, setRenewalForecastOpened] = useState(false);
  const [section, setSection] = useState<Section>("assignments");
  const trainingActionsMenu = useRef<HTMLDetailsElement>(null);
  const assignmentFormHeading = useRef<HTMLHeadingElement>(null);
  const [preselectedCourseId, setPreselectedCourseId] = useState("");
  const [completionAssignmentId, setCompletionAssignmentId] = useState("");
  const [completionFromAssignment, setCompletionFromAssignment] = useState(false);
  const completionHeading = useRef<HTMLHeadingElement>(null);
  const assignmentListHeading = useRef<HTMLDivElement>(null);
  const returnToAssignmentList = useRef(false);
  const [completionEvidenceFileId, setCompletionEvidenceFileId] = useState("");
  const [completionEvidencePending, setCompletionEvidencePending] = useState(false);
  const [employeeOverviewQuery, setEmployeeOverviewQuery] = useState("");
  const [competencyCoverage, setCompetencyCoverage] = useState<{
    data: (CompetencyCoverage & { employeeId: string })[];
    remediation?: RemediationCoverage[];
    asOf: string;
  }>();
  const [coverageState, setCoverageState] = useState<"loading" | "ready" | "denied" | "error">("loading");
  const [coverageRevision, setCoverageRevision] = useState(0);
  const [competencyAttentionOnly, setCompetencyAttentionOnly] = useState(false);
  const [employeeAttentionOnly, setEmployeeAttentionOnly] = useState(false);
  const [targetAssignmentId,setTargetAssignmentId]=useState(initialAssignmentId??"");
  const [assignmentEmployeeId, setAssignmentEmployeeId] = useState("");
  const [assignmentQuery, setAssignmentQuery] = useState("");
  const [assignmentStatus, setAssignmentStatus] = useState<AssignmentRegisterStatus>("ALL");
  const [assignmentCourseId,setAssignmentCourseId]=useState("");
  const [registerRevision,setRegisterRevision]=useState(0);
  const [assignmentExportReason,setAssignmentExportReason]=useState("");
  const [assignmentExportMessage,setAssignmentExportMessage]=useState("");
  const [assignmentExporting,setAssignmentExporting]=useState(false);
  const assignmentExportLock=useRef(false);
  const [assignmentPaging,setAssignmentPaging]=useState({scope:"",page:1});
  const [lifecycleAssignmentId, setLifecycleAssignmentId] = useState("");
  const [lifecycleAction, setLifecycleAction] = useState<"" | "cancel" | "reassign" | "amend-due-date">("");
  const lifecycleHeading = useRef<HTMLHeadingElement>(null);
  const [historyTarget,setHistoryTarget]=useState<TrainingEvidenceTarget|null>(null);
  const [courseQuery, setCourseQuery] = useState("");
  const [courseStatusFilter, setCourseStatusFilter] = useState("ACTIVE");
  const [courseCategoryFilter, setCourseCategoryFilter] = useState<CourseCategory>("All categories");
  const [draftLessonTitle, setDraftLessonTitle] = useState("");
  const [draftLessonContent, setDraftLessonContent] = useState("");
  const [draftLessons, setDraftLessons] = useState<{ heading: string; content: string }[]>([]);
  const [draftQuestions, setDraftQuestions] = useState<{ prompt: string; choices: string[]; correctIndex: number; explanation: string }[]>([]);
  const [draftQuestionPrompt, setDraftQuestionPrompt] = useState("");
  const [draftQuestionChoices, setDraftQuestionChoices] = useState(["", "", "", ""]);
  const [draftQuestionCorrect, setDraftQuestionCorrect] = useState(0);
  const [draftQuestionExplanation, setDraftQuestionExplanation] = useState("");
  const [draftPassingScore, setDraftPassingScore] = useState(80);
  const [draftCourseId, setDraftCourseId] = useState("");
  const [draftRevision, setDraftRevision] = useState(0);
  const [draftSaving, setDraftSaving] = useState(false);
  const [courseReviews, setCourseReviews] = useState<CourseReview[]>([]);
  const [coursePublications, setCoursePublications] = useState<CoursePublication[]>([]);
  const [reviewReason, setReviewReason] = useState<Record<string, string>>({});
  const [reviewBusyId, setReviewBusyId] = useState("");
  const [inspectedReviewId, setInspectedReviewId] = useState("");
  const [inspectedReviewContent, setInspectedReviewContent] = useState<ReviewContent | null>(null);
  const [previewCourseCode, setPreviewCourseCode] = useState("");
  const [publishedPreviewCourseId, setPublishedPreviewCourseId] = useState("");
  const [publishedPreview, setPublishedPreview] = useState<LearnerCourseContent | null>(null);
  const [publishedPreviewBusy, setPublishedPreviewBusy] = useState(false);
  const [pinnedPreviewAssignmentId, setPinnedPreviewAssignmentId] = useState("");
  const [previewAssignmentId, setPreviewAssignmentId] = useState("");

  useEffect(() => {
    if (section !== "assignments") return;
    const controller = new AbortController();
    void fetch("/api/training/competency/coverage", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (response.status === 403) {
          if (!controller.signal.aborted) setCoverageState("denied");
          return;
        }
        if (!response.ok) throw new Error("Competency coverage unavailable.");
        const coverage = await response.json();
        if (!controller.signal.aborted) {
          setCompetencyCoverage(coverage);
          setCoverageState("ready");
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setCoverageState("error");
      });
    return () => controller.abort();
  }, [section, coverageRevision]);

  function refreshCompetencyCoverage() {
    setCoverageState("loading");
    setCoverageRevision((revision) => revision + 1);
  }

  async function load(preserveNotice = false) {
    setOverviewStatus("loading");
    try {
    const [employeeResponse, courseResponse, assignmentResponse] = await Promise.all([
      fetch("/api/personnel", { credentials: "same-origin", cache: "no-store" }),
      fetch("/api/training/courses", { credentials: "same-origin", cache: "no-store" }),
      fetch("/api/training/assignments", { credentials: "same-origin", cache: "no-store" }),
    ]);
    if ((!employeeResponse.ok && employeeResponse.status !== 403) || !courseResponse.ok || !assignmentResponse.ok) {
      setOverviewStatus("error");
      if (!preserveNotice) setNotice("Training data could not be refreshed. Reload before making governed changes.");
      return false;
    }
    const [employeeBody, courseBody, assignmentBody] = await Promise.all([
      employeeResponse.ok ? employeeResponse.json() : { data: [] }, courseResponse.json(), assignmentResponse.json(),
    ]);
    setEmployees(employeeBody.data ?? []);
    setCourses(courseBody.data ?? []);
    setAssignments(assignmentBody.data ?? []);
    setOverviewStatus("ready");setRegisterRevision(value=>value+1);
    return true;
    } catch { setOverviewStatus("error"); if (!preserveNotice) setNotice("Training data could not be refreshed."); return false; }
  }

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      fetch("/api/personnel", { credentials: "same-origin", cache: "no-store" }),
      fetch("/api/training/courses", { credentials: "same-origin", cache: "no-store" }),
      fetch("/api/training/assignments", { credentials: "same-origin", cache: "no-store" }),
    ]).then(async ([employeeResponse, courseResponse, assignmentResponse]) => {
      if (cancelled) return;
      if ((!employeeResponse.ok && employeeResponse.status !== 403) || !courseResponse.ok || !assignmentResponse.ok) {
        if (!cancelled) { setOverviewStatus("error"); setNotice("Training data could not be refreshed. Reload before making governed changes."); }
        return;
      }
      const [employeeBody, courseBody, assignmentBody] = await Promise.all([
        employeeResponse.ok ? employeeResponse.json() : { data: [] }, courseResponse.json(), assignmentResponse.json(),
      ]);
      if (!cancelled) {
        setEmployees(employeeBody.data ?? []);
        setCourses(courseBody.data ?? []);
        setAssignments(assignmentBody.data ?? []);
        setOverviewStatus("ready");
      }
    }).catch(() => { if (!cancelled) setOverviewStatus("error"); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!canManage || (section !== "complete" && section !== "assignments")) return;
    const controller = new AbortController();
    void fetch("/api/training/verification-evidence", { credentials: "same-origin", cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Assessment results unavailable");
        const body: { data?: { attempts?: AssessmentResult[] } } = await response.json();
        if (!controller.signal.aborted) { setAssessmentResults(body.data?.attempts ?? []); setAssessmentReportStatus("ready"); }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setAssessmentResults([]);
          setAssessmentReportStatus("error");
        }
      });
    return () => controller.abort();
  }, [canManage, section, assessmentEvidenceRevision]);

  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/training/renewal-policies", { credentials: "same-origin", cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Renewal policies could not be loaded");
        const body: { data?: RenewalPolicy[] } = await response.json();
        if (!controller.signal.aborted) setRenewalPolicies(body.data ?? []);
      })
      .catch(() => { if (!controller.signal.aborted) setNotice("Renewal policies could not be loaded."); });
    return () => controller.abort();
  }, []);

  async function saveRenewalPolicy(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!renewalCourseId) return;
    const intervalMonths = renewalMonths === "none" ? null : Number(renewalMonths);
    if (intervalMonths !== null && (!Number.isInteger(intervalMonths) || intervalMonths < 1 || intervalMonths > 120)) {
      setNotice("Renewal interval must be between 1 and 120 months."); return;
    }
    setBusy(true);
    try {
      const response = await fetch("/api/training/renewal-policies", {
        method: "PUT", credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ courseId: renewalCourseId, intervalMonths }),
      });
      if (!response.ok) throw new Error("Renewal policy could not be saved.");
      setRenewalPolicies((current) => [
        ...current.filter((policy) => policy.courseId !== renewalCourseId),
        ...(intervalMonths === null ? [] : [{ courseId: renewalCourseId, intervalMonths }]),
      ]);
      setNotice("Renewal policy saved. Existing assignments and completions were not changed.");
    } catch { setNotice("Renewal policy could not be saved."); }
    finally { setBusy(false); }
  }

    const employeeById = useMemo(() => new Map(employees.map((employee) => [employee.id, employee])), [employees]);
  const courseById = useMemo(() => new Map(courses.map((course) => [course.id, course])), [courses]);
  const todayStart = useMemo(() => dateOnlyTime(today) ?? 0, [today]);
  const activeAssignments = assignments.filter((assignment) => assignment.status === "ASSIGNED");
  const completedCount = assignments.filter(assignment => assignment.status === "COMPLETED").length;
  const countedAssignments = activeAssignments.length + completedCount;
  const passingIds = new Set(assessmentReportStatus === "ready"
    ? assessmentResults.filter(attempt => attempt.passed).map(attempt => attempt.assignmentId) : []);
  const awaitingVerification = activeAssignments.filter(assignment => passingIds.has(assignment.id));
  const lifecycleAssignment = activeAssignments.find(assignment => assignment.id === lifecycleAssignmentId);

  useEffect(() => {
    if (section === "assign") assignmentFormHeading.current?.focus();
    if (section === "lifecycle") lifecycleHeading.current?.focus();
  }, [section]);
  useEffect(() => {
    if (section === "complete") completionHeading.current?.focus();
    if (section === "assignments" && returnToAssignmentList.current) {
      returnToAssignmentList.current = false;
      assignmentListHeading.current?.focus();
    }
  }, [section, completionFromAssignment]);
  const activeCourses = courses.filter((course) => course.active);
  const visibleCourses = courses.filter((course) => {
    if (courseCategoryFilter !== "All categories" && courseCategory(course) !== courseCategoryFilter) return false;
    if (courseStatusFilter === "ACTIVE" && !course.active) return false;
    if (courseStatusFilter === "INACTIVE" && course.active) return false;
    return courseQuery.trim().toLowerCase().split(/\s+/).filter(Boolean).every((word) => `${course.code} ${course.title}`.toLowerCase().includes(word));
  });
  const eligibleEmployees = employees.filter((employee) => employee.status === "ACTIVE");
  const matchingEligibleEmployees = eligibleEmployees.filter(employee => assignmentEmployeeQuery.trim().toLowerCase().split(/\s+/).filter(Boolean).every(word =>
    (employee.employeeNumber + " " + employee.firstName + " " + employee.lastName).toLowerCase().includes(word)));
  const matchingSelection = [...new Set([...selectedAssignmentEmployees, ...matchingEligibleEmployees.map(employee => employee.id)])];
  const completionAssignment = activeAssignments.find((assignment) => assignment.id === completionAssignmentId);
  const completionEmployee = completionAssignment && employeeById.get(completionAssignment.employeeId);
  const completionCourse = completionAssignment && courseById.get(completionAssignment.courseId);
  const completionAssessment = assessmentResults.find(attempt => attempt.assignmentId === completionAssignmentId);
  const completionAssessmentStatus = assessmentReportStatus !== "ready"
    ? "Assessment reporting unavailable or loading; server will validate eligibility."
    : completionAssessment?.passed
      ? `Passing assessment recorded: ${completionAssessment.scorePercent}% on ${new Date(completionAssessment.submittedAt).toLocaleString()}. Review the evidence before recording completion.`
      : completionAssessment
        ? `Latest assessment: ${completionAssessment.scorePercent}% (not passed).`
        : "No recorded assessment for the assigned course version.";
  const completionCourseCode = completionCourse?.code;
  const demoCompletionEvidenceRequired = completionCourseCode === "DEMO-HIPAA" || completionCourseCode === "DEMO-BBP";

  // Existing assignment due dates are authoritative; no inferred annual renewal interval.
  const dueSoonEnd = todayStart + 30 * 24 * 60 * 60 * 1000;
  const overdueCount = activeAssignments.filter((assignment) => {
    const due = dateOnlyTime(assignment.dueAt);
    return due !== null && due < todayStart;
  }).length;
  const dueSoonCount = activeAssignments.filter((assignment) => {
    const due = dateOnlyTime(assignment.dueAt);
    return due !== null && due >= todayStart && due <= dueSoonEnd;
  }).length;
  const unscheduledCount = activeAssignments.filter((assignment) => !assignment.dueAt).length;
  const coverageByEmployee = useMemo(() => new Map(competencyCoverage?.data.map((row) => [row.employeeId, row])), [competencyCoverage]);
  const remediationByEmployee = useMemo(() => new Map(competencyCoverage?.remediation?.map((row) => [row.employeeId, row])), [competencyCoverage]);
  const showRemediation = coverageState === "ready" && competencyCoverage?.remediation !== undefined;
  const employeeOverview = employees.filter(employee => employee.status === "ACTIVE").map(employee => {
    const rows = assignments.filter(assignment => assignment.employeeId === employee.id && assignment.status !== "CANCELLED");
    const completed = rows.filter(assignment => assignment.status === "COMPLETED").length;
    const outstanding = rows.filter(assignment => assignment.status === "ASSIGNED");
    const overdue = outstanding.filter(assignment => { const due = dateOnlyTime(assignment.dueAt); return due !== null && due < todayStart; }).length;
    const competency = coverageState === "ready" ? coverageByEmployee.get(employee.id) : undefined;
    return { employee, completed, outstanding: outstanding.length, overdue, total: rows.length, competency, remediation: remediationByEmployee.get(employee.id) };
  }).filter(row => (!employeeAttentionOnly || row.outstanding > 0)
    && (!competencyAttentionOnly || coverageState !== "ready" || Boolean(row.remediation?.open) || (row.competency && (
      row.competency.missingInitial + row.competency.expired + row.competency.conditional + row.competency.notQualified + row.competency.pastDue > 0
    ))) && employeeOverviewQuery.trim().toLowerCase().split(/\s+/).filter(Boolean).every(word => `${row.employee.employeeNumber} ${row.employee.firstName} ${row.employee.lastName}`.toLowerCase().includes(word))).sort((a, b) => b.overdue - a.overdue || b.outstanding - a.outstanding || a.employee.lastName.localeCompare(b.employee.lastName));
  const registerFilters:AssignmentRegisterFilters={status:assignmentStatus,query:assignmentQuery.trim(),
    ...(targetAssignmentId?{assignmentId:targetAssignmentId}:{}),...(assignmentEmployeeId?{employeeId:assignmentEmployeeId}:{}),
    ...(assignmentCourseId?{courseId:assignmentCourseId}:{})};
  const assignmentScope=JSON.stringify(registerFilters);
  const assignmentPage=assignmentPaging.scope===assignmentScope?assignmentPaging.page:1;
  const correctAssignmentPage=useCallback((page:number)=>setAssignmentPaging({scope:assignmentScope,page}),[assignmentScope]);
  const register=useTrainingAssignmentRegister(registerFilters,assignmentPage,canManage,section==="assignments",registerRevision+":"+assessmentEvidenceRevision,correctAssignmentPage);
  const assignmentLastPage=assignmentRegisterPageCount(register.data?.total??0);
  const pagedAssignments=(register.data?.rows??[]).map(row=>({
    assignment:row,status:row.state,employeeLabel:row.employeeLabel??row.employeeId,
    courseLabel:row.courseCode+" · "+row.courseTitle,courseCode:row.courseCode,hasPassingAssessment:row.hasPassingAssessment===true,
  }));
  const registerBusy=busy||assignmentExporting;
  const registerCanManage=canManage&&register.data?.verificationVisible===true&&overviewStatus==="ready";
  async function exportAssignmentRegister(){
    if(assignmentExportLock.current||!register.data||!canManage||!assignmentExportReason.trim())return;
    assignmentExportLock.current=true;setAssignmentExporting(true);setAssignmentExportMessage("");
    try{
      const response=await fetch(trainingAssignmentRegisterEndpoint,{method:"POST",credentials:"same-origin",cache:"no-store",
        headers:{"Content-Type":"application/json"},body:JSON.stringify({...register.data.filters,reason:assignmentExportReason.trim()})});
      if(!response.ok){const body=await response.json().catch(()=>null);throw Error(body?.error??"Assignment register export failed.");}
      if(!response.headers.get("content-type")?.startsWith("text/csv")||!/^[0-9a-f]{64}$/.test(response.headers.get("X-Content-SHA256")??""))
        throw Error("Audited assignment CSV unavailable.");
      const blob=await response.blob();
      const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",await blob.arrayBuffer()))).map(byte=>byte.toString(16).padStart(2,"0")).join("");
      if(digest!==response.headers.get("X-Content-SHA256"))throw Error("Assignment CSV did not match its recorded digest. Refresh and retry.");
      downloadCommercialCsvFile("trace-qms-training-assignments.csv",blob);
      setAssignmentExportReason("");setAssignmentExportMessage("All matching assignments downloaded and recorded in audit history.");
    }catch(problem){setAssignmentExportMessage(problem instanceof Error?problem.message:"Assignment export failed.");}
    finally{assignmentExportLock.current=false;setAssignmentExporting(false);}
  }

  function addDraftLesson(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const heading = draftLessonTitle.trim();
    const content = draftLessonContent.trim();
    if (!heading || !content) return;
    setDraftLessons((current) => [...current, { heading, content }]);
    setDraftLessonTitle("");
    setDraftLessonContent("");
  }

  function addDraftQuestion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const prompt = draftQuestionPrompt.trim();
    const choices = draftQuestionChoices.map((choice) => choice.trim());
    if (!prompt || choices.some((choice) => !choice) || new Set(choices.map((choice) => choice.toLowerCase())).size !== 4) {
      setNotice("Provide a question and four distinct, nonempty answer choices.");
      return;
    }
    setDraftQuestions((current) => [...current, { prompt, choices, correctIndex: draftQuestionCorrect, explanation: draftQuestionExplanation.trim() }]);
    setDraftQuestionPrompt("");
    setDraftQuestionChoices(["", "", "", ""]);
    setDraftQuestionCorrect(0);
    setDraftQuestionExplanation("");
    setNotice("");
  }

  async function importDraft(file: File | undefined) {
    if (!file) return;
    if (file.size > 250_000) { setNotice("Draft file is too large (250 KB maximum)."); return; }
    try {
      const parsed: unknown = JSON.parse(await file.text());
      if (!parsed || typeof parsed !== "object") throw new Error("Invalid draft");
      const data = parsed as Record<string, unknown>;
      if (data.format !== "trace-qms-course-draft-v2" || data.status !== "LOCAL_DRAFT_NOT_PUBLISHED") throw new Error("Unsupported draft format");
      if (!Array.isArray(data.lessons) || data.lessons.length > 100) throw new Error("Invalid lesson count");
      const lessons = data.lessons.map((item: unknown) => {
        if (!item || typeof item !== "object") throw new Error("Invalid lesson");
        const lesson = item as Record<string, unknown>;
        if (typeof lesson.heading !== "string" || !lesson.heading.trim() || lesson.heading.length > 160 || typeof lesson.content !== "string" || !lesson.content.trim() || lesson.content.length > 10000) throw new Error("Invalid lesson content");
        return { heading: lesson.heading, content: lesson.content };
      });
      if (!data.assessment || typeof data.assessment !== "object") throw new Error("Missing assessment");
      const assessment = data.assessment as Record<string, unknown>;
      if (!Number.isInteger(assessment.passingScorePercent) || Number(assessment.passingScorePercent) < 1 || Number(assessment.passingScorePercent) > 100 || !Array.isArray(assessment.questions) || assessment.questions.length > 100) throw new Error("Invalid assessment");
      const questions = assessment.questions.map((item: unknown) => {
        if (!item || typeof item !== "object") throw new Error("Invalid question");
        const question = item as Record<string, unknown>;
        if (typeof question.prompt !== "string" || !question.prompt.trim() || question.prompt.length > 500 || !Array.isArray(question.choices) || question.choices.length !== 4 || question.choices.some((choice: unknown) => typeof choice !== "string" || !choice.trim() || choice.length > 300) || new Set(question.choices.map((choice: string) => choice.trim().toLowerCase())).size !== 4 || !Number.isInteger(question.correctIndex) || Number(question.correctIndex) < 0 || Number(question.correctIndex) > 3 || typeof question.explanation !== "string" || question.explanation.length > 1000) throw new Error("Invalid question content");
        return { prompt: question.prompt, choices: question.choices as string[], correctIndex: question.correctIndex as number, explanation: question.explanation };
      });
      setDraftLessons(lessons);
      setDraftQuestions(questions);
      setDraftPassingScore(Number(assessment.passingScorePercent));
      setNotice("Local draft imported. Nothing has been saved or published to Trace QMS.");
    } catch {
      setNotice("Draft import failed. Select a valid Trace QMS v2 JSON draft; existing draft was preserved.");
    }
  }

  async function loadSavedDraft() {
    if (!draftCourseId) return;
    setDraftSaving(true);
    try {
      const response = await fetch("/api/training/course-drafts?courseId=" + encodeURIComponent(draftCourseId), { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) { setNotice(body.error || "Unable to load draft."); return; }
      if (!body.data) { setDraftRevision(0); setDraftLessons([]); setDraftQuestions([]); setDraftPassingScore(80); setNotice("No saved draft. Starting a new draft."); return; }
      const data = body.data.content;
      if (data?.format !== "trace-qms-course-draft-v2" || !Array.isArray(data.lessons) || !Array.isArray(data.assessment?.questions)) { setNotice("Unsupported draft format."); return; }
      setDraftLessons(data.lessons); setDraftQuestions(data.assessment.questions); setDraftPassingScore(data.assessment.passingScorePercent);
      setDraftRevision(body.data.revision); setNotice("Saved draft loaded; not published.");
    } catch { setNotice("Unable to load draft."); } finally { setDraftSaving(false); }
  }

  async function saveCourseDraft() {
    if (!draftCourseId || !Number.isInteger(draftPassingScore) || draftPassingScore < 1 || draftPassingScore > 100) { setNotice("Select a course and passing score from 1 to 100."); return; }
    setDraftSaving(true);
    try {
      const response = await fetch("/api/training/course-drafts", { method: "PUT", headers: { "content-type": "application/json" },
        body: JSON.stringify({ courseId: draftCourseId, expectedRevision: draftRevision,
          draft: { format: "trace-qms-course-draft-v2", status: "LOCAL_DRAFT_NOT_PUBLISHED", lessons: draftLessons,
            assessment: { passingScorePercent: draftPassingScore, questions: draftQuestions } } }) });
      const body = await response.json();
      if (!response.ok) { setNotice(body.error || "Unable to save draft."); return; }
      setDraftRevision(body.data.revision); setNotice("Course draft saved to your organization. Not published.");
    } catch { setNotice("Unable to save draft."); } finally { setDraftSaving(false); }
  }

  async function submitCourseReview() {
    if (!draftCourseId || draftRevision < 1) { setNotice("Save or load a course draft before submitting it for review."); return; }
    setDraftSaving(true);
    try {
      const response = await fetch("/api/training/course-reviews", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ courseId: draftCourseId, expectedRevision: draftRevision }) });
      const body = await response.json();
      setNotice(response.ok ? "Saved revision submitted for review. It is not approved, published, or assignable as course content." : (body.error || "Unable to submit review."));
    } catch { setNotice("Unable to submit course review."); } finally { setDraftSaving(false); }
  }

  async function refreshCourseReviews() {
    if (!canManage) return;
    try {
      const [reviewResponse, publicationResponse] = await Promise.all([
        fetch("/api/training/course-reviews", { credentials: "same-origin", cache: "no-store" }),
        fetch("/api/training/course-publications", { credentials: "same-origin", cache: "no-store" }),
      ]);
      if (!reviewResponse.ok || !publicationResponse.ok) { setNotice("Course review queue could not be loaded."); return; }
      const [reviewBody, publicationBody] = await Promise.all([reviewResponse.json(), publicationResponse.json()]);
      setCourseReviews(reviewBody.data ?? []);
      setCoursePublications(publicationBody.data ?? []);
    } catch { setNotice("Course review queue could not be loaded."); }
  }

  async function previewPublishedCourse(course: Course) {
    if (publishedPreviewCourseId === course.id) { setPublishedPreviewCourseId(""); setPublishedPreview(null); return; }
    setPublishedPreview(null);
    setPublishedPreviewCourseId("");
    setPublishedPreviewBusy(true);
    try {
      const response = await fetch("/api/training/published-content?courseId=" + encodeURIComponent(course.id), { credentials: "same-origin", cache: "no-store" });
      const body = await response.json();
      if (!response.ok) { setNotice(body.error || "Published course could not be loaded."); return; }
      setPublishedPreview(body.data as LearnerCourseContent);
      setPublishedPreviewCourseId(course.id);
    } catch { setNotice("Published course could not be loaded."); } finally { setPublishedPreviewBusy(false); }
  }

  async function inspectCourseReview(review: CourseReview) {
    setInspectedReviewId("");
    setInspectedReviewContent(null);
    setReviewBusyId(review.id);
    try {
      const response = await fetch("/api/training/course-reviews?reviewId=" + encodeURIComponent(review.id), { credentials: "same-origin", cache: "no-store" });
      const body = await response.json();
      if (!response.ok) { setNotice(body.error || "Unable to inspect submitted content."); return; }
      const content = body.data?.content as ReviewContent | undefined;
      if (!Array.isArray(content?.lessons) || !Array.isArray(content?.assessment?.questions)) { setNotice("Submitted course content is invalid."); return; }
      setInspectedReviewId(review.id);
      setInspectedReviewContent(content);
      setNotice("Review the complete lesson and assessment content before deciding.");
    } catch { setNotice("Unable to inspect submitted content."); } finally { setReviewBusyId(""); }
  }

  async function decideCourseReview(review: CourseReview, decision: "APPROVE" | "REJECT") {
    if (inspectedReviewId !== review.id || !inspectedReviewContent) { setNotice("Inspect the submitted content before making a decision."); return; }
    const reason = (reviewReason[review.id] ?? "").trim();
    if (decision === "REJECT" && !reason) { setNotice("Enter a reason before rejecting a course."); return; }
    setReviewBusyId(review.id);
    try {
      const response = await fetch("/api/training/course-publications", { method: "POST", headers: { "content-type": "application/json" },
        credentials: "same-origin", body: JSON.stringify({ reviewId: review.id, decision, reason: reason || undefined }) });
      const body = await response.json();
      if (!response.ok) { setNotice(body.error || "Course review decision failed."); return; }
      setNotice(decision === "APPROVE" ? "Course version approved and published. Employee delivery and grading are not enabled yet." : "Course review rejected.");
      setInspectedReviewId(""); setInspectedReviewContent(null);
      await refreshCourseReviews();
    } catch { setNotice("Course review decision failed."); } finally { setReviewBusyId(""); }
  }

  function startAssignment(course: Course) {
    setPreselectedCourseId(course.id);
    setAssignmentFeedback("");
    setNotice("");
    setSection("assign");
  }

  function selectCompletionAssignment(assignmentId: string) {
    setCompletionAssignmentId(assignmentId);
    setCompletionEvidenceFileId("");
    setCompletionEvidencePending(false);
    setNotice("");
  }

  function rememberRegisterAssignment(assignment:Assignment){
    setAssignments(current=>current.some(row=>row.id===assignment.id)?current.map(row=>row.id===assignment.id?assignment:row):[assignment,...current]);
  }

  function startCompletion(assignment: Assignment) {
    rememberRegisterAssignment(assignment);
    selectCompletionAssignment(assignment.id);
    setCompletionFromAssignment(true);
    setAssessmentReportStatus("loading");
    setSection("complete");
  }

  function refreshAssessmentEvidence() {
    setAssessmentReportStatus("loading");
    setAssessmentEvidenceRevision(value => value + 1);
  }

  function backToTrainingAssignments() {
    setCompletionFromAssignment(false);
    setAssessmentReportStatus("loading");
    returnToAssignmentList.current = true;
    setSection("assignments");
    refreshCompetencyCoverage();
  }

  function openTrainingEvidence(assignment:Assignment,employeeLabel:string,courseLabel:string){
    setHistoryTarget({id:assignment.id,label:courseLabel+" · "+employeeLabel,kind:assignment.status==="COMPLETED"||!canManage?"COMPLETIONS":"ASSESSMENTS"});
    setSection("history");
  }
  function openAssignmentFromEvidence(id:string){
    setTargetAssignmentId(id);setAssignmentEmployeeId("");setAssignmentCourseId("");setAssignmentStatus("ALL");setAssignmentQuery("");
    setHistoryTarget(null);backToTrainingAssignments();void load();
  }
  function startLifecycle(assignment: Assignment) {
    rememberRegisterAssignment(assignment);
    setLifecycleAssignmentId(assignment.id);
    setLifecycleAction("");
    setNotice("");
    setSection("lifecycle");
  }

  function navigateTraining(nextSection: Section) {
    if (busy||assignmentExporting) return;
    if (trainingActionsMenu.current?.open) {
      const actionMenu = trainingActionsMenu.current;
      const restoreMenuFocus = actionMenu.contains(document.activeElement);
      actionMenu.open = false;
      if (restoreMenuFocus) actionMenu.querySelector("summary")?.focus();
    }
    if (nextSection === section) return;
    if(nextSection==="history")setHistoryTarget(null);
    setPreselectedCourseId("");
    selectCompletionAssignment("");
    setCompletionFromAssignment(false);
    setLifecycleAssignmentId("");
    setLifecycleAction("");
    refreshAssessmentEvidence();
    setSection(nextSection);
    if (nextSection === "assignments") refreshCompetencyCoverage();
    void load();
  }

  async function submit(path: string, payload: unknown, form: HTMLFormElement) {
    if (submissionLock.current || busy) return;
    submissionLock.current = true;
    const assigning = path === "/api/training/assignments";
    if (assigning) setAssignmentFeedback("Assigning training…");
    setBusy(true); setNotice("");
    try {
      const response = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        const message = body?.error || "Training operation failed.";
        if (assigning) setAssignmentFeedback(message); else setNotice(message);
        return;
      }
      form.reset();
      if (path === "/api/training/completions") selectCompletionAssignment("");
      if (path === "/api/training/lifecycle") {
        setLifecycleAssignmentId("");
        setLifecycleAction("");
      }
      if (assigning) {
        setPreselectedCourseId("");
        setAssignmentFormVersion(version => version + 1);
        const result = body?.data;
        if (typeof result?.createdCount === "number" && typeof result?.skippedCount === "number") {
          setAssignmentFeedback(`${result.replayed ? "Original submission confirmed. " : ""}${result.createdCount} assignment${result.createdCount === 1 ? "" : "s"} created; ${result.skippedCount} already had open training and were left unchanged.`);
          setSelectedAssignmentEmployees([]);
          setAssignmentEmployeeQuery("");
          assignmentSubmission.current = null;
        } else setAssignmentFeedback("Training successfully assigned.");
      } else setNotice("Training operation recorded with audit evidence.");
      const refreshed = await load(true);
      if (!refreshed) {
        const message = "Saved successfully, but the register could not be refreshed. Reload before making further changes.";
        if (assigning) setAssignmentFeedback(message); else setNotice(message);
      }
      return true;
    } catch {
      const message = "Unable to confirm the save. Check the assignment register before retrying.";
      if (assigning) setAssignmentFeedback(message); else setNotice(message);
    } finally {
      submissionLock.current = false;
      setBusy(false);
    }
  }

  async function createCourse(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = new FormData(event.currentTarget);
    await submit("/api/training/courses", { code: String(form.get("code")), title: String(form.get("title")), description: String(form.get("description")) || null }, event.currentTarget);
  }

  async function createAssignment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = new FormData(event.currentTarget);
    if (selectedAssignmentEmployees.length < 1 || selectedAssignmentEmployees.length > 100) return;
    const payload = { employeeIds: [...selectedAssignmentEmployees].sort(), courseId: String(form.get("courseId")), assignedAt: String(form.get("assignedAt")), dueAt: String(form.get("dueAt")) || null };
    const signature = JSON.stringify(payload);
    if (assignmentSubmission.current?.signature !== signature) assignmentSubmission.current = { signature, submissionId: crypto.randomUUID() };
    await submit("/api/training/assignments", { ...payload, submissionId: assignmentSubmission.current.submissionId }, event.currentTarget);
  }

  async function lifecycle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canManage || !lifecycleAssignment || !lifecycleAction || busy) return;
    const form = new FormData(event.currentTarget);
    const action = lifecycleAction;
    const reason = String(form.get("reason") ?? "").trim();
    if (!reason) {
      setNotice("Enter a reason for the assignment change.");
      return;
    }
    const assignmentId = lifecycleAssignment.id;
    const payload = action === "cancel" ? { action, assignmentId, reason }
      : action === "amend-due-date" ? { action, assignmentId, reason, expectedVersion: lifecycleAssignment.dueDateVersion ?? 0, dueAt: String(form.get("dueAt")) || null }
      : { action, assignmentId, reason, assignedAt: String(form.get("assignedAt")), dueAt: String(form.get("dueAt")) || null };
    const saved = await submit("/api/training/lifecycle", payload, event.currentTarget);
    if (saved && action === "amend-due-date") backToTrainingAssignments();
  }

  async function complete(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || completionEvidencePending || !activeAssignments.some(assignment => assignment.id === completionAssignmentId)) return;
    const form = new FormData(event.currentTarget);
    const fileId = String(form.get("fileId") || "");
    if (demoCompletionEvidenceRequired && !fileId) {
      setNotice("Select an AVAILABLE governed evidence file before recording this demo training completion.");
      return;
    }
    const saved = await submit("/api/training/completions", { assignmentId: completionAssignmentId, completedAt: new Date(String(form.get("completedAt"))).toISOString(), result: String(form.get("result")) || null, fileId: fileId || null }, event.currentTarget);
    if (saved && completionFromAssignment) {
      setAssignments(current => current.map(assignment => assignment.id === completionAssignmentId
        ? { ...assignment, status: "COMPLETED" } : assignment));
      backToTrainingAssignments();
    }
  }

  const pendingReviews = courseReviews.filter(review => review.status === "PENDING");
  return <section className="workspace-section" aria-labelledby="training-heading">
    <div className="section-heading"><div><p className="eyebrow">Training & competency</p><h2 id="training-heading">Training management</h2></div></div>
    <nav className="module-subnav" aria-label="Training management sections">
      {sections.map(item => <button key={item.id} type="button" className={section === item.id ? "active" : ""}
        aria-current={section === item.id ? "page" : undefined} disabled={busy} onClick={() => navigateTraining(item.id)}>
        <strong>{item.label}</strong>
      </button>)}
      {canManage && <details className="training-actions-menu" ref={trainingActionsMenu} onKeyDown={event => {
        if (event.key !== "Escape" || !event.currentTarget.open) return;
        event.preventDefault();
        event.currentTarget.open = false;
        event.currentTarget.querySelector("summary")?.focus();
      }}>
        <summary aria-disabled={busy} onClick={event => { if (busy) event.preventDefault(); }}>Training actions</summary>
        <div className="training-menu-actions">
          {trainingActions.map(item => <button key={item.id} type="button" disabled={busy}
            aria-current={section === item.id ? "page" : undefined} onClick={() => navigateTraining(item.id)}>{item.label}</button>)}
        </div>
      </details>}
    </nav>
    {notice && <p role="status">{notice}</p>}

    {section === "assignments" && <div className="module-section-stack">
      <section aria-label="Training assignment overview">
        <h3>Training assignment overview</h3>
        <button type="button" disabled={overviewStatus === "loading" || registerBusy} onClick={() => { void load(); refreshCompetencyCoverage(); refreshAssessmentEvidence(); }}>Refresh assignment and competency counts</button>
        {overviewStatus !== "ready" ? <p role="status">{overviewStatus === "loading" ? "Loading assignment counts…" : "Assignment counts unavailable. Refresh to retry."}</p> : <>
          <div className="stat-grid">{[["Non-cancelled assignments", countedAssignments], ["Completed", completedCount], ["Outstanding", activeAssignments.length], ["Overdue", overdueCount], ["Due within 30 days", dueSoonCount]].map(([label, value]) => <article key={label}><strong>{value}</strong><span>{label}</span></article>)}</div>
          <p><strong>Assignment completion:</strong> {countedAssignments ? Math.round(completedCount / countedAssignments * 1000) / 10 + "%" : "Not applicable"} (excludes cancelled assignments; not a current competency measure).</p>
          {canManage && assessmentReportStatus !== "ready" && <p role="status">
            {assessmentReportStatus === "loading" ? "Checking for passing assessments…" : "Passing assessment summary unavailable."}
          </p>}
          {canManage && assessmentReportStatus === "ready" && awaitingVerification.length > 0 &&
            <button type="button" disabled={registerBusy} onClick={() => {
              setTargetAssignmentId("");
              setAssignmentEmployeeId("");
              setAssignmentCourseId("");
              setAssignmentQuery("");
              setAssignmentStatus("AWAITING_VERIFICATION");
              assignmentListHeading.current?.focus();
            }}>Passing assessments to verify ({awaitingVerification.length})</button>}

          {courses.length > 0 && <details className="workspace-disclosure">
            <summary>Completion by course</summary>
            <div className="workspace-disclosure-content">
              <div className="table-wrap"><table><thead><tr><th>Course</th><th>Completed</th><th>Outstanding</th><th>Completion</th></tr></thead><tbody>{courses.map(course => { const rows = assignments.filter(assignment => assignment.courseId === course.id && assignment.status !== "CANCELLED"); const done = rows.filter(assignment => assignment.status === "COMPLETED").length; return <tr key={course.id}><td>{course.title}</td><td>{done}</td><td>{rows.length - done}</td><td>{rows.length ? Math.round(done / rows.length * 1000) / 10 + "%" : "Not applicable"}</td></tr>; })}</tbody></table></div>
            </div>
          </details>}
        </>}
      </section>
      <div ref={assignmentListHeading} id="training-assignment-list" tabIndex={-1} className="section-heading"><div><h3>Training assignments</h3><p>Browse governed training assignments and their current lifecycle state.</p></div></div>
      {unscheduledCount > 0 && <p>{unscheduledCount} open assignment{unscheduledCount === 1 ? "" : "s"} without a due date.</p>}
      <div className="admin-form">
        {targetAssignmentId&&<p>{register.data?.total===0&&assignmentStatus==="ALL"&&!assignmentQuery.trim()&&!assignmentCourseId&&!assignmentEmployeeId?"The selected training assignment is unavailable.":"Showing the selected training assignment."} <button type="button" disabled={registerBusy} onClick={()=>setTargetAssignmentId("")}>Show all assignments</button></p>}
        {assignmentEmployeeId && <p>Filtered to {employeeById.get(assignmentEmployeeId)?.employeeNumber ?? assignmentEmployeeId} <button type="button" disabled={registerBusy} onClick={() => setAssignmentEmployeeId("")}>Clear employee filter</button></p>}
        <label>Search assignments<input type="search" maxLength={200} disabled={registerBusy} value={assignmentQuery} onChange={(event) => setAssignmentQuery(event.target.value)} placeholder="Employee name, number, or course" /></label>
        <label>Course<select value={assignmentCourseId} disabled={registerBusy} onChange={event=>setAssignmentCourseId(event.target.value)}>
          <option value="">All courses</option>{courses.map(course=><option key={course.id} value={course.id}>{course.code} · {course.title}</option>)}
        </select></label>
        <label>Assignment status<select value={assignmentStatus} disabled={registerBusy} onChange={(event) => setAssignmentStatus(event.target.value as AssignmentRegisterStatus)}>
          <option value="ALL">All statuses</option>
          <option value="ASSIGNED">Assigned · due after 30 days</option>
          <option value="UNSCHEDULED">Assigned · no due date</option>
          <option value="OVERDUE">Overdue</option>
          <option value="DUE_SOON">Due within 30 days</option>
          {canManage &&
            <option value="AWAITING_VERIFICATION">Awaiting verification</option>}
          <option value="COMPLETED">Completed</option>
          <option value="CANCELLED">Cancelled</option>
        </select></label>
        <button type="button" disabled={registerBusy} onClick={()=>{setTargetAssignmentId("");setAssignmentEmployeeId("");setAssignmentCourseId("");setAssignmentQuery("");setAssignmentStatus("ALL");setAssignmentPaging({scope:"",page:1});}}>Clear assignment filters</button>
        <button type="button" disabled={registerBusy||(!register.data&&!register.error)} onClick={()=>{setRegisterRevision(v=>v+1);refreshAssessmentEvidence();}}>Refresh register</button>
      </div>
      {canManage&&register.data&&overviewStatus!=="ready"&&<p role="status">The register is available. Wait for the training overview or refresh it before opening governed assignment actions.</p>}
      {assignmentStatus === "AWAITING_VERIFICATION" && register.data &&
        <p>Review the evidence before recording completion.</p>}
      <div className="table-wrap">
        <table className="training-assignment-register" aria-label="Training assignments" aria-busy={!register.data&&!register.error}>
          <thead><tr><th>Employee</th><th>Course</th><th>Assigned</th><th>Due</th><th>Status</th><th>Lifecycle evidence</th>{canManage && <th>Action</th>}</tr></thead>
          <tbody>{pagedAssignments.map(({ assignment, status, employeeLabel, courseLabel, courseCode, hasPassingAssessment }) => (
            <tr key={assignment.id}>
              <td>{employeeLabel}</td><td>{courseLabel}{registerCanManage && assignment.publishedVersionId && <div>
                <button type="button" aria-expanded={pinnedPreviewAssignmentId === assignment.id}
                  onClick={() => setPinnedPreviewAssignmentId(current => current === assignment.id ? "" : assignment.id)}>
                  {pinnedPreviewAssignmentId === assignment.id ? "Hide assigned version" : "View assigned version"}
                </button>
              </div>}{["DEMO-HIPAA", "DEMO-BBP"].includes(courseCode) && <div className="training-assignment-preview-action"><button type="button" className="training-lesson-button" aria-expanded={previewAssignmentId === assignment.id} onClick={() => setPreviewAssignmentId(previewAssignmentId === assignment.id ? "" : assignment.id)}>{previewAssignmentId === assignment.id ? "Hide lessons" : "Open practice lessons"}</button></div>}</td>
              <td>{formatDateOnly(assignment.assignedAt)}</td><td>{formatDateOnly(assignment.dueAt)}</td>
              <td><span className="training-assignment-status" data-state={status}>{status.replaceAll("_"," ").toLowerCase().replace(/^./,s=>s.toUpperCase())}</span>{registerCanManage && assignment.status === "ASSIGNED" && hasPassingAssessment &&
                <div>Passed · awaiting verification</div>}</td><td>{assignment.cancelReason ?? "—"}{(assignment.dueDateVersion ?? 0) > 0 && <TrainingDueDateHistory key={assignment.id+":"+assignment.dueDateVersion} assignmentId={assignment.id} />}{(registerCanManage||assignment.status==="COMPLETED")&&<div><button type="button" disabled={registerBusy} onClick={()=>openTrainingEvidence(assignment,employeeLabel,courseLabel)}>View training evidence</button></div>}</td>
              {canManage && <td>{registerCanManage&&assignment.status === "ASSIGNED" && <>
                <button type="button" disabled={registerBusy}
                  aria-label={`${hasPassingAssessment ? "Verify" : "Record"} completion for ${courseLabel} assigned to ${employeeLabel}`}
                  onClick={() => startCompletion(assignment)}>{hasPassingAssessment ? "Verify completion" : "Record completion"}</button>
                <details className="workspace-disclosure">
                  <summary>More actions</summary>
                  <button type="button" className="secondary-button" disabled={registerBusy}
                    onClick={() => startLifecycle(assignment)}>Manage assignment</button>
                </details>
              </>}</td>}
            </tr>
          ))}
          {!pagedAssignments.length && <tr><td colSpan={canManage ? 7 : 6}>
            {register.error?<span role="alert">{register.error}</span>:!register.data?<span role="status">Loading training assignments…</span>:"No training assignments match these filters."}
          </td></tr>}</tbody>
        </table>
      </div>
      {register.data&&<div className="module-action-row">
        <p role="status">{register.data.total} matching assignments · Page {assignmentPage} of {assignmentLastPage} · Due state as of {register.data.asOf} UTC</p>
        <button type="button" disabled={assignmentPage===1||registerBusy} onClick={()=>setAssignmentPaging({scope:assignmentScope,page:assignmentPage-1})}>Previous assignment page</button>
        <button type="button" disabled={assignmentPage>=assignmentLastPage||registerBusy} onClick={()=>setAssignmentPaging({scope:assignmentScope,page:assignmentPage+1})}>Next assignment page</button>
      </div>}
      {canManage&&register.data?.verificationVisible&&<details className="workspace-disclosure">
        <summary>Export all matching assignments CSV</summary>
        <form className="admin-form workspace-disclosure-content" onSubmit={event=>{event.preventDefault();void exportAssignmentRegister();}}>
          <label>Export reason<textarea rows={2} maxLength={500} required disabled={assignmentExporting} value={assignmentExportReason} onChange={event=>setAssignmentExportReason(event.target.value)}/></label>
          <p>Exports all assignments matching the applied filters (up to 10,000), with current due state and exact passing assessment indication. The export reason, scope and digest are recorded. It excludes free-text cancellation reasons and assessment answers.</p>
          <button type="submit" disabled={!assignmentExportReason.trim()||registerBusy}>{assignmentExporting?"Exporting…":"Download assignment CSV"}</button>
        </form>
      </details>}
      {assignmentExportMessage&&<p role="status">{assignmentExportMessage}</p>}
      {registerCanManage && pinnedPreviewAssignmentId && pagedAssignments.some(({ assignment }) => assignment.id === pinnedPreviewAssignmentId) &&
        <AssignedTrainingVersionPreview key={pinnedPreviewAssignmentId} assignmentId={pinnedPreviewAssignmentId} />}
      {previewAssignmentId && pagedAssignments.some(({assignment})=>assignment.id===previewAssignmentId) && (() => {
        const assignment = assignments.find((item) => item.id === previewAssignmentId);
        const course = assignment ? courseById.get(assignment.courseId) : undefined;
        const employee = assignment ? employeeById.get(assignment.employeeId) : undefined;
        if (!assignment || !course || !["DEMO-HIPAA", "DEMO-BBP"].includes(course.code)) return null;
        return <div className="module-section-stack">
          <p><strong>Assigned training preview:</strong> {employee ? `${employee.employeeNumber} · ${employee.lastName}, ${employee.firstName}` : assignment.employeeId} · {course.title} · {assignment.status}</p>
          <p>This is a supervisor-accessible demonstration preview, not an authenticated employee learning session. Practice answers are not saved, and completing the quiz does not change the assignment or create a completion record.</p>
          {canManage ? <DemoTrainingLesson key={assignment.id} courseCode={course.code} assignmentId={assignment.id} /> : <DemoTrainingLesson key={assignment.id} courseCode={course.code} />}
        </div>;
      })()}
      {overviewStatus === "ready" && <details className="workspace-disclosure">
        <summary>Employee training and competency</summary>
        <div className="workspace-disclosure-content">
        <p>Training counts exclude cancelled assignments. Competency counts cover active requirements and use recorded assessment outcomes.</p>
        <label>Search employees<input type="search" value={employeeOverviewQuery} onChange={event => setEmployeeOverviewQuery(event.target.value)} /></label>
        <label><input type="checkbox" checked={employeeAttentionOnly} onChange={event => setEmployeeAttentionOnly(event.target.checked)} /> Outstanding assignments only</label>
        {coverageState === "ready" ? <>
          <label><input type="checkbox" checked={competencyAttentionOnly}
            onChange={event => setCompetencyAttentionOnly(event.target.checked)} /> Competency needs attention only</label>
          <p>Competency as of {competencyCoverage?.asOf} UTC. Past-due assessments can overlap with qualification statuses.
            {showRemediation && " Past-due remediation plans also count as open."}</p>
        </> : <p role="status">{coverageState === "loading" ? "Loading competency coverage…"
          : coverageState === "denied" ? "Competency coverage requires personnel read access."
          : "Competency coverage unavailable. Refresh to retry."}</p>}
        <div className="table-wrap"><table>
          <thead>
            <tr><th rowSpan={2} scope="col">Employee</th><th colSpan={4} scope="colgroup">Training assignments</th>
              {coverageState === "ready" && <th colSpan={7} scope="colgroup">Competency requirements</th>}
              {showRemediation && <th colSpan={3} scope="colgroup">Remediation plans</th>}
              <th rowSpan={2} scope="col">Action</th>
            </tr>
            <tr><th scope="col">Completed</th><th scope="col">Outstanding</th><th scope="col">Overdue</th><th scope="col">Completion</th>
              {coverageState === "ready" && <>
                <th scope="col">Required</th><th scope="col">Qualified</th><th scope="col">Missing initial</th>
                <th scope="col">Expired</th><th scope="col">Conditional</th><th scope="col">Not qualified</th><th scope="col">Past due</th>
              </>}
              {showRemediation && <><th scope="col">Open</th><th scope="col">Past due</th><th scope="col">Closed</th></>}
            </tr>
          </thead>
          <tbody>{employeeOverview.map((row) => <tr key={row.employee.id}>
            <td>{row.employee.employeeNumber} · {row.employee.lastName}, {row.employee.firstName}</td>
            <td>{row.completed}</td><td>{row.outstanding}</td><td>{row.overdue}</td>
            <td>{row.total ? Math.round(row.completed / row.total * 1000) / 10 + "%" : "Not applicable"}</td>
            {coverageState === "ready" && <>
              <td>{row.competency?.required ?? 0}</td><td>{row.competency?.qualified ?? 0}</td>
              <td>{row.competency?.missingInitial ?? 0}</td><td>{row.competency?.expired ?? 0}</td>
              <td>{row.competency?.conditional ?? 0}</td><td>{row.competency?.notQualified ?? 0}</td><td>{row.competency?.pastDue ?? 0}</td>
            </>}
            {showRemediation && <>
              <td>{row.remediation?.open ?? 0}</td><td>{row.remediation?.pastDue ?? 0}</td><td>{row.remediation?.closed ?? 0}</td>
            </>}
            <td><button type="button" disabled={registerBusy} onClick={() => { setTargetAssignmentId(""); setAssignmentEmployeeId(row.employee.id); setAssignmentCourseId(""); setAssignmentQuery(""); setAssignmentStatus("ALL"); document.getElementById("training-assignment-list")?.scrollIntoView({ block: "start" }); }}>View assignments</button></td>
          </tr>)}</tbody>
        </table></div>
        {!employeeOverview.length && <p>No visible active employees match these filters.</p>}
        </div>
      </details>}
      <details className="workspace-disclosure" onToggle={event => {
        if (event.currentTarget.open) setRenewalForecastOpened(true);
      }}>
        <summary>Renewal forecast</summary>
        <div className="workspace-disclosure-content">{renewalForecastOpened && <TrainingRenewalForecast />}</div>
      </details>
    </div>}

    {section === "assign" && canManage && <div className="module-section-stack">
      <div className="section-heading"><div><h3 ref={assignmentFormHeading} tabIndex={-1}>Assign training</h3><p>Assign one approved course to up to 100 active employees at once. Existing open assignments are left unchanged.</p></div></div>
      {!eligibleEmployees.length && <p>No eligible employees are available. Check Personnel and your access to employee records.</p>}
      <form key={assignmentFormVersion} onSubmit={createAssignment} className="admin-form" aria-busy={busy}>
        <fieldset disabled={busy}>
          <legend>Employees ({selectedAssignmentEmployees.length} selected)</legend>
          <label>Find employees<input type="search" value={assignmentEmployeeQuery} onChange={event => setAssignmentEmployeeQuery(event.target.value)} placeholder="Name or employee number" /></label>
          <div className="workspace-actions">
            <button type="button" className="secondary-button" disabled={!matchingEligibleEmployees.length || matchingSelection.length > 100} onClick={() => setSelectedAssignmentEmployees(matchingSelection)}>Select all matching</button>
            <button type="button" className="secondary-button" disabled={!selectedAssignmentEmployees.length} onClick={() => setSelectedAssignmentEmployees([])}>Clear selection</button>
          </div>
          {matchingSelection.length > 100 && <p>Narrow the search to select no more than 100 employees per batch.</p>}
          <div style={{ maxHeight: "18rem", overflowY: "auto" }}>
            {matchingEligibleEmployees.map(employee => <label key={employee.id} style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
              <input type="checkbox" checked={selectedAssignmentEmployees.includes(employee.id)} disabled={selectedAssignmentEmployees.length >= 100 && !selectedAssignmentEmployees.includes(employee.id)}
                onChange={event => setSelectedAssignmentEmployees(previous => event.target.checked ? [...previous, employee.id] : previous.filter(id => id !== employee.id))} />
              {employee.employeeNumber} · {employee.lastName}, {employee.firstName}
            </label>)}
            {!matchingEligibleEmployees.length && <p>No matching active employees.</p>}
          </div>
        </fieldset>
        <label>Course<select disabled={busy} name="courseId" defaultValue={preselectedCourseId} required><option value="" disabled>Select course</option>{activeCourses.map((course) => (
          <option key={course.id} value={course.id}>{course.code} · {course.title}</option>
        ))}</select></label>
        <label>Assigned date<input disabled={busy} name="assignedAt" type="date" defaultValue={today.slice(0, 10)} required /></label>
        <label>Due date<input disabled={busy} name="dueAt" type="date" /></label>
        <button type="submit" disabled={busy || overviewStatus !== "ready" || !selectedAssignmentEmployees.length || !activeCourses.length}>{busy ? "Assigning training…" : `Assign training to ${selectedAssignmentEmployees.length || 0}`}</button>
      </form>
      <p role="status" aria-live="polite" style={assignmentFeedback ? undefined : { position: "absolute", width: 1, height: 1, overflow: "hidden", clipPath: "inset(50%)", padding: 0, border: 0, margin: 0 }}>{assignmentFeedback}</p>
    </div>}

    {section === "complete" && canManage && <div className="module-section-stack">
      <div className="section-heading"><div>
        <h3 ref={completionHeading} tabIndex={-1}>Record completion</h3>
        <p>Record completion results with governed supporting evidence. Demo HIPAA and Bloodborne Pathogens assignments require an available evidence file. Practice quiz scores do not qualify as official completion evidence.</p>
      </div></div>
      {completionFromAssignment && <>
        {completionAssignment ? <p><strong>{completionCourse ? `${completionCourse.code} · ${completionCourse.title}` : completionAssignment.courseId}</strong>
          {" for "}{completionEmployee ? `${completionEmployee.employeeNumber} · ${completionEmployee.firstName} ${completionEmployee.lastName}` : completionAssignment.employeeId}</p>
          : <p role="status">This assignment is no longer open for completion.</p>}
        <button type="button" className="secondary-button" disabled={busy} onClick={() => {
          selectCompletionAssignment("");
          backToTrainingAssignments();
        }}>Back to training assignments</button>
      </>}
      <form key={completionAssignmentId} onSubmit={complete} className="admin-form">
        {!completionFromAssignment && <label>Assignment
          <select name="assignmentId" value={completionAssignmentId}
            onChange={(event) => selectCompletionAssignment(event.target.value)} disabled={busy} required>
            <option value="" disabled>Select active assignment</option>
            {activeAssignments.map((assignment) => <option key={assignment.id} value={assignment.id}>
              {employeeById.get(assignment.employeeId)?.employeeNumber ?? assignment.employeeId} · {courseById.get(assignment.courseId)?.code ?? assignment.courseId}
            </option>)}
          </select>
        </label>}
        {completionAssignmentId && <p role="status"><strong>Assessment evidence:</strong> {completionAssessmentStatus}</p>}
        {completionAssignment?.publishedVersionId && <AssignedTrainingVersionDisclosure assignmentId={completionAssignment.id} />}
        <label>Completed at<input name="completedAt" type="datetime-local" defaultValue={localDateTimeInputValue(new Date())} required /></label>
        <label>Result<input name="result" maxLength={500} /></label>
        {demoCompletionEvidenceRequired && <p role="status"><strong>Evidence required for {completionCourseCode}:</strong> Select an AVAILABLE governed training evidence file before recording this completion. The administrator must independently verify that the evidence supports completion; a practice score alone is insufficient.</p>}
        {completionAssignmentId && <GovernedEvidenceFilePicker domain="training" disabled={busy}
          required={demoCompletionEvidenceRequired} onSelectionChange={setCompletionEvidenceFileId}
          onAttachmentPendingChange={setCompletionEvidencePending} />}
        <button type="submit" disabled={busy || !completionAssignment || completionEvidencePending ||
          (demoCompletionEvidenceRequired && !completionEvidenceFileId)}>Record completion</button>
      </form>
    </div>}

    {section==="history"&&<TrainingEvidenceHistory key={historyTarget?.id??"all"} canManage={canManage} courses={courses}
      target={historyTarget} onClearTarget={()=>setHistoryTarget(null)} onReturn={()=>{setHistoryTarget(null);backToTrainingAssignments();}}
      onOpenAssignment={openAssignmentFromEvidence}/>}

    {section === "lifecycle" && canManage && <div className="module-section-stack">
      <div className="section-heading"><h3 ref={lifecycleHeading} tabIndex={-1}>Manage training assignment</h3></div>
      <form onSubmit={lifecycle} className="admin-form">
        <label>Assignment<select name="assignmentId" value={lifecycleAssignment?.id ?? ""} required
          onChange={event => { setLifecycleAssignmentId(event.target.value); setLifecycleAction(""); }} disabled={busy}>
          <option value="" disabled>Select active assignment</option>
          {activeAssignments.map(assignment => <option value={assignment.id} key={assignment.id}>
            {employeeById.get(assignment.employeeId)?.employeeNumber ?? assignment.employeeId} · {courseById.get(assignment.courseId)?.title ?? assignment.courseId}
          </option>)}
        </select></label>
        <label>Action<select name="action" value={lifecycleAction} required disabled={busy || !lifecycleAssignment}
          onChange={event => setLifecycleAction(event.target.value as typeof lifecycleAction)}>
          <option value="" disabled>Choose an action</option>
          <option value="amend-due-date">Change due date (keep assignment)</option>
          <option value="cancel">Cancel assignment</option>
          <option value="reassign">Reassign training</option>
        </select></label>
        {lifecycleAssignment && lifecycleAction && <label>Reason<input key={lifecycleAction} name="reason" maxLength={500} disabled={busy} required /></label>}
        {lifecycleAssignment && lifecycleAction === "amend-due-date" && <>
          <label>New due date<input key={lifecycleAssignment.id+":"+lifecycleAssignment.dueDateVersion} name="dueAt" type="date" min={lifecycleAssignment.assignedAt.slice(0,10)} defaultValue={lifecycleAssignment.dueAt?.slice(0,10) ?? ""} disabled={busy} /></label>
          <p>Leave blank to remove the deadline. The assigned course version, assessment attempts and assignment history remain unchanged.</p>
        </>}
        {lifecycleAssignment && lifecycleAction === "reassign" && <>
          <label>New assigned date<input name="assignedAt" type="date" disabled={busy} required /></label>
          <label>New due date<input name="dueAt" type="date" disabled={busy} /></label>
        </>}
        <button type="submit" disabled={busy || !lifecycleAssignment || !lifecycleAction}>
          {lifecycleAction === "cancel" ? "Cancel assignment" : lifecycleAction === "reassign" ? "Reassign training" : lifecycleAction === "amend-due-date" ? "Save due date" : "Apply action"}
        </button>
      </form>
    </div>}

    {section === "courses" && <div className="module-section-stack">
      <div className="section-heading"><div><h3>Training course library</h3><p>Find and assign courses configured for your organization. Demonstration lessons are practice only and do not grant CE credit.</p></div></div>
      <label>Search courses by title or code<input type="search" value={courseQuery} onChange={(event) => setCourseQuery(event.target.value)} placeholder="Search training courses" /></label>
      <label>Course availability<select value={courseStatusFilter} onChange={(event) => setCourseStatusFilter(event.target.value)}><option value="ACTIVE">Active courses</option><option value="ALL">All courses</option><option value="INACTIVE">Inactive courses</option></select></label>
      <label>Course category<select value={courseCategoryFilter} onChange={(event) => setCourseCategoryFilter(event.target.value as CourseCategory)}>{courseCategories.map((category) => <option key={category} value={category}>{category}</option>)}</select></label>
      <p role="status">Showing {visibleCourses.length} of {courses.length} configured courses. Categories are currently assigned only to the two demonstration courses; other courses remain Uncategorized until governed category metadata is implemented.</p>
      <div className="table-wrap">
        <table aria-label="Training courses">
          <thead><tr><th>Course code</th><th>Course title</th><th>Category</th><th>Lessons</th><th>Status</th>{canManage && <th>Action</th>}</tr></thead>
          <tbody>
            {visibleCourses.map((course) => <tr key={course.id}>
              <td>{course.code}</td>
              <td>{course.title}</td>
              <td>{courseCategory(course)}</td>
              <td><button type="button" className="training-lesson-button" disabled={publishedPreviewBusy} aria-expanded={publishedPreviewCourseId === course.id} onClick={() => { void previewPublishedCourse(course); }}>{publishedPreviewCourseId === course.id ? "Hide published course" : "View published course"}</button> {["DEMO-HIPAA", "DEMO-BBP"].includes(course.code) && <button type="button" className="training-lesson-button" aria-expanded={previewCourseCode === course.code} onClick={() => setPreviewCourseCode(previewCourseCode === course.code ? "" : course.code)}>{previewCourseCode === course.code ? "Hide lessons" : "View lessons & quiz"}</button>}</td>
              <td>{course.active ? "Active" : "Inactive"}</td>
              {canManage && <td>{course.active && (
                <button type="button" disabled={busy} aria-label={`Assign ${course.title}`} onClick={() => startAssignment(course)}>Assign course</button>
              )}</td>}
            </tr>)}
            {!visibleCourses.length && <tr><td colSpan={canManage ? 6 : 5}>{courses.length ? "No courses match your filters." : "No training courses have been created."}</td></tr>}
          </tbody>
        </table>
      </div>
      {publishedPreviewCourseId && publishedPreview && <section aria-label="Published course preview">
        <h4>Published course version {publishedPreview.version} — read-only preview</h4>
        <p>This is approved content, not an employee assessment or completion record. Answers are not provided.</p>
        {publishedPreview.lessons.map((lesson, index) => <div key={index}><h5>{index + 1}. {lesson.heading}</h5><p style={{ whiteSpace: "pre-wrap" }}>{lesson.content}</p></div>)}
        <h5>Assessment preview — {publishedPreview.assessment.questions.length} questions, passing score {publishedPreview.assessment.passingScorePercent}%</h5>
        {publishedPreview.assessment.questions.map((question, index) => <div key={index}><strong>{index + 1}. {question.prompt}</strong><ol>{question.choices.map((choice, choiceIndex) => <li key={choiceIndex}>{choice}</li>)}</ol></div>)}
      </section>}
      {previewCourseCode && <DemoTrainingLesson key={previewCourseCode} courseCode={previewCourseCode} />}
      {canManage && <details className="workspace-disclosure">
        <summary>Recurring training policy</summary>
        <div className="workspace-disclosure-content">
        <p>Configure a course renewal interval in months. This records the policy only; it does not automatically assign training, expire completions, or issue reminders.</p>
        <form className="admin-form" onSubmit={(event) => { void saveRenewalPolicy(event); }}>
          <label>Course<select value={renewalCourseId} onChange={(event) => {
            const id = event.target.value;
            setRenewalCourseId(id);
            setRenewalMonths(String(renewalPolicies.find((policy) => policy.courseId === id)?.intervalMonths ?? 12));
          }} required>
            <option value="">Select course</option>
            {courses.map((course) => <option key={course.id} value={course.id}>{course.code} · {course.title}</option>)}
          </select></label>
          <label>Renewal interval<select value={renewalMonths} onChange={(event) => setRenewalMonths(event.target.value)}>
            <option value="none">No renewal policy</option>
            <option value="6">Every 6 months</option>
            <option value="12">Every 12 months</option>
            <option value="24">Every 24 months</option>
            <option value="36">Every 36 months</option>
          </select></label>
          <button type="submit" disabled={busy || !renewalCourseId}>Save renewal policy</button>
        </form>
        <p>{renewalPolicies.length} course(s) with configured renewal intervals.</p>
        </div>
      </details>}

      {canManage && <details className="workspace-disclosure">
        <summary>Course review and publication · {pendingReviews.length} pending</summary>
        <div className="workspace-disclosure-content">
        <p>Review saved course submissions before publishing. Submitters cannot decide their own submissions. Publishing does not enable employee quizzes or certificates.</p>
        <button type="button" onClick={() => { void refreshCourseReviews(); }} disabled={!!reviewBusyId}>Refresh review queue</button>
        <p role="status">{pendingReviews.length} pending review(s); {coursePublications.length} published version(s) shown.</p>
        {pendingReviews.map((review) => <div key={review.id}>
          <p><strong>{courses.find((course) => course.id === review.courseId)?.title ?? "Course"}</strong> — draft revision {review.draftRevision}, submitted {new Date(review.submittedAt).toLocaleDateString()}</p>
          <button type="button" disabled={!!reviewBusyId} onClick={() => { void inspectCourseReview(review); }}>Inspect submitted lessons and quiz</button>
          {inspectedReviewId === review.id && inspectedReviewContent && <div aria-label="Submitted course content">
            <h4>Submitted lessons ({inspectedReviewContent.lessons.length})</h4>
            {inspectedReviewContent.lessons.map((lesson, index) => <div key={index}><strong>{index + 1}. {lesson.heading}</strong><p style={{ whiteSpace: "pre-wrap" }}>{lesson.content}</p></div>)}
            <h4>Submitted assessment ({inspectedReviewContent.assessment.questions.length} questions; pass score {inspectedReviewContent.assessment.passingScorePercent}%)</h4>
            {inspectedReviewContent.assessment.questions.map((question, index) => <div key={index}><strong>{index + 1}. {question.prompt}</strong>
              <ol>{question.choices.map((choice, choiceIndex) => <li key={choiceIndex}>{choice}{choiceIndex === question.correctIndex ? " (correct answer)" : ""}</li>)}</ol>
              <p>Explanation: {question.explanation}</p>
            </div>)}
          </div>}
          <label>Decision reason (required for rejection)<input maxLength={1000} value={reviewReason[review.id] ?? ""} onChange={(event) => setReviewReason((current) => ({ ...current, [review.id]: event.target.value }))} /></label>
          <button type="button" disabled={!!reviewBusyId || inspectedReviewId !== review.id} onClick={() => { void decideCourseReview(review, "APPROVE"); }}>Approve and publish</button>
          <button type="button" disabled={!!reviewBusyId || inspectedReviewId !== review.id} onClick={() => { void decideCourseReview(review, "REJECT"); }}>Reject</button>
        </div>)}
        {coursePublications.length > 0 && <p>Latest published versions: {coursePublications.slice(0, 10).map((publication) => `${courses.find((course) => course.id === publication.courseId)?.code ?? "Course"} v${publication.version}`).join(", ")}</p>}
        </div>
      </details>}
      {canManage && <details className="workspace-disclosure"><summary>Lesson draft composer</summary><div className="workspace-disclosure-content"><p>Create original course lessons and quizzes, save a controlled draft, and submit it for separate review. Local edits remain unsaved until you select Save draft. Only approved published versions are available in the published course preview; this composer does not record employee completion.</p>
        <label>Course for saved draft<select value={draftCourseId} onChange={(event) => { setDraftCourseId(event.target.value); setDraftRevision(0); setDraftLessons([]); setDraftQuestions([]); setDraftPassingScore(80); setNotice("Course changed. Load its saved draft before editing."); }}><option value="">Select a course</option>{courses.map((course) => <option key={course.id} value={course.id}>{course.code} — {course.title}</option>)}</select></label>
        <p>Saved revision: {draftRevision || "Not loaded"}. Drafts are not published.</p>
        <button type="button" disabled={!draftCourseId || draftSaving} onClick={() => { void loadSavedDraft(); }}>Load saved draft</button>
        <button type="button" disabled={!draftCourseId || draftSaving} onClick={() => { void saveCourseDraft(); }}>Save draft to Trace QMS</button>
        <button type="button" disabled={!draftCourseId || !draftRevision || draftSaving} onClick={() => { void submitCourseReview(); }}>Submit saved revision for review</button>
        <label>Restore an exported draft (replaces current local draft)<input type="file" accept=".json,application/json" onChange={(event) => { void importDraft(event.target.files?.[0]); event.target.value = ""; }} /></label>
        <form onSubmit={addDraftLesson} className="admin-form">
          <label>Lesson heading<input value={draftLessonTitle} onChange={(event) => setDraftLessonTitle(event.target.value)} maxLength={160} required /></label>
          <label>Lesson content<textarea value={draftLessonContent} onChange={(event) => setDraftLessonContent(event.target.value)} maxLength={10000} required /></label>
          <button type="submit">Add lesson to local draft</button>
        </form>
        <p role="status">{draftLessons.length} draft lesson(s) in this session.</p>
        {draftLessons.map((lesson, index) => <div key={index}><strong>{index + 1}. {lesson.heading}</strong><p>{lesson.content}</p><button type="button" onClick={() => setDraftLessons((current) => current.filter((_, position) => position !== index))}>Remove lesson {index + 1}</button></div>)}
        <h4>Assessment draft</h4><p>Quiz questions and answer keys are local drafts only. They are not secure assessments or employee completion evidence.</p>
        <label>Proposed passing score (%)<input type="number" min={1} max={100} value={draftPassingScore} onChange={(event) => setDraftPassingScore(Number(event.target.value))} /></label>
        <form onSubmit={addDraftQuestion} className="admin-form">
          <label>Question<input value={draftQuestionPrompt} onChange={(event) => setDraftQuestionPrompt(event.target.value)} maxLength={500} required /></label>
          {draftQuestionChoices.map((choice, index) => <label key={index}>Answer choice {index + 1}<input value={choice} onChange={(event) => setDraftQuestionChoices((current) => current.map((item, position) => position === index ? event.target.value : item))} maxLength={300} required /></label>)}
          <label>Correct answer<select value={draftQuestionCorrect} onChange={(event) => setDraftQuestionCorrect(Number(event.target.value))}>{draftQuestionChoices.map((_, index) => <option key={index} value={index}>Choice {index + 1}</option>)}</select></label>
          <label>Answer explanation<textarea value={draftQuestionExplanation} onChange={(event) => setDraftQuestionExplanation(event.target.value)} maxLength={1000} /></label>
          <button type="submit">Add question to local draft</button>
        </form>
        <p role="status">{draftQuestions.length} draft question(s).</p>
        {draftQuestions.map((question, index) => <div key={index}><strong>{index + 1}. {question.prompt}</strong><p>Correct answer: {question.choices[question.correctIndex]}</p><button type="button" onClick={() => setDraftQuestions((current) => current.filter((_, position) => position !== index))}>Remove question {index + 1}</button></div>)}
        {(draftLessons.length > 0 || draftQuestions.length > 0) && <button type="button" onClick={() => { const blob = new Blob([JSON.stringify({ format: "trace-qms-course-draft-v2", status: "LOCAL_DRAFT_NOT_PUBLISHED", lessons: draftLessons, assessment: { passingScorePercent: draftPassingScore, questions: draftQuestions } }, null, 2)], { type: "application/json" }); const url = URL.createObjectURL(blob); const link = document.createElement("a"); link.href = url; link.download = "trace-qms-course-lessons-draft.json"; link.click(); URL.revokeObjectURL(url); }}>Export local lesson draft (JSON)</button>}
      </div></details>}
      {canManage && <details className="workspace-disclosure">
        <summary>Create course</summary>
        <form onSubmit={createCourse} className="admin-form workspace-disclosure-content">
        <label>Course code<input name="code" maxLength={80} required /></label>
        <label>Course title<input name="title" maxLength={240} required /></label>
        <label>Description<textarea name="description" maxLength={2000} /></label>
        <button type="submit" disabled={busy}>Create course</button>
        </form>
      </details>}
    </div>}
  </section>;
}
