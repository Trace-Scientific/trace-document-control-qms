export type WorkspaceVisibility = {
  controlledSubmission: boolean;
  lifecycleOperations: boolean;
  acknowledgments: boolean;
  acknowledgmentDistribution: boolean;
  controlledCopies: boolean;
  membershipAdministration: boolean;
  folderManager: boolean;
  retentionAdministration: boolean;
  recordManagement: boolean;
  recordCreate: boolean;
  recordArchive: boolean;
  recordExport: boolean;
  recordTypeAdministration: boolean;
  personnelManagement: boolean;
  personnelManage: boolean;
  trainingManagement: boolean;
  trainingManage: boolean;
  qualityEventManagement: boolean;
  qualityEventManage: boolean;
  equipmentManagement: boolean;
  equipmentManage: boolean;
  inventoryRead: boolean;
  inventoryManage: boolean;
  reportingManagement: boolean;
  reportingManage: boolean;
  reportingExport: boolean;
};

export function workspaceVisibility(permissionKeys: Iterable<string>, organizationPermissionKeys?: Iterable<string>): WorkspaceVisibility {
  const permissions = new Set(permissionKeys);
  const organizationPermissions = organizationPermissionKeys === undefined ? permissions : new Set(organizationPermissionKeys);
  const hasOrganization = (key: string) => permissions.has(key) && organizationPermissions.has(key);
  const has = (key: string) => permissions.has(key);
  return {
    controlledSubmission: has("document.submit") && has("document.review.manage"),
    lifecycleOperations:
      has("document.make_effective") || has("document.retire") || has("document.revise"),
    acknowledgments: has("document.acknowledge"),
    acknowledgmentDistribution: has("document.distribute"),
    controlledCopies: has("document.distribute"),
    membershipAdministration: hasOrganization("administration.manage"),
    folderManager: has("document.read"),
    retentionAdministration: hasOrganization("administration.manage"),
    recordManagement: hasOrganization("record.read"),
    recordCreate: hasOrganization("record.create"),
    recordArchive: hasOrganization("record.archive"),
    recordExport: hasOrganization("record.export"),
    recordTypeAdministration: hasOrganization("administration.manage"),
    personnelManagement: hasOrganization("personnel.read"),
    personnelManage: hasOrganization("personnel.manage"),
    trainingManagement: hasOrganization("training.read"),
    trainingManage: hasOrganization("training.manage"),
    qualityEventManagement: hasOrganization("quality_event.read"),
    qualityEventManage: hasOrganization("quality_event.manage"),
    equipmentManagement: hasOrganization("equipment.read"),
    equipmentManage: hasOrganization("equipment.manage"),
    inventoryRead: hasOrganization("inventory.read"),
    inventoryManage: hasOrganization("inventory.manage"),
    reportingManagement: hasOrganization("report.read"),
    reportingManage: hasOrganization("report.manage"),
    reportingExport: hasOrganization("report.export"),
  };
}
