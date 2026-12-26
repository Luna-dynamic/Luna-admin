import { randomUUID } from "node:crypto";
import type { ClientSession } from "mongoose";
import { requireProject } from "./projectMutation";
import { updateFiles } from "./projectUpdates";

export type Upload = { id: string; name: string; bytes: Buffer };
export async function readFiles(form: FormData) {
  const files = form.getAll("file");
  requireProject(files.length <= 5 && files.every(f => f instanceof File) &&
    (files as File[]).reduce((n, file) => n + file.size, 0) <= 4 * 1024 * 1024,
    "Attach up to five files totaling 4 MB.", 400);
  const uploads: Upload[] = [];
  for (const file of files as File[]) {
    const bytes = Buffer.from(await file.arrayBuffer());
    const name = file.name.replace(/[\/\\\x00-\x1f]/g, "_");
    requireProject(name.trim() && name.length <= 180 && bytes.length, "Choose a non-empty file with a name up to 180 characters.", 400);
    uploads.push({ id: randomUUID(), name, bytes });
  }
  return uploads;
}

export async function storeFiles(project: string, ref: { milestone: string; comment?: string } | { conversation: string }, files: Upload[], session: ClientSession) {
  if (files.length) await updateFiles().insertMany(files.map(file => ({ ...file, project, ...ref })), { session });
  return files.map(file => ({ id: file.id, name: file.name, size: file.bytes.length }));
}

export function download(file: { bytes: { buffer: Uint8Array }; name: string }) {
  return new Response(new Uint8Array(file.bytes.buffer), { headers: {
    "Content-Type": "application/octet-stream", "Content-Disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(file.name).replace(/['()*]/g, c => "%" + c.charCodeAt(0).toString(16)),
    "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store",
  } });
}
