import { Prisma } from "@prisma/client";
import { beforeEach, expect, it, vi } from "vitest";
import { db } from "../db";
import { redeemAdministratorEnrollment } from "./redeem-administrator-enrollment";

vi.mock("../db", () => ({ db: { $transaction: vi.fn() } }));

const transaction = vi.mocked(db.$transaction);
const token = "A".repeat(43);
const password = "synthetic-test-password";

function databaseError(code: string, sqlState?: string) {
  return new Prisma.PrismaClientKnownRequestError("Synthetic database error", {
    code,
    clientVersion: "test",
    meta: sqlState ? { code: sqlState } : undefined,
  });
}

beforeEach(() => {
  transaction.mockReset();
});

it.each([
  { code: "P2034" },
  { code: "P2010", sqlState: "40001" },
])("retries a serialization failure reported as $code", async ({ code, sqlState }) => {
  transaction.mockRejectedValueOnce(databaseError(code, sqlState)).mockResolvedValueOnce(true);

  await expect(redeemAdministratorEnrollment(token, password)).resolves.toBe(true);

  expect(transaction).toHaveBeenCalledTimes(2);
  for (const [, options] of transaction.mock.calls) {
    expect(options).toEqual({ isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }
});

it("stops after three PostgreSQL serialization failures", async () => {
  transaction.mockRejectedValue(databaseError("P2010", "40001"));

  await expect(redeemAdministratorEnrollment(token, password)).resolves.toBe(false);

  expect(transaction).toHaveBeenCalledTimes(3);
});

it("propagates an unrelated raw SQL error without retrying", async () => {
  const error = databaseError("P2010", "42501");
  transaction.mockRejectedValue(error);

  await expect(redeemAdministratorEnrollment(token, password)).rejects.toBe(error);

  expect(transaction).toHaveBeenCalledTimes(1);
});
