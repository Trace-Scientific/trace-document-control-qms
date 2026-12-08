export function capacityWarning(used:number,allowance:number|null):"UNKNOWN"|"WITHIN"|"NEAR"|"AT_LIMIT"|"OVER"{
 if(allowance===null||!Number.isFinite(used)||!Number.isFinite(allowance)||used<0||allowance<0)return "UNKNOWN";
 if(used>allowance)return "OVER";
 if(used===allowance)return "AT_LIMIT";
 return used>=allowance*0.8?"NEAR":"WITHIN";
}
export function renewalWarning(date:string|null,today:string):"UNKNOWN"|"PAST"|"DUE_SOON"|"FUTURE"{
 if(!date)return "UNKNOWN";
 const days=(Date.parse(date.slice(0,10))-Date.parse(today.slice(0,10)))/86400000;
 if(!Number.isFinite(days))return "UNKNOWN";
 return days<0?"PAST":days<=30?"DUE_SOON":"FUTURE";
}
