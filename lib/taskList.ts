import type { NextRequest } from "next/server";
import { Types } from "mongoose";
import { withAuth } from "@/lib/api-middleware";
import { connectDB } from "@/lib/db";
import { returnError, returnSuccess } from "@/lib/response";
import { taskAccess, taskScope } from "@/lib/taskAccess";
import Task from "@/models/Task";
import type { IUser } from "@/models/User";

export function taskList(view: "all" | "to" | "by") {
  return withAuth(async (request: NextRequest & { user: IUser }) => {
    const { user } = request;
    if (!taskAccess(user)) return returnError({ status: 403, message: "Access denied" });
    await connectDB();
    const params = request.nextUrl.searchParams;
    const page = Math.max(1, parseInt(params.get("page") || "", 10) || 1);
    const limit = Math.max(1, Math.min(100, parseInt(params.get("limit") || "", 10) || 10));
    const search = params.get("search")?.trim().slice(0, 200);
    const status = params.get("status");
    const priority = params.get("priority");
    const category = params.get("category");
    const assignee = params.get("assignee");
    const sortBy = params.get("sortBy") || "createdAt";
    const sort = ["createdAt", "dueDate", "priority", "status", "title", "updatedAt"].includes(sortBy) ? sortBy : "createdAt";
    const order = params.get("sortOrder") === "asc" ? 1 : -1;
    const to = params.get("assignedToMe") === "true";
    const by = params.get("assignedByMe") === "true";
    const scope = taskScope(user, view === "all" && to !== by ? (to ? "to" : "by") : view);
    const filters: Record<string, unknown> = {};
    if (priority && priority !== "all") filters.priority = priority;
    if (category && category !== "all") filters.category = category;
    if (view === "by" && assignee && assignee !== "all") {
      if (!/^[a-f0-9]{24}$/i.test(assignee)) return returnError({ status: 400, message: "Invalid assignee" });
      filters["assignedTo.userId"] = new Types.ObjectId(assignee);
    }
    if (search) {
      const pattern = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      filters.$or = [{ title: pattern }, { description: pattern }, { "assignedTo.name": pattern }];
    }
    if (params.get("overdue") === "true") {
      filters.dueDate = { $lt: new Date() };
      filters.status = { $in: ["pending", "in_progress"] };
    }
    const base = { $and: [scope, filters] };
    const query = status && status !== "all" ? { ...base, status } : base;
    const [tasks, totalTasks, counts, assignees] = await Promise.all([
      Task.find(query).sort({ [sort]: order, _id: -1 }).skip((page - 1) * limit).limit(limit),
      Task.countDocuments(query),
      view === "all" ? [] : Task.aggregate([{ $match: base }, { $group: { _id: "$status", count: { $sum: 1 } } }]),
      view !== "by" ? [] : Task.aggregate([
        { $match: scope },
        { $group: { _id: "$assignedTo.userId", name: { $first: "$assignedTo.name" },
          email: { $first: "$assignedTo.email" }, taskCount: { $sum: 1 } } },
        { $sort: { name: 1 } },
        { $project: { _id: 0, userId: "$_id", name: 1, email: 1, taskCount: 1 } },
      ]),
    ]);
    const totalPages = Math.ceil(totalTasks / limit);
    const data = { tasks, pagination: { currentPage: page, totalTasks, totalPages, limit,
      hasNextPage: page < totalPages, hasPrevPage: page > 1 } };
    if (view === "all") return returnSuccess({ data: { data } });
    const statusCounts: Record<string, number> = { all: 0, pending: 0, in_progress: 0, completed: 0, cancelled: 0 };
    for (const { _id, count } of counts) {
      statusCounts[_id] = count;
      statusCounts.all += count;
    }
    return returnSuccess({ data: { ...data, statusCounts, assignees, filters: { status, priority, category, search, assignee } } });
  });
}
