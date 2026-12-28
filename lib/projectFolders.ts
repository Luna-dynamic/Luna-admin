import { openProject, type ProjectDoc, type ProjectRights, type Project } from "./projects";

// Document collaboration follows project membership, independently of task execution phases.
export function canWriteDocuments(project: Pick<Project, "status">, rights: ProjectRights, member: boolean) {
  return openProject(project) && rights.tier !== 5 && !rights.readOnly &&
    (rights.manage || rights.execute || member);
}

export type Directory = {
  name: string;
  values(): AsyncIterable<Directory | { getFile(): Promise<File> }>;
};

// Files imply their parent folders. Only empty leaves need separate records.
export async function directoryEntries(directory: Directory, parent: string) {
  const files: { file: File; folder: string }[] = [];
  const empty: string[] = [];
  async function visit(dir: Directory, base: string) {
    const folder = joinFolder(base, dir.name);
    if (!validFolder(folder)) throw new Error("Invalid folder path: " + folder);
    let hasChildren = false;
    for await (const item of dir.values()) {
      hasChildren = true;
      if ("getFile" in item) files.push({ folder, file: await item.getFile() });
      else await visit(item, folder);
    }
    if (!hasChildren) empty.push(folder);
  }
  await visit(directory, parent);
  return { files, empty };
}

export function validFolder(path: unknown): path is string {
  return typeof path === "string" && path.length <= 4096 && (path === "" ||
    path.split("/").every(part => part.trim() && part !== "." && part !== ".." &&
      part.length <= 255 && !/[\\\x00-\x1f]/.test(part)));
}

export function joinFolder(parent: string, name: string) {
  return parent ? parent + "/" + name : name;
}

export function uploadFolder(parent: string, relativePath: string) {
  const separator = relativePath.lastIndexOf("/");
  return separator < 0 ? parent : joinFolder(parent, relativePath.slice(0, separator));
}

// Infer parents only from folders and documents visible to this reader.
export function folderContents(parent: string, folders: string[], documents: ProjectDoc[]) {
  const prefix = parent ? parent + "/" : "";
  const children = new Set<string>();
  for (const path of [...folders, ...documents.map(doc => doc.folder || "")]) {
    if (path.startsWith(prefix) && path !== parent) children.add(path.slice(prefix.length).split("/")[0]);
  }
  return {
    folders: [...children].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
    files: documents.filter(doc => (doc.folder || "") === parent),
  };
}
