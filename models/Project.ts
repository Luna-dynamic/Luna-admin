import mongoose, { Schema } from "mongoose";
import { statuses } from "@/lib/projects";

const milestone = new Schema({
  sequence:Number, originalDue:String, category:String, priority:String, proof:String,
  id: String, title: String, due: String, done: Boolean, start: String, lead: String, acceptance: String,
  responsible: { type: [String], default: undefined }, files: { type: [Schema.Types.Mixed], default: undefined },
  weight: Number, allocation: Number,
  hiddenSections: { type: [String], default: undefined },
  createdBy: String, createdAt: String,
  dependsOn: { type: [String], default: undefined }, checklist: { type: [String], default: undefined },
  checked: { type: [Number], default: undefined }, finishedAt: String, signedBy: String, evidence: String,
}, { _id: false });
const event = new Schema({
  at: Date, actor: String, description: String,
}, { _id: false });
const schema = new Schema({
  lastSequence:Number,
  sectionTemplates: { type: [Schema.Types.Mixed], default: undefined },
  workstreams: { type: [{ position: String, milestone: String, _id: false }], default: undefined },
  departments: { type: [{ id: String, name: String, theme: String, members: [String], roles: { type: [Schema.Types.Mixed], default: undefined }, _id: false }], default: undefined },
  assignments: { type: [Schema.Types.Mixed], default: undefined },
  phase: { type: Number, min: 1, max: 5 }, department: String, leadPosition: String,
  definition: Schema.Types.Mixed, baseline: Schema.Types.Mixed, update: String, cancelled: Boolean,
  deletionRequest: Schema.Types.Mixed,
  decisions: { type: [Schema.Types.Mixed], default: undefined },
  blockers: { type: [Schema.Types.Mixed], default: undefined },
  shareholderPolicy: { type: String, enum: ["full", "selected", "hidden"] },
  shares: { type: [Schema.Types.Mixed], default: undefined },
  ledger: { type: [Schema.Types.Mixed], default: undefined },
  contract: Number, capital: Number, forecast: Schema.Types.Mixed,
  avatar: String, budget: Number, budgetCurrency: String,
  ownerPosition: String, memberPositions: { type: [String], default: undefined },
  name: { type: String, required: true }, description: String, category: String,
  owner: { type: String, required: true }, members: { type: [String], index: true },
  start: String, end: String, objectives: String, milestones: [milestone],
  status: { type: String, enum: statuses, default: "Draft" },
  progress: { type: Number, min: 0, max: 100, default: 0 },
  revision: { type: Number, default: 0 }, activity: [event],
}, { timestamps: true });
schema.index({ memberPositions: 1 });
schema.index({ department: 1 });
schema.index({ "shares.position": 1 });
schema.index({ "shares.holder": 1 });
export default mongoose.models.Project || mongoose.model("Project", schema);
