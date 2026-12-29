import type { Member, Project } from "./projects";

export function sameRoster(before: string[] | undefined, after: string[] | undefined) {
  if (!before || !after) return before === after;
  const keys = new Set(after);
  return new Set(before).size === before.length && keys.size === before.length && after.length === before.length && before.every(id => keys.has(id));
}

export function teamChoices(directory: Member[], value: Partial<Project>) {
  const positioned = directory.some(p => p.positionId);
  const people = positioned ? directory.filter(p => p.positionId) : directory;
  const key = (p: Member) => p.positionId || p.id;
  const byKey = new Map(people.map(p => [key(p), p]));
  const byAccount = new Map<string, Member[]>();
  for (const p of people) {
    const list = byAccount.get(p.id) || [];
    list.push(p);
    byAccount.set(p.id, list);
  }
  const resolve = (id: string) => {
    const matches = byAccount.get(id);
    return matches?.length === 1 ? key(matches[0]) : id;
  };
  const owner = value.ownerPosition || (value.owner && resolve(value.owner));
  const keys = new Set(value.memberPositions || []);
  if (owner) keys.add(owner);
  const represented = new Set(Array.from(keys, k => byKey.get(k)?.id));
  for (const id of value.members || []) {
    if (!represented.has(id) && !keys.has(id)) keys.add(resolve(id));
  }
  const members = [...keys];
  const unavailable = members.filter(k => !byKey.has(k)).map(k => ({
    key: k, name: directory.find(p => p.id === k)?.name || "Unavailable position ending in " + k.slice(-6),
  }));
  return { people, owner, members, unavailable };
}
