import { after, NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withAuth } from "@/lib/api-middleware";
import { organizationStore } from "@/lib/organizationStore";
import { branchOf, canCreate, command, inTerm, type Audit, type Position } from "@/lib/organization";
import { applyCommand, PolicyError } from "@/lib/positionWorkflow";
import { preserveGuestAccess } from "@/lib/preserveGuestAccess";
import {
  awaitingAssignments, canReviewCase, eligibleRegistration, isHrVicePresident, registrationAccess, reportingVP,
  requests, reviewCase, reviewers, stageOf, stages, type Registration,
} from "@/lib/registrations";
import { applicant, downloadEvidence, officers, profileVersion, reviewToken, saveRegistration } from "@/lib/registrationStore";
import { notifyRegistration, sendRegistrationEmails } from "@/lib/registrationMail";
import User, { type IUser } from "@/models/User";

type Request = NextRequest & { user: IUser };
const fail = (message: string, status = 403) => NextResponse.json({ message }, { status });
const account = z.string().regex(/^[a-f0-9]{24}$/);
const note = z.string().trim().min(3).max(750);
const input = z.object({
  revision: z.number().int().nonnegative(),
  holder: account,
  review: z.string().regex(/^[a-f0-9]{64}$/),
  action: z.discriminatedUnion("type", [
    z.object({ type: z.literal("refer"), supervisor: z.string().uuid(), rank: z.number().int().min(5).max(7),
      department: z.string().trim().min(2).max(100), title: z.string().trim().min(1).max(100) }).strict(),
    z.object({ type: z.literal("approve"), proposal: command.optional() }).strict(),
    z.object({ type: z.literal("request"), kind: z.enum(["hold", "details", "documents", "meeting", "profile", "declined"]),
      message: note, meeting: z.string().datetime({ offset: true }).optional() }).strict(),
    z.object({ type: z.literal("advise"), message: note }).strict(),
    z.object({ type: z.literal("resume") }).strict(),
  ]),
}).strict();

export const GET = withAuth(async ({ user, nextUrl }: Request) => {
  const { company } = await organizationStore();
  const state = await company.findOne({ _id: "company" });
  if (!state) return fail("Register the founders to start reviewing applications.", 409);
  const { actor, intake, oversight, allowed, supervisors } = registrationAccess(user, state);
  if (!allowed) return fail("Registration review is unavailable.");
  const assigned = awaitingAssignments(state);
  const { positions, accounts } = await officers(state);
  const cases = new Map((state.registrations || []).map(r => [r.holder, reviewCase(positions, r)]));
  const line = actor ? branchOf(positions, actor) : [];
  const visible = (item?: Registration) => oversight || canReviewCase(actor, positions, item) ||
    !!actor && !!item && (item.supervisor === actor.id && item.supervisorHolder === actor.holder ||
      intake && (item.requestedBy === actor.holder || line.some(p => p.id === item.supervisor)));
  const holder = nextUrl.searchParams.get("holder");
  if (holder !== null) {
    const item = cases.get(holder);
    if (!actor || !account.safeParse(holder).success || assigned.has(holder) || !visible(item)) {
      return fail("This profile is unavailable for your position.");
    }
    const person = await applicant(holder);
    if (!person) return fail("This registration is unavailable.", 404);
    const file = nextUrl.searchParams.get("file");
    if (file) return downloadEvidence(item, file);
    if (nextUrl.searchParams.has("photo")) {
      const photo = await User.findById(holder).select("+photo +photoType");
      if (!photo?.photo || !["image/jpeg", "image/png"].includes(photo.photoType || "")) return new NextResponse(null, { status: 404 });
      return new NextResponse(new Uint8Array(photo.photo), { headers: { "Content-Type": photo.photoType!, "Cache-Control": "private, no-store" } });
    }
    const describe = (p: Position) => ({ id: p.id, name: accounts.get(p.holder)?.name, title: p.title, department: p.department, rank: p.rank });
    const supervisor = positions.find(p => p.id === item?.supervisor && p.holder === item?.supervisorHolder);
    const vp = supervisor && reportingVP(positions, supervisor);
    const choices = supervisors.flatMap(p => {
      const officer = reportingVP(positions, p);
      return officer && accounts.has(p.holder) ? [{ ...describe(p), vp: describe(officer) }] : [];
    });
    const stage = stageOf(item);
    const current = canReviewCase(actor, positions, item);
    const hr = positions.filter(isHrVicePresident);
    const warning = stage === "intake" && !choices.length ? "No eligible supervisor has an active Vice President above them in your reporting line."
      : stage === "supervisor" && !vp ? "This supervisor has no active Vice President above them. Recommend reassignment."
      : stage === "vp" && !hr.length ? "An active HR Vice President is required before this case can advance."
      : stage === "hr" && (!vp || vp.id !== item?.vicePresident || vp.holder !== item?.vpHolder) ? "The reporting line changed. Return this case for reassignment."
      : "";
    return NextResponse.json({
      revision: state.revision, review: reviewToken(person, actor, state.revision), current, stage, warning,
      profile: { name: person.name, email: person.email, phone: person.phone, pfNumber: person.pfNumber,
        createdAt: person.createdAt, complete: !!person.profileComplete, photo: !!person.avatar,
        country: person.country, city: person.city, postalCode: person.postalCode, dateOfBirth: person.dateOfBirth,
        idKind: person.idKind, identitySubmitted: !!person.idNumber },
      assignment: item && { rank: item.rank, title: item.title, department: item.department, supervisor: supervisor && describe(supervisor),
        vp: vp && describe(vp), details: item.proposal?.details, advice: item.advice },
      request: item?.request, responses: item?.responses || [], supervisors: choices,
    });
  }
  const people = await User.find({ ...eligibleRegistration, _id: { $nin: [...assigned] } })
    .select("name pfNumber email profileComplete createdAt").sort({ createdAt: -1 }).lean<IUser[]>();
  const rows = people.flatMap(person => {
    const id = String(person._id);
    const item = cases.get(id);
    if (!visible(item)) return [];
    return [{
      holder: id, name: person.name, pfNumber: person.pfNumber, email: person.email, createdAt: person.createdAt,
      profileComplete: !!person.profileComplete, stage: stageOf(item), status: item?.request?.kind,
      current: canReviewCase(actor, positions, item), advice: !!item?.advice,
      reviewer: item && reviewers(positions, item).map(p => accounts.get(p.holder)?.name).join(", "),
    }];
  });
  return NextResponse.json({ rows, oversight, intake });
});

export const POST = withAuth(async (request: Request) => {
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail("Open the applicant's profile and check the decision details.", 400);
  const { holder, revision, action, review } = parsed.data;
  const { user } = request;
  const { company, connection, history } = await organizationStore();
  try {
    const response = await connection.transaction(async session => {
      const state = await company.findOne({ _id: "company" }, { session });
      if (!state || state.revision !== revision) return fail("The registration changed. Open the profile again.", 409);
      const { actor, supervisors } = registrationAccess(user, state);
      const { positions, accounts } = await officers(state, session);
      const item = reviewCase(positions, state.registrations?.find(r => r.holder === holder));
      if (!actor || !canReviewCase(actor, positions, item)) return fail("This stage belongs to another reviewer.");
      const person = await applicant(holder, session);
      if (!person || awaitingAssignments(state).has(holder)) return fail("This account is no longer awaiting approval.", 409);
      if (review !== reviewToken(person, actor, revision)) return fail("Open the current profile before making a decision.", 409);

      const stage = stageOf(item);
      const at = new Date().toISOString();
      const current: Registration = item ? { ...item, stage } : { holder, stage, requestedBy: actor.holder, requesterPosition: actor.id, at };
      const supervisor = positions.find(p => p.id === current.supervisor && p.holder === current.supervisorHolder);
      const vp = supervisor && reportingVP(positions, supervisor);
      const hr = positions.filter(isHrVicePresident);
      const audit: Audit[] = [];
      const event: Audit = { at, actor: actor.title, by: actor.holder, actorId: actor.id, subject: person.name,
        position: actor.id, action: "", message: stages[stage] };
      const notices: Parameters<typeof notifyRegistration>[3] = [];
      const notify = (position: Position, title: string, message: string) => {
        const recipient = accounts.get(position.holder);
        if (recipient) notices.push({ recipient, position: position.id, title, message });
      };
      const sendTo = (position: Position, title: string) => notify(position, title, person.name + " · " + current.title + " · " + current.department);
      let complete = false;
      let message = "";

      if (action.type === "request") {
        if (action.kind === "meeting" && (!action.meeting || Date.parse(action.meeting) <= Date.now())) {
          return fail("Choose a future meeting time and include the location or meeting link.", 400);
        }
        if (stage === "intake") {
          current.requestedBy = actor.holder;
          current.requesterPosition = actor.id;
        }
        current.request = { kind: action.kind, message: action.message, at, meeting: action.kind === "meeting" ? action.meeting : undefined };
        current.profileVersion = action.kind === "profile" ? profileVersion(person) : undefined;
        event.action = requests[action.kind];
        message = event.action + ". The applicant will receive an email.";
        notices.push({ recipient: person, title: event.action,
          message: action.message + (current.request.meeting ? "\n\n" + new Date(current.request.meeting).toLocaleString("en-GB",
            { dateStyle: "long", timeStyle: "short", timeZone: "Africa/Nairobi" }) + " (Nairobi time)" : "") });
      } else if (action.type === "resume") {
        if (!current.request || !["hold", "meeting"].includes(current.request.kind)) return fail("The applicant must respond first.", 409);
        delete current.request;
        event.action = "Registration review resumed";
        message = "Review resumed.";
        notices.push({ recipient: person, title: event.action, message: "Your application is back under review. We’ll let you know if we need anything else." });
      } else if (action.type === "advise") {
        if (stage === "intake") return fail("Choose a supervisor or send a request to the applicant.");
        const requester = positions.find(p => p.holder === current.requestedBy && p.rank <= 3 &&
          (!current.requesterPosition || p.id === current.requesterPosition));
        current.stage = "intake";
        current.advice = action.message;
        delete current.request;
        delete current.proposal;
        event.action = "Registration returned with recommendations";
        message = "Returned for reassignment.";
        if (requester) notify(requester, "Registration needs your review", person.name + " · " + action.message);
        notices.push({ recipient: person, title: "Registration update", message: "We’re reviewing your proposed assignment. We’ll contact you if we need any further details." });
      } else {
        if (current.request) return fail("Resolve the outstanding request before continuing.", 409);
        if (!person.profileComplete) return fail("Request profile completion before proceeding.", 409);
        if (action.type === "refer") {
          if (stage !== "intake") return fail("A supervisor is already assigned.");
          const selected = supervisors.find(p => p.id === action.supervisor && accounts.has(p.holder));
          const next = selected && reportingVP(positions, selected);
          if (!selected || !next || !canCreate(selected, action.rank)) return fail("Select a supervisor with an active Vice President in their reporting line.");
          Object.assign(current, {
            stage: "supervisor", requestedBy: actor.holder, requesterPosition: actor.id, supervisor: selected.id,
            supervisorHolder: selected.holder, vicePresident: next.id, vpHolder: next.holder,
            rank: action.rank, title: action.title, department: action.department, at,
          });
          delete current.advice;
          event.action = "Supervisor assigned";
          event.position = selected.id;
          sendTo(selected, "Registration awaiting supervisor review");
          notices.push({ recipient: person, title: "Supervisor assigned", message: "Your registration is now with your supervisor for review. We’ll let you know if any further information is needed." });
          message = "Sent to the supervisor for review.";
        } else if (stage === "supervisor") {
          const proposal = action.proposal;
          if (!supervisor || !vp || !proposal || proposal.action !== "create" || proposal.rank !== current.rank ||
              proposal.details.financialApproval || proposal.details.paymentOfficer || proposal.details.externalRelations || proposal.details.projectRole ||
              proposal.details.holder !== holder || proposal.details.parent !== supervisor.id ||
              proposal.details.title !== current.title || proposal.details.department !== current.department ||
              !canCreate(supervisor, proposal.rank) || !inTerm({ ...proposal.details, rank: proposal.rank, id: "" })) {
            return fail("Check the approved position, dates and reporting line before sending it to the Vice President.", 409);
          }
          current.proposal = proposal;
          current.stage = "vp";
          current.vicePresident = vp.id;
          current.vpHolder = vp.holder;
          event.action = "Supervisor approved registration";
          sendTo(vp, "Registration awaiting your approval");
          notices.push({ recipient: person, title: "Supervisor review complete", message: "Your supervisor has approved your registration. It is now with the Vice President for review." });
          message = "Approved and sent to the Vice President in your reporting line.";
        } else if (stage === "vp" || stage === "hr") {
          if (!supervisor || !vp || vp.id !== current.vicePresident || vp.holder !== current.vpHolder || !current.proposal ||
              current.proposal.details.parent !== supervisor.id || current.proposal.details.holder !== holder || action.proposal) {
            return fail("The reporting line or appointment changed. Return the case for reassignment.", 409);
          }
          if (stage === "vp") {
            if (!hr.length) return fail("No active HR Vice President is available. Keep the case pending until one is appointed.", 409);
            current.stage = "hr";
            event.action = "Vice President approved registration";
            for (const officer of hr) sendTo(officer, "Registration awaiting HR verification");
            notices.push({ recipient: person, title: "Registration sent to HR", message: "Your Vice President has approved your registration. HR will now complete the final verification." });
            message = "Approved and sent to HR for final verification.";
          } else {
            if (!isHrVicePresident(actor)) return fail("Only an HR Vice President can complete registration.");
            const results = applyCommand(state, actor, current.proposal, supervisor);
            const created = results.find(e => e.action === "Created");
            if (!created?.after) throw new PolicyError("Unable to activate this appointment.");
            await preserveGuestAccess(user, created, session);
            audit.push(...results.filter(e => e.action !== "Notification"));
            event.action = "Registration completed";
            event.position = created.position;
            complete = true;
            notices.push({ recipient: person, position: created.position, welcome: true, title: "Welcome to Luna Dynamics!",
              message: "You’re joining " + current.department + " as " + current.title + ". Your supervisor is " + accounts.get(supervisor.holder)!.name + "." });
            notify(supervisor, "Registration completed", person.name + " has joined your team as " + current.title + ".");
            message = "Registration completed. The welcome email has been queued.";
          }
        } else return fail("Assign a supervisor first.");
      }
      if (complete) {
        await connection.db!.collection("registration_records").insertOne({ ...current, completedAt: at, completedBy: actor.id,
          position: event.position }, { session });
      }
      await saveRegistration(state, current, session, complete);
      await history.insertMany([...audit, event], { session });
      await notifyRegistration(session, user, holder, notices);
      return NextResponse.json({ message });
    });
    if (response.ok) after(() => sendRegistrationEmails(holder).catch(() => console.error("Registration email delivery failed")));
    return response;
  } catch (error) {
    if (error instanceof PolicyError) return fail(error.message, 409);
    throw error;
  }
});
