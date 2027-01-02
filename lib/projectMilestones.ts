import { outstanding, type MilestoneSpace } from "./milestoneSections";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import type { ClientSession } from "mongoose";
import type { IUser } from "@/models/User";
import Task from "@/models/Task";
import { requireProject, type Mutation } from "./projectMutation";
import { rightsFor, projectMember, type StoredProject } from "./projectAccess";
import { linkedUpdatesWarning, optionalSections } from "./projects";
import type { Decision, Milestone, ProjectPlan } from "./projects";

const id = z.string().uuid();
const date = z.union([z.string().date(), z.literal("")]);
export const milestoneInput = z.object({
  category:z.string().trim().max(64).optional(), priority:z.enum(["Standard","Major","Critical Gate"]).optional(),
  weight: z.number().int().min(1).max(10000).optional(),
  allocation: z.number().min(0).max(1e12).multipleOf(0.01).optional(),
  hiddenSections: z.array(z.enum(optionalSections)).max(optionalSections.length).optional(),
  id, title: z.string().trim().min(1).max(200), due: date, done: z.boolean(),
  start: date.optional(), lead: z.union([id, z.string().regex(/^[0-9a-f]{24}$/i), z.literal("")]).optional(),
  responsible: z.array(z.union([id, z.string().regex(/^[0-9a-f]{24}$/i)])).max(100).optional(),
  files: z.array(z.object({ id, name: z.string(), size: z.number() })).max(5).optional(),
  createdBy: z.string().optional(), createdAt: z.string().optional(),
  acceptance: z.string().trim().max(1500).optional(), dependsOn: z.array(id).max(50).optional(),
  checklist: z.array(z.string().trim().min(1).max(300)).max(30).optional(),
  checked: z.array(z.number().int().min(0).max(29)).max(30).optional(),
  finishedAt: z.string().optional(), signedBy: z.string().optional(), evidence: z.string().optional(),
});
export const planInput = z.object({
  name: z.string().trim().min(1).max(150), description: z.string().trim().max(4000),
  category: z.string().trim().max(100), start: date, end: date,
  budget: z.number().min(0).max(1e12).optional(), milestones: z.array(milestoneInput).max(250),
});

export function validatePlan(plan: ProjectPlan, positions: string[], existing?: StoredProject, allowNewFiles = false) {
  const milestones = new Map(plan.milestones.map(m => [m.id, m]));
  requireProject(milestones.size === plan.milestones.length, "Each milestone needs a unique ID.", 400);
  const allocated = plan.milestones.reduce((sum,m) => sum + Math.round((m.allocation || 0) * 100), 0);
  requireProject(allocated <= Math.round((plan.budget || 0) * 100), "Milestone allocations exceed the project budget.", 400);
  const visited = new Set<string>();
  const visiting = new Set<string>();
  function visit(m: Milestone) {
    if (visited.has(m.id)) return;
    requireProject(!visiting.has(m.id), "Circular dependencies include " + m.title + ".", 400);
    visiting.add(m.id);
    for (const id of m.dependsOn || []) {
      const dependency = milestones.get(id);
      requireProject(dependency, "Check the dependencies for " + m.title + ".", 400);
      visit(dependency);
      requireProject(!dependency.due || !(m.start || m.due) || dependency.due <= (m.start || m.due),
        m.title + " cannot start before " + dependency.title + " is due.", 400);
    }
    visiting.delete(m.id);
    visited.add(m.id);
  }
  for (const m of milestones.values()) {
    requireProject(!m.lead || positions.includes(m.lead) || m.done, "Choose a project member to lead " + m.title + ".", 400);
    requireProject(!m.start || !m.due || m.start <= m.due, "Check the dates for " + m.title + ".", 400);
    for (const date of [m.start, m.due]) {
      requireProject(!date || ((!plan.start || date >= plan.start) && (!plan.end || date <= plan.end)),
        m.title + " falls outside the project dates.", 400);
    }
    requireProject(new Set(m.checklist).size === (m.checklist?.length || 0), "Remove duplicate checklist items.", 400);
    visit(m);
    const old = existing?.milestones.find(a => a.id === m.id);
    requireProject(m.done || (m.responsible || []).every(key => positions.includes(key)), "Keep responsible people on the project.", 400);
    // Appending a milestone reuses the stored rows. Leave signed records untouched.
    if (old === m && old.done) continue;
    if (old) {
      m.files = old.files;
      m.createdBy = old.createdBy;
      m.createdAt = old.createdAt;
    } else if (!allowNewFiles) {
      m.files = undefined;
      m.createdBy = undefined;
      m.createdAt = undefined;
    }
    requireProject(!!old?.done === m.done, "Use the Milestones tab to record completion.", 409);
    if (old?.done) {
      requireProject(JSON.stringify(milestoneInput.parse(old)) === JSON.stringify(milestoneInput.parse(m)),
        "Reopen “" + old.title + "” before editing it.", 409);
    }
    m.proof = old?.proof;
    m.finishedAt = old?.finishedAt;
    m.signedBy = old?.signedBy;
    m.evidence = old?.evidence;
    m.checked = old?.checklist?.join("\n") === m.checklist?.join("\n") ? old?.checked : undefined;
  }
  if (existing) for (const m of existing.milestones) {
    requireProject(milestones.has(m.id) || (!existing.ledger?.some(r => r.milestone === m.id) &&
      !existing.blockers?.some(b => b.milestone === m.id)), "Keep milestones with ledger entries or reported risks and issues.", 409);
    requireProject(!m.done || milestones.has(m.id), "Completed milestones cannot be removed.", 409);
  }
}

export async function checkMilestoneRemoval(p:StoredProject, removed:string[], session:ClientSession) {
  if (!removed.length) return;
  const project=String(p._id);
  const filter={project,milestone:{$in:removed}};
  requireProject(!p.milestones.some(m=>removed.includes(m.id) && m.files?.length),
    "This milestone has attached files and cannot be deleted.",409);
  requireProject(!p.shares?.some(s=>s.milestones.some(id=>removed.includes(id))),
    "Remove this milestone from project sharing before deleting it.",409);
  requireProject(!p.workstreams?.some(w=>removed.includes(w.milestone)),
    "Update member access to this milestone before deleting it.",409);
  requireProject(!await Task.exists({pathwayId:project,milestoneId:{$in:removed}}).session(session),
    "This milestone has linked tasks and cannot be deleted.",409);
  for(const [collection,label] of [["milestone_spaces","custom sections or attachments"],["project_updates","linked updates"],["milestone_comments","discussion messages"]]){
    requireProject(!await Task.db.collection(collection).findOne(filter,{session,projection:{_id:1}}),
      collection==="project_updates" ? linkedUpdatesWarning : "This milestone has "+label+" and cannot be deleted.",409);
  }
}

export async function checkPlan(p: StoredProject, plan: ProjectPlan, session: ClientSession) {
  requireProject(plan.start && plan.end && plan.end >= plan.start && plan.description && plan.category &&
    plan.budget !== undefined && plan.milestones.length && plan.milestones.every(m => m.due),
    "An approved plan needs dates, a description, a category, a budget and dated milestones.", 400);
  validatePlan(plan, p.memberPositions || [], p);
  const removed = p.milestones.filter(m => !plan.milestones.some(n => n.id === m.id)).map(m => m.id);
  await checkMilestoneRemoval(p,removed,session);
}

export async function milestoneAction(user: IUser, p: StoredProject, session: ClientSession, input: {
  id: string; done?: boolean; index?: number; checked?: boolean; evidence?: string; proof?:string; approver?:string;
}): Promise<Mutation> {
  const rights = rightsFor(user, p);
  const m = p.milestones.find(m => m.id === input.id);
  const selected = user.organization?.selected;
  const assigned = !!selected && (m?.lead === selected || m?.responsible?.includes(selected));
  requireProject(m && (rights.manage || projectMember(user, p) && assigned),
    "Only the lead, assigned people or project management can update this milestone.");
  requireProject(!p.decisions?.some(d => d.state === "Pending" &&
    (d.kind === "gate" || d.kind === "plan" || d.kind === "milestone" && d.target === m.id)),
    "This milestone is awaiting a decision.", 409);
  const replace = (patch: Partial<Milestone>) => ({ milestones: p.milestones.map(n => n.id === m.id ? { ...n, ...patch } : n) });
  if (input.done === false) {
    requireProject(rights.manage && m.done && !p.milestones.some(n => n.dependsOn?.includes(m.id) &&
      (n.done || p.decisions?.some(d => d.kind === "milestone" && d.target === n.id && d.state === "Pending"))),
      "Reopen dependent milestones first.", 409);
    return { fields: replace({ done: false, proof:undefined, finishedAt: undefined, signedBy: undefined, evidence: undefined }),
      milestoneId: m.id, description: "Reopened " + m.title };
  }
  requireProject(!m.done && !m.dependsOn?.some(id => !p.milestones.some(n => n.id === id && n.done)),
    "Finish prerequisite milestones first.", 409);
  if (input.index !== undefined) {
    requireProject(typeof input.checked === "boolean", "Specify the checklist status.", 400);
    requireProject(m.checklist?.[input.index], "Checklist item unavailable.", 400);
    const checked = new Set(m.checked || []);
    if (input.checked) checked.add(input.index);
    else checked.delete(input.index);
    return { fields: replace({ checked: [...checked] }), milestoneId: m.id, description: (input.checked ? "Checked " : "Unchecked ") + m.checklist[input.index], evidence: input };
  }
  requireProject(!p.blockers?.some(b => b.milestone === m.id && b.kind === "Issue" && !b.resolved),
    "Resolve the open issues for this milestone first.", 409);
  requireProject(input.done === true, "Choose a checklist item or submit the milestone for review.", 400);
  requireProject(!m.checklist?.some((_, i) => !m.checked?.includes(i)), "Finish the milestone checklist first.", 409);
  const tasks = await Task.find({ pathwayId: String(p._id), milestoneId: m.id }).select("status technicalApproval confirmed").session(session).lean();
  requireProject(!tasks.some(t => ["pending", "in_progress"].includes(t.status)), "Finish milestone tasks first.", 409);
  requireProject(input.evidence, "Describe the evidence for review.", 400);
  requireProject(!tasks.some(t => t.status === "completed" && (!t.technicalApproval || !t.confirmed)), "Complete technical and management reviews first.", 409);
  const space = await Task.db.collection("milestone_spaces").findOne<MilestoneSpace>({ project: String(p._id), milestone: m.id }, { session });
  requireProject(!space || !outstanding(space.sections).length, "Finish the required fields and deliverable reviews first.", 409);
  if(input.approver) {
    const {projectManagers}=await import("./projectReviewers");
    requireProject(input.approver!==String(user._id) && (await projectManagers(p,session)).some(a=>a.id===input.approver),
      "Choose another eligible manager.",400);
  }
  const d: Decision = { approver:input.approver || undefined,proof:input.proof || undefined,id: randomUUID(), kind: "milestone", target: m.id, title: "Milestone · " + m.title,
    reason: input.evidence, at: new Date().toISOString(), phase: p.phase || 3, state: "Pending",
    requestedBy: user.name, requester: String(user._id) };
  return { milestoneId:m.id, fields: { decisions: [...(p.decisions || []), d] }, description: "Submitted " + m.title + " for review", evidence: d };
}
