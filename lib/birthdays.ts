import { connectDB } from "@/lib/db";
import User from "@/models/User";
import Notification from "@/models/Notification";
import { getAssignmentTemplates } from "./assignmentTemplateStore";
import { renderNotice } from "./assignmentTemplates";
import { Resend } from "resend";

export async function sendBirthdays(now = new Date()) {
  const date = new Intl.DateTimeFormat("sv-SE", { timeZone: "Africa/Nairobi" }).format(now);
  const db = (await connectDB()).connection.db!;
  const deliveries = db.collection<{ _id: string; sent?: boolean; started: Date }>("birthday_deliveries");
  const people = await User.find({
    isActive: true, isEmailVerified: true, profileComplete: true,
    dateOfBirth: { $regex: date.slice(4) + "$" },
  }).select("name email");
  if (!people.length) return { sent: 0 };
  const { birthday } = await getAssignmentTemplates();
  const mail = new Resend(process.env.RESEND_API_KEY);
  let sent = 0;
  for (const person of people) {
    const key = date + "-" + person._id;
    const entry = { _id: key, started: now };
    try {
      await deliveries.insertOne(entry);
    } catch (error) {
      if ((error as { code?: number }).code === 11000) continue;
      throw error;
    }
    try {
      const content = renderNotice("birthday", birthday, { name: person.name });
      const result = await mail.emails.send({
        from: process.env.FROM_EMAIL || "no-reply@lunadynamic.com",
        to: person.email, ...content,
      }, { idempotencyKey: "birthday-" + key });
      if (result.error) throw new Error("Birthday email delivery failed");
      await deliveries.updateOne({ _id: key }, { $set: { sent: true } });
      sent++;
      await Notification.create({
        type: "system_announcement", title: "Happy birthday!", message: content.text,
        recipient: { userId: person._id, name: person.name, email: person.email },
      }).catch(() => console.error("Birthday notification failed"));
    } catch {
      await deliveries.deleteOne({ _id: key, sent: { $ne: true } });
      console.error("Birthday email failed");
    }
  }
  return { sent };
}
