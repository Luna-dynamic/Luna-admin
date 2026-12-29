import type { IUser } from "@/models/User";

export function notificationScope(user: IUser) {
  if (!user.organization) return {};
  const projectTypes = ["project_milestone", "project_mention", "project_message"];
  if (user.organization.projectRole === "Project member") return { type: { $in: projectTypes } };
  const mail = { type: "new_message", "metadata.lunaMail": true };
  if (user.organization.mode === "special") {
    const projects = { type: { $in: ["project_mention", "project_message"] }, "metadata.position": user.organization.selected };
    return ["Director", "Shareholder"].includes(user.organization.current?.projectRole || user.organization.projectRole || "") ? { $or: [projects, mail] } : projects;
  }
  const options: object[] = [mail, { "metadata.position": user.organization.selected }];
  if (user.organization.mode === "position") options.push({ type: { $in: projectTypes }, "metadata.position": { $exists: false } });
  if (user.organization.legacyHolders.includes(String(user._id))) {
    options.push({ "metadata.position": { $exists: false } });
  }
  return { $or: options };
}
