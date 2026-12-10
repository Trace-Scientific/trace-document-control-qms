"use client";

import { useEffect, useRef, useState } from "react";
import {
  isLearnerAssignmentOverdue, learnerAssignmentState, matchesLearnerAssignmentFilter, prioritizeLearnerAssignments,
  type LearnerAssignment, type LearnerAssignmentFilter,
} from "@/lib/training/learner-assignment";
import { DemoTrainingLesson } from "./demo-training-lesson";
import { AssignedTrainingAssessment } from "./assigned-training-assessment";

type AssessmentAttempt = { id: string; assignmentId: string; courseCode: string; courseTitle: string; submittedAt: string; scorePercent: number; passingScorePercent: number; passed: boolean; correctCount: number; questionCount: number };
type Completion = { id: string; assignmentId: string; courseCode: string; courseTitle: string; completedAt: string; result: string | null };

type PublishedLessons = { version: number; lessons: { heading: string; content: string }[]; assessment: { passingScorePercent: number; questions: { prompt: string; choices: string[] }[] } };

const assignmentFilters: Record<LearnerAssignmentFilter, string> = {
  ALL: "All open assignments",
  READY: "Ready to start",
  OVERDUE: "Overdue",
  AWAITING_VERIFICATION: "Awaiting manager verification",
};

export function MyTrainingWorkspace({ primaryHeading = false }: { primaryHeading?: boolean } = {}) {
  const Heading = primaryHeading ? "h1" : "h2";
  const [assignments, setAssignments] = useState<LearnerAssignment[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [assignmentFilter, setAssignmentFilter] = useState<LearnerAssignmentFilter>("ALL");
  const [assignmentQuery, setAssignmentQuery] = useState("");
  const assignmentFilterSelect = useRef<HTMLSelectElement>(null);
  const [showAssessment, setShowAssessment] = useState(false);
  const [assignmentsRefresh, setAssignmentsRefresh] = useState(0);
  const courseHeading = useRef<HTMLHeadingElement>(null);
  const courseButton = useRef<HTMLButtonElement | null>(null);
  const restoreCourseFocus = useRef(false);
  const [published, setPublished] = useState<PublishedLessons | null>(null);
  const lessonRequest = useRef<AbortController | null>(null);
  const [lessonLoading, setLessonLoading] = useState(false);
  const [lessonError, setLessonError] = useState("");
  const [completions, setCompletions] = useState<Completion[]>([]);
  const [completionQuery, setCompletionQuery] = useState("");
  const [attempts, setAttempts] = useState<AssessmentAttempt[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyRefresh, setHistoryRefresh] = useState(0);
  const [attemptLoading, setAttemptLoading] = useState(true);
  const [attemptError, setAttemptError] = useState("");
  const [completionLoading, setCompletionLoading] = useState(true);
  const [completionError, setCompletionError] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const completionSearch = completionQuery.trim().toLowerCase();
  const hasCompletions = !completionLoading && !completionError && completions.length > 0;
  const visibleCompletions = completions.filter(({ courseTitle, courseCode }) =>
    courseTitle.toLowerCase().includes(completionSearch) || courseCode.toLowerCase().includes(completionSearch),
  );
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/training/my-assignments", { credentials: "same-origin", cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(response.status === 403 ? "Your account is not linked to one active employee record. Contact your QMS administrator." : response.status === 401 ? "Sign in to view your training assignments." : "Training assignments could not be loaded.");
        const body: { data?: { assignments?: LearnerAssignment[] } } = await response.json();
        if (!controller.signal.aborted) setAssignments(body.data?.assignments ?? []);
      })
      .catch((reason: unknown) => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Training assignments could not be loaded."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [assignmentsRefresh]);
  useEffect(() => {
    if (!historyOpen) return;
    const controller = new AbortController();
    void fetch("/api/training/my-assessment-history", { credentials: "same-origin", cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(response.status === 403 ? "Your account is not linked to an active employee." : "Assessment history could not be loaded.");
        const body: { data?: { attempts?: AssessmentAttempt[] } } = await response.json();
        if (!controller.signal.aborted) setAttempts(body.data?.attempts ?? []);
      })
      .catch((reason: unknown) => { if (!controller.signal.aborted) setAttemptError(reason instanceof Error ? reason.message : "Assessment history could not be loaded."); })
      .finally(() => { if (!controller.signal.aborted) setAttemptLoading(false); });
    void fetch("/api/training/my-completions", { credentials: "same-origin", cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(response.status === 403 ? "Your account is not linked to one active employee record." : response.status === 401 ? "Sign in to view your completion history." : "Completion history could not be loaded.");
        const body: { data?: { completions?: Completion[] } } = await response.json();
        if (!controller.signal.aborted) setCompletions(body.data?.completions ?? []);
      })
      .catch((reason: unknown) => { if (!controller.signal.aborted) setCompletionError(reason instanceof Error ? reason.message : "Completion history could not be loaded."); })
      .finally(() => { if (!controller.signal.aborted) setCompletionLoading(false); });
    return () => controller.abort();
  }, [historyOpen, historyRefresh]);
  useEffect(() => () => lessonRequest.current?.abort(), []);
  useEffect(() => {
    if (selectedId) courseHeading.current?.focus();
    else if (restoreCourseFocus.current) {
      restoreCourseFocus.current = false;
      if (courseButton.current?.isConnected) courseButton.current.focus();
      else assignmentFilterSelect.current?.focus();
    }
  }, [selectedId]);

  function closeCourse() {
    restoreCourseFocus.current = true;
    selectPractice("");
  }

  function refreshAssignments() {
    setError("");
    setLoading(true);
    setAssignmentsRefresh(value => value + 1);
  }

  function refreshHistory() {
    setCompletionLoading(true);
    setAttemptLoading(true);
    setCompletionError("");
    setAttemptError("");
    setHistoryRefresh(value => value + 1);
  }
  function selectPractice(id: string) {
    lessonRequest.current?.abort();
    setPublished(null);
    setLessonError("");
    setLessonLoading(false);
    setSelectedId(id);
  }
  async function viewApprovedLessons(id: string) {
    lessonRequest.current?.abort();
    const controller = new AbortController();
    lessonRequest.current = controller;
    setLessonLoading(true);
    setSelectedId(id);
    setPublished(null);
    setLessonError("");
    try {
      const response = await fetch(`/api/training/my-assignment-content?assignmentId=${encodeURIComponent(id)}`, { credentials: "same-origin", cache: "no-store", signal: controller.signal });
      if (!response.ok) throw new Error("Approved lessons are unavailable for this assignment.");
      const body: { data: PublishedLessons } = await response.json();
      if (!controller.signal.aborted) setPublished(body.data);
    } catch (reason) {
      if (!controller.signal.aborted) setLessonError(reason instanceof Error ? reason.message : "Unable to load lessons.");
    } finally {
      if (!controller.signal.aborted) setLessonLoading(false);
    }
  }
  const selected = assignments.find(assignment => assignment.id === selectedId);
  const activeAssignments = prioritizeLearnerAssignments(assignments);
  const pastAssignments = assignments.filter(assignment => assignment.status !== "ASSIGNED");
  const today = new Date().toLocaleDateString("en-CA");
  const overdueCount = activeAssignments.filter(assignment => isLearnerAssignmentOverdue(assignment, today)).length;
  const awaitingCount = activeAssignments.filter(assignment =>
    matchesLearnerAssignmentFilter(assignment, "AWAITING_VERIFICATION", today),
  ).length;
  const query = assignmentQuery.trim().toLowerCase();
  const visibleAssignments = activeAssignments.filter(assignment =>
    matchesLearnerAssignmentFilter(assignment, assignmentFilter, today) &&
    `${assignment.courseTitle} ${assignment.courseCode}`.toLowerCase().includes(query),
  );
  const formatDate = (value: string | null) => value?.slice(0, 10) ?? "No due date";

  return <section className="module-section-stack" aria-labelledby="my-training-heading">
    <div className="section-heading"><div><Heading id="my-training-heading">My Training</Heading></div></div>
    <section aria-labelledby="current-training-heading">
      <h2 id="current-training-heading">Current assignments</h2>
      {loading && <p role="status">Loading your assignments…</p>}
      {error && <p role="alert">{error}</p>}
      {!loading && !error && <p role="status">{activeAssignments.length
        ? `${activeAssignments.length} open · ${overdueCount} overdue · ${awaitingCount} awaiting manager verification`
        : "You have no open training assignments."}</p>}
      <button type="button" className="secondary-button" disabled={loading || !!selected} onClick={refreshAssignments}>Refresh assignments</button>
      {!loading && !error && activeAssignments.length > 0 && <>
        <div className="my-training-filters">
          <label>Find a course
            <input type="search" placeholder="Course name or code" value={assignmentQuery} disabled={!!selected}
              onChange={event => setAssignmentQuery(event.target.value)} />
          </label>
          <label>Assignment status
            <select ref={assignmentFilterSelect} disabled={!!selected} value={assignmentFilter}
              onChange={event => setAssignmentFilter(event.target.value as LearnerAssignmentFilter)}>
              {Object.entries(assignmentFilters).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
        </div>
        {visibleAssignments.length === 0 ? <p role="status">No open assignments match those filters.</p> : <div className="table-wrap"><table>
        <thead><tr><th scope="col">Course</th><th scope="col">Due</th><th scope="col">Status</th><th scope="col">Next step</th></tr></thead>
        <tbody>{visibleAssignments.map(assignment => {
          const { state, action } = learnerAssignmentState(assignment);
          const overdue = isLearnerAssignmentOverdue(assignment, today);
          return <tr key={assignment.id}>
            <td>{assignment.courseTitle} ({assignment.courseCode})</td>
            <td>{formatDate(assignment.dueAt)}{overdue && " · Overdue"}</td><td>{state}</td>
            <td>{action ? <button type="button" aria-expanded={selectedId === assignment.id} onClick={event => {
              if (selectedId === assignment.id) {
                closeCourse();
                return;
              }
              courseButton.current = event.currentTarget;
              if (assignment.publishedVersion) {
                setShowAssessment(!assignment.hasPassingAssessment);
                void viewApprovedLessons(assignment.id);
              } else {
                selectPractice(assignment.id);
              }
            }}>{selectedId === assignment.id ? "Close course" : action}</button> : "Follow your training plan"}</td>
          </tr>;
        })}</tbody>
      </table></div>}
      </>}
    </section>
    {selected && <section className="module-section-stack" aria-labelledby="selected-course-heading">
      <h3 id="selected-course-heading" ref={courseHeading} tabIndex={-1}>{selected.courseTitle}</h3>
      {lessonLoading && <p role="status">Loading approved course lessons…</p>}
      {lessonError && <p role="alert">{lessonError}</p>}
      {published && <>
        <p>Approved course version {published.version}</p>
        {published.lessons.map((lesson, index) => <article key={index}><h4>{lesson.heading}</h4><p style={{ whiteSpace: "pre-wrap" }}>{lesson.content}</p></article>)}
        {showAssessment ? <AssignedTrainingAssessment key={selected.id} assignmentId={selected.id} assessment={published.assessment}
          onRecorded={result => {
            if (result.passed) {
              setAssignments(current => current.map(assignment => assignment.id === selected.id
                ? { ...assignment, hasPassingAssessment: true } : assignment));
            }
            if (historyOpen) refreshHistory();
          }} /> : <p>Your passing assessment is recorded. Your training manager records official completion.</p>}
      </>}
      {!selected.publishedVersion && <>
        <p>Practice results do not count toward official training completion.</p>
        <DemoTrainingLesson key={selected.id} courseCode={selected.courseCode} assignmentId={selected.id} employeePractice />
      </>}
      <button type="button" className="secondary-button" onClick={closeCourse}>Back to current assignments</button>
    </section>}
    <details onToggle={event => {
      if (event.currentTarget.open && !historyOpen) {
        setHistoryOpen(true);
      }
    }}>
      <summary>Training history and certificates</summary>
      {historyOpen && <div className="module-section-stack">
        <button type="button" disabled={completionLoading || attemptLoading} onClick={() => {
          refreshHistory();
          if (!selected) refreshAssignments();
        }}>Refresh training history</button>
        {pastAssignments.length > 0 && <section aria-label="Past training assignments">
          <h3>Past assignments</h3>
          <ul>{pastAssignments.map(assignment => <li key={assignment.id}>
            {assignment.courseTitle} ({assignment.courseCode}) · {learnerAssignmentState(assignment).state}
          </li>)}</ul>
        </section>}
        <section aria-labelledby="completion-history-heading">
          <h3 id="completion-history-heading">Official training completion history</h3>
          <p>These are recorded training completions, separate from demonstration quiz practice scores.</p>
          {completionLoading && <p role="status">Loading completion history…</p>}
          {completionError && <p role="alert">{completionError}</p>}
          {!completionLoading && !completionError && completions.length === 0 && <p>No official training completions are recorded for your employee account.</p>}
          {hasCompletions && <div className="admin-form">
            <label>Search completions
              <input id="training-completion-search" type="search" value={completionQuery} onChange={(event) => setCompletionQuery(event.target.value)} placeholder="Course title or code" />
            </label>
          </div>}
          {hasCompletions && visibleCompletions.length === 0 && <p role="status">No completions match your search.</p>}
          {hasCompletions && visibleCompletions.length > 0 && <div className="table-wrap"><table>
            <thead><tr><th>Course</th><th>Completed</th><th>Result</th><th>Certificate</th></tr></thead>
            <tbody>{visibleCompletions.map((completion) => <tr key={completion.id}>
              <td>{completion.courseTitle} ({completion.courseCode})</td>
              <td>{formatDate(completion.completedAt)}</td>
              <td>{completion.result || "Not specified"}</td>
              <td><a href={`/api/training/my-completion-certificate?completionId=${encodeURIComponent(completion.id)}`} target="_blank" rel="noopener noreferrer">Print certificate</a></td>
            </tr>)}</tbody>
          </table></div>}
        </section>
        <section aria-labelledby="assessment-history-heading">
          <h3 id="assessment-history-heading">Assessment attempt history</h3>
          <p>Scores and passing results are separate from official training completions.</p>
          {attemptLoading && <p role="status">Loading assessment history…</p>}
          {attemptError && <p role="alert">{attemptError}</p>}
          {!attemptLoading && !attemptError && attempts.length === 0 && <p>No recorded assessment attempts.</p>}
          {!attemptLoading && !attemptError && attempts.length > 0 && <div className="table-wrap"><table>
            <thead><tr><th>Course</th><th>Submitted</th><th>Score</th><th>Result</th></tr></thead>
            <tbody>{attempts.map((attempt) => <tr key={attempt.id}>
              <td>{attempt.courseTitle} ({attempt.courseCode})</td>
              <td>{formatDate(attempt.submittedAt)}</td>
              <td>{attempt.scorePercent}% ({attempt.correctCount}/{attempt.questionCount})</td>
              <td>{attempt.passed ? "Passed" : "Not passed"}</td>
            </tr>)}</tbody>
          </table></div>}
        </section>
      </div>}
    </details>
  </section>;
}
