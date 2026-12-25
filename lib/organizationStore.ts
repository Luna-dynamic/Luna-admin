import { canReservePF } from "@/lib/staffNumber";
import { connectDB } from "@/lib/db";
import { accessFor, type Audit, type Organization } from "@/lib/organization";
import type { IUser } from "@/models/User";

export async function organizationStore() {
  const connection = (await connectDB()).connection;
  const db = connection.db!;
  return {
    connection,
    company: db.collection<Organization & { _id: string }>("organization"),
    history: db.collection<Audit>("position_history"),
  };
}

export async function loadAccess(user: IUser) {
  const { company } = await organizationStore();
  const state = await company.findOne({ _id: "company" }, { projection: { pending: 0 } });
  if (state) user.organization = accessFor(state.positions, String(user._id), user.role, user.activePosition || "");
  return user;
}

export function sessionAccess(user: IUser) {
  const access = user.organization;
  if (!access) return { setupOrganization: canReservePF(user) };
  return { access: { mode: access.mode, choices: access.choices, selected: access.selected, approvals: access.approvals } };
}

export async function positionHolder(id: string) {
  const { company } = await organizationStore();
  return !!await company.findOne({
    _id: "company", $or: [{ "positions.holder": id }, { "pending.after.holder": id }],
  }, { projection: { _id: 1 } });
}
