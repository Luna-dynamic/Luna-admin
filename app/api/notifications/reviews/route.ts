import { NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/api-middleware";
import { navigation } from "@/lib/access";
import { organizationStore } from "@/lib/organizationStore";
import { canDecide } from "@/lib/organization";
import { handoverActions } from "@/lib/handovers";
import { officers } from "@/lib/registrationStore";
import { awaitingAssignments, canReviewCase, eligibleRegistration, needsVP, registrationAccess,
  requests, reviewCase, stageOf, stages } from "@/lib/registrations";
import { projectFilter, canDecideProject, rightsFor, visibleWorkstreams, type StoredProject } from "@/lib/projectAccess";
import { decisionScope, financialScope, projectRecordScope } from "@/lib/financialAudit";
import { positionTasks } from "@/lib/taskAccess";
import type { ProjectTask } from "@/lib/projects";
import User, { type IUser } from "@/models/User";
import Project from "@/models/Project";
import Task from "@/models/Task";
import FinancialRecord from "@/models/FinancialRecord";

type Review = { title: string; context: string; action: string; href: string };
const headers = { "Cache-Control": "private, no-store" };

export const GET = withAuth(async ({ user }: NextRequest & { user: IUser }) => {
  const reviews: Review[] = [];
  const recent: { title: string; action: string; at: string }[] = [];
  const access = user.organization;
  const me = String(user._id);
  if (access?.mode === "system") return NextResponse.json({ reviews, recent }, { headers });
  const { company, history } = await organizationStore();
  const state = access?.mode === "position" && await company.findOne({ _id: "company" });
  if (state) {
    const { actor, allowed, intake } = registrationAccess(user, state);
    if (!actor) return NextResponse.json({ reviews, recent }, { headers });
    if (allowed) {
      const { positions } = await officers(state);
      const cases = new Map(state.registrations?.map(r => [r.holder, reviewCase(positions, r)]));
      const assigned = awaitingAssignments(state);
      const ids = [...cases.keys()].filter(id => !assigned.has(id));
      const applicants = await User.find({ ...eligibleRegistration,
        _id: intake ? { $nin: [...assigned] } : { $in: ids } }).select("name").lean<IUser[]>();
      for (const applicant of applicants) {
        const id = String(applicant._id);
        const item = cases.get(id);
        const chooseVP = intake && needsVP(item);
        if (!chooseVP && !canReviewCase(actor, positions, item)) continue;
        const stage = stageOf(item);
        reviews.push({ title: applicant.name, context: "Registration",
          action: chooseVP ? "Select reviewing VP" : item?.request ? requests[item.request.kind] : stages[stage],
          href: "/dashboard/organization?tab=Registrations&holder=" + id });
      }
    }
    for (const request of state.pending) {
      if (canDecide(actor, request, state.positions)) reviews.push({
        title: request.after?.title || request.before?.title || "Position request", context: "Company structure",
        action: "Review " + request.kind + " request", href: "/dashboard/organization?tab=Requests",
      });
    }
    for (const item of state.handovers || []) {
      const action = handoverActions(state, actor, me, item).find(a => ["accept", "authorize", "release"].includes(a));
      if (action) reviews.push({ title: state.positions.find(p => p.id === item.target)?.title || "Position",
        context: "Handover", action: action + " handover", href: "/dashboard/position" });
    }
    const decisions = await history.find({ by: me, actorId: actor.id,
      action: /approved|rejected|registration completed|supervisor assigned|supervisor reassigned/i },
      { projection: { subject: 1, action: 1, at: 1 } }).sort({ _id: -1 }).limit(10).toArray();
    for (const item of decisions) recent.push({ title: item.subject, action: item.action, at: item.at });
    const rights = navigation(user);
    if (rights.approvals) {
      const records = await FinancialRecord.find({ status: "pending",
        $and: [financialScope(user), await projectRecordScope(user), decisionScope(user, false)] })
        .select("title amount currency").lean<{ title: string; amount: number; currency: string }[]>();
      for (const record of records) reviews.push({ title: record.title, context: "Finance",
        action: "Review " + record.currency + " " + record.amount, href: "/dashboard/expenditure/approval" });
    }
    if (rights.review) {
      const tasks = await Task.find({ ...positionTasks(user), pathwayId: { $exists: false }, status: "completed",
        "assignedTo.userId": { $ne: user._id }, reviewedBy: { $exists: false } }).select("title").lean<{ _id: string; title: string }[]>();
      for (const task of tasks) reviews.push({ title: task.title, context: "Task", action: "Review completed work",
        href: "/dashboard/workspace?area=review&item=" + task._id });
    }
  }
  const projects = await Project.find({ ...projectFilter(user), status: { $nin: ["On Hold","Archived","Completed"] } })
    .select("name status phase baseline owner ownerPosition leadPosition members memberPositions workstreams department decisions shareholderPolicy shares")
    .lean<StoredProject[]>();
  const active = new Map<string, StoredProject>();
  for (const p of projects) {
    const href = "/dashboard/projects/" + p._id;
    for (const d of p.decisions || []) {
      if (canDecideProject(user, p, d)) reviews.push({ title: d.title, context: p.name, action: "Review " + d.kind,
        href: href + "?tab=Governance&decision=" + encodeURIComponent(d.id) });
    }
    if (rightsFor(user, p).execute) active.set(String(p._id), p);
  }
  if (active.size) {
    const tasks = await Task.find({ pathwayId: { $in: [...active.keys()] }, status: "completed",
      "assignedTo.userId": { $ne: user._id }, confirmed: { $in: [null, ""] } })
      .select("pathwayId title milestoneId technicalApproval peerReview").lean<(ProjectTask & { pathwayId: string })[]>();
    for (const task of tasks) {
      const p = active.get(String(task.pathwayId));
      if (!p || visibleWorkstreams(user, p)?.includes(task.milestoneId || "") === false ||
        p.decisions?.some(d => d.state === "Pending" && d.kind === "milestone" && d.target === task.milestoneId)) continue;
      const rights = rightsFor(user, p);
      const action = task.technicalApproval ? rights.manage && "Confirm deliverable" :
        rights.technical ? "Technical approval" : rights.tier === 4 && !task.peerReview && "Peer review";
      if (action) reviews.push({ title: task.title, context: p.name, action,
        href: "/dashboard/projects/" + p._id + "?tab=Milestones&milestone=" + encodeURIComponent(task.milestoneId || "") });
    }
  }
  return NextResponse.json({ reviews, recent }, { headers });
});
