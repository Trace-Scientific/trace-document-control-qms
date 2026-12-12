export type AmendmentPrice={effectiveAt:Date;currentRecurringCents:number;revisedRecurringCents:number;currency:string;cadence:string;activated:boolean};
export function amendmentPeriodPrice(period:{startsAt:string;endsAt:string;currency:string;baseAmountCents:number},cadence:string|null,amendments:readonly AmendmentPrice[]){
 const start=new Date(period.startsAt),end=new Date(period.endsAt);
 if(amendments.some(a=>!a.activated&&a.effectiveAt<end))throw new Error("Resolve approved seat amendment before drafting this billing period");
 const active=amendments.filter(a=>a.activated).sort((a,b)=>a.effectiveAt.getTime()-b.effectiveAt.getTime());
 if(active.some((a,i)=>a.currency!==period.currency||a.cadence!==cadence||(a.effectiveAt>start&&a.effectiveAt<end)||(i>0&&(a.effectiveAt.getTime()===active[i-1].effectiveAt.getTime()||a.currentRecurringCents!==active[i-1].revisedRecurringCents))))throw new Error("Amendment pricing requires manual reconciliation");
 if(!active.length)return period.baseAmountCents;
 return active.filter(a=>a.effectiveAt<=start).at(-1)?.revisedRecurringCents??active[0].currentRecurringCents;
}
