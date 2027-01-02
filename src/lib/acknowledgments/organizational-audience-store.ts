import type { OrganizationalAudienceStore } from "./organizational-audience";
import { OrganizationalAudienceValidationError } from "./organizational-audience";
import { AudienceDistributionValidationError } from "./audience-distribution";
import { assignLegacyAudience, listLegacyAudienceOptions } from "./audience-distribution-store";

export class PrismaOrganizationalAudienceStore implements OrganizationalAudienceStore {
  async listOptions(organizationId: string) {
    const { sites, departments, documents } = await listLegacyAudienceOptions(organizationId);
    return { sites, departments, documents };
  }
  async assignAudience(input: Parameters<OrganizationalAudienceStore["assignAudience"]>[0]) {
    try {
      return await assignLegacyAudience({ ...input, audience: { type: input.audienceType, id: input.audienceId } });
    } catch (error) {
      if (error instanceof AudienceDistributionValidationError) throw new OrganizationalAudienceValidationError(error.message);
      throw error;
    }
  }
}
