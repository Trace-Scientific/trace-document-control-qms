import type { AuthorizationContext } from "../security/authorization";
import { canAssignOrganizationWork,organizationWorkOwners,type WorkOwner } from "../workspace/work-owners";
const permissions=["lab_test.read","lab_test.manage"];
export type LaboratoryWorkOwner=WorkOwner;
export function canAssignLaboratoryWork(context:AuthorizationContext){return canAssignOrganizationWork(context,permissions);}
export function laboratoryWorkOwners(context:AuthorizationContext){return organizationWorkOwners(context,permissions);}
