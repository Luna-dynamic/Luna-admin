import type { IUser } from "@/models/User";

export function notificationScope(user: IUser) {
  if (!user.organization) return {};
  if (user.organization.projectRole === "Project member") return { type: "project_milestone" };
  const options: object[] = [{ "metadata.position": user.organization.selected }];
  if (user.organization.mode === "position") options.push({ type: "project_milestone" });
  if (user.organization.legacyHolders.includes(String(user._id))) {
    options.push({ "metadata.position": { $exists: false } });
  }
  return { $or: options };
}
