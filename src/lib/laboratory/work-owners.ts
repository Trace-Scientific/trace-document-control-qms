import { evaluateAuthorization,type AuthorizationContext } from "../security/authorization";
import { db } from "../db";
export type LaboratoryWorkOwner={id:string;firstName:string;lastName:string};
export function canAssignLaboratoryWork(context:AuthorizationContext){
  return ["lab_test.read","lab_test.manage"].every(permission=>evaluateAuthorization(context,{organizationId:context.organizationId,permission}).allowed);
}
export async function laboratoryWorkOwners(context:AuthorizationContext):Promise<LaboratoryWorkOwner[]>{
  if(!canAssignLaboratoryWork(context))return [];
  return db.user.findMany({where:{organizationId:context.organizationId,status:"ACTIVE"},select:{id:true,firstName:true,lastName:true},
    orderBy:[{lastName:"asc"},{firstName:"asc"},{id:"asc"}]});
}
