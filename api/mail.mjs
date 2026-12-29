export async function send(to, subject, text, key) {
  const { RESEND_API_KEY, EMAIL_FROM } = process.env;
  if (!RESEND_API_KEY || !EMAIL_FROM) throw Error("Email unavailable");
  const escape = (value) =>
    value
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");
  const html =
    '<div style="max-width:540px;margin:auto;font:16px system-ui;color:#24242d;padding:28px"><b style="color:#6557aa">CENTRA</b><h2>' +
    escape(subject) +
    '</h2><p style="white-space:pre-wrap">' +
    escape(text) +
    "</p><hr><small>Everything, in one place.</small></div>";
  const result = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + RESEND_API_KEY,
      "Content-Type": "application/json",
      "Idempotency-Key": key,
    },
    body: JSON.stringify({ from: EMAIL_FROM, to, subject, text, html }),
    signal: AbortSignal.timeout(10000),
  });
  if (!result.ok)
    throw Object.assign(Error("Delivery failed"), {
      permanent:
        result.status < 500 && ![408, 409, 425, 429].includes(result.status),
    });
}
