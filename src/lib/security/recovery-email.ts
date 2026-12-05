export interface TransactionalEmail {
  to: string;
  subject: string;
  text: string;
}

export interface TransactionalEmailTransport {
  send(message: TransactionalEmail): Promise<void>;
}

export function createRecoveryEmailDelivery(config: {
  publicOrigin: string;
  transport: TransactionalEmailTransport;
  isVerifiedRecoveryAddress: (email: string) => Promise<boolean>;
}) {
  const origin = new URL(config.publicOrigin);
  if (origin.protocol !== "https:" || origin.username || origin.password ||
      origin.pathname !== "/" || origin.search || origin.hash) {
    throw new Error("Recovery requires a configured HTTPS origin");
  }
  return async (message: { email: string; token: string; expiresAt: Date }) => {
    if (!/^[A-Za-z0-9_-]{43}$/.test(message.token) ||
        !Number.isFinite(message.expiresAt.getTime()) ||
        message.expiresAt.getTime() <= Date.now()) throw new Error("Invalid recovery message");
    if (!(await config.isVerifiedRecoveryAddress(message.email))) return;
    const link = new URL("/login/reset-password", origin);
    // Fragment prevents the token from being included in initial HTTP request logs.
    link.hash = new URLSearchParams({ token: message.token }).toString();
    await config.transport.send({
      to: message.email,
      subject: "Trace QMS password recovery",
      text: [
        "A password reset was requested for your Trace QMS account.",
        "To choose a new password, open this link:",
        link.toString(),
        "This link expires at " + message.expiresAt.toISOString() + " and can only be used once.",
        "If you did not request this change, ignore this email and contact your administrator if concerned.",
        "Never forward or share this link.",
      ].join("\n\n"),
    });
  };
}
