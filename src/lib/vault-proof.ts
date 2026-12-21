import { createHmac, timingSafeEqual } from "node:crypto";

export function proof(user: string, expiry: number) {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error("Missing AUTH_SECRET");
  return (
    expiry +
    "." +
    createHmac("sha256", secret)
      .update(JSON.stringify(["vault", user, expiry]))
      .digest("hex")
  );
}

export function validProof(user: string, token = "") {
  const expiry = Number(token.split(".")[0]);
  if (!Number.isSafeInteger(expiry) || expiry <= Date.now()) return false;
  const expected = Buffer.from(proof(user, expiry));
  const received = Buffer.from(token);
  return (
    expected.length === received.length && timingSafeEqual(expected, received)
  );
}
