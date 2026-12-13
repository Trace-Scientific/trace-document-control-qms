export const billingSupportUrl = "/help?context=billing&tab=support";

export const invoiceStatuses = [
  ["OPEN", "Open"], ["PARTIAL", "Partially settled"], ["PAID", "Paid"], ["OVERDUE", "Overdue"],
  ["CREDITED", "Credited"], ["SETTLED", "Settled"], ["NO_BALANCE", "No balance"], ["VOIDED", "Voided"],
] as const;
export function money(cents:string|number|undefined,currency:string){if(cents===undefined)return "—";try{return new Intl.NumberFormat(undefined,{style:"currency",currency}).format(Number(cents)/100);}catch{return currency+" "+cents+" cents";}}
export function date(value?:string|null){return value?value.slice(0,10):"—";}
