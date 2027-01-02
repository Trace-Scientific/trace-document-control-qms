import type { CompetencyRequirementPair,CompetencyRequirementRow } from "./competency-requirements";
import { competencyRollups } from "./competency-rollup";
import { competencySchedule } from "./competency-schedule";

export function evaluateCompetencyRequirement(row: CompetencyRequirementRow, today: string) {
  return {
    status: row.assessment ? competencyRollups([row.assessment], today)[0].status : "MISSING_INITIAL" as const,
    schedule: competencySchedule({ ...row, today, latestAssessment: row.assessment }),
  };
}

export type EvaluatedCompetencyRequirement = CompetencyRequirementRow & ReturnType<typeof evaluateCompetencyRequirement> & { assessmentDueSoon: boolean };
export function competencyRequirementNeedsAttention(row: EvaluatedCompetencyRequirement) {
  return row.status !== "CURRENT" || Boolean(row.schedule?.overdue) || row.assessmentDueSoon;
}
export function prioritizeCompetencyRequirements(rows: readonly CompetencyRequirementRow[], today: string) {
  const horizon=new Date(`${today}T00:00:00.000Z`);
  horizon.setUTCDate(horizon.getUTCDate()+30);
  const through=horizon.toISOString().slice(0,10);
  return rows.map(row=>{
    const evaluation=evaluateCompetencyRequirement(row,today);
    return {...row,...evaluation,assessmentDueSoon:Boolean(evaluation.schedule && !evaluation.schedule.overdue && evaluation.schedule.dueOn<=through)};
  }).sort((a,b)=>
    Number(Boolean(b.schedule?.overdue))-Number(Boolean(a.schedule?.overdue)) ||
    Number(competencyRequirementNeedsAttention(b))-Number(competencyRequirementNeedsAttention(a)) ||
    (a.schedule?.dueOn??"9999").localeCompare(b.schedule?.dueOn??"9999") ||
    a.employeeLabel.localeCompare(b.employeeLabel) || a.programLabel.localeCompare(b.programLabel) ||
    a.employeeId.localeCompare(b.employeeId) || a.programId.localeCompare(b.programId));
}

export type CompetencyCoverage = {
  required: number;
  qualified: number;
  missingInitial: number;
  expired: number;
  conditional: number;
  notQualified: number;
  pastDue: number;
};

export function competencyCoverageByEmployee(rows: CompetencyRequirementRow[], today: string) {
  const byEmployee = new Map<string, CompetencyCoverage>();
  for (const row of rows) {
    const counts = byEmployee.get(row.employeeId) ?? {
      required: 0, qualified: 0, missingInitial: 0, expired: 0, conditional: 0, notQualified: 0, pastDue: 0,
    };
    const { status, schedule } = evaluateCompetencyRequirement(row, today);
    counts.required++;
    if (status === "CURRENT" || status === "DUE_SOON") counts.qualified++;
    else if (status === "MISSING_INITIAL") counts.missingInitial++;
    else if (status === "EXPIRED") counts.expired++;
    else if (status === "CONDITIONAL") counts.conditional++;
    else if (status === "NOT_QUALIFIED") counts.notQualified++;
    if (schedule?.overdue) counts.pastDue++;
    byEmployee.set(row.employeeId, counts);
  }
  return Array.from(byEmployee, ([employeeId, counts]) => ({ employeeId, ...counts }));
}

// A targeted link selects the exact pair regardless of ordinary table filters.
// Do not substitute another employee or program when a requirement is retired.
export function matchCompetencyRequirementPair(rows:readonly EvaluatedCompetencyRequirement[],pair:CompetencyRequirementPair){
  return rows.filter(row=>row.employeeId===pair.employeeId&&row.programId===pair.programId);
}
