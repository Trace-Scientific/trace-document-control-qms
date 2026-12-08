import {classifyIndicator} from "./indicator-input";
type Definition={measurementType:"COUNT"|"PERCENT"|"DURATION_MINUTES";target:number;warningThreshold:number;direction:"LOWER_IS_BETTER"|"HIGHER_IS_BETTER"};
export function calculateQaMeasurement(definition:Definition,numerator:number,denominator:number|null){
 if(!Number.isFinite(numerator)||numerator<0||numerator>999999999999)throw new Error("Invalid numerator");
 if(definition.measurementType==="PERCENT"){
 if(denominator===null||!Number.isSafeInteger(denominator)||denominator<0||denominator>999999999999||!Number.isSafeInteger(numerator)||numerator>denominator)throw new Error("Invalid percentage counts");
 if(denominator===0)return {value:null,classification:"NO_DATA" as const};
 }else if(denominator!==null||(definition.measurementType==="COUNT"&&!Number.isSafeInteger(numerator)))throw new Error("Invalid measurement");
 const value=Math.round((definition.measurementType==="PERCENT"?numerator/denominator!*100:numerator)*1e6)/1e6;
 const classification=classifyIndicator(value,definition.target,definition.warningThreshold,definition.direction);
 if(classification==="INVALID")throw new Error("Invalid indicator thresholds");
 return {value,classification};
}
