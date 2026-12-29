import { after, NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withAuth } from "@/lib/api-middleware";
import { overrideAccess } from "@/lib/overridePolicy";
import { command, inTerm, canCreate, type Audit, type Position } from "@/lib/organization";
import { organizationStore } from "@/lib/organizationStore";
import { awaitingAssignments, stageOf, type Registration } from "@/lib/registrations";
import { applicant, officers, profileVersion, saveRegistration } from "@/lib/registrationStore";
import { PolicyError, validatePosition } from "@/lib/positionWorkflow";
import { registrationProjectOptions, reviewRegistrationProject, addRegistrationMember } from "@/lib/registrationProjects";
import { ProjectError, requireProject } from "@/lib/projectMutation";
import { issueMembership } from "@/lib/membershipDocuments";
import { ensurePF } from "@/lib/staffNumber";
import { notifyRegistration, deliverNotices } from "@/lib/registrationMail";
import { sendProjectAssignments } from "@/lib/projectAssignmentEmails";
import type { IUser } from "@/models/User";

type Request = NextRequest & { user: IUser };
const access = { roles: ["super_admin"] };
const fail = (message: string, status = 409) => NextResponse.json({ message }, { status });
const id = z.string().regex(/^[a-f0-9]{24}$/);
const input = z.object({
  holder: id, revision: z.number().int().nonnegative(), profile: z.string().length(64),
  reason: z.string().trim().min(10).max(400), proposal: command,
  project: z.object({ id, title: z.string().trim().min(1).max(120),
    responsibilities: z.string().trim().min(1).max(1500), departmentId: z.string().uuid().optional() }).strict().optional(),
}).strict();
const stale = "Registration changed. Refresh the queue and review the latest information.";
const forbidden = "Select Super Admin system access.";

export const GET = withAuth(async ({ user, nextUrl }: Request) => {
  if (!overrideAccess(user)) return fail(forbidden, 403);
  const holder = nextUrl.searchParams.get("holder") || "";
  if (!id.safeParse(holder).success || holder === String(user._id)) return fail("Choose another applicant.", 403);
  const { company } = await organizationStore();
  const state = await company.findOne({ _id: "company" });
  const person = await applicant(holder);
  const item = state?.registrations?.find(r => r.holder === holder);
  if (!state || !person || awaitingAssignments(state).has(holder) || item?.request?.kind === "declined") return fail(stale);
  const supervisor = nextUrl.searchParams.get("supervisor") || item?.supervisor;
  const officer = supervisor && (await officers(state)).positions.find(p => p.id === supervisor && p.rank > 0 && p.rank <= 6);
  return NextResponse.json({
    revision: state.revision, profile: profileVersion(person), name: person.name, email: person.email,
    profileComplete: !!person.profileComplete, stage: stageOf(item), request: item?.request,
    supervisor: officer ? officer.id : "", rank: item?.rank, title: item?.title, department: item?.department,
    details: item?.proposal?.details, project: item?.project,
    options: officer ? await registrationProjectOptions(officer, state.positions) : [],
  }, { headers: { "Cache-Control": "private, no-store" } });
}, access);

export const POST = withAuth(async (request: Request) => {
  const user = request.user;
  if (!overrideAccess(user)) return fail(forbidden, 403);
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail("Check " + parsed.error.issues[0].path.join(" / ") + ". " + parsed.error.issues[0].message, 400);
  const { holder, revision, profile, reason, proposal, project } = parsed.data;
  const me = String(user._id);
  if (holder === me || proposal.action !== "create" || proposal.rank < 3 || proposal.rank > 7 || proposal.supervisorOverride)
    return fail("Choose another applicant and a staff position.", 403);
  const { details, rank } = proposal;
  if (details.holder !== holder || details.financialApproval || details.paymentOfficer || details.externalRelations ||
      details.projectRole || details.appointment || !inTerm({ ...details, rank }))
    return fail("Use an active staff position without delegated privileges.", 400);
  const { connection, company, history } = await organizationStore();
  try {
    const ids = await connection.transaction(async session => {
      const state = await company.findOne({ _id: "company", revision }, { session });
      const person = await applicant(holder, session);
      requireProject(state && person && !awaitingAssignments(state).has(holder) && profileVersion(person) === profile, stale, 409);
      const previous = state.registrations?.find(r => r.holder === holder);
      requireProject(previous?.request?.kind !== "declined", stale, 409);
      const { positions, accounts } = await officers(state, session);
      const supervisor = positions.find(p => p.id === details.parent && p.rank > 0 && canCreate(p, rank));
      const manager = supervisor && accounts.get(supervisor.holder);
      requireProject(supervisor && manager, "Select an active supervisor above the position level.", 409);
      const placement = project && await reviewRegistrationProject(supervisor, state.positions, project, session);
      const position: Position = { ...details, rank, id: crypto.randomUUID() };
      validatePosition(state.positions, position);
      const at = new Date().toISOString();
      const current: Registration = { ...previous, holder, at: previous?.at || at, requestedBy: previous?.requestedBy || me,
        stage: stageOf(previous), supervisor: supervisor.id, supervisorHolder: supervisor.holder, rank, title: details.title,
        department: details.department, proposal, project: placement?.placement, request: undefined };
      person.pfNumber = await ensurePF(person, session);
      const issued = await issueMembership(session, person, current, manager.name, at);
      state.positions.push(position);
      await saveRegistration(state, current, session, true);
      await connection.db!.collection("registration_records").insertOne({ ...current, ...issued, position: position.id,
        completedAt: at, completedBy: "system", overrideBy: me, previousStage: stageOf(previous), resolvedRequest: previous?.request }, { session });
      if (placement) await addRegistrationMember(session, user, placement.project, placement.placement, position, state.positions, person.name);
      const event: Audit = { at, by: me, actor: "Super Admin - " + user.name, actorId: "system",
        position: position.id, subject: person.name, action: "Registration completed by Super Admin override", reason, after: position };
      await history.insertMany([{ ...event, action: "Created", subject: position.title }, event], { session });
      await connection.db!.collection("system_approval_overrides").insertOne({
        kind: "registration", id: holder, revision, approve: true, reason, at: new Date(at), by: me, actor: user.name,
        title: person.name, context: details.title + " / " + details.department, action: "Completed registration",
        previousStage: stageOf(previous), position: position.id, supervisor: supervisor.id, profileComplete: !!person.profileComplete,
      }, { session });
      return notifyRegistration(session, user, holder, [
        { recipient: person, position: position.id, welcome: true, title: "Welcome to Luna Dynamics!",
          message: "You are joining " + details.department + " as " + details.title + ". Your supervisor is " + manager.name + "." +
            (placement ? " You will also join " + placement.placement.name + " as " + placement.placement.title + "." : "") +
            (!person.profileComplete ? " Please complete your profile when you sign in." : "") },
        { recipient: manager, title: "Registration completed", position: supervisor.id,
          message: person.name + " has joined your team as " + details.title + "." },
      ]);
    });
    if (project) after(() => sendProjectAssignments(project.id));
    const delivery = await deliverNotices(holder, ids);
    return NextResponse.json({ message: "Registration completed and membership documents issued. " + delivery });
  } catch (error) {
    if (error instanceof ProjectError) return fail(error.message, error.status);
    if (error instanceof PolicyError || (error instanceof Error && error.message.startsWith("Shorten "))) return fail(error.message);
    if ((error as { code?: number }).code === 11000) return fail(stale);
    return fail("Could not complete registration. Refresh and check the applicant before retrying.", 500);
  }
}, access);
