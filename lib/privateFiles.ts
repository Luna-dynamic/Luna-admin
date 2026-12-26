import { randomUUID } from "node:crypto";

export function allowedFile(type: string, data: Buffer) {
  if (!data.length || data.length > 3 * 1024 * 1024) return false;
  if (type === "application/pdf") return data.subarray(0, 5).toString() === "%PDF-";
  if (type === "image/png") return data.subarray(0, 8).toString("hex") === "89504e470d0a1a0a";
  return type === "image/jpeg" && data.subarray(0, 3).toString("hex") === "ffd8ff";
}

export function privateAttachments(input: unknown = [], project = false) {
  if (!Array.isArray(input) || input.length > 5) return null;
  const attachments = [];
  const privateFiles = [];
  let bytes = 0;
  for (const file of input) {
    if (typeof file?.filename !== "string" || !file.filename.trim() || file.filename.length > 180 ||
        typeof file.data !== "string" || file.data.length > 4 * 1024 * 1024) return null;
    const data = Buffer.from(file.data, "base64");
    bytes += data.length;
    if (!data.length || bytes > 3 * 1024 * 1024 || !project && !allowedFile(file.type, data)) return null;
    const id = randomUUID();
    privateFiles.push({ id, type: project ? "application/octet-stream" : file.type, data });
    attachments.push({ filename: file.filename, url: "/api/financial-records/attachment?id=" + id, uploadedAt: new Date() });
  }
  return { attachments, privateFiles };
}
