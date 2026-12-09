import { Prisma } from "@prisma/client";
import {
  qualityEventFollowUpColumn, qualityEventFollowUpJoins,
  type QualityEventFollowUp,
} from "../quality/system-follow-up";

export const QA_MEASUREMENT_SOURCE = "QA_MEASUREMENT";

export type MeasurementFollowUp = QualityEventFollowUp;
export const measurementFollowUpColumn = qualityEventFollowUpColumn;

export function measurementFollowUpJoins(today: string) {
  return qualityEventFollowUpJoins(today, QA_MEASUREMENT_SOURCE, Prisma.sql`measurement`);
}
