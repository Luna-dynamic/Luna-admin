import {
  reportingOptions, boardAppointment, inTerm, ancestors, branchOf, canCreate, canDecide, canPropose, founderCount, majority, nextReviewers, requiresFounderReview,
  type Audit, type Command, type Organization, type Position, type Proposal,
} from "./organization";

export class PolicyError extends Error {}

function requireRule(condition: unknown, message: string): asserts condition {
  if (!condition) throw new PolicyError(message);
}

export function establish(founders: string[], by: string) {
  requireRule(new Set(founders).size === founderCount, "Select seven distinct founders.");
  const positions: Position[] = founders.map(holder => ({
    id: crypto.randomUUID(), rank: 0, holder, parent: "", title: "Founder / Owner",
    department: "Management", duties: "Company governance", responsibilities: "Select the CEO and oversee the company",
    authority: "Founder decisions", starts: new Date().toISOString().slice(0, 10), ends: "",
    timeline: "Ongoing", payment: "Under the ownership agreement", financialApproval: false,
  }));
  const audit: Audit[] = positions.map(p => ({
    at: new Date().toISOString(), by, actor: "Company account", action: "Founder registered",
    subject: p.title, position: p.id, after: p,
  }));
  return { state: { revision: 1, positions, pending: [] }, audit };
}

export function validatePosition(positions: Position[], p: Position) {
  requireRule(!p.projectRole || p.rank === 8, "Only special positions have a separate project role.");
  requireRule(p.rank === 1 ? !!p.appointment && !p.parent : !p.appointment, "Check the appointment and reporting line.");
  if (p.rank !== 1) {
    // Reporting lines link positions. A supervisor may also hold their direct report’s position.
    const parent = positions.find(a => a.id === p.parent);
    requireRule(parent?.holder && canCreate(parent, p.rank), "Choose an eligible supervisor at a higher level.");
  }
  requireRule(!(p.paymentOfficer || p.externalRelations) || p.rank < 7, "Choose a senior position for delegated access.");
  requireRule(!p.financialApproval || p.rank < 7, "Financial approval requires a senior position.");
  requireRule(!p.holder || !positions.some(a => a.id !== p.id && a.parent === p.parent &&
    a.title.toLowerCase() === p.title.toLowerCase() && a.holder === p.holder), "This person already holds that position.");
}

function reviewPath(positions: Position[], supervisor: Position, initiator: Position) {
  const chain = [supervisor, ...ancestors(positions, supervisor)];
  const eligible = chain.filter(p => p.holder !== initiator.holder && inTerm(p));
  const path = eligible.filter(p => p.rank >= 2);
  if (path.length) return path.map(p => p.id);
  const ceo = eligible.find(p => p.rank === 1);
  if (ceo) return [ceo.id];
  return positions.filter(p => p.rank === 0).map(p => p.id);
}

function approvalsFor(positions: Position[], actor: Position, before: Position, after: Position) {
  const routes = [reviewPath(positions, actor, actor)];
  if (before.parent !== after.parent) {
    const incoming = positions.find(p => p.id === after.parent)!;
    routes.push(reviewPath(positions, incoming, actor));
  }
  return routes;
}

export function checkRemoval(state: Organization, target: Position) {
  requireRule(!state.positions.some(p => p.parent === target.id), "Move or remove direct reports first.");
  requireRule(!state.pending.some(r => r.target !== target.id &&
    (r.after?.parent === target.id || r.initiatedBy === target.id || r.routes.flat().includes(target.id))),
    "Resolve the outstanding requests involving this position first.");
}

export function applyCommand(state: Organization, actor: Position, input: Exclude<Command, { action: "setup" }>, registrationSupervisor?: Position, activeAccounts?: Set<string>) {
  const { positions, pending } = state;
  const at = new Date().toISOString();
  const audit: Audit[] = [];
  const find = (id: string) => positions.find(p => p.id === id)!;
  const founders = positions.filter(p => p.rank === 0).map(p => p.id);
  let request: Proposal | undefined;
  let before: Position | undefined;
  let after: Position | undefined;
  const record = (action: string, reason?: string, recipient?: string, message?: string) => {
    const subject = after ?? before!;
    audit.push({ at, by: actor.holder, actor: actor.title, actorId: actor.id, action, position: subject.id,
      subject: subject.title, request: request?.id, reason, recipient, message, before, after });
  };
  const notify = (id: string, message: string) => {
    const recipient = find(id) ?? (id === before?.id ? before : after);
    if (recipient?.holder && recipient.rank !== 8) record("Notification", undefined, id, message);
  };
  const notifyNext = () => {
    const reviewers = requiresFounderReview(request!) ? founders.filter(id => !request!.approved.includes(id))
      : nextReviewers(request!);
    for (const id of reviewers) if (id !== request!.initiatedBy && canDecide(find(id), request!, positions)) notify(id, "Review requested for " + (after ?? before!).title + ".");
  };

  requireRule(find(actor.id)?.holder === actor.holder && actor.rank !== 8, "Select an authorized position.");
  if (input.action === "create") {
    requireRule(!input.supervisorOverride || (!registrationSupervisor && input.rank >= 2 && input.rank <= 7), "This position cannot override its reporting line.");
    const creator = registrationSupervisor ?? actor;
    let supervisor = creator;
    if (!registrationSupervisor && input.rank >= 2 && input.rank <= 7) {
      const branch = branchOf(positions, actor);
      const available = branch.filter(p => inTerm(p) && (!activeAccounts || activeAccounts.has(p.holder)) &&
        !pending.some(r => r.target === p.id && r.kind === "delete"));
      const matches = reportingOptions(available, input.rank, input.details.department);
      const selected = input.supervisorOverride
        ? available.find(p => p.id === input.supervisorOverride && p.rank > 0 && canCreate(p, input.rank))
        : matches.length === 1 ? matches[0] : matches.find(p => p.id === input.details.parent);
      requireRule(selected, "Select an active senior officer within your reporting line.");
      supervisor = selected;
    }
    requireRule(canCreate(creator, input.rank), "Choose an eligible level below the supervisor.");
    after = { ...input.details, rank: input.rank, id: crypto.randomUUID() };
    requireRule(!registrationSupervisor || after.holder, "Choose a person for this registration.");
    if (after.rank >= 2 && after.rank <= 7) after.parent = supervisor.id;
    requireRule(after.parent === (after.rank === 1 ? "" : supervisor.id), "Check the reporting line.");
    validatePosition(positions, after);
    requireRule(!["Director", "Shareholder"].includes(after.projectRole || ""),
      "Create the special position first, then request board access for founder approval.");
    if (after.rank !== 1) {
      positions.push(after);
      record("Created");
      if (registrationSupervisor) {
        requireRule(inTerm(after), "Choose dates that make the position active today.");
        record("Registration verified by HR", undefined, undefined, "Supervisor · " + supervisor.title);
        notify(after.id, "Welcome to Luna Dynamics. Your registration is complete and your position is " + after.title + ".");
        if (supervisor.id !== actor.id) notify(supervisor.id, actor.title + " approved a registration for " + after.title + " in your team.");
      } else {
        notify(after.id, "You have been appointed as " + after.title + ".");
      }
      return audit;
    }
    requireRule(!positions.some(p => p.rank === 1) && !pending.some(r => r.kind === "appoint"),
      "There is already a CEO or an open nomination.");
  } else if (input.action === "change" || input.action === "delete") {
    before = find(input.target);
    requireRule(before && before.rank !== 0, "Founder positions are fixed.");
    requireRule(!state.handovers?.some(h => h.target === before!.id), "Finish or cancel the open handover first.");
    requireRule(!pending.some(r => r.target === before!.id), "This position already has an open request.");
    requireRule(!pending.some(r => r.before && r.before.parent !== r.after?.parent && r.after &&
      branchOf(positions, r.before).includes(before!)), "Wait for the reporting line change to be resolved.");
    if (input.action === "delete") {
      requireRule(before.rank !== 1, "Use a CEO handover to replace the CEO.");
      requireRule(branchOf(positions, actor).includes(before), "Choose a position within your reporting line.");
      checkRemoval(state, before);
    } else {
      const vacant = !before.holder && before.rank > 1 && branchOf(positions, actor).includes(before) &&
        (actor.rank <= 2 || actor.id === before.parent);
      requireRule(vacant || canPropose(actor, before), "Only the direct supervisor can propose this change.");
      after = { ...input.details, id: before.id, rank: before.rank };
      requireRule(before.holder === after.holder, "Use Assign person or Start handover to change a holder.");
      validatePosition(positions, after);
      if (after.parent !== before.parent) {
        const affected = branchOf(positions, before);
        requireRule(!pending.some(r => affected.some(p => p.id === r.target || p.id === r.after?.parent)),
          "Resolve requests within this branch before moving it.");
      }
      requireRule(Object.keys(after).some(k => after![k as keyof Position] !== before![k as keyof Position]),
        "Change at least one position detail.");
      if (vacant && before.parent === after.parent && before.projectRole === after.projectRole &&
          before.financialApproval === after.financialApproval && !!before.paymentOfficer === !!after.paymentOfficer &&
          !!before.externalRelations === !!after.externalRelations) {
        state.positions = positions.map(p => p.id === before!.id ? after! : p);
        record("Changed", input.reason);
        return audit;
      }
      requireRule(canPropose(actor, before), "Ask the direct supervisor to request changes to reporting or permissions.");
    }
  } else {
    request = pending.find(r => r.id === input.request);
    requireRule(request && canDecide(actor, request, positions), "This decision is unavailable for your position.");
    before = request.before;
    after = request.after;
    if (input.action === "reject") {
      record("Rejected", input.reason);
      state.pending = pending.filter(r => r !== request);
      notify(request.initiatedBy, "Your request for " + (after ?? before!).title + " was rejected.");
      return audit;
    }
    request.approved.push(actor.id);
    // The same person may occupy more than one level on a reporting line.
    for (const id of request.routes.flat()) {
      if (id !== actor.id && find(id)?.holder === actor.holder && !request.bypassed.includes(id)) {
        request.bypassed.push(id);
        record("Approval inherited", undefined, id);
        notify(id, "Your decision as " + actor.title + " also covered this position.");
      }
    }
    record("Approved");
    const vote = request.kind === "delete" || boardAppointment(request) || request.kind === "appoint" || before?.rank === 1 && request.kind === "change";
    if (vote && request.approved.length < majority) return audit;
    if (!vote && request.kind === "change") {
      for (const route of request.routes) {
        for (const id of route) {
          if (request.approved.includes(id) || request.bypassed.includes(id)) continue;
          const officer = find(id);
          if (actor.rank === 0 || ancestors(positions, officer).some(p => p.id === actor.id)) {
            request.bypassed.push(id);
            record("Approval inherited", undefined, id);
            notify(id, actor.title + " approved the change to " + after!.title + " on your behalf.");
          }
        }
      }
      if (nextReviewers(request).length) {
        notifyNext();
        return audit;
      }
    }
    state.pending = pending.filter(r => r !== request);
    if (request.kind === "delete") {
      requireRule(before?.rank !== 1 && before?.rank !== 0, "Executive succession requires a handover.");
      checkRemoval(state, before!);
      state.positions = positions.filter(p => p.id !== before!.id);
      record("Deleted");
    } else {
      validatePosition(positions, after!);
      if (before) {
        requireRule(find(before.id) && JSON.stringify(find(before.id)) === JSON.stringify(before),
          "The position changed. Submit a fresh request.");
        state.positions = positions.map(p => p.id === before!.id ? after! : p);
      } else {
        requireRule(!positions.some(p => p.rank === 1), "A CEO has already been appointed.");
        positions.push(after!);
      }
      record(before ? "Changed" : "Created");
      notify(after!.id, "Your position as " + after!.title + (inTerm(after!) ? " is now active." : " has a scheduled term."));
    }
    notify(request.initiatedBy, "Your request for " + (after ?? before!).title + " has been approved.");
    return audit;
  }

  const kind = input.action === "create" ? "appoint" : input.action;
  const board = kind === "change" && ["Director", "Shareholder"].includes(after?.projectRole || "");
  const routes = !board && kind === "change" && before!.rank !== 1 ? approvalsFor(positions, actor, before!, after!) : [founders];
  request = {
    initiatedByHolder: actor.holder, id: crypto.randomUUID(), target: (after ?? before!).id, kind, before, after, initiatedBy: actor.id,
    reason: input.action === "create" ? "CEO nomination" : input.reason,
    routes, founderReview: routes[0].some(id => founders.includes(id)), approved: [], bypassed: [], requestedAt: at,
  };
  pending.push(request);
  record(kind === "appoint" ? "Nominated" : kind === "delete" ? "Deletion requested" : "Change requested", request.reason);
  notifyNext();
  return audit;
}
