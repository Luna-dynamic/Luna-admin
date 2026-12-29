import { z } from "zod";

export const ranks = [
  "Founder / Owner", "CEO", "Chief Officer", "Vice President", "Executive Director",
  "Manager", "Senior Specialist", "Specialist", "Special position",
] as const;
export const appointmentMethods = ["Employed", "Nominated", "Selected by owners"] as const;
export const founderCount = 7;
export const majority = 4;

const id = z.string().uuid();
const account = z.string().regex(/^[a-f0-9]{24}$/);
const reason = z.string().trim().min(3).max(500);
const text = z.string().trim().min(3).max(1500);
export const guestRoles = ["Partner", "Stakeholder", "Advisor", "Consultancy", "Guest"] as const;
export const projectRoles = ["Director", "Shareholder", ...guestRoles] as const;
const details = z.object({
  projectRole: z.enum(projectRoles).optional(),
  title: z.string().trim().min(1).max(100),
  holder: z.union([account, z.literal("")]).default(""),
  parent: z.union([id, z.literal("")]),
  department: z.string().trim().min(2).max(100),
  duties: text,
  responsibilities: text,
  authority: text,
  starts: z.string().date(),
  ends: z.union([z.string().date(), z.literal("")]),
  timeline: text,
  payment: text,
  appointment: z.enum(appointmentMethods).optional(),
  financialApproval: z.boolean(),
  paymentOfficer: z.boolean().optional(),
  externalRelations: z.boolean().optional(),
}).strict().refine(p => !p.ends || p.ends >= p.starts, "End date must follow the start date.");

export const command = z.discriminatedUnion("action", [
  z.object({ action: z.literal("setup"), founders: z.array(account).length(founderCount) }).strict(),
  z.object({ action: z.literal("create"), rank: z.number().int().min(1).max(8), details, supervisorOverride: id.optional() }).strict(),
  z.object({ action: z.literal("change"), target: id, details, reason }).strict(),
  z.object({ action: z.literal("delete"), target: id, reason }).strict(),
  z.object({ action: z.literal("approve"), request: id }).strict(),
  z.object({ action: z.literal("reject"), request: id, reason }).strict(),
]);
export type Command = z.infer<typeof command>;
export type Details = z.infer<typeof details>;
export type Position = Details & { id: string; rank: number };
export type Proposal = {
  id: string;
  kind: "appoint" | "change" | "delete";
  target: string;
  before?: Position;
  after?: Position;
  initiatedBy: string;
  initiatedByHolder?: string;
  reason: string;
  routes: string[][];
  founderReview?: boolean;
  approved: string[];
  bypassed: string[];
  requestedAt: string;
};
export type Organization = { revision: number; positions: Position[]; pending: Proposal[]; handovers?: import("./handovers").Handover[]; registrations?: import("./registrations").Registration[] };
export type Audit = {
  at: string; by: string; actor: string; actorId?: string; action: string; subject: string;
  position: string; request?: string; reason?: string; before?: Position; after?: Position;
  recipient?: string; message?: string;
};
export type Choice = { id: string; label: string; title?: string; department?: string; external?: boolean };
export type Access = {
  choices: Choice[];
  selected: string;
  mode: "system" | "position" | "special" | "choose" | "waiting";
  current?: Position;
  projectRole?: Position["projectRole"] | "Project member";
  branch: Position[];
  legacyHolders: string[];
  approvals: boolean;
  peopleDirectory?: boolean;
  registrations?: boolean;
};

export function ancestors(positions: Position[], position: Position) {
  const result: Position[] = [];
  let parent = positions.find(p => p.id === position.parent);
  while (parent) {
    result.push(parent);
    const next = parent.parent;
    parent = positions.find(p => p.id === next);
  }
  return result;
}

export function branchOf(positions: Position[], current: Position) {
  if (current.rank === 0) return positions;
  return positions.filter(p => p.id === current.id || ancestors(positions, p).some(a => a.id === current.id));
}

export function inTerm<T extends Pick<Position, "holder" | "rank" | "starts" | "ends">>(p: T, today = new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10)) {
  return !!p.holder && (p.rank === 0 || (p.starts <= today && (!p.ends || p.ends >= today)));
}

export function accessFor(positions: Position[], userId: string, role: string, selected: string) {
  const mine = positions.filter(p => p.holder === userId && inTerm(p));
  const choices: Choice[] = mine.map(p => {
    const parent = positions.find(other => other.id === p.parent);
    return { id: p.id, title: p.title, department: p.department, external: !!p.projectRole && (guestRoles as readonly string[]).includes(p.projectRole), label: [p.title, p.projectRole, p.department, parent?.title].filter(Boolean).join(" · ") };
  });
  if (role === "admin" || role === "super_admin") {
    choices.push({ id: "system", label: role === "admin" ? "Admin · System" : "Super Admin · System" });
  }
  if (choices.length === 1) selected = choices[0].id;
  const current = mine.find(p => p.id === selected);
  const mode: Access["mode"] = current ? current.rank === 8 ? "special" : "position"
    : selected === "system" && choices.some(c => c.id === selected) ? "system"
    : choices.length ? "choose" : "waiting";
  const branch = current && mode === "position" ? branchOf(positions, current) : [];
  const counts = new Map<string, number>();
  for (const p of positions) counts.set(p.holder, (counts.get(p.holder) ?? 0) + 1);
  return {
    choices, selected: mode === "choose" || mode === "waiting" ? "" : selected, mode, current, branch,
    legacyHolders: branch.filter(p => p.holder && counts.get(p.holder) === 1).map(p => p.holder),
    approvals: branch.some(p => inTerm(p) && (p.financialApproval || p.paymentOfficer)),
  } satisfies Access;
}

export function reportingOptions<T extends Pick<Position, "rank" | "department">>(
  candidates: T[], rank: number, department: string,
) {
  const normalize = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();
  const senior = candidates.filter(p => p.rank > 0 && canCreate(p, rank));
  const matching = senior.filter(p => normalize(p.department) === normalize(department));
  if (!matching.length) return senior.filter(p => p.rank === 1);
  const nearest = Math.max(...matching.map(p => p.rank));
  return matching.filter(p => p.rank === nearest);
}

export function canCreate(parent: Pick<Position, "rank">, rank: number) {
  if (rank === 1) return parent.rank === 0;
  if (rank === 2 || rank === 8) return parent.rank === 1;
  return rank >= 3 && rank <= 7 && parent.rank < rank;
}

export function requiresFounderReview(request: Proposal) {
  return request.kind !== "change" || request.founderReview ||
    request.before?.rank === 1 || request.before?.rank === 2 || request.before?.rank === 8;
}

export function canPropose(actor: Position, target: Position) {
  return target.rank === 1 ? actor.rank === 0 : target.parent === actor.id;
}

export function boardAppointment(request: Proposal) {
  return request.kind === "change" && ["Director", "Shareholder"].includes(request.after?.projectRole || "");
}

export function canDecide(actor: Position, request: Proposal, positions: Position[]) {
  if (request.approved.includes(actor.id) || request.bypassed.includes(actor.id)) return false;
  if (request.kind === "delete") return actor.rank === 0 && inTerm(actor);
  if (request.kind === "appoint" || (request.before?.rank === 1 && request.kind === "change")) return actor.rank === 0;
  if (boardAppointment(request)) return actor.rank === 0 && actor.holder !== request.initiatedByHolder;
  const proposer = positions.find(p => p.id === request.initiatedBy);
  if (!proposer || actor.holder === (request.initiatedByHolder || proposer.holder) || !inTerm(actor)) return false;
  if (request.approved.some(id => positions.find(p => p.id === id)?.holder === actor.holder)) return false;

  if (actor.rank === 0) return true;
  return request.routes.some(route => route.some(id => {
    if (request.approved.includes(id) || request.bypassed.includes(id)) return false;
    const reviewer = positions.find(p => p.id === id)!;
    return id === actor.id || ancestors(positions, reviewer).some(p => p.id === actor.id);
  }));
}

export function nextReviewers(request: Proposal) {
  return [...new Set(request.routes.map(route => route.find(id =>
    !request.approved.includes(id) && !request.bypassed.includes(id))).filter((id): id is string => !!id))];
}
