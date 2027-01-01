import type { Attachment } from "./projects";

export const panels = ["Overview", "Checklist", "Files", "Custom sections", "Tasks", "Sign-off", "Updates", "History", "Discussion"] as const;
export type Panel = typeof panels[number];
export const fieldKinds = ["Text", "Number", "Date", "Checkbox", "Deliverable"] as const;
export type Submission = {
  files: Attachment[]; author: string; user: string; at: string; note: string;
  review?: { approved: boolean; by: string; at: string; note: string };
};
export type CustomField = {
  id: string; label: string; kind: typeof fieldKinds[number]; required: boolean;
  value?: string; versions?: Submission[]; owner?: string;
};
export type WorkSection = {
  id: string; name: string; visibility: "Team" | "Management"; editors: "Team" | "Leads" | "Management";
  fields: CustomField[];
};
export type MilestoneSpace = {
  project: string; milestone: string; sections: WorkSection[];
  attachments: { task: string; author: string; at: string; files: Attachment[] }[];
  layout?: Panel[];
  privatePending?: boolean;
};

export function satisfied(f: CustomField) {
  if (f.kind === "Deliverable") return !!f.versions?.at(-1)?.review?.approved;
  if (f.kind === "Checkbox") return f.value === "yes";
  return !!f.value?.trim();
}
export function outstanding(sections: WorkSection[]) {
  return sections.flatMap(s => s.fields.filter(f => (f.required || f.versions?.length) && !satisfied(f)));
}
export function visibleSpace(space: MilestoneSpace, manage: boolean): MilestoneSpace {
  if (manage) return space;
  const hidden = space.sections.filter(s => s.visibility === "Management");
  return { ...space, sections: space.sections.filter(s => s.visibility === "Team"), privatePending: outstanding(hidden).length > 0 };
}
export function mayFill(section: WorkSection, manager: boolean, lead: boolean, owner?: string, selected?: string) {
  return manager || (section.visibility === "Team" && section.editors !== "Management" &&
    (owner ? owner === selected : section.editors === "Team" || lead));
}

export type SectionTemplate = { checklist?: string[]; acceptance?: string; id: string; name: string; layout: Panel[]; sections: WorkSection[] };
export function freshSections(source: WorkSection[], id: () => string): WorkSection[] {
  return source.map(s => ({ id: id(), name: s.name, visibility: s.visibility, editors: s.editors,
    fields: s.fields.map(f => ({ id: id(), label: f.label, kind: f.kind, required: f.required })) }));
}
export function starterTemplates(): SectionTemplate[] {
  return ["Engineering validation","Procurement","Client handover"].map((name,i) => ({
    id: "starter-" + i, name, layout: [...panels],
    sections: [{ id: "s", name, visibility: "Team", editors: "Leads", fields: [
      { id: "a", label: ["Test protocol","Supplier","Recipient"][i], kind: "Text", required: true },
      { id: "b", label: ["Test date","Expected delivery","Handover date"][i], kind: "Date", required: true },
      { id: "c", label: ["Validation report","Inspection record","Acceptance record"][i], kind: "Deliverable", required: true },
    ] }],
  }));
}
