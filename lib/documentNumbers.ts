import { connectDB } from "@/lib/db";

type NumberRecord = { _id: string; number: string };
type Counter = { _id: string; sequence: number };

export async function allocateNumber(kind: string, id: string, date: string, issuedBy: string) {
  const db = (await connectDB()).connection.db!;
  const records = db.collection<NumberRecord>("financial_document_numbers");
  const counters = db.collection<Counter>("financial_document_counters");
  const key = { _id: kind + ":" + id };
  const existing = await records.findOne(key);
  if (existing) return existing.number;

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
    { $setOnInsert: { number, issuedBy, issuedAt: new Date() } },
    { upsert: true, returnDocument: "after" }
  );
  return record!.number;
}
