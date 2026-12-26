export function validateFiles(files: File[], project = false) {
  const errors: string[] = [];
  if (files.length > 5 || files.reduce((sum, file) => sum + file.size, 0) > 3 * 1024 * 1024) {
    errors.push("Attach up to five files with a combined size of 3 MB.");
  }
  if (!project && files.some(file => !["image/jpeg", "image/png", "application/pdf"].includes(file.type))) {
    errors.push("Choose PDF, JPEG or PNG files.");
  }
  return { valid: !errors.length, errors };
}

export async function prepareAttachments(files: File[], project = false) {
  const validation = validateFiles(files, project);
  if (!validation.valid) throw new Error(validation.errors.join(" "));
  return Promise.all(files.map(async file => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const parts: string[] = [];
    for (let i = 0; i < bytes.length; i += 8192) parts.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
    return { filename: file.name, type: file.type, data: btoa(parts.join("")), url: "", uploadedAt: new Date().toISOString() };
  }));
}
