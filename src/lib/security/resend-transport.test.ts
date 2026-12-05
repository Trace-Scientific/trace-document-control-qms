import { describe, expect, it, vi } from "vitest";
import { createResendTransport } from "./resend-transport";

describe("Resend transport", () => {
  const message = { to: "demo@example.invalid", subject: "Synthetic", text: "Synthetic message" };
  it("blocks recipients outside the demo allowlist", async () => {
    const fetcher = vi.fn<typeof fetch>();
    const transport = createResendTransport({ apiKey: "synthetic", from: "sender@example.invalid", allowedRecipients: [], fetcher });
    await expect(transport.send(message)).rejects.toThrow("Recipient not permitted");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("sends to the fixed provider endpoint without following redirects", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 200 }));
    const transport = createResendTransport({ apiKey: "synthetic", from: "sender@example.invalid", allowedRecipients: [message.to], fetcher });
    await transport.send(message);
    expect(fetcher).toHaveBeenCalledWith("https://api.resend.com/emails", expect.objectContaining({ method: "POST", redirect: "error" }));
  });
  it("does not expose provider response details on failure", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response("private details", { status: 400 }));
    await expect(createResendTransport({ apiKey: "synthetic", from: "sender@example.invalid", fetcher }).send(message)).rejects.toThrow("Transactional email delivery failed");
  });
});
