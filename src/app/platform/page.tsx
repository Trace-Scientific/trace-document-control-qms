import { PlatformAdministrationShell } from "@/components/platform-administration-shell";

export const dynamic = "force-dynamic";

export default function PlatformAdministrationPage() {
  return <PlatformAdministrationShell mfaEnrollmentEnabled={process.env.QMS_MFA_ENROLLMENT_ENABLED === "true"} />;
}
