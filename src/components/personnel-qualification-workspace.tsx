"use client";
import {PersonnelEvidenceRegisterWorkspace} from "./personnel-evidence-register-workspace";
export function PersonnelQualificationWorkspace({canManage,initialRecordId}:{canManage:boolean;today:string;initialRecordId?:string}){
  return <PersonnelEvidenceRegisterWorkspace kind="qualification" canManage={canManage} initialRecordId={initialRecordId}/>;
}
