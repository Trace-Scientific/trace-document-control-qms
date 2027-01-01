"use client";
import {useEffect,useState} from "react";
import {assignmentRegisterFilters,assignmentRegisterPageCount,assignmentRegisterQuery,verifyAssignmentRegisterPage,type AssignmentRegisterFilters,type AssignmentRegisterPage} from "@/lib/training/assignment-register-scope";
export const trainingAssignmentRegisterEndpoint="/api/training/assignment-register";
export function useTrainingAssignmentRegister(filters:AssignmentRegisterFilters,page:number,canManage:boolean,active:boolean,revision:string,onPageOutOfRange:(page:number)=>void){
  const query=assignmentRegisterQuery(filters,page),key=query+":"+canManage+":"+revision;
  const [result,setResult]=useState<{key:string;data:AssignmentRegisterPage}|null>(null);
  const [failure,setFailure]=useState<{key:string;message:string}|null>(null);
  const data=active&&result?.key===key?result.data:null;
  const error=active&&failure?.key===key?failure.message:"";
  useEffect(()=>{
    if(!active)return;
    const controller=new AbortController(), timer=window.setTimeout(()=>{
      void fetch(trainingAssignmentRegisterEndpoint+"?"+query,{credentials:"same-origin",cache:"no-store",signal:controller.signal})
        .then(async response=>{
          if(!response.ok)throw Error(response.status===403?"Assignment register access denied.":"Unable to load training assignments.");
          const payload=await response.json();
          if(controller.signal.aborted)return;
          const params=Object.fromEntries(new URLSearchParams(query));delete params.page;
          const value=verifyAssignmentRegisterPage(payload.data,assignmentRegisterFilters.parse(params),page,canManage);
          const last=assignmentRegisterPageCount(value.total);
          if(page>last){onPageOutOfRange(last);return;}
          setResult({key,data:value});setFailure(null);
        }).catch(problem=>{if(!controller.signal.aborted){setResult(null);setFailure({key,message:problem instanceof Error?problem.message:"Unable to load training assignments."});}});
    },150);
    return()=>{window.clearTimeout(timer);controller.abort();};
  },[active,query,key,page,canManage,onPageOutOfRange]);
  return {data,error};
}
