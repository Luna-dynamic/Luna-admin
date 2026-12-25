import { NextRequest } from "next/server";
import { withAuth } from "@/lib/api-middleware";
import { returnSuccess } from "@/lib/response";
import Subscriber from "@/models/Subscriber";

async function list(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const page = Math.max(1, Number.parseInt(params.get("page") || "1") || 1);
  const search = (params.get("search") || "").trim().slice(0, 100);
  const status = params.get("status");
  const filter = {
    ...(search ? { email: { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" } } : {}),
    ...(status === "inactive" ? { isActive: false } : status === "confirmed" || status === "pending" ?
      { isActive: { $ne: false }, confirmed: status === "confirmed" } : {}),
  };
  const limit = 25;
  const [subscribers, total] = await Promise.all([
    Subscriber.find(filter).select("email confirmed isActive subscribedAt").sort({ subscribedAt: -1, _id: -1 })
      .skip((page - 1) * limit).limit(limit).lean(),
    Subscriber.countDocuments(filter),
  ]);
  return returnSuccess({ data: { subscribers, pagination: { page, limit, total } } });
}

export const GET = withAuth(list, { roles: ["admin", "super_admin"], relations: true });
