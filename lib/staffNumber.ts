import type { ClientSession } from "mongoose";
import User, { IUser } from "@/models/User";
import { connectDB } from "@/lib/db";

export const companyEmail = (process.env.LUNA_OWNER_EMAIL || "info.lunadynamics@gmail.com").toLowerCase();
export const isCompany = (user: Pick<IUser, "email">) => user.email.toLowerCase() === companyEmail;
export const canReservePF = (user: IUser) => isCompany(user) && user.role === "super_admin";

export async function ensurePF(user: IUser, session?: ClientSession): Promise<string> {
  if (user.pfNumber) return user.pfNumber;
  const db = (await connectDB()).connection.db!;
  const counters = db.collection<{ _id: string; value: number }>("staff_counters");
  for (let attempt = 0; attempt < 10; attempt++) {
    let pfNumber = "LD0000";
    if (!isCompany(user)) {
      const counter = await counters.findOneAndUpdate(
        { _id: "pf" }, { $inc: { value: 1 } }, { session, upsert: true, returnDocument: "after" },
      );
      // Each group of nine skips the next reserved number ending in zero.
      const index = counter!.value - 1;
      pfNumber = "LD" + (1011 + index + Math.floor(index / 9));
    }
    try {
      const assigned = await User.findOneAndUpdate(
        { _id: user._id, pfNumber: { $in: [null, ""] } }, { $set: { pfNumber } }, { new: true, session },
      ).select("pfNumber");
      if (assigned) return assigned.pfNumber;
      const current = await User.findById(user._id).select("pfNumber").session(session || null);
      if (current?.pfNumber) return current.pfNumber;
    } catch (error) {
      if (session || (error as { code?: number }).code !== 11000 || isCompany(user)) throw error;
      // Older installations may have staff numbers without a matching counter.
      const [existing] = await User.aggregate<{ last: number }>([
        { $match: { pfNumber: /^LD[0-9]{4,9}$/ } },
        { $group: { _id: null, last: { $max: { $toInt: { $substrBytes: ["$pfNumber", 2, 9] } } } } },
      ]);
      if (existing) {
        const issued = existing.last - 1010;
        await counters.updateOne({ _id: "pf" }, { $max: { value: issued - Math.floor(issued / 10) } });
      }
    }
  }
  throw new Error("Unable to assign a staff number.");
}
