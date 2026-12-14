import { Prisma } from "@prisma/client";
import { z } from "zod";

export const utcDate = z.iso.date().refine(value => !value.startsWith("0000"));

export function utcDateFilter(column: Prisma.Sql, { start, end }: { start?: string; end?: string }) {
  return Prisma.sql`
    ${start ? Prisma.sql`AND ${column} >= (${start}::date::timestamp AT TIME ZONE 'UTC')` : Prisma.empty}
    ${end ? Prisma.sql`AND ${column} < ((${end}::date + 1)::timestamp AT TIME ZONE 'UTC')` : Prisma.empty}
  `;
}
