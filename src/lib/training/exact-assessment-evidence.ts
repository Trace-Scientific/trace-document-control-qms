import {z} from "zod";

const attempt=z.object({assignmentId:z.uuid(),submittedAt:z.iso.datetime(),passed:z.boolean(),scorePercent:z.number().min(0).max(100)}).strict();
const response=z.object({attempts:z.array(attempt).max(1)}).strict();
export type ExactAssessmentEvidence=z.infer<typeof attempt>;
export function verifyExactAssessmentEvidence(value:unknown,assignmentId:string):ExactAssessmentEvidence|null{
  const result=response.safeParse(value);
  if(!result.success||result.data.attempts.some(row=>row.assignmentId!==assignmentId))
    throw Error("Assessment evidence does not match the selected assignment.");
  return result.data.attempts[0]??null;
}
