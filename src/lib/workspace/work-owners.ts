import { evaluateAuthorization,type AuthorizationContext } from "../security/authorization";
import { db } from "../db";

export type WorkOwner={id:string;firstName:string;lastName:string};
export function canAssignOrganizationWork(context:AuthorizationContext,permissions:readonly string[]){
  return permissions.every(permission=>evaluateAuthorization(context,{organizationId:context.organizationId,permission}).allowed);
}
export async function organizationWorkOwners(context:AuthorizationContext,permissions:readonly string[]):Promise<WorkOwner[]>{
  if(!canAssignOrganizationWork(context,permissions))return [];
  return db.user.findMany({where:{organizationId:context.organizationId,status:"ACTIVE"},select:{id:true,firstName:true,lastName:true},
    orderBy:[{lastName:"asc"},{firstName:"asc"},{id:"asc"}]});
}
