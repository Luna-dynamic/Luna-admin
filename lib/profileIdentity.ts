import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

function identityKey() {
  return createHash("sha256").update("luna-profile-id:").update(process.env.PROFILE_ENCRYPTION_KEY || process.env.JWT_SECRET!).digest();
}

export function encryptIdentity(holder: string, number: string) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", identityKey(), nonce);
  cipher.setAAD(Buffer.from(holder));
  const encrypted = Buffer.concat([cipher.update(number), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString("base64");
}

export function readIdentity(holder: string, value: string) {
  const data = Buffer.from(value, "base64");
  const decipher = createDecipheriv("aes-256-gcm", identityKey(), data.subarray(0, 12));
  decipher.setAAD(Buffer.from(holder));
  decipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString("utf8");
}
