import { connectDB } from "@/lib/db";
import { accessFor, type Audit, type Organization } from "@/lib/organization";
import { isPeopleOfficer } from "@/lib/people";
import { canReviewRegistrations } from "@/lib/registrations";
import Project from "@/models/Project";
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
  if (state) {
    const holder = String(user._id);
    const access: import("./organization").Access = accessFor(state.positions, holder, user.role, user.activePosition || "");
    if (access.mode === "waiting" || (access.mode === "special" && !access.current?.projectRole)) {
      const key = access.current?.id || holder;
      const member = !access.current && await Project.exists({ members: holder, memberPositions: holder });
      const guest = !member && await Project.exists({ shares: { $elemMatch: { position: key, holder, role: "Guest" } } });
      if (member || guest) {
        access.mode = "special";
        access.selected = key;
        access.projectRole = member ? "Project member" : "Guest";
      }
    }
    access.peopleDirectory = access.mode === "position" && !!access.current && isPeopleOfficer(access.current);
    access.registrations = access.mode === "system" || access.mode === "position" &&
      !!access.current && canReviewRegistrations(access.current, state.registrations);
    user.organization = access;
  }
  return user;
}

export function sessionAccess(user: IUser) {
  const access = user.organization;
  if (!access) return {};
  return { access: { mode: access.mode, projectRole: access.current?.projectRole || access.projectRole, choices: access.choices, selected: access.selected, approvals: access.approvals, peopleDirectory: access.peopleDirectory, registrations: access.registrations } };
}

export async function positionHolder(id: string) {
  const { company } = await organizationStore();
  return !!await company.findOne({
    _id: "company", $or: [{ "positions.holder": id }, { "pending.after.holder": id }, { "handovers.to": id }],
  }, { projection: { _id: 1 } });
}
