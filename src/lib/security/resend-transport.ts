import type { TransactionalEmailTransport } from "./recovery-email";

export function createResendTransport(config: {
  apiKey: string;
  from: string;
  allowedRecipients?: readonly string[];
  fetcher?: typeof fetch;
}): TransactionalEmailTransport {
  if (!config.apiKey.trim() || !config.from.trim()) throw new Error("Email configuration missing");
  const allowed = config.allowedRecipients?.map(email => email.trim().toLowerCase());
  const fetcher = config.fetcher ?? fetch;
  return {
    async send(message) {
      if (allowed && !allowed.includes(message.to.trim().toLowerCase())) {
        throw new Error("Recipient not permitted");
      }
      const response = await fetcher("https://api.resend.com/emails", {
        method: "POST",
        redirect: "error",
        headers: { Authorization: "Bearer " + config.apiKey, "Content-Type": "application/json" },
        body: JSON.stringify({ from: config.from, to: [message.to], subject: message.subject, text: message.text }),
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) throw new Error("Transactional email delivery failed");
    },
  };
}
