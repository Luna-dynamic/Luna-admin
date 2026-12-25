// models/FinancialRecord.ts
import mongoose, { Schema, Document, Query } from 'mongoose';
import { Types } from 'mongoose';

export interface IFinancialRecord extends Document<string> {
  _id: string;
  receipt?: { data: Buffer; type: string };
  hasReceipt?: boolean;
  document?: Record<string, unknown>;
  generatorId?: string;
  documentNumber?: string;
  project?: string;
  positionId?: string;
  creatorName?: string;
  reviewerName?: string;
  reviewedAt?: Date;
  paidByName?: string;
  paymentReference?: string;
  paidBy?: Types.ObjectId;
  assignedTo?: Types.ObjectId;
  title: string;
  description: string;
  amount: number;
  currency: string;
  category: string;
  date: Date;
  notes?: string;
  type: 'income' | 'expenditure';
  status?: 'draft' | 'pending' | 'approved' | 'rejected' | 'paid';
  submittedBy?: Types.ObjectId | {
    _id: string;
    name: string;
    email: string;
  };
  approvedBy?: Types.ObjectId | {
    _id: string;
    name: string;
    email: string;
  };
  dateSubmitted?: Date;
  dateApproved?: Date;
  datePaid?: Date;
  privateFiles?: { id: string; data: Buffer; type: string }[];
  attachments?: {
    filename: string;
    url: string;
    uploadedAt: Date;
  }[];
  createdAt: Date;
  updatedAt: Date;
}

const FinancialRecordSchema = new Schema<IFinancialRecord>(
  {
    receipt: { type: new Schema({ data: Buffer, type: String }, { _id: false }), select: false },
  hasReceipt: { type: Boolean, default: false },
  document: { type: Schema.Types.Mixed, select: false },
  generatorId: { type: String, unique: true, sparse: true },
  documentNumber: { type: String },
  project: { type: String, index: true },
  positionId: { type: String, index: true },
  creatorName: String,
  reviewerName: String,
  reviewedAt: Date,
  paidByName: String,
  paidBy: { type: Schema.Types.ObjectId, ref: "User" },
  paymentReference: String,
  privateFiles: { type: [new Schema({ id: String, data: Buffer, type: String }, { _id: false })], select: false, default: undefined },
  assignedTo: { type: Schema.Types.ObjectId, ref: "User", index: true },
  title: {
      type: String,
      required: [true, 'Title is required'],
      trim: true,
    },
    description: {
      type: String,
      required: [true, 'Description is required'],
      trim: true,
    },
    amount: {
      type: Number,
      required: [true, 'Amount is required'],
      min: [0, 'Amount must be positive'],
    },
    currency: {
      type: String,
      default: 'USD',
      uppercase: true,
    },
    category: {
      type: String,
      required: [true, 'Category is required'],
    },
    date: {
      type: Date,
      required: [true, 'Date is required'],
    },
    notes: {
      type: String,
      trim: true,
    },
    type: {
      type: String,
      required: [true, 'Type is required'],
      enum: ['income', 'expenditure'],
    },
    status: {
      type: String,
      enum: ['draft', 'pending', 'approved', 'rejected', 'paid'],
      default: 'pending',
    },
    submittedBy: {
      index: true,
      type: Schema.Types.ObjectId,
      ref: 'User',
    },
    approvedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
    },
    dateSubmitted: {
      type: Date,
    },
    dateApproved: {
      type: Date,
    },
    datePaid: {
      type: Date,
    },
    attachments: [
      {
        filename: String,
        url: String,
        uploadedAt: {
          type: Date,
          default: Date.now,
        },
      },
    ],
  },
  {
    timestamps: true,
  }
);

// Indexes for better query performance
FinancialRecordSchema.index({ type: 1, date: -1 });
FinancialRecordSchema.index({ category: 1 });
FinancialRecordSchema.index({ status: 1 });

// Auto-populate user references on find queries
FinancialRecordSchema.pre(/^find/, function (this: Query<any, any>, next) {
  this.populate({
    path: 'submittedBy',
    select: 'name pfNumber _id',
  }).populate({
    path: 'approvedBy',
    select: 'name pfNumber _id',
  });
  next();
});

// Auto-populate user references on findOne queries
FinancialRecordSchema.post('save', async function (doc, next) {
  await doc.populate([
    {
      path: 'submittedBy',
      select: 'name pfNumber _id',
    },
    {
      path: 'approvedBy',
      select: 'name pfNumber _id',
    },
  ]);
  next();
});

export default mongoose.models.FinancialRecord ||
  mongoose.model<IFinancialRecord>('FinancialRecord', FinancialRecordSchema);
