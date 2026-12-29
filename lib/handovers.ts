import { z } from "zod";
import { ancestors, inTerm, majority, type Organization, type Position } from "./organization";
import { PolicyError } from "./positionWorkflow";

const id = z.string().uuid();
const person = z.string().regex(/^[a-f0-9]{24}$/);
export const handoverAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("start"), target: id, to: person, notes: z.string().trim().min(3).max(1500) }).strict(),
  z.object({ action: z.literal("assign"), target: id, to: person }).strict(),
  z.object({ action: z.enum(["release", "authorize", "accept", "decline", "cancel"]), request: id }).strict(),
]);

export type Handover = {
  id: string; target: string; from: string; to: string; startedBy: string; notes: string;
  requestedAt: string; releasedAt?: string; approvals: { by: string; position: string; at: string; systemOverride?: boolean }[];
};

export function canOversee(positions: Position[], actor: Position, target: Position) {
  if (!inTerm(actor) || target.rank === 0 || actor.id === target.id) return false;
  return actor.rank === 0 || actor.rank === 1 ||
    (actor.rank === 2 && ancestors(positions, target).some(p => p.id === actor.id)) ||
    actor.id === target.parent;
}

export function canStart(state: Organization, actor: Position, target: Position) {
  return target.rank > 0 && inTerm(actor) && (target.holder
    ? actor.rank <= 2 && (actor.id === target.id || canOversee(state.positions, actor, target))
    : target.rank > 1 && requiredApprovals(target) === 1 && canOversee(state.positions, actor, target));
}

export function requiredApprovals(target: Position) {
  return target.rank === 1 || ["Director", "Shareholder"].includes(target.projectRole || "") ? majority : 1;
}

export function handoverActions(state: Organization, actor: Position | undefined, user: string, item: Handover) {
  const target = state.positions.find(p => p.id === item.target);
  if (!target || target.holder !== item.from) return [];
  const actions: string[] = [];
  if (user === item.startedBy || user === item.from) actions.push("cancel");
  if (user === item.to && item.approvals.length >= requiredApprovals(target)) actions.push("decline");
  if (!item.releasedAt) {
    if (user === item.from && actor?.id === target.id) actions.push("release");
  } else if (item.approvals.length >= requiredApprovals(target)) {
    if (user === item.to) actions.push("accept");
  } else if (actor && user !== item.from && user !== item.to &&
    !item.approvals.some(v => v.by === user) && canOversee(state.positions, actor, target) &&
    (requiredApprovals(target) === 1 || actor.rank === 0)) {
    actions.push("authorize", "decline");
  }
  return actions;
}

export function changeHandover(state: Organization, actor: Position | undefined, user: string,
  input: z.infer<typeof handoverAction>, at: string) {
  const open = state.handovers ??= [];
  const item = "request" in input ? open.find(h => h.id === input.request) : undefined;
  const target = state.positions.find(p => p.id === (item?.target ?? ("target" in input ? input.target : "")));
  if (!target || state.pending.some(p => p.target === target.id)) throw new PolicyError("Resolve outstanding position requests first.");
  const before = { ...target };
  let request = item;
  let complete = false;
  if ("target" in input) {
    if (!actor || !canStart(state, actor, target) || open.some(h => h.target === target.id) ||
      !!target.holder !== (input.action === "start")) throw new PolicyError("This position is unavailable for assignment or handover.");
    if (input.to === target.holder || state.positions.some(p => p.holder === input.to && p.parent === target.parent &&
      p.title.toLowerCase() === target.title.toLowerCase())) throw new PolicyError("Choose a different person who does not already hold this position.");
    request = { id: crypto.randomUUID(), target: target.id, from: target.holder, to: input.to, startedBy: user,
      notes: input.action === "start" ? input.notes : "", requestedAt: at, approvals: [] };
    if (input.action === "assign") complete = true;
    else {
      if (user === target.holder) request.releasedAt = at;
      open.push(request);
    }
  } else {
    if (!item || !handoverActions(state, actor, user, item).includes(input.action)) {
      throw new PolicyError("This action is unavailable. Refresh the handover.");
    }
    if (input.action === "release") item.releasedAt = at;
    if (input.action === "authorize") item.approvals.push({ by: user, position: actor!.id, at });
    if (input.action === "accept") complete = true;
    if (complete || input.action === "cancel" || input.action === "decline") state.handovers = open.filter(h => h !== item);
  }
  if (complete) {
    const next = { ...target, holder: request!.to };
    if (input.action === "accept" && !inTerm(next)) throw new PolicyError("Check the position dates before assigning a holder.");
    if (state.positions.some(p => p.id !== target.id && p.holder === next.holder && p.parent === target.parent &&
      p.title.toLowerCase() === target.title.toLowerCase())) throw new PolicyError("The incoming person already holds this position.");
    target.holder = next.holder;
  }
  return { before, target, request: request!, complete };
}
