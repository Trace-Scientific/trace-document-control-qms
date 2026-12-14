export const invoiceDueWindowDays = 30;

export const clientAgingBuckets = [
  { key: "CURRENT", label: "Current", amount: "currentCents", min: null, max: 0 },
  { key: "DAYS_1_30", label: "1–30 days", amount: "days1to30Cents", min: 1, max: 30 },
  { key: "DAYS_31_60", label: "31–60 days", amount: "days31to60Cents", min: 31, max: 60 },
  { key: "DAYS_61_90", label: "61–90 days", amount: "days61to90Cents", min: 61, max: 90 },
  { key: "DAYS_91_120", label: "91–120 days", amount: "days91to120Cents", min: 91, max: 120 },
  { key: "OVER_120", label: "Over 120 days", amount: "over120Cents", min: 121, max: null },
] as const;

export type ClientAgingBucket = typeof clientAgingBuckets[number]["key"];
