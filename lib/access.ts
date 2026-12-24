export const departments = {
  "HR & People": ["HR Assistant", "Recruiter", "HR Officer", "HR Manager"],
  "Finance & Accounts": ["Accounts Assistant", "Accountant", "Finance Officer", "Finance Manager"],
  "Marketing & Communications": ["Social Media Officer", "Content Creator", "Designer", "Marketing Manager"],
  "Engineering & Technical": ["Technician", "Engineer", "Project Engineer", "Technical Lead"],
  "Operations & Logistics": ["Driver", "Dispatcher", "Fleet Officer", "Operations Manager"],
  Security: ["Security Officer", "Shift Supervisor", "Security Manager"],
  "Facilities & Cleaning": ["Cleaner", "Facilities Assistant", "Supervisor"],
  "Kitchen & Catering": ["Cook", "Kitchen Assistant", "Catering Supervisor"],
  "Procurement & Stores": ["Storekeeper", "Procurement Officer", "Purchasing Manager"],
  Management: ["Department Head", "Director", "Executive"],
} as const;

export type Department = keyof typeof departments;
export const levels = ["Intern", "Staff", "Senior Staff", "Supervisor", "Department Head"] as const;
export const roles = ["normal", "moderator", "admin", "super_admin", "corporate", "partner"] as const;
export const roleLabels = {
  normal: "User", moderator: "Moderator", admin: "Admin", super_admin: "Super Admin",
  corporate: "Corporate", partner: "Partner",
};
export const rights = {
  update: "Update assigned tasks",
  review: "Review team tasks",
  assign: "Assign tasks",
  draft: "Prepare invoices and expense claims",
  approve: "Approve submitted expenses",
  export: "Export visible financial records",
  staff: "Assign approved staff roles",
} as const;

export type Right = keyof typeof rights;
export interface Assignment {
  department: Department;
  position: string;
  level: typeof levels[number];
  scope: "assigned" | "team";
  project: string;
  supervisor: string;
  expires: string;
  lead: boolean;
  extras: Right[];
  blocked: Right[];
  approvalLimit: number;
}
export interface Account {
  role: string;
  assignments?: Assignment[];
  scoped?: boolean;
}

export const external = (role: string) => role === "partner" || role === "corporate";
export const fullAdmin = (user: Account) =>
  user.role === "super_admin" || (user.role === "admin" && !user.scoped && !user.assignments?.length);

export function activeAssignments(user: Account, now = new Date()) {
  const today = now.toISOString().slice(0, 10);
  return (user.assignments ?? []).filter(a => !a.expires || a.expires >= today);
}

export function availableRights(a: Assignment) {
  const list: Right[] = ["update", "review", "assign"];
  if (a.department === "Finance & Accounts") list.push("draft", "approve", "export");
  if (a.department === "HR & People" && !a.project) list.push("staff");
  return list;
}

export function permissions(a: Assignment, role: string): Right[] {
  const defaults: Right[] = ["update"];
  const rank = levels.indexOf(a.level);
  if (rank >= 2 || role === "moderator" || a.lead) defaults.push("review");
  if (rank >= 3 || a.lead) defaults.push("assign");
  if (a.department === "Finance & Accounts") defaults.push("draft");
  if (a.department === "HR & People" && rank >= 3 && !a.project) defaults.push("staff");
  if (a.department === "Finance & Accounts" && rank === 4) defaults.push("export");
  return availableRights(a).filter(key => {
    if (a.blocked.includes(key)) return false;
    if (external(role)) return key === "update";
    if (a.level === "Intern" && !["update", "draft"].includes(key)) return false;
    return defaults.includes(key) || a.extras.includes(key);
  });
}

export function canManageStaff(user: Account) {
  return fullAdmin(user) || activeAssignments(user).some(a => permissions(a, user.role).includes("staff"));
}

export function sameTeam(a: Assignment, b: Assignment) {
  return a.department === b.department && a.project === b.project;
}

export function defaultAssignment(department: Department = "HR & People"): Assignment {
  return {
    department, position: departments[department][0], level: "Staff", scope: "assigned",
    project: "", supervisor: "", expires: "", lead: false, extras: [], blocked: [], approvalLimit: 0,
  };
}

export function workspaceTeams(user: Account) {
  const teams = activeAssignments(user).map(a => ({ ...a, rights: permissions(a, user.role) }));
  const personal = ["normal", "moderator"].includes(user.role) &&
    (!user.assignments?.length || teams.length > 0) && !teams.some(a => a.department === "Finance & Accounts");
  return { teams, personal };
}

export function navigation(user: Account) {
  const { teams, personal } = workspaceTeams(user);
  const can = (right: Right) => teams.some(a => a.rights.includes(right));
  const finance = !external(user.role) && teams.some(a => a.department === "Finance & Accounts");
  return {
    tasks: !external(user.role) || teams.length > 0, review: can("review"), assign: can("assign"),
    invoices: finance, claims: finance || personal, approvals: can("approve"), export: can("export"),
  };
}
export type WorkspaceNavigation = ReturnType<typeof navigation>;
