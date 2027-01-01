import { overrideAccess, overridableDecision } from "./overridePolicy";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import type { ClientSession } from "mongoose";
import { postUpdate, sharedPosts, updates } from "@/lib/projectUpdates";
import { candidates, memberFields } from "@/lib/projectDirectory";
import { checkPlan, planInput, milestoneAction } from "@/lib/projectMilestones";
import { visibleWorkstreams, canDecideProject, projectMember, projectPeople, rightsFor, type StoredProject } from "@/lib/projectAccess";
import { requireProject, type Mutation } from "@/lib/projectMutation";
import { openProject, phaseOf, phases, sharesMilestone, charterFields, type GateCheck, type Decision, type Share, type Charter } from "@/lib/projects";
import Task from "@/models/Task";
import type { IUser } from "@/models/User";

const text = z.string().trim().min(1).max(3000);
const uuid = z.string().uuid();
const amount = z.number().finite().nonnegative().max(1e12).multipleOf(0.01);
const reason = z.string().trim().min(3).max(500);
const definition = z.object({
  businessCase: text, objectives: text, kpis: text, inScope: text, outOfScope: text,
  deliverables: text, acceptance: text, resources: text, raci: text, risks: text,
}).strict();

export const projectAction = z.object({
  project: z.string().regex(/^[0-9a-f]{24}$/i), revision: z.number().int().nonnegative(),
  command: z.discriminatedUnion("action", [
    z.object({ action: z.literal("definition"), definition }),
    z.object({ action: z.literal("gate"), reason }),
    z.object({ action: z.literal("plan"), reason, plan: planInput }),
    z.object({ action: z.literal("visibility"), policy: z.enum(["full", "selected", "hidden"]) }),
    z.object({ action: z.literal("change"), reason, days: z.number().int().min(-3650).max(3650),
      cost: z.number().finite().min(-1e12).max(1e12).multipleOf(0.01), definition }),
    z.object({ action: z.literal("funding"), kind: z.enum(["capital", "contract"]), reason, amount: amount.positive() }),
    z.object({ action: z.literal("acceptance"), target: z.union([uuid, z.string().regex(/^[0-9a-f]{24}$/i)]), reason }),
    z.object({ action: z.literal("withdraw"), id: uuid }),
    z.object({ action: z.literal("revise"), id: uuid, reason, amount: amount.positive().optional(),
      days: z.number().int().min(-3650).max(3650).optional(), cost: z.number().finite().min(-1e12).max(1e12).multipleOf(0.01).optional(),
      definition: definition.optional(), plan: planInput.optional() }),
    z.object({ action: z.literal("overrideMilestone"), id: uuid, note: reason.min(10) }).strict(),
    z.object({ action: z.literal("decide"), id: uuid, approve: z.boolean(), note: reason }),
    z.object({ action: z.literal("control"), status: z.enum(["On Hold", "Resume", "Cancel"]), reason }),
    z.object({ action: z.literal("update"), message: text }),
    z.object({ action: z.literal("blocker"), milestone: uuid.optional(), kind: z.enum(["Risk","Issue"]).optional(),
      severity: z.enum(["Low","Medium","High","Critical"]).optional(), owner: z.string().max(60).optional(),
      due: z.string().date().optional(), mitigation: reason.optional(), title: reason, task: z.string().regex(/^[a-f0-9]{24}$/i).optional(), escalated: z.boolean() }),
    z.object({ action: z.literal("resolve"), id: uuid, note: reason }),
    z.object({ action: z.literal("ledger"), milestone: uuid.optional(), kind: z.enum(["CapEx", "OpEx", "Labor", "PO", "Quote"]),
      title: reason, vendor: z.string().trim().max(150).optional(), amount: amount.positive(), date: z.string().date() }),
    z.object({ action: z.literal("forecast"), revenue: amount, direct: amount, operating: amount,
      depreciation: amount, interest: amount, tax: amount }),
    z.object({ action: z.literal("member"), departmentRoles: z.array(z.object({
      departmentId: uuid, title: z.string().trim().min(1).max(120), responsibilities: z.string().trim().max(1500),
    })).max(100).optional(), departmentId: z.union([uuid, z.literal("")]).optional(), key: z.union([uuid, z.string().regex(/^[0-9a-f]{24}$/i)]), title: z.string().trim().max(120), responsibilities: z.string().trim().max(1500) }),
    z.object({ action: z.literal("share"), position: z.union([uuid, z.string().regex(/^[0-9a-f]{24}$/i)]), milestones: z.array(uuid).max(250),
      documents: z.array(uuid).max(250), updates: z.array(uuid).max(250).optional(),
      automatic: z.object({ milestones: z.boolean(), documents: z.boolean(), updates: z.boolean() }).optional(),
      label: z.string().trim().min(1).max(150),
      terms: z.enum(["none", "revenue", "billing"]), value: amount.optional() }),
    z.object({ action: z.literal("revoke"), position: z.union([uuid, z.string().regex(/^[0-9a-f]{24}$/i)]) }),
    z.object({ action: z.literal("lead"), position: uuid }),
    z.object({ action: z.literal("workstreams"), position: uuid, milestones: z.array(uuid).max(250) }),
    z.object({ action: z.literal("milestone"), id: uuid, done: z.boolean().optional(), evidence: reason.optional(),
      approver:z.union([z.literal(""),z.string().regex(/^[a-f0-9]{24}$/i)]).optional(),
      proof:z.union([z.literal(""),z.string().trim().max(1500).url().regex(/^https?:\/\//i)]).optional(),
      index: z.number().int().min(0).max(29).optional(), checked: z.boolean().optional() }),
  ]),
});
type Command = z.infer<typeof projectAction>["command"];
const fail = "Your position cannot perform this action.";
const pending = (p: StoredProject) => (p.decisions || []).filter(d => d.state === "Pending");
const start = (p: StoredProject) => p.start && p.end && p.start <= p.end;

function completeDefinition(p: StoredProject) {
  const result = definition.safeParse(p.definition);
  requireProject(result.success && start(p) && p.description && p.category && p.budget !== undefined &&
    p.budgetCurrency && p.milestones.length && p.milestones.every(m => m.due && m.due >= p.start && m.due <= p.end),
    "Complete the charter, project dates, category, description, budget and dated milestones before submission.", 400);
  return result.data;
}

export async function gateReadiness(p: StoredProject, session?: ClientSession): Promise<GateCheck[]> {
  const phase = phaseOf(p);
  const checks = [{ label: "Resolve open blockers", ready: !p.blockers?.some(b => !b.resolved), tab: "Overview" }];
  if (p.baseline && phase>=4 && p.milestones.some(m=>m.priority==="Critical Gate"))
    checks.push({label:"Sign off all critical milestones",ready:p.milestones.every(m=>m.priority!=="Critical Gate" || m.done),tab:"Milestones"});
  if (!p.baseline) {
    const missing = Object.entries(charterFields).filter(([key]) => !p.definition?.[key as keyof Charter]?.trim()).map(([, name]) => name);
    checks.push(
      { label: missing.length ? "Complete the charter · " + missing.join(", ") : "Complete project charter",
        ready: definition.safeParse(p.definition).success, tab: "Charter" },
      { label: "Set project dates, description, category and budget", ready: !!(start(p) && p.description && p.category &&
        p.budget !== undefined && p.budgetCurrency), tab: "Details" },
      { label: "Add milestones with deadlines inside the project dates", tab: "Milestones",
        ready: !!p.milestones.length && p.milestones.every(m => !!m.due && m.due >= p.start && m.due <= p.end) },
    );
  } else if (phase >= 4) {
    const work = { pathwayId: String(p._id) };
    checks.push(
      { label: "Finish all milestones", ready: p.milestones.every(m => m.done), tab: "Milestones" },
      { label: "Finish or cancel open work", tab: "Milestones",
        ready: !await Task.exists({ ...work, status: { $in: ["pending", "in_progress"] } }).session(session || null) },
      { label: "Complete technical and management reviews", tab: "Milestones",
        ready: !await Task.exists({ ...work, status: "completed", milestoneId: { $exists: true },
          confirmed: { $exists: false } }).session(session || null) },
    );
  }
  if (phase === 5) {
    const outstanding = (p.shares || []).filter(share => share.role !== "Shareholder" && p.milestones.some(m => sharesMilestone(share, m.id)) &&
      !p.decisions?.some(d => d.kind === "acceptance" && d.target === share.position && d.state === "Approved" && d.phase === phase));
    checks.push({ label: "Receive handover acceptance" + (outstanding.length ? " · " + outstanding.map(s => s.label).join(", ") : ""),
      ready: !outstanding.length, tab: "Sharing" });
  }
  return checks;
}

async function gate(p: StoredProject, session: ClientSession) {
  const phase = phaseOf(p);
  const checks = await gateReadiness(p, session);
  const blocked = checks.find(check => !check.ready);
  requireProject(!blocked, blocked?.label || "Finish the review requirements.", blocked?.tab === "Charter" ||
    blocked?.tab === "Details" || !p.baseline && blocked?.tab === "Milestones" ? 400 : 409);
  if (!p.baseline) return phase === 1 ? "Feasibility review" : "Charter sign-off";
  requireProject(phase >= 3, "The charter must be signed first.");
  return phase === 5 ? "Project closeout" : "Advance to " + phases[phase];
}

function signed(p: StoredProject, d: Decision) {
  if (d.kind === "plan") return { ...d.plan,
    milestones: d.plan!.milestones.map(m => p.milestones.some(old => old.id === m.id) ? m :
      { ...m, createdBy: d.requestedBy, createdAt: d.decidedAt }),
    workstreams: p.workstreams?.filter(w =>
    d.plan!.milestones.some(m => m.id === w.milestone)) };
  if (d.kind === "milestone") return { milestones: p.milestones.map(m => m.id === d.target ?
    { ...m, done: true, signedBy: d.decidedBy, finishedAt: d.decidedAt, evidence: d.reason, proof:d.proof } : m) };
  if (d.kind === "capital") return { capital: d.cost };
  if (d.kind === "contract") return { contract: d.cost };
  if (d.kind === "change") {
    const end = new Date(Date.parse(p.end) + d.days! * 86400000).toISOString().slice(0, 10);
    const budget = Math.round(((p.budget || 0) + d.cost!) * 100) / 100;
    requireProject(Math.round(budget * 100) >= p.milestones.reduce((sum,m) => sum + Math.round((m.allocation || 0) * 100), 0),
      "Reduce milestone allocations before reducing the budget.", 409);
    requireProject(end >= p.start && p.milestones.every(m => m.due <= end) && budget >= 0 && budget <= 1e12,
      "The change would put milestones outside the schedule or invalidate the budget.", 400);
    return { definition: d.definition, objectives: d.definition!.objectives, end, budget };
  }
  if (d.kind !== "gate") return {};
  if (d.phase === 1) return { phase: 2, status: "Planning" };
  if (!p.baseline) {
    const definition = completeDefinition(p);
    return { phase: Math.max(3, phaseOf(p)), status: "Active", baseline: {
      definition, budget: p.budget, currency: p.budgetCurrency, start: p.start, end: p.end,
      milestones: p.milestones, approvedAt: d.decidedAt,
    } };
  }
  return d.phase === 5 ? { status: "Completed", progress: 100 } : { phase: d.phase + 1 };
}

async function submit(user: IUser, p: StoredProject, session: ClientSession,
  input: Extract<Command, { action: "gate" | "change" | "funding" | "acceptance" }>): Promise<Mutation> {
  const rights = rightsFor(user, p);
  requireProject(rights.canRequest, fail);
  const phase = phaseOf(p);
  const kind = input.action === "funding" ? input.kind : input.action;
  const target = input.action === "acceptance" ? input.target : undefined;
  const current = pending(p);
  requireProject(!current.some(d => d.kind === kind && d.target === target) &&
    !current.some(d => d.kind === "plan" || d.kind === "gate" || kind === "gate"), "Resolve the pending decision first.", 409);
  const d: Decision = { id: randomUUID(), kind, phase, target, title: "", reason: input.reason,
    requester: String(user._id), requestedBy: user.name, at: new Date().toISOString(), state: "Pending" };
  if (input.action === "gate") d.title = await gate(p, session);
  if (input.action === "change") {
    requireProject(rights.canChange && phase < 5, "A change requires an approved charter before handover.");
    d.title = "Charter change";
    d.definition = input.definition;
    d.days = input.days;
    d.cost = input.cost;
    signed(p, d);
  }
  if (input.action === "funding") {
    requireProject(rights.executive && p.budgetCurrency, "An executive must submit this request with a project currency.");
    d.title = input.kind === "capital" ? "Strategic capital" : "Contract sign-off";
    d.cost = input.amount;
  }
  if (input.action === "acceptance") {
    const share = p.shares?.find(s => s.position === target);
    requireProject(phase === 5 && share && share.role !== "Shareholder" && share.holder !== d.requester && p.milestones.some(m => sharesMilestone(share, m.id)) &&
      !p.decisions?.some(a => a.target === target && a.kind === "acceptance" && a.state === "Approved"),
      "Select a shared recipient with published milestones awaiting handover.");
    d.title = "Handover acceptance";
    // A signature covers the exact items the recipient could see at handover.
    if (share.automatic) {
      const milestones = p.milestones.filter(m => sharesMilestone(share, m.id)).map(m => m.id);
      const documents = share.automatic.documents ? await Task.db.collection("project_documents")
        .distinct("id", { project: String(p._id) }, { session }) : share.documents;
      const posts = await updates().distinct("id", sharedPosts(p, share), { session });
      const snapshot = { ...share, milestones, documents, updates: posts, automatic: undefined };
      return { fields: { decisions: [...(p.decisions || []), d], shares: p.shares!.map(s => s === share ? snapshot : s) },
        description: "Requested " + d.title, evidence: { decision: d, share: snapshot } };
    }
  }
  const fields = { decisions: [...(p.decisions || []), d] };
  return { fields, description: "Requested " + d.title, evidence: d };
}

async function publish(user: IUser, p: StoredProject, session: ClientSession,
  input: Extract<Command, { action: "share" | "revoke" }>): Promise<Mutation> {
  requireProject(rightsFor(user, p).share, fail);
  const shares = p.shares || [];
  const old = shares.find(s => s.position === input.position);
  requireProject(input.action === "revoke" || !p.decisions?.some(d => d.target === input.position && d.state === "Pending"),
    "Resolve the pending acceptance before changing access.", 409);
  const remaining = shares.filter(s => s.position !== input.position);
  if (input.action === "revoke") {
    requireProject(old, "This share is unavailable.");
    const decisions = (p.decisions || []).map(d => d.target === input.position && d.kind === "acceptance" && d.state === "Pending" ?
      { ...d, state: "Rejected", note: "Access revoked", decidedAt: new Date().toISOString(), decidedBy: user.name } : d);
    return { fields: { shares: remaining, decisions }, description: "Revoked project access for " + old.label, evidence: old };
  }
  requireProject(!p.decisions?.some(d => d.kind === "acceptance" && d.target === input.position && d.state === "Approved"),
    "A signed handover cannot be modified.", 409);
  const recipient = (await candidates(session, [input.position])).guests.find(a => a.positionId === input.position);
  requireProject(recipient?.guestRole, "Choose an eligible recipient.");
  const shareholder = recipient.guestRole === "Shareholder";
  requireProject(!shareholder || p.shareholderPolicy === "selected" && input.terms === "none",
    "Choose selected shareholder access to publish this project.");
  requireProject(recipient.id !== String(user._id), "Choose another recipient.");
  requireProject(input.milestones.every(id => p.milestones.some(m => m.id === id)),
    "Select approved project milestones.", 400);
  const files = await Task.db.collection("project_documents").countDocuments({
    project: String(p._id), id: { $in: input.documents },
  }, { session });
  requireProject(files === new Set(input.documents).size, "Check the selected deliverables.", 400);
  const posts = await Task.db.collection("project_updates").countDocuments({
    project: String(p._id), id: { $in: input.updates || [] },
    $or: [{ milestone: null }, { milestone: { $in: input.automatic?.milestones ? p.milestones.map(m => m.id) : input.milestones } }],
  }, { session });
  requireProject(posts === new Set(input.updates).size, "Include the milestone for every shared update.", 400);
  requireProject(input.terms === "none" || (input.value && (input.terms === "billing" || input.value <= 100)),
    "Enter agreed milestone billing or a revenue percentage up to 100.", 400);
  const share: Share = { position: recipient.positionId, holder: recipient.id, role: recipient.guestRole, label: input.label,
    automatic: input.automatic, milestones: input.milestones, documents: input.documents, updates: input.updates || [], terms: input.terms,
    ...(input.terms === "none" ? {} : { value: input.value, currency: input.terms === "billing" ? p.budgetCurrency : undefined }) };
  return { fields: { shares: [...remaining, share] }, description: "Updated project visibility for " + share.label,
    evidence: share };
}

export function milestoneOverrideRole(user: IUser, p: StoredProject, d: Decision) {
  if (user.role !== "admin" && user.role !== "super_admin") return;
  if (user.organization && user.organization.mode !== "position") return;
  if (d.kind !== "milestone" || d.state !== "Pending" || d.requester !== String(user._id) ||
      d.cost || d.plan || !d.reason?.trim() || p.cancelled || !openProject(p) ||
      !p.milestones.some(m => m.id === d.target && !m.done)) return;
  const rights = rightsFor(user, p);
  if (rights.readOnly || (!rights.manage && !projectMember(user, p))) return;
  return user.role === "admin" ? "Admin" as const : "Super Admin" as const;
}

export async function govern(user: IUser, p: StoredProject, session: ClientSession, input: Command, override = false): Promise<Mutation> {
  requireProject(!override || (overrideAccess(user) && input.action === "decide"), "Super Admin system access required.");
  const rights = rightsFor(user, p);
  const phase = phaseOf(p);
  const action = input.action;
  if (action === "control") {
    requireProject(rights.board && !["Archived", "Completed"].includes(p.status), fail);
    requireProject(input.status === "Resume" ? p.status === "On Hold" : input.status === "Cancel" || p.status !== "On Hold",
      "This status change is unavailable.", 409);
    const status = input.status === "Resume" ? (phase >= 3 ? "Active" : phase === 2 ? "Planning" : "Draft") :
      input.status === "Cancel" ? "Archived" : "On Hold";
    return { fields: { status, cancelled: status === "Archived" }, description: input.status + " · " + input.reason };
  }
  if (action === "visibility") {
    requireProject(rights.share, fail);
    return { fields: { shareholderPolicy: input.policy, shares: (p.shares || []).filter(s => s.role !== "Shareholder") },
      description: "Changed shareholder visibility to " + input.policy, evidence: { from: p.shareholderPolicy, to: input.policy } };
  }
  if (action === "share" || action === "revoke") return publish(user, p, session, input);
  requireProject(openProject(p), "The project is frozen or closed.", 409);
  if (action === "milestone") return milestoneAction(user, p, session, input);
  if (action === "plan") {
    requireProject(rights.canChange && !pending(p).length, "Resolve outstanding decisions before changing the plan.", 409);
    await checkPlan(p, input.plan, session);
    const d: Decision = { id: randomUUID(), kind: "plan", phase, title: "Project plan change", reason: input.reason,
      plan: input.plan, days: (Date.parse(input.plan.end) - Date.parse(p.end)) / 86400000,
      cost: Math.round((input.plan.budget! - (p.budget || 0)) * 100) / 100,
      requester: String(user._id), requestedBy: user.name, at: new Date().toISOString(), state: "Pending" };
    return { fields: { decisions: [...(p.decisions || []), d] }, description: "Proposed project plan change", evidence: d };
  }
  if (action === "withdraw" || action === "revise") {
    const previous = p.decisions?.find(d => d.id === input.id);
    requireProject(previous && previous.state === "Pending" && previous.requester === String(user._id) &&
      (rights.canRequest || previous.kind === "milestone" && projectMember(user, p)), "Only the original requester can change this pending request.");
    const updated: Decision = { ...previous };
    if (action === "withdraw") {
      updated.state = "Withdrawn";
      updated.decidedBy = user.name;
      updated.decidedAt = new Date().toISOString();
    } else {
      updated.reason = input.reason;
      if (previous.kind === "change") {
        requireProject(rights.canChange, fail);
        updated.definition = input.definition || previous.definition;
        updated.days = input.days ?? previous.days;
        updated.cost = input.cost ?? previous.cost;
        signed(p, updated);
      }
      if (previous.kind === "contract" || previous.kind === "capital") {
        requireProject(rights.executive, fail);
        updated.cost = input.amount ?? previous.cost;
      }
      if (previous.kind === "plan" && input.plan) {
        requireProject(rights.canChange, fail);
        await checkPlan(p, input.plan, session);
        updated.plan = input.plan;
        updated.days = (Date.parse(input.plan.end) - Date.parse(p.end)) / 86400000;
        updated.cost = Math.round((input.plan.budget! - (p.budget || 0)) * 100) / 100;
      }
    }
    return { fields: { decisions: p.decisions!.map(d => d.id === input.id ? updated : d) },
      milestoneId: previous.kind === "milestone" ? previous.target : undefined,
      description: (action === "withdraw" ? "Withdrew " : "Revised ") + previous.title, evidence: { previous, updated } };
  }
  if (action === "overrideMilestone") {
    const d = p.decisions?.find(a => a.id === input.id);
    const overrideRole = d && milestoneOverrideRole(user, p, d);
    requireProject(d && overrideRole, "This milestone cannot be overridden by your account.");
    const decision: Decision = { ...d, state: "Approved", overrideRole, decidedBy: user.name,
      decidedAt: new Date().toISOString(), note: input.note };
    const changes = signed(p, decision);
    return { milestoneId: d.target, fields: { ...changes, decisions: p.decisions!.map(a => a === d ? decision : a) },
      description: overrideRole + " override · Approved · " + d.title, evidence: { decision, changes } };
  }
  if (action === "decide") {
    const d = p.decisions?.find(a => a.id === input.id);
    requireProject(d && (override ? overridableDecision(p, d, String(user._id)) : canDecideProject(user, p, d)), "An independent authorized reviewer is required.");
    if (input.approve && d.kind === "gate") requireProject(await gate(p, session) === d.title, "The gate changed.", 409);
    if (input.approve && d.plan) await checkPlan(p, d.plan, session);
    const signedDecision: Decision = { ...d, state: input.approve ? "Approved" : "Rejected",
      decidedBy: user.name, decidedAt: new Date().toISOString(), note: input.note };
    const changes = input.approve ? signed(p, signedDecision) : {};
    return { milestoneId:d.kind==="milestone"?d.target:undefined,fields: { ...changes, decisions: p.decisions!.map(a => a.id === d.id ? signedDecision : a) },
      description: signedDecision.state + " · " + d.title, evidence: { decision: signedDecision, changes } };
  }
  if (action === "gate" || action === "change" || action === "funding" || action === "acceptance") {
    return submit(user, p, session, input);
  }
  if (action === "blocker") {
    requireProject(rights.execute, fail);
    if (input.milestone) {
      const target = p.milestones.find(m => m.id === input.milestone);
      requireProject(target && !target.done && visibleWorkstreams(user,p)?.includes(target.id) !== false &&
        !p.decisions?.some(d => d.kind === "milestone" && d.target === target.id && d.state === "Pending"),
        "Choose an available milestone.");
      requireProject(input.kind && input.severity && input.mitigation && input.due &&
        (!input.owner || p.memberPositions?.includes(input.owner) && (!p.workstreams?.some(w => w.position === input.owner) ||
          p.workstreams.some(w => w.position === input.owner && w.milestone === target.id))), "Check the owner and response plan.", 400);
    }
    if (input.task) requireProject(await Task.exists({ _id: input.task, pathwayId: String(p._id), ...(rights.manage ? {} :
      { "assignedTo.userId": user._id, positionId: user.organization?.selected }) }).session(session), fail);
    const blocker = { ...input, id: randomUUID(), reporter: user.name, at: new Date().toISOString() };
    return { milestoneId: input.milestone, fields: { blockers: [...(p.blockers || []), blocker] }, description: "Reported " + (input.kind || "blocker") + " · " + input.title };
  }
  requireProject(rights.manage, fail);
  if (action === "member") {
    const { key, title, responsibilities } = input;
    requireProject(title && responsibilities || input.departmentRoles?.length && !title && !responsibilities,
      "Enter a project role and responsibilities or choose a department role.", 400);
    const fields = await memberFields(p, [key], session, title ? [{ key, title, responsibilities }] : []);
    if (!title) fields.assignments = fields.assignments.filter(r => r.key !== key);
    const { departmentId, departmentRoles } = input;
    if (departmentRoles) {
      const byDepartment = new Map(departmentRoles.map(role => [role.departmentId, role]));
      requireProject(byDepartment.size === departmentRoles.length && departmentRoles.every(role =>
        p.departments?.some(d => d.id === role.departmentId)) &&
        (!departmentRoles.length || key !== (p.ownerPosition || p.owner) && key !== p.leadPosition),
        "Choose valid departments for this team member.");
      const departments = (p.departments || []).map(d => {
        const role = byDepartment.get(d.id);
        const members = d.members.filter(k => k !== key);
        const roles = (d.roles || []).filter(r => r.key !== key);
        if (role) {
          members.push(key);
          roles.push({ key, title: role.title, responsibilities: role.responsibilities });
        }
        return { ...d, members, roles };
      });
      return { fields: { ...fields, departments }, description: "Updated department roles · " + (title || departmentRoles.map(r => r.title).join(", ")), evidence: input };
    }
    if (departmentId !== undefined) {
      requireProject(!departmentId || (p.departments?.some(d => d.id === departmentId) &&
        key !== (p.ownerPosition || p.owner) && key !== p.leadPosition), "Choose a department for a team member.");
      return { fields: { ...fields, departments: (p.departments || []).map(d => ({
        ...d, members: [...d.members.filter(k => k !== key), ...(d.id === departmentId ? [key] : [])],
        roles: d.roles?.filter(r => r.key !== key),
      })) }, description: "Assigned project role · " + title, evidence: input };
    }
    return { fields, description: "Assigned project role · " + title, evidence: input };
  }
  if (action === "resolve") {
    const b = p.blockers?.find(a => a.id === input.id);
    requireProject(b && !b.resolved && (!b.escalated || rights.executive), fail);
    return { milestoneId: b.milestone, fields: { blockers: p.blockers!.map(a => a.id === input.id ? { ...a, resolved: input.note } : a) },
      description: "Resolved blocker · " + b.title + " · " + input.note };
  }
  if (action === "definition") {
    requireProject(rights.edit, "Submit a change request for an approved charter.");
    return { fields: { definition: input.definition, objectives: input.definition.objectives },
      description: "Updated charter", evidence: input.definition };
  }
  if (action === "workstreams") {
    requireProject(p.memberPositions?.includes(input.position) && (await projectPeople(user, session))
      .some(position => position.id === input.position && [6, 7].includes(position.rank)), "Choose an assigned specialist.");
    requireProject(input.milestones.every(id => p.milestones.some(m => m.id === id)), "Select project milestones.");
    if (input.milestones.length) requireProject(!await Task.exists({ pathwayId: String(p._id),
      positionId: input.position, milestoneId: { $nin: input.milestones }, status: { $in: ["pending", "in_progress"] }
    }).session(session), "Include all open assignments.", 409);
    const workstreams = [...(p.workstreams || []).filter(w => w.position !== input.position),
      ...[...new Set(input.milestones)].map(milestone => ({ position: input.position, milestone }))];
    return { fields: { workstreams }, description: "Updated workstream access", evidence: input };
  }
  if (action === "lead") {
    requireProject(p.memberPositions?.includes(input.position) && (await projectPeople(user, session))
      .some(position => position.id === input.position && position.rank <= 6), "Choose an eligible project member.");
    requireProject(input.position !== p.ownerPosition, "Choose someone other than the project owner.");
    const departments = p.departments?.map(d => ({ ...d, members: d.members.filter(key => key !== input.position),
      roles: d.roles?.filter(r => r.key !== input.position) }));
    return { fields: { leadPosition: input.position, departments }, description: "Assigned Chief Specialist", evidence: input };
  }
  if (action === "update") return postUpdate(user, p, session, { id: randomUUID(), title: "Status update", message: input.message,
    kind: "Progress", audience: "management", links: [] }, []);
  requireProject(p.budgetCurrency, "Set a project currency first.", 400);
  if (action === "forecast") {
    requireProject(rights.executive, fail);
    const { action: _, ...forecast } = input;
    return { fields: { forecast }, description: "Updated margin forecast", evidence: forecast };
  }
  requireProject(!input.milestone || p.milestones.some(m => m.id === input.milestone), "Choose an existing milestone.", 400);
  requireProject(input.kind !== "Labor" || rights.executive, fail);
  requireProject(!["Quote", "PO"].includes(input.kind) || input.vendor, "Enter a vendor.", 400);
  const { action: _, ...details } = input;
  const row = { ...details, id: randomUUID(), department: user.organization?.current?.department || p.department || "" };
  return { fields: { ledger: [...(p.ledger || []), row] }, description: "Recorded " + input.kind, evidence: row };
}
