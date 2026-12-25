import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withAuth } from "@/lib/api-middleware";
import { connectDB } from "@/lib/db";
import { projectProgress, statuses } from "@/lib/projects";
import { canManageProjects, projectPeople, event, getProject, manageProject, projectFilter, type StoredProject } from "@/lib/projectAccess";
import User, { IUser } from "@/models/User";
import Project from "@/models/Project";
import Task from "@/models/Task";

type Request = NextRequest & { user: IUser };
const id = z.string().regex(/^[a-f0-9]{24}$/i);
const date = z.union([z.string().date(), z.literal("")]);
const schema = z.object({
  avatar: z.union([z.literal(""), z.string().max(100000).regex(/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/=]+$/)]).optional(),
  name: z.string().trim().min(1).max(150), description: z.string().trim().max(4000),
  category: z.string().trim().max(100), owner: id, members: z.array(id).max(1000),
  ownerPosition: z.string().uuid().optional(), memberPositions: z.array(z.string().uuid()).max(1000).optional(),
  budget: z.number().min(0).max(1e12).optional(), budgetCurrency: z.string().regex(/^[A-Z]{3}$/).optional(),
  start: date, end: date, objectives: z.string().trim().max(5000),
  milestones: z.array(z.object({ id: z.string().uuid(), title: z.string().trim().min(1).max(200),
    due: date, done: z.boolean() })).max(250),
  status: z.enum(statuses), progress: z.number().int().min(0).max(100),
  id: id.optional(), revision: z.number().int().nonnegative().optional(),
});
const fail = (message: string, status = 400) => NextResponse.json({ message }, { status });
const serialize = (p: StoredProject, user: IUser) => ({
  ...p, id: String(p._id), managed: manageProject(user, p), progress: projectProgress(p),
});

async function list(request: Request) {
  await connectDB();
  const user = request.user;
  const id = request.nextUrl.searchParams.get("id");
  const admin = canManageProjects(user);
  const select = "name pfNumber";
  const directory = (filter: object) => User.find(filter).select(select).sort({ name: 1 })
    .lean<IUser[]>().then(users => users.map(p => ({ id: String(p._id), name: p.name, pfNumber: p.pfNumber })));
  const options = (people: Awaited<ReturnType<typeof directory>>, project?: StoredProject) => {
    if (!user.organization) return people;
    const positions = projectPeople(user);
    const choices = positions.flatMap(p => {
      const member = people.find(person => person.id === p.holder);
      return member ? [{ ...member, positionId: p.id, title: p.title + " · " + p.department }] : [];
    });
    return [...choices, ...people.filter(person => project?.members.includes(person.id) &&
      !choices.some(choice => choice.id === person.id))];
  };
  if (!id) {
    const projects = await Project.find(projectFilter(user)).select("-activity").sort({ updatedAt: -1 }).lean<StoredProject[]>();
    const people = await directory(user.organization ?
      { _id: { $in: projectPeople(user).map(p => p.holder) }, isActive: true, isEmailVerified: true } : admin ? { isActive: true, isEmailVerified: true } :
      { _id: { $in: projects.map(p => p.owner) } });
    // Project ownership may predate the current reporting structure. Only resolve names
    // for already visible projects and keep the assignment picker scoped to active staff.
    const names = new Map(people.map(person => [person.id, person.name]));
    const missing = projects.map(p => p.owner).filter(id => !names.has(id) && /^[a-f0-9]{24}$/i.test(id));
    if (missing.length) {
      const owners = await User.find({ _id: { $in: missing } }).select("name").lean<IUser[]>();
      for (const owner of owners) names.set(String(owner._id), owner.name);
    }
    const counts = await Task.aggregate([
      { $match: { pathwayId: { $in: projects.map(p => String(p._id)) }, status: { $in: ["pending", "in_progress"] } } },
      { $group: { _id: "$pathwayId", openTasks: { $sum: 1 },
        overdueTasks: { $sum: { $cond: [{ $and: [{ $ne: ["$dueDate", null] }, { $lt: ["$dueDate", new Date()] }] }, 1, 0] } } } },
    ]);
    return NextResponse.json({ projects: projects.map(p => ({
      ...serialize(p, user), ownerName: names.get(p.owner), ...counts.find(c => c._id === String(p._id)),
    })), people: options(people), admin });
  }
  const project = await getProject(user, id);
  if (!project) return fail("Project unavailable.", 404);
  const db = (await connectDB()).connection.db!;
  const related = [...new Set([project.owner, ...project.members])].filter(id => /^[a-f0-9]{24}$/i.test(id));
  const [people, tasks, documents] = await Promise.all([
    directory(user.organization ? { _id: { $in: [...new Set([...projectPeople(user).map(p => p.holder), ...related])] } } : admin ? { $or: [{ isActive: true, isEmailVerified: true }, { _id: { $in: related } }] } : { _id: { $in: related } }),
    Task.find({ pathwayId: id }).select("title description status priority positionId assignedTo.name assignedTo.userId dueDate")
      .sort({ createdAt: -1 }).lean(),
    db.collection("project_documents").find({ project: id }).project({ bytes: 0 }).sort({ date: -1 }).toArray(),
  ]);
  const editable = admin && manageProject(user, project);
  const ownerName = people.find(person => person.id === project.owner)?.name;
  return NextResponse.json({ project: { ...serialize(project, user), ownerName }, people: options(people, project), selected: user.organization?.selected, tasks, documents, admin: editable, userId: String(user._id) });
}

async function save(request: Request) {
  const user = request.user;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail("Check the project name, owner, dates and milestones.");
  const { id, revision, ownerPosition, memberPositions, ...fields } = parsed.data;
  await connectDB();
  const admin = canManageProjects(user);
  const existing = id ? await getProject(user, id) : null;
  if (id && !existing) return fail("Project unavailable.", 404);
  if ((!existing && !admin) || (existing && !manageProject(user, existing))) return fail("Project manager access required.", 403);
  if (!admin && existing && (fields.owner !== existing.owner ||
      fields.members.join(",") !== existing.members.join(",") || fields.status === "Archived" || existing.status === "Archived")) {
    return fail("Only administrators can change membership, ownership or archive a project.", 403);
  }
  fields.members = [...new Set([fields.owner, ...fields.members])];
  if (fields.status !== "Draft" && (!fields.start || !fields.end || !fields.description || !fields.category)) {
    return fail("Add a description, category, start and completion date before activation.");
  }
  if (fields.start && fields.end && fields.start > fields.end) return fail("Completion must follow the start date.");
  if (fields.status === "Completed" && fields.milestones.some(m => !m.done)) return fail("Finish the milestones first.");
  if (id && ["Completed", "Archived"].includes(fields.status) && await Task.exists({ pathwayId: id, status: { $in: ["pending", "in_progress"] } })) {
    return fail("Complete the project tasks before closing the project.");
  }
  if (new Set(fields.milestones.map(m => m.id)).size !== fields.milestones.length) return fail("Duplicate milestone.");
  if (fields.budget && !fields.budgetCurrency) return fail("Choose a budget currency.");
  const added = fields.members.filter(m => !existing?.members.includes(m));
  let membership = {};
  if (user.organization) {
    const branch = projectPeople(user);
    const select = (holder: string) => branch.find(p => p.holder === holder && existing?.memberPositions?.includes(p.id)) ??
      branch.find(p => p.holder === holder && p.id === user.organization!.selected) ??
      (branch.filter(p => p.holder === holder).length === 1 ? branch.find(p => p.holder === holder) : undefined);
    const owner = ownerPosition ? branch.find(p => p.id === ownerPosition && p.holder === fields.owner) : select(fields.owner);
    const chosen = memberPositions ? [...new Set([owner?.id, ...memberPositions])].map(id => branch.find(p => p.id === id))
      : fields.members.map(select);
    if (!owner || chosen.some(p => !p) || fields.members.some(id => !chosen.some(p => p?.holder === id)) ||
        chosen.some(p => !fields.members.includes(p!.holder))) {
      return fail("Choose an active position for each project member in your reporting line.", 403);
    }
    const positionIds = chosen.map(p => p!.id);
    const removed = existing?.memberPositions?.filter(id => !positionIds.includes(id)) || [];
    if (removed.length && await Task.exists({ pathwayId: id, positionId: { $in: removed }, status: { $in: ["pending", "in_progress"] } })) {
      return fail("Reassign or complete open tasks before removing positions.");
    }
    membership = { ownerPosition: owner.id, memberPositions: positionIds };
  }
  const count = await User.countDocuments({ _id: { $in: added }, isEmailVerified: true, isActive: true });
  if (count !== added.length) return fail("Choose active, verified members.");
  fields.progress = projectProgress(fields);
  if (!existing) {
    const created = await Project.create({ ...fields, ...membership, activity: [event(user, "Created project as " + fields.status)] });
    return NextResponse.json({ id: String(created._id) }, { status: 201 });
  }
  const removed = existing.members.filter(m => !fields.members.includes(m));
  if (removed.length && await Task.exists({ pathwayId: id, "assignedTo.userId": { $in: removed },
    status: { $in: ["pending", "in_progress"] } })) return fail("Reassign or complete open tasks before removing members.");
  const changes = [];
  if (fields.avatar !== undefined && fields.avatar !== existing.avatar) changes.push(fields.avatar ? "Updated project image" : "Removed project image");
  if (fields.budget !== existing.budget || fields.budgetCurrency !== existing.budgetCurrency) changes.push("Updated project budget");
  if (fields.status !== existing.status) changes.push("Status changed to " + fields.status);
  if (fields.progress !== existing.progress) changes.push("Progress updated to " + fields.progress + "%");
  if (added.length || removed.length) changes.push("Updated members");
  if (fields.owner !== existing.owner) changes.push("Changed owner");
  if (JSON.stringify(fields.milestones) !== JSON.stringify(existing.milestones)) changes.push("Updated milestones");
  const result = await Project.updateOne({ _id: id, revision }, {
    $set: { ...fields, ...membership }, $inc: { revision: 1 },
    $push: { activity: event(user, changes.join(" / ") || "Updated project details") },
  });
  if (!result.modifiedCount) return fail("The project changed. Reload before saving.", 409);
  return NextResponse.json({ id });
}
export const GET = withAuth(list);
export const POST = withAuth(save);
