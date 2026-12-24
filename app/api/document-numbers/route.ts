import { NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/api-middleware";
import { connectDB } from "@/lib/db";
import type { IUser } from "@/models/User";

type NumberRecord = { _id: string; number: string };
type Counter = { _id: string; sequence: number };

async function issueNumber(request: NextRequest & { user: IUser }) {
  const body = await request.json().catch(() => null);
  const { kind, id, date } = body ?? {};
  if (
    (kind !== "invoice" && kind !== "claim") ||
    typeof id !== "string" || !/^[a-zA-Z0-9-]{1,80}$/.test(id) ||
    typeof date !== "string" || !/^\d{4}-(0[1-9]|1[0-2])-\d{2}$/.test(date) ||
    !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date
  ) {
    return NextResponse.json({ message: "Invalid document or date" }, { status: 400 });
  }

  const db = (await connectDB()).connection.db!;
  const records = db.collection<NumberRecord>("financial_document_numbers");
  const counters = db.collection<Counter>("financial_document_counters");
  const key = { _id: kind + ":" + id };
  const existing = await records.findOne(key);
  if (existing) return NextResponse.json({ number: existing.number });

  const prefix = kind === "invoice" ? "INV" : "EXP";
  const period = prefix + "-" + date.slice(0, 7);
  // MongoDB serializes increments across all users and application instances.
  const counter = await counters.findOneAndUpdate(
    { _id: period },
    { $inc: { sequence: 1 } },
    { upsert: true, returnDocument: "after" }
  );
  const number = period + "-" + String(counter!.sequence).padStart(3, "0");
  // Concurrent saves of the same draft must return the first assigned number.
  const record = await records.findOneAndUpdate(
    key,
    { $setOnInsert: { number, issuedBy: String(request.user._id), issuedAt: new Date() } },
    { upsert: true, returnDocument: "after" }
  );
  return NextResponse.json({ number: record!.number });
}

export const POST = withAuth(issueNumber);
