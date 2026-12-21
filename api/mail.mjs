export async function send(to, subject, text, key) {
  const { RESEND_API_KEY, EMAIL_FROM } = process.env;
  if (!RESEND_API_KEY || !EMAIL_FROM) throw Error("Email unavailable");
  const result = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + RESEND_API_KEY,
      "Content-Type": "application/json",
      "Idempotency-Key": key,
    },
    body: JSON.stringify({ from: EMAIL_FROM, to, subject, text }),
    signal: AbortSignal.timeout(10000),
  });
  if (!result.ok) throw Error("Delivery failed");
}
