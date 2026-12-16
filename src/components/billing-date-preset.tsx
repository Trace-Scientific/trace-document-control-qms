import { getStatementPeriodDates, statementPeriodOptions } from "@/lib/billing/client-statement-period";

export function BillingDatePreset({ label = "Date preset (UTC)", onSelect }: {
  label?: string;
  onSelect: (dates: { start: string; end: string }) => void;
}) {
  return <label>{label} <select value="" onChange={event => {
    const option = statementPeriodOptions.find(([value]) => value === event.target.value);
    if (!option || option[0] === "custom") return;
    onSelect(getStatementPeriodDates(option[0], new Date()));
  }}>
    <option value="">Choose a period</option>
    {statementPeriodOptions.filter(([value]) => value !== "custom").map(([value, text]) =>
      <option key={value} value={value}>{text}</option>)}
  </select></label>;
}
