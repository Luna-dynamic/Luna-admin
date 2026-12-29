import { mongo, type ClientSession } from "mongoose";
import { NextResponse } from "next/server";
import { organizationStore } from "./organizationStore";
import { membershipPDFs } from "./membershipPDF";
import { documentLabels, initialTemplates, type Templates, type DocumentType } from "./membershipTemplates";
import type { Position } from "./organization";
import type { Registration } from "./registrations";
import type { IUser } from "@/models/User";

type Publication = Templates & { _id: number; publisher: string; publishedAt: Date };
export type CompletedRegistration = Registration & {
  completedAt: string;
  position: string;
  documentVersion?: number;
  documents?: Record<DocumentType, mongo.Binary>;
};

export async function templateStore() {
  const { connection } = await organizationStore();
  return connection.db!.collection<Publication>("membership_templates");
}

export async function getTemplates(session?: ClientSession) {
  const collection = await templateStore();
  const published = await collection.findOne({}, { session, sort: { _id: -1 }, projection: { _id: 0, publisher: 0, publishedAt: 0 } });
  return { ...initialTemplates, ...published };
}

function dateLabel(date: string) {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Nairobi", day: "numeric", month: "long", year: "numeric" })
    .format(new Date(date));
}

function sentence(value: string) {
  const text = value.trim();
  return /[.!?]$/.test(text) ? text : text + ".";
}

export async function issueMembership(session: ClientSession, member: IUser, item: Registration, supervisor: string, at: string) {
  return renderMembership(session, member, item.proposal!.details, supervisor, at, item.project);
}

export async function renderMembership(session: ClientSession | undefined, member: IUser, position: Pick<Position,
  "title" | "department" | "duties" | "responsibilities" | "payment" | "timeline" | "starts" | "ends">,
  supervisor: string, at: string, project?: Registration["project"], preview = false) {
  const template = await getTemplates(session);
  const scope = [sentence(position.duties), sentence(position.responsibilities)];
  if (project) {
    scope.push("Project " + project.name + " as " + project.title +
      (project.departmentName ? " in " + project.departmentName : "") + ".",
      sentence(project.responsibilities));
  }
  const term = position.ends ? "From " + dateLabel(position.starts) + " to " + dateLabel(position.ends) + "." :
    "Starting " + dateLabel(position.starts) + ".";
  const files = await membershipPDFs(template, {
    name: member.name, pfNumber: member.pfNumber!, phone: member.phone || "", email: member.email,
    department: position.department, position: position.title, supervisor, scope: [...new Set(scope)].join(" "),
    payment: sentence(position.payment), timeline: sentence(position.timeline), term, date: dateLabel(at),
    project: project?.name || "", projectRole: project?.title || "",
  }, preview);
  return {
    documentVersion: template.version,
    documents: { certificate: new mongo.Binary(files.certificate), agreement: new mongo.Binary(files.agreement) },
  };
}

export type MembershipIssue = {
  _id: string; holder: string; position: string; issuedAt: string; issuedBy: string;
  documentVersion: number; documents: NonNullable<CompletedRegistration["documents"]>;
};

export async function membershipRecord(holder: string, position?: string, session?: ClientSession, includeFiles = true) {
  const { connection } = await organizationStore();
  const filter = { holder, ...(position && { position }) };
  const projection = includeFiles ? { documents: 1, documentVersion: 1, position: 1 } : { documents: 0 };
  const record = await connection.db!.collection<CompletedRegistration>("registration_records").findOne(
    { ...filter, documentVersion: { $exists: true } }, { session, projection, sort: { completedAt: -1 } });
  return record || connection.db!.collection<MembershipIssue>("membership_issues").findOne(filter, { session, projection });
}

export type PersonalIssue = {
  key: string; position?: string; title?: string; date?: string; certificate: boolean; agreement: boolean;
};
const sources = ["registration_records", "membership_issues"] as const;

// List originals without loading PDFs or exposing registration details to the client.
export async function personalIssues(holder: string) {
  const { connection } = await organizationStore();
  const groups = await Promise.all(sources.map((source, index) =>
    connection.db!.collection(source).aggregate<PersonalIssue>([
      { $match: { holder } },
      { $project: {
        _id: 0, position: 1, title: "$proposal.details.title",
        key: { $concat: [String(index) + "-", { $toString: "$_id" }] },
        date: { $ifNull: ["$issuedAt", "$completedAt"] },
        certificate: { $eq: [{ $type: "$documents.certificate" }, "binData"] },
        agreement: { $eq: [{ $type: "$documents.agreement" }, "binData"] },
      } },
      { $match: { $or: [{ certificate: true }, { agreement: true }] } },
    ]).toArray()
  ));
  return groups.flat().sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
}

export async function personalFile(holder: string, key: string, type: DocumentType) {
  const source = sources.find((_, index) => key.startsWith(index + "-"));
  if (!source) return;
  const { connection } = await organizationStore();
  const record = await connection.db!.collection(source).findOne({
    holder, $expr: { $eq: [{ $toString: "$_id" }, { $literal: key.slice(2) }] },
  }, { projection: { ["documents." + type]: 1 } });
  return record?.documents?.[type] as mongo.Binary | undefined;
}

export async function membershipFiles(holder: string, position?: string) {
  return (await membershipRecord(holder, position))?.documents;
}

export function pdfResponse(type: DocumentType, data: Uint8Array) {
  return new NextResponse(new Uint8Array(data), { headers: {
    "Content-Type": "application/pdf", "Content-Disposition": 'attachment; filename="' + documentLabels[type] + '.pdf"',
    "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
  } });
}
