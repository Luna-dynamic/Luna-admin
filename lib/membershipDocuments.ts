import { mongo, type ClientSession } from "mongoose";
import { NextResponse } from "next/server";
import { organizationStore } from "./organizationStore";
import { membershipPDFs } from "./membershipPDF";
import { documentLabels, initialTemplates, type Templates, type DocumentType } from "./membershipTemplates";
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
  const position = item.proposal!.details;
  const project = item.project;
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

export async function membershipFiles(holder: string, position?: string) {
  const { connection } = await organizationStore();
  const record = await connection.db!.collection<CompletedRegistration>("registration_records").findOne(
    { holder, ...(position && { position }) }, { projection: { documents: 1 }, sort: { completedAt: -1 } });
  return record?.documents;
}

export function pdfResponse(type: DocumentType, data: Uint8Array) {
  return new NextResponse(new Uint8Array(data), { headers: {
    "Content-Type": "application/pdf", "Content-Disposition": 'attachment; filename="' + documentLabels[type] + '.pdf"',
    "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
  } });
}
