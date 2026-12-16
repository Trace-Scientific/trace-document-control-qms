import Link from "next/link";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { MfaEnrollmentForm } from "@/components/mfa-enrollment-form";
import { db } from "@/lib/db";
import { PlatformAuthenticationRequiredError, requireActivePlatformPrincipal } from "@/lib/platform/authenticated-request";
import { authenticateSession, AuthenticationRequiredError } from "@/lib/security/authenticated-request";

export const metadata = { title: "Trace QMS | Authenticator security", robots: { index: false, follow: false } };

export default async function PlatformAuthenticatorSecurityPage() {
  if (process.env.QMS_MFA_ENROLLMENT_ENABLED !== "true") notFound();
  let userId: string;
  try {
    const token = (await cookies()).get("qms_session")?.value;
    const actor = await authenticateSession(token, "PLATFORM");
    await requireActivePlatformPrincipal(actor.userId);
    userId = actor.userId;
  } catch (error) {
    if (error instanceof AuthenticationRequiredError || error instanceof PlatformAuthenticationRequiredError) {
      redirect("/platform/login");
    }
    throw error;
  }
  const user = await db.user.findUnique({ where: { id: userId }, select: { mfaEnabled: true } });
  if (user?.mfaEnabled) {
    return <main>
      <Link href="/platform">Back to workspace</Link>
      <h1>Authenticator security</h1>
      <p>Authenticator verification is enabled for your account.</p>
    </main>;
  }
  return <MfaEnrollmentForm scope="PLATFORM" />;
}
