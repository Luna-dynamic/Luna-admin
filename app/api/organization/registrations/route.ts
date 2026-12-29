import { NextRequest, NextResponse, after } from "next/server";
import { sendProjectAssignments } from "@/lib/projectAssignmentEmails";
import { z } from "zod";
import { withAuth } from "@/lib/api-middleware";
import { organizationStore } from "@/lib/organizationStore";
import { ancestors, branchOf, canCreate, command, inTerm, type Audit, type Position } from "@/lib/organization";
import { applyCommand, PolicyError } from "@/lib/positionWorkflow";
import { preserveGuestAccess } from "@/lib/preserveGuestAccess";
import {
  approvalRecipients, awaitingAssignments, canAssignSupervisor, canReviewCase, canSuggestSupervisor, eligibleRegistration, isHrVicePresident, needsVP, registrationAccess, reportingVP, reviewingVP,
  requests, reviewCase, reviewers, stageOf, stages, type Registration,
} from "@/lib/registrations";
import { applicant, applicantFields, downloadEvidence, officers, profileVersion, reviewToken, saveRegistration } from "@/lib/registrationStore";
import { notifyRegistration, deliverNotices } from "@/lib/registrationMail";
import { addRegistrationMember, registrationProjectOptions, reviewRegistrationProject } from "@/lib/registrationProjects";
import { ProjectError } from "@/lib/projectMutation";
import { readIdentity } from "@/lib/profileIdentity";
import { issueMembership, pdfResponse, type CompletedRegistration } from "@/lib/membershipDocuments";
import { ensurePF } from "@/lib/staffNumber";
import type { StoredProject } from "@/lib/projectAccess";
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
    z.object({ type: z.literal("refer"), supervisor: z.string().uuid(), vicePresident: z.string().uuid().optional(), rank: z.number().int().min(3).max(7),
      department: z.string().trim().min(2).max(100), title: z.string().trim().max(100).optional() }).strict(),
    z.object({
      type: z.literal("approve"), proposal: command.optional(),
      project: z.object({
        id: account, title: z.string().trim().min(1).max(120), responsibilities: z.string().trim().min(1).max(1500),
        departmentId: z.string().uuid().optional(),
      }).strict().optional(),
    }).strict(),
    z.object({ type: z.literal("selectVP"), vicePresident: z.string().uuid() }).strict(),
    z.object({ type: z.literal("nominate"), target: z.string().uuid(), message: note }).strict(),
    z.object({ type: z.literal("consult"), target: z.string().uuid(), message: note }).strict(),
    z.object({ type: z.literal("request"), kind: z.enum(["hold", "details", "documents", "meeting", "profile", "declined"]),
      message: note, meeting: z.string().datetime({ offset: true }).optional() }).strict(),
    z.object({ type: z.literal("advise"), message: note }).strict(),
    z.object({ type: z.literal("resume"), reason: note.optional() }).strict(),
  ]),
}).strict();

export const GET = withAuth(async ({ user, nextUrl }: Request) => {
  const { company, connection, history } = await organizationStore();
  const state = await company.findOne({ _id: "company" });
  if (!state) return fail("Register the founders to start reviewing applications.", 409);
  const { actor, intake, oversight, allowed, hr } = registrationAccess(user, state);
  if (!allowed) return fail("Registration review is unavailable.");
  const assigned = awaitingAssignments(state);
  const { positions, accounts } = await officers(state);
  const cases = new Map((state.registrations || []).map(r => [r.holder, reviewCase(positions, r)]));
  const archive = nextUrl.searchParams.get("archive") === "1";
  if (archive && !hr) return fail("Registration history is available to HR.");
  const records = connection.db!.collection<CompletedRegistration>("registration_records");
  const line = actor ? branchOf(positions, actor) : [];
  const visible = (item?: Registration) => hr || oversight || canReviewCase(actor, positions, item) ||
    canSuggestSupervisor(actor, item) || canAssignSupervisor(actor, item) || intake && needsVP(item) ||
    !!actor && !!item && (item.supervisor === actor.id && item.supervisorHolder === actor.holder ||
      intake && (item.requestedBy === actor.holder || line.some(p => p.id === item.supervisor)));
  const holder = nextUrl.searchParams.get("holder");
  if (holder !== null) {
    if (!actor || !account.safeParse(holder).success) return fail("This profile is unavailable for your position.");
    const document = nextUrl.searchParams.get("document");
    if (document !== null && (!hr || !["certificate", "agreement"].includes(document))) return fail("Document access is unavailable.");
    const completed = hr && (archive || assigned.has(holder)) ? await records.findOne({ holder }, {
      sort: { completedAt: -1 }, projection: document ? { documents: 1 } : { documents: 0 },
    }) : null;
    if (document === "certificate" || document === "agreement") {
      const file = completed?.documents?.[document];
      return file ? pdfResponse(document, file.buffer) : fail("This document is unavailable.", 404);
    }
    const item = completed || cases.get(holder);
    if (((archive || assigned.has(holder)) && !completed) || !visible(item)) return fail("This profile is unavailable for your position.");
    const person = completed ? await User.findById(holder).select(applicantFields + " isActive isEmailVerified") : await applicant(holder);
    if (!person) return fail("This registration is unavailable.", 404);
    const current = !completed && canReviewCase(actor, positions, item);
    if (current && stageOf(item) === "hr" && !person.pfNumber) person.pfNumber = await ensurePF(person);
    const suggestionOnly = !hr && !intake && !current;
    const canReadEvidence = hr || current || intake && !!item &&
      (item.requestedBy === actor.holder || line.some(p => p.id === item.supervisor));
    if (nextUrl.searchParams.get("identity") === "1") {
      if (!hr) return fail("Only HR can view the identity number.");
      if (!person.idNumber) return fail("No identity number was submitted.", 404);
      let number: string;
      try {
        number = readIdentity(holder, person.idNumber);
      } catch {
        return fail("The identity number could not be verified. Ask the applicant to update their profile.", 409);
      }
      await history.insertOne({ at: new Date().toISOString(), actor: actor.title, actorId: actor.id, by: actor.holder,
        action: "Viewed registration identity number", subject: person.name, position: actor.id });
      return NextResponse.json({ number }, { headers: { "Cache-Control": "private, no-store" } });
    }
    const file = nextUrl.searchParams.get("file");
    if ((file && !canReadEvidence) || (suggestionOnly && nextUrl.searchParams.has("photo"))) {
      return fail("These files are restricted to the reviewing team.");
    }
    if (file) return downloadEvidence(item, file);
    if (nextUrl.searchParams.has("photo")) {
      const photo = await User.findById(holder).select("+photo +photoType");
      if (!photo?.photo || !["image/jpeg", "image/png"].includes(photo.photoType || "")) return new NextResponse(null, { status: 404 });
      return new NextResponse(new Uint8Array(photo.photo), { headers: { "Content-Type": photo.photoType!, "Cache-Control": "private, no-store" } });
    }
    const describe = (p: Position) => ({ id: p.id, name: accounts.get(p.holder)?.name, title: p.title, department: p.department, rank: p.rank });
    const supervisor = positions.find(p => p.id === item?.supervisor && p.holder === item?.supervisorHolder);
    const vp = supervisor && item && reviewingVP(positions, supervisor, item);
    const choices = positions.filter(p => p.rank <= 6).map(p => {
      const officer = reportingVP(positions, p);
      return { ...describe(p), vp: officer && describe(officer), reviewingVPs: positions.filter(v => v.rank === 3 && v.holder !== p.holder).map(v => v.id) };
    });
    const stage = stageOf(item);
    const responsible = item && !completed && item.request?.kind !== "declined" ? reviewers(positions, item) : [];
    const recipients = current && item ? approvalRecipients(positions, item, vp) : [];
    const warning = current && stage === "vp" && !recipients.length && !needsVP(item) ? "An active HR Vice President is required before this case can advance." : "";
    const nominations = (item?.supervision || []).flatMap(entry => {
      const by = positions.find(p => p.id === entry.by && p.holder === entry.byHolder);
      const target = positions.find(p => p.id === entry.target && p.holder === entry.targetHolder);
      if (!by || !target || suggestionOnly && by.id !== actor.id && target.id !== actor.id) return [];
      return [{ kind: entry.kind, by: describe(by), target: describe(target), message: entry.message, at: entry.at }];
    });
    return NextResponse.json({
      actor: actor.id, intake, hr, completedAt: completed?.completedAt, documentVersion: completed?.documentVersion,
      ...(completed && { documentPosition: completed.position, canResend: person.isActive && person.isEmailVerified }),
      suggestionOnly, nominations, canSuggest: !completed && canSuggestSupervisor(actor, item),
      departmentNames: !completed && canAssignSupervisor(actor, item) ? [...new Set(state.positions.map(p => p.department))] : [],
      canAssign: !completed && canAssignSupervisor(actor, item), reviewers: responsible.map(describe), recipients: recipients.map(describe),
      projectOptions: current && stage === "supervisor" ? await registrationProjectOptions(actor, state.positions) : [],
      chooseVP: !completed && intake && needsVP(item), revision: state.revision, review: completed ? "" : reviewToken(person, actor, state.revision, positions, accounts), current, stage, warning,
      profile: { name: person.name, createdAt: person.createdAt, complete: !!person.profileComplete,
        ...(!suggestionOnly && { email: person.email, phone: person.phone, pfNumber: person.pfNumber, photo: !!person.avatar,
          country: person.country, city: person.city, postalCode: person.postalCode, dateOfBirth: person.dateOfBirth,
          idKind: person.idKind, identitySubmitted: !!person.idNumber }) },
      assignment: item && !suggestionOnly && { rank: item.rank, title: item.title, department: item.department, supervisor: supervisor && describe(supervisor),
        vp: vp && describe(vp), details: item.proposal?.details, project: item.project, advice: item.advice },
      request: suggestionOnly ? undefined : item?.request, responses: canReadEvidence ? item?.responses || [] : [], supervisors: choices,
    });
  }
  const completed = archive ? await records.distinct("holder") : [];
  const people = await User.find(archive ? { _id: { $in: completed } } : { ...eligibleRegistration, _id: { $nin: [...assigned] } })
    .select("name pfNumber email profileComplete createdAt").sort({ createdAt: -1 }).lean<IUser[]>();
  const rows = people.filter(person => visible(cases.get(String(person._id)))).map(person => {
    const id = String(person._id);
    const item = cases.get(id);
    if (archive) return { holder: id, name: person.name, createdAt: person.createdAt, pfNumber: person.pfNumber,
      email: person.email, profileComplete: !!person.profileComplete, completed: true };
    return {
      holder: id, name: person.name, createdAt: person.createdAt,
      ...((hr || intake || oversight || canReviewCase(actor, positions, item)) && { pfNumber: person.pfNumber, email: person.email }),
      nomination: !!item?.supervision?.some(r => intake || r.target === actor?.id || r.by === actor?.id),
      chooseVP: intake && needsVP(item), canAssign: canAssignSupervisor(actor, item),
      profileComplete: !!person.profileComplete, stage: stageOf(item), status: item?.request?.kind,
      current: canReviewCase(actor, positions, item), advice: !!item?.advice,
      reviewer: item && item.request?.kind !== "declined" && reviewers(positions, item).map(p => accounts.get(p.holder)?.name).join(", "),
    };
  });
  return NextResponse.json({ rows, oversight, intake, hr });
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
      const { actor, intake } = registrationAccess(user, state);
      const { positions, accounts } = await officers(state, session);
      const item = reviewCase(positions, state.registrations?.find(r => r.holder === holder));
      const suggesting = action.type === "nominate" || action.type === "consult";
      if (!actor || (action.type === "refer" ? !canAssignSupervisor(actor, item) :
          suggesting ? !canSuggestSupervisor(actor, item) :
          action.type === "selectVP" ? !intake || !needsVP(item) : !canReviewCase(actor, positions, item))) {
        return fail("This stage belongs to another reviewer.");
      }
      const person = await applicant(holder, session);
      if (!person || awaitingAssignments(state).has(holder)) return fail("This account is no longer awaiting approval.", 409);
      if (review !== reviewToken(person, actor, revision, positions, accounts)) {
        return fail("The profile or reviewer list changed. Reopen the profile to confirm the recipients.", 409);
      }

      const stage = stageOf(item);
      const at = new Date().toISOString();
      const current: Registration = item ? { ...item, stage } : { holder, stage, requestedBy: actor.holder, requesterPosition: actor.id, at };
      const supervisor = positions.find(p => p.id === current.supervisor && p.holder === current.supervisorHolder);
      const vp = supervisor && reviewingVP(positions, supervisor, current);
      const recipients = approvalRecipients(positions, current, vp);
      const recipientNames = recipients.map(p => accounts.get(p.holder)!.name).join(", ");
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
      let joining: { project: StoredProject; position: Position } | undefined;
      let message = "";

      if (action.type === "nominate" || action.type === "consult") {
        const target = positions.find(p => p.id === action.target);
        if (!target || target.rank > 6 || action.type === "consult" && (!intake || ![4, 5].includes(target.rank))) {
          return fail("Choose an active director or manager to consult.");
        }
        if (action.type === "consult" && target.holder === actor.holder) return fail("Select another officer to consult.");
        const entries = current.supervision || [];
        if (entries.some(r => r.kind === action.type && r.by === actor.id && r.byHolder === actor.holder &&
            r.target === target.id && r.targetHolder === target.holder)) {
          return fail("This request is already recorded.", 409);
        }
        current.supervision = [...entries, { kind: action.type, target: target.id, targetHolder: target.holder,
          by: actor.id, byHolder: actor.holder, message: action.message, at }];
        if (action.type === "consult") {
          event.action = "Supervisor recommendation requested";
          notify(target, event.action, person.name + " · " + action.message);
          message = "The director or manager has been asked to recommend a supervisor.";
        } else {
          event.action = target.id === actor.id ? "Supervision requested" : "Supervisor recommended";
          const consulted = entries.filter(r => r.kind === "consult" && r.target === actor.id && r.targetHolder === actor.holder);
          const lead = ancestors(state.positions, actor).find(p => p.rank <= 3 && positions.includes(p) && p.holder !== actor.holder);
          const recipients = positions.filter(p => p.rank <= 3 && p.holder !== actor.holder &&
            (consulted.length ? consulted.some(r => r.by === p.id && r.byHolder === p.holder) :
              lead ? lead.id === p.id : p.rank === 1 || p.rank === 0 && !positions.some(a => a.rank === 1)));
          for (const officer of recipients) notify(officer, event.action, person.name + " · " + accounts.get(target.holder)?.name + " · " + target.title);
          message = "Your recommendation is available to the officers who assign supervisors.";
        }
      } else if (action.type === "selectVP") {
        const selected = positions.find(p => p.rank === 3 && p.id === action.vicePresident && p.holder !== supervisor?.holder);
        if (!selected || !supervisor || vp) return fail("Choose an independent Vice President for this review.");
        current.vicePresident = selected.id;
        current.vpHolder = selected.holder;
        current.designatedVP = true;
        event.action = "Reviewing Vice President designated";
        sendTo(selected, "Registration awaiting your approval");
        message = "Registration sent to " + accounts.get(selected.holder)!.name + " for Vice President review.";
      } else if (action.type === "request") {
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
        message = event.action + ".";
        notices.push({ recipient: person, title: event.action,
          message: action.message + (current.request.meeting ? "\n\n" + new Date(current.request.meeting).toLocaleString("en-GB",
            { dateStyle: "long", timeStyle: "short", timeZone: "Africa/Nairobi" }) + " (Nairobi time)" : "") });
      } else if (action.type === "resume") {
        if (!current.request || current.request.kind === "declined") return fail("There is no request to close.", 409);
        if (!["hold", "meeting"].includes(current.request.kind) && !action.reason) {
          return fail("Explain why you can continue without the requested information.", 409);
        }
        event.message = requests[current.request.kind] + " · " + current.request.message;
        event.reason = action.reason;
        delete current.request;
        delete current.profileVersion;
        event.action = "Registration review resumed";
        message = "Review resumed.";
        notices.push({ recipient: person, title: event.action, message: "Your registration is back under review. We’ll let you know if we need anything else." });
      } else if (action.type === "advise") {
        if (stage === "intake") return fail("Choose a supervisor or send a request to the applicant.");
        const requester = positions.find(p => p.holder === current.requestedBy && p.rank <= 3 &&
          (!current.requesterPosition || p.id === current.requesterPosition));
        current.stage = "intake";
        current.advice = action.message;
        delete current.request;
        delete current.proposal;
        delete current.project;
        event.action = "Registration returned with recommendations";
        message = "Returned for reassignment.";
        if (requester) notify(requester, "Registration needs your review", person.name + " · " + action.message);
        notices.push({ recipient: person, title: "Registration update", message: "We’re reviewing your registration. We’ll contact you if we need any further details." });
      } else {
        if (action.type !== "refer" && current.request) return fail("Resolve the outstanding request before continuing.", 409);
        if (action.type === "refer") {
          const selected = positions.find(p => p.id === action.supervisor);
          if (!intake || !selected || !canCreate(selected, action.rank)) return fail("Choose an active supervisor eligible for this position.");
          const replacing = stage !== "intake" && !!supervisor;
          if (replacing && supervisor.id === selected.id) return fail("Choose a different supervisor to restart the review.", 409);
          const previousReviewers = replacing ? reviewers(positions, current) : [];
          const direct = reportingVP(positions, selected);
          const designated = positions.find(p => p.rank === 3 && p.id === action.vicePresident && p.holder !== selected.holder);
          if (action.vicePresident && (!designated || direct && designated.id !== direct.id)) {
            return fail("Use the reporting Vice President, or select a separate VP if the supervisor has none.");
          }
          const next = direct || designated;
          Object.assign(current, {
            stage: "supervisor", requestedBy: actor.holder, requesterPosition: actor.id, supervisor: selected.id,
            supervisorHolder: selected.holder, vicePresident: next?.id, vpHolder: next?.holder, designatedVP: !direct && !!designated,
            rank: action.rank, title: action.title || undefined, department: action.department, at,
          });
          delete current.advice;
          delete current.proposal;
          delete current.project;
          event.action = replacing ? "Supervisor reassigned" : "Supervisor assigned";
          if (replacing) event.message = stages[stage] + " · " + supervisor.title + " → " + selected.title + " · Review restarted";
          event.position = selected.id;
          const reviewStatus = current.request ? requests[current.request.kind] : "Registration awaiting supervisor review";
          notify(selected, reviewStatus, [person.name, current.title, current.department].filter(Boolean).join(" · "));
          if (replacing) {
            const informed = new Set([selected.holder, actor.holder]);
            for (const former of [supervisor, ...previousReviewers]) {
              if (informed.has(former.holder)) continue;
              informed.add(former.holder);
              notify(former, "Registration moved to another supervisor", person.name + "’s registration is now with another supervisor for review.");
            }
          }
          if (!current.request) notices.push({ recipient: person, title: "Registration sent for supervisor review", message: "Your registration is now with your supervisor for review. We’ll let you know if any further information is needed." });
          message = (replacing ? "Supervisor changed. Review restarted with " + accounts.get(selected.holder)!.name + "." :
            "Sent to " + accounts.get(selected.holder)!.name + " for supervisor review.") +
            (current.request ? " " + requests[current.request.kind] + " remains in effect." : "");
        } else if (stage === "supervisor") {
          const proposal = action.proposal;
          if (!supervisor || !proposal || proposal.action !== "create" || proposal.rank !== current.rank ||
              proposal.details.financialApproval || proposal.details.paymentOfficer || proposal.details.externalRelations || proposal.details.projectRole ||
              proposal.details.holder !== holder || proposal.details.parent !== supervisor.id ||
              (current.title && proposal.details.title !== current.title) || proposal.details.department !== current.department ||
              !canCreate(supervisor, proposal.rank) || !inTerm({ ...proposal.details, rank: proposal.rank, id: "" })) {
            return fail("Check the approved position, dates and reporting line before sending it to the Vice President.", 409);
          }
          if (action.project) {
            const { placement } = await reviewRegistrationProject(supervisor, state.positions, action.project, session);
            current.project = placement;
            event.message += " · " + placement.name + " · " + placement.title;
          }
          current.title = proposal.details.title;
          current.proposal = proposal;
          current.stage = "vp";
          current.vicePresident = vp?.id;
          current.vpHolder = vp?.holder;
          event.action = "Supervisor approved registration";
          if (vp) sendTo(vp, "Registration awaiting your approval");
          else if (recipients.length) {
            notify(recipients[0], "Select a reviewing Vice President", person.name + " has passed supervisor review. Choose a VP to continue.");
          }
          notices.push({ recipient: person, title: "Supervisor review complete", message: "Your supervisor has approved your registration. The next step is Vice President review." });
          message = vp ? "Approved and sent to " + recipientNames + " for Vice President review." :
            "Supervisor approval recorded. " + (recipientNames ? recipientNames + " can select the reviewing VP." : "A VP must be selected for the next review.");
        } else if (stage === "vp" || stage === "hr") {
          if (!supervisor || !vp || vp.id !== current.vicePresident || vp.holder !== current.vpHolder || !current.proposal ||
              current.proposal.details.parent !== supervisor.id || current.proposal.details.holder !== holder || action.proposal || action.project) {
            return fail("The reporting line or appointment changed. Return the case for reassignment.", 409);
          }
          const selected = current.project && await reviewRegistrationProject(supervisor, state.positions, current.project, session);
          if (selected && (selected.placement.name !== current.project?.name ||
              (selected.placement.departmentName || "") !== (current.project?.departmentName || ""))) {
            return fail("The project or department name changed. Return the registration for supervisor review.", 409);
          }
          if (stage === "vp") {
            if (!recipients.length) return fail("No active HR Vice President is available. Keep the case pending until one is appointed.", 409);
            current.stage = "hr";
            event.action = "Vice President approved registration";
            for (const officer of recipients) sendTo(officer, "Registration awaiting HR verification");
            notices.push({ recipient: person, title: "Registration sent to HR", message: "Your Vice President has approved your registration. HR will now complete the final verification." });
            message = "Approved and sent to " + recipientNames + " for HR verification.";
          } else {
            if (!isHrVicePresident(actor)) return fail("Only an HR Vice President can complete registration.");
            if (!person.profileComplete) return fail("The applicant must complete their profile before HR can activate membership.", 409);
            if (!person.pfNumber) return fail("Reopen the applicant profile to allocate a PF number.", 409);
            const results = applyCommand(state, actor, current.proposal, supervisor);
            const created = results.find(e => e.action === "Created");
            if (!created?.after) throw new PolicyError("Unable to activate this appointment.");
            if (selected) joining = { project: selected.project, position: created.after };
            await preserveGuestAccess(user, created, session);
            audit.push(...results.filter(e => e.action !== "Notification"));
            event.action = "Registration completed";
            event.position = created.position;
            complete = true;
            notices.push({ recipient: person, position: created.position, welcome: true, title: "Welcome to Luna Dynamics!",
              message: "You’re joining " + current.department + " as " + current.title + ". Your supervisor is " + accounts.get(supervisor.holder)!.name + "." +
                (current.project ? " You’ll also join " + current.project.name + " as " + current.project.title + "." : "") });
            notify(supervisor, "Registration completed", person.name + " has joined your team as " + current.title + ".");
            message = current.project ? "Registration completed. Added to " + current.project.name + "." : "Registration completed.";
          }
        } else return fail("Assign a supervisor first.");
      }
      if (complete) {
        const issued = await issueMembership(session, person, current, accounts.get(supervisor!.holder)!.name, at);
        await connection.db!.collection("registration_records").insertOne({ ...current, completedAt: at, completedBy: actor.id,
          position: event.position, ...issued }, { session });
      }
      await saveRegistration(state, current, session, complete);
      if (joining && current.project) {
        await addRegistrationMember(session, user, joining.project, current.project, joining.position, state.positions, person.name);
      }
      await history.insertMany([...audit, event], { session });
      const ids = await notifyRegistration(session, user, holder, notices);
      return { message, ids, project: joining && current.project?.id };
    });
    if (response instanceof NextResponse) return response;
    if (response.project) after(() => sendProjectAssignments(response.project));
    const delivery = response.ids.length ? await deliverNotices(holder, response.ids) : "";
    return NextResponse.json({ message: [response.message, delivery].filter(Boolean).join(" ") });
  } catch (error) {
    if (error instanceof PolicyError) return fail(error.message, 409);
    if (error instanceof ProjectError) return fail(error.message, error.status);
    throw error;
  }
});
