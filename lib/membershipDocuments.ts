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
  return published ?? initialTemplates;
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

export async function renderMembership(session: ClientSession, member: IUser, position: Pick<Position,
  "title" | "department" | "duties" | "responsibilities" | "payment" | "timeline" | "starts" | "ends">,
  supervisor: string, at: string, project?: Registration["project"]) {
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
  });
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

export async function membershipFiles(holder: string, position?: string) {
  return (await membershipRecord(holder, position))?.documents;
}

export function pdfResponse(type: DocumentType, data: Uint8Array) {
  return new NextResponse(new Uint8Array(data), { headers: {
    "Content-Type": "application/pdf", "Content-Disposition": 'attachment; filename="' + documentLabels[type] + '.pdf"',
    "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
  } });
}
