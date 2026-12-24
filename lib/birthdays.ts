import { connectDB } from "@/lib/db";
import User from "@/models/User";
import Notification from "@/models/Notification";
import { Resend } from "resend";

export async function sendBirthdays(now = new Date()) {
  const date = new Intl.DateTimeFormat("sv-SE", { timeZone: "Africa/Nairobi" }).format(now);
  const db = (await connectDB()).connection.db!;
  const deliveries = db.collection<{ _id: string; sent?: boolean; started: Date }>("birthday_deliveries");
  const people = await User.find({
    isActive: true, isEmailVerified: true, profileComplete: true,
    dateOfBirth: { $regex: date.slice(4) + "$" },
  }).select("name email");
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
    const message = "Happy birthday, " + person.name + "! Wishing you a wonderful day and a rewarding year ahead. From everyone at Luna Dynamics.";
    try {
      const result = await mail.emails.send({
        from: process.env.FROM_EMAIL || "no-reply@lunadynamic.com",
        to: person.email, subject: "Happy birthday from Luna Dynamics", text: message,
      }, { idempotencyKey: "birthday-" + key });
      if (result.error) throw new Error("Birthday email delivery failed");
      await deliveries.updateOne({ _id: key }, { $set: { sent: true } });
      sent++;
      await Notification.create({
        type: "system_announcement", title: "Happy birthday!", message,
        recipient: { userId: person._id, name: person.name, email: person.email },
      }).catch(() => console.error("Birthday notification failed"));
    } catch {
      await deliveries.deleteOne({ _id: key, sent: { $ne: true } });
      console.error("Birthday email failed");
    }
  }
  return { sent };
}
