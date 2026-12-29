import type { RoleAudienceStore } from "./role-audience";
import { RoleAudienceValidationError } from "./role-audience";
import { AudienceDistributionValidationError } from "./audience-distribution";
import { assignLegacyAudience, listLegacyAudienceOptions } from "./audience-distribution-store";

export class PrismaRoleAudienceStore implements RoleAudienceStore {
  async listOptions(organizationId: string) {
    const { roles, documents } = await listLegacyAudienceOptions(organizationId);
    return { roles, documents };
  }
  async assignRole(input: Parameters<RoleAudienceStore["assignRole"]>[0]) {
    try {
      return await assignLegacyAudience({ ...input, audience: { type: "ROLE", id: input.roleId } });
    } catch (error) {
      if (error instanceof AudienceDistributionValidationError) throw new RoleAudienceValidationError(error.message);
      throw error;
    }
  }
}
