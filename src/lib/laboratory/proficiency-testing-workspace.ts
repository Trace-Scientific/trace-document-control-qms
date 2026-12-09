export interface PtEvent {
  id: string;
  eventCode: string;
  status: "SCHEDULED" | "OPEN" | "SUBMITTED" | "SCORED" | "CLOSED" | "CANCELLED";
  dueAt: string | null;
  laboratoryMethodVersionId: string;
}

export interface PtProgram {
  id: string;
  programCode: string;
  providerName: string;
  status: "ACTIVE" | "INACTIVE";
  laboratoryTestId: string;
  laboratoryMethodId: string;
  events: PtEvent[];
}

export interface PtCatalog {
  tests: { id: string; testCode: string; name: string; status: string }[];
  methods: { id: string; laboratoryTestId: string; methodCode: string; name: string; status: string }[];
  versions: { id: string; laboratoryMethodId: string; versionLabel: string }[];
}

export interface PtEventRecord {
  status: PtEvent["status"];
  submission: { reportedResult: string; submittedAt: string } | null;
  score: { outcome: "SATISFACTORY" | "UNSATISFACTORY"; scoreSummary: string; scoredAt: string } | null;
  followUps: { id: string; description: string; recordedAt: string }[];
  actions: { id: string; toStatus: PtEvent["status"]; reason: string; createdAt: string }[];
}

export function ptEventTransitions(status: PtEvent["status"], record: PtEventRecord) {
  if (status === "SCHEDULED") return ["OPEN", "CANCELLED"] as const;
  if (status === "OPEN") return ["CANCELLED"] as const;
  if (status === "SCORED" && record.score &&
      (record.score.outcome === "SATISFACTORY" || record.followUps.length > 0)) {
    return ["CLOSED"] as const;
  }
  return [];
}
