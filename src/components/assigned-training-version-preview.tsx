"use client";

import { useEffect, useState } from "react";

type AssignedVersion = {
  assignmentId: string;
  version: number;
  lessons: { heading: string; content: string }[];
  assessment: { passingScorePercent: number; questions: { prompt: string; choices: string[] }[] };
};

export function AssignedTrainingVersionDisclosure({ assignmentId }: { assignmentId: string }) {
  const [open, setOpen] = useState(false);
  return <details className="workspace-disclosure assigned-course-material" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>View assigned course material</summary>
    {open && <div className="workspace-disclosure-content">
      <AssignedTrainingVersionPreview assignmentId={assignmentId} />
    </div>}
  </details>;
}

export function AssignedTrainingVersionPreview({ assignmentId }: { assignmentId: string }) {
  const [preview, setPreview] = useState<AssignedVersion | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void fetch(`/api/training/assignment-content?assignmentId=${encodeURIComponent(assignmentId)}`, {
      credentials: "same-origin", cache: "no-store", signal: controller.signal,
    }).then(async response => {
      const body: { data?: AssignedVersion; error?: string } = await response.json();
      if (!response.ok || body.data?.assignmentId !== assignmentId) {
        throw new Error(body.error || "Assigned course version could not be loaded.");
      }
      if (!controller.signal.aborted) setPreview(body.data);
    }).catch(reason => {
      if (!controller.signal.aborted) {
        setError(reason instanceof Error ? reason.message : "Assigned course version could not be loaded.");
      }
    });
    return () => controller.abort();
  }, [assignmentId, attempt]);

  if (error) return <div>
    <p role="alert">{error}</p>
    <button type="button" className="secondary-button" onClick={() => {
      setError("");
      setAttempt(value => value + 1);
    }}>Retry loading course material</button>
  </div>;

  if (!preview) return <p role="status">Loading assigned course version…</p>;

  return <section aria-label="Assigned published course version" className="module-section-stack">
    <h4>Assigned course version {preview.version}</h4>
    <p>Read-only preview of the version pinned to this assignment.</p>
    {preview.lessons.map((lesson, index) => <article key={index}>
      <h5>{index + 1}. {lesson.heading}</h5>
      <p className="assigned-course-lesson">{lesson.content}</p>
    </article>)}
    <h5>Assessment questions ({preview.assessment.questions.length}) · Passing score {preview.assessment.passingScorePercent}%</h5>
    {preview.assessment.questions.map((question, index) => <div key={index}>
      <strong>{index + 1}. {question.prompt}</strong>
      <ol>{question.choices.map((choice, choiceIndex) => <li key={choiceIndex}>{choice}</li>)}</ol>
    </div>)}
  </section>;
}
