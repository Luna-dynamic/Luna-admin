import { NextRequest } from "next/server";
import { Types } from "mongoose";
import { z } from "zod";
import { returnSuccess, returnError } from "@/lib/response";
import { withAuth } from "@/lib/api-middleware";
import Log from "@/models/Log";
import User from "@/models/User";

const id = z.string().regex(/^[a-f0-9]{24}$/i);
const query = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  action: z.string().max(32).optional(),
  entity: z.string().max(32).optional(),
  performedBy: id.optional(),
  account: id.optional(),
  search: z.string().trim().max(100).optional(),
  status: z.enum(["success", "failed", "partial"]).optional(),
  severity: z.enum(["low", "medium", "high", "critical"]).optional(),
  dateFrom: z.string().date().optional(),
  dateTo: z.string().date().optional(),
});

async function getLogs(request: NextRequest) {
  const parsed = query.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!parsed.success) return returnError({ status: 400, message: "Check the audit filters." });
  const { page, limit, search, performedBy, account, dateFrom, dateTo, ...fields } = parsed.data;
  if (dateFrom && dateTo && dateFrom > dateTo) return returnError({ status: 400, message: "Check the date range." });
  const filter: Record<string, unknown> = { ...fields };
  if (performedBy) filter.performedBy = new Types.ObjectId(performedBy);
  if (dateFrom || dateTo) {
    filter.createdAt = {
      ...(dateFrom ? { $gte: new Date(dateFrom + "T00:00:00+03:00") } : {}),
      ...(dateTo ? { $lte: new Date(dateTo + "T23:59:59.999+03:00") } : {}),
    };
  }
  const conditions = [];
  if (account) {
    const userId = new Types.ObjectId(account);
    conditions.push({ $or: [{ performedBy: userId }, { entity: "User", entityId: userId }] });
  }
  if (search) {
    const term = { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" };
    const people = await User.find({ $or: [{ name: term }, { email: term }, { pfNumber: term }] }).select("_id").lean<{ _id: Types.ObjectId }[]>();
    const ids = people.map((p: { _id: Types.ObjectId }) => p._id);
    if (id.safeParse(search).success) ids.push(new Types.ObjectId(search));
    conditions.push({ $or: [
      { action: term }, { entity: term }, { "metadata.reason": term }, { "metadata.changes": term },
      { performedBy: { $in: ids } }, { entity: "User", entityId: { $in: ids } },
    ] });
  }
  if (conditions.length) filter.$and = conditions;
  const since = new Date(Date.now() - 7 * 86400000);
  const [logs, counts] = await Promise.all([
    Log.find(filter).select("action entity entityId performedBy severity status ip userAgent createdAt metadata.changes metadata.reason")
      .populate("performedBy", "name email role").sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    Log.aggregate([{ $match: filter }, { $group: {
      _id: null, total: { $sum: 1 },
      critical: { $sum: { $cond: [{ $eq: ["$severity", "critical"] }, 1, 0] } },
      recent: { $sum: { $cond: [{ $gte: ["$createdAt", since] }, 1, 0] } },
    } }]),
  ]);
  const { total, critical, recent } = counts[0] || { total: 0, critical: 0, recent: 0 };
  const pages = Math.ceil(total / limit);
  return returnSuccess({ data: {
    logs: logs.map(log => ({
      ...log, metadata: log.metadata || {},
      performedBy: log.performedBy || { name: "Former account", email: "", role: "", _id: "" },
    })),
    pagination: { page, limit, total, pages, critical, recent, hasNext: page < pages, hasPrev: page > 1 },
  } });
}

export const GET = withAuth(getLogs, { roles: ["admin", "super_admin"] });
