import type { IUser } from "@/models/User";

export function notificationScope(user: IUser) {
  if (!user.organization) return {};
  const options: object[] = [{ "metadata.position": user.organization.selected }];
  if (user.organization.legacyHolders.includes(String(user._id))) {
    options.push({ "metadata.position": { $exists: false } });
  }
  return { $or: options };
}
