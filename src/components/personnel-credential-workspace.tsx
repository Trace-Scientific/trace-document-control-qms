"use client";
import {PersonnelEvidenceRegisterWorkspace} from "./personnel-evidence-register-workspace";
export function PersonnelCredentialWorkspace({canManage,initialRecordId}:{canManage:boolean;today:string;initialRecordId?:string}){
  return <PersonnelEvidenceRegisterWorkspace kind="credential" canManage={canManage} initialRecordId={initialRecordId}/>;
}
