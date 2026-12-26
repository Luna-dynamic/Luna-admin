import type { IUser } from "@/models/User";

export function notificationScope(user: IUser) {
  if (!user.organization) return {};
  const projectTypes = ["project_milestone", "project_mention", "project_message"];
  if (user.organization.projectRole === "Project member") return { type: { $in: projectTypes } };
  if (user.organization.mode === "special") return {
    type: { $in: ["project_mention", "project_message"] }, "metadata.position": user.organization.selected,
  };
  const options: object[] = [{ "metadata.position": user.organization.selected }];
  if (user.organization.mode === "position") options.push({ type: { $in: projectTypes }, "metadata.position": { $exists: false } });
  if (user.organization.legacyHolders.includes(String(user._id))) {
    options.push({ "metadata.position": { $exists: false } });
  }
  return { $or: options };
}
