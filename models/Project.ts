import mongoose, { Schema } from "mongoose";
import { statuses } from "@/lib/projects";

const milestone = new Schema({
  id: String, title: String, due: String, done: Boolean,
}, { _id: false });
const event = new Schema({
  at: Date, actor: String, description: String,
}, { _id: false });
const schema = new Schema({
  avatar: String, budget: Number, budgetCurrency: String,
  ownerPosition: String, memberPositions: { type: [String], default: undefined },
  name: { type: String, required: true }, description: String, category: String,
  owner: { type: String, required: true }, members: { type: [String], index: true },
  start: String, end: String, objectives: String, milestones: [milestone],
  status: { type: String, enum: statuses, default: "Draft" },
  progress: { type: Number, min: 0, max: 100, default: 0 },
  revision: { type: Number, default: 0 }, activity: [event],
}, { timestamps: true });
export default mongoose.models.Project || mongoose.model("Project", schema);
