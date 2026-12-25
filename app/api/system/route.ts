import { NextRequest } from "next/server";
import { withAuth } from "@/lib/api-middleware";
import { returnSuccess } from "@/lib/response";
import { organizationStore } from "@/lib/organizationStore";
import User, { type IUser } from "@/models/User";
import Log from "@/models/Log";

async function overview(request: NextRequest & { user: IUser }) {
  const { company } = await organizationStore();
  const since = new Date(Date.now() - 7 * 86400000);
  const [accounts, failures, recent, setup] = await Promise.all([
    User.aggregate([
      { $group: {
        _id: null,
        total: { $sum: 1 },
        active: { $sum: { $cond: ["$isActive", 1, 0] } },
        inactive: { $sum: { $cond: ["$isActive", 0, 1] } },
        unverified: { $sum: { $cond: ["$isEmailVerified", 0, 1] } },
        incomplete: { $sum: { $cond: [{ $and: ["$isActive", "$isEmailVerified", { $not: ["$profileComplete"] }] }, 1, 0] } },
        privileged: { $sum: { $cond: [{ $in: ["$role", ["admin", "super_admin"]] }, 1, 0] } },
        withoutTwoStep: { $sum: { $cond: [{ $and: ["$isActive", { $in: ["$role", ["admin", "super_admin"]] },
          { $not: ["$multifactorAuthentication"] }] }, 1, 0] } },
      } },
      { $project: { _id: 0 } },
    ]),
    Log.countDocuments({ action: "login", status: "failed", createdAt: { $gte: since } }),
    Log.find().sort({ createdAt: -1, _id: -1 }).limit(6).select("action entity performedBy createdAt status metadata.reason")
      .populate("performedBy", "name").lean(),
    company.findOne({ _id: "company" }, { projection: { _id: 1 } }),
  ]);
  return returnSuccess({ data: {
    counts: accounts[0], failures, recent, structure: !!setup, twoStep: !!request.user.multifactorAuthentication,
  } });
}

export const GET = withAuth(overview, { roles: ["super_admin", "admin"] });
