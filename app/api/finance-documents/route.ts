import { projectRecordScope, financialScope, financialProject, actorName } from "@/lib/financialAudit";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withAuth } from "@/lib/api-middleware";
import { connectDB } from "@/lib/db";
import { allocateNumber } from "@/lib/documentNumbers";
import { activeAssignments, roleLabels } from "@/lib/access";
import FinancialRecord from "@/models/FinancialRecord";
import type { IUser } from "@/models/User";

type Request = NextRequest & { user: IUser };
const fail = (message: string, status = 400) => NextResponse.json({ message }, { status });
const id = z.string().regex(/^[A-Za-z0-9-]{1,80}$/);
const money = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const number = (v: unknown) => Number(String(v ?? "").replace(/,/g, ""));
const payload = z.object({
  id, date: z.string().date(), currency: z.string().regex(/^[A-Z]{3}$/),
  items: z.array(z.object({ qty: z.union([z.number(), z.string()]), price: z.union([z.number(), z.string()]),
    desc: z.string().max(3000), other: z.union([z.number(), z.string()]).optional() }).passthrough()).min(1).max(250),
}).passthrough();
function profile(user: IUser) {
  const assignment = activeAssignments(user)[0];
  return { name: user.name, id: user.pfNumber, contact: user.phone, email: user.email,
    role: assignment?.position || roleLabels[user.role], dept: assignment?.department || "" };
}

async function read(request: Request) {
  await connectDB();
  const user = request.user;
  const kind = request.nextUrl.searchParams.get("kind");
  const key = request.nextUrl.searchParams.get("id");
  if (kind !== "invoice" && kind !== "claim") return fail("Invalid document.");
  const query = { category: kind === "invoice" ? "Invoice" : "Expense claim",
    generatorId: { $exists: true }, ...financialScope(user), ...await projectRecordScope(user) };
  const project = request.nextUrl.searchParams.get("project");
  if (project && !await financialProject(user, project)) return fail("Project unavailable.", 403);
  if (project) Object.assign(query, { project });
  if (key) {
    if (!id.safeParse(key).success) return fail("Invalid document.");
    const record = await FinancialRecord.findOne({ ...query, generatorId: key }).select("+document");
    if (!record) return fail("Document unavailable.", 404);
    return NextResponse.json({ document: { ...record.document, status: record.status,
      locked: String(record.submittedBy?._id) !== String(user._id) || (user.organization && record.positionId !== user.organization.selected) || !["draft", "rejected"].includes(record.status) } });
  }
  const rows = await FinancialRecord.find(query).select("title date amount status generatorId currency documentNumber submittedBy positionId creatorName createdAt reviewerName reviewedAt dateApproved approvedBy project")
    .sort({ updatedAt: -1 }).populate("submittedBy", "name pfNumber").populate("approvedBy", "name pfNumber").lean();
  return NextResponse.json({ profile: profile(user), superAdmin: !user.organization && user.role === "super_admin",
    history: rows.map((r: any) => ({
      id: r.generatorId, number: r.documentNumber, date: r.date.toISOString().slice(0, 10),
      currency: r.currency, total: r.amount, status: r.status, customer: { name: r.title },
      creatorName: r.creatorName || r.submittedBy?.name, createdAt: r.createdAt,
      reviewerName: r.reviewerName || r.approvedBy?.name, reviewedAt: r.reviewedAt || r.dateApproved,
      emp: { name: r.submittedBy?.name || r.title }, project: r.project || "", locked: String(r.submittedBy?._id) !== String(user._id) || (!!user.organization && r.positionId !== user.organization.selected),
    })),
  });
}

async function save(request: Request) {
  const user = request.user;
  const body = await request.json().catch(() => null);
  const kind = body?.kind;
  const invoice = kind === "invoice";
  const parsed = payload.safeParse(body?.document);
  if (!parsed.success || (!invoice && kind !== "claim")) return fail("Check the document details and line items.");
  const doc: any = parsed.data;
  const title = invoice ? doc.customer?.name : user.name;
  if (typeof title !== "string" || !title.trim() || title.length > 200) return fail("Enter a customer name.");
  if (!doc.items.some((i: any) => i.desc.trim() || number(i.price))) return fail("Add a line item.");
  if (JSON.stringify(doc).length > 3500000) return fail("Document too large. Reduce the receipt sizes.");
  const image = (src: unknown) => typeof src === "string" && /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(src);
  if (!invoice) {
    for (const item of doc.items) {
      if (!Array.isArray(item.receipts) || item.receipts.some((r: any) => !Array.isArray(r?.pages) || r.pages.some((src: unknown) => !image(src)))) return fail("Invalid receipt.");
    }
    if (doc.sigs?.claimant && !image(doc.sigs.claimant.img)) return fail("Invalid signature.");
    doc.sigs = doc.sigs?.claimant ? { claimant: { ...doc.sigs.claimant, name: user.name } } : {};
    doc.emp = { ...profile(user), pay: String(doc.emp?.pay ?? "").slice(0, 100) };
    doc.log = [];
  } else {
    doc.salesperson = user.name + " / " + user.pfNumber;
  }
  const subtotal = money(doc.items.reduce((sum: number, i: any) =>
    sum + money(number(i.qty === "" && !invoice ? 1 : i.qty) * number(i.price) * (invoice && i.other ? number(i.other) : 1)), 0));
  const total = money(subtotal + (invoice ? money(subtotal * number(doc.rate) / 100) - money(number(doc.discount)) : -money(number(doc.advance))));
  if (!Number.isFinite(total) || total < 0 || total > 1e12) return fail("Check the document total.");
  await connectDB();
  const current = await FinancialRecord.findOne({ generatorId: doc.id, ...financialScope(user, true), ...await projectRecordScope(user) });
  const project = body.project || current?.project;
  if (current && body.project && body.project !== current.project) return fail("This document belongs to a different project.", 403);
  if (project && !await financialProject(user, project, true)) return fail("Choose an open project you can access.", 403);
  if (current && ((user.organization && current.positionId !== user.organization.selected) || String(current.submittedBy?._id) !== String(user._id) || current.category !== (invoice ? "Invoice" : "Expense claim") ||
      !["draft", "rejected"].includes(current.status))) return fail("This document is locked.", 403);
  const status = doc.status === "pending" && (invoice || doc.sigs.claimant) ? "pending" : "draft";
  const documentNumber = current?.documentNumber || await allocateNumber(kind, String(user._id) + ":" + doc.id, doc.date, String(user._id));
  doc.number = documentNumber;
  doc.total = total;
  doc.status = status;
  doc.locked = status !== "draft";
  const fields = {
    title: title.trim(), description: String((invoice ? doc.job : doc.purpose) || title).slice(0, 2000),
    amount: total, type: invoice ? "income" : "expenditure", category: invoice ? "Invoice" : "Expense claim",
    date: new Date(doc.date), currency: doc.currency, status, documentNumber, document: doc,
    ...(status === "pending" ? { dateSubmitted: new Date() } : {}),
  };
  if (current) {
    const result = await FinancialRecord.updateOne({ _id: current._id, status: current.status, updatedAt: current.updatedAt },
      { $set: fields }, { runValidators: true });
    if (!result.modifiedCount) return fail("The document changed. Open it again.", 409);
  } else {
    await FinancialRecord.create({ ...fields, project, generatorId: doc.id, positionId: user.organization?.selected, submittedBy: user._id, creatorName: actorName(user) });
  }
  return NextResponse.json({ document: doc });
}

export const GET = withAuth(read);
export const POST = withAuth(save);
