import mongoose, { Document, Schema } from "mongoose";
import type { Assignment } from "@/lib/access";
import bcrypt from "bcryptjs";

export interface IUser extends Document<string> {
  name: string;
  agreement?: { version: number; acceptedAt: Date };
  email: string;
  password?: string;
  role: "normal" | "corporate" | "partner" | "admin" | "super_admin" | 'moderator';
  assignments?: Assignment[];
  scoped?: boolean;
  accessHistory?: unknown[];
  isEmailVerified: boolean;
  isActive: boolean;
  _id:string;
  providers: {
    google?: {
      id: string;
      email: string;
    };
    apple?: {
      id: string;
      email: string;
    };
    facebook?: {
      id: string;
      email: string;
    };
  };
  multifactorAuthentication?: boolean;
  phone: string;
  pfNumber?: string;
  profileComplete?: boolean;
  dateOfBirth?: string;
  country?: string;
  city?: string;
  postalCode?: string;
  idKind?: string;
  idNumber?: string;
  photo?: Buffer;
  photoType?: string;
  avatar?: string;
  activePosition?: string;
  organization?: import("@/lib/organization").Access;
  sessionVersion: number;
  passwordChangedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
  lastLogin?: Date;
  comparePassword(candidatePassword: string): Promise<boolean>;
  incrementSessionVersion(): Promise<void>;
  isPasswordChangedAfter(timestamp: Date): boolean;
}

const UserSchema = new Schema<IUser>(
  {
    name: {
      type: String,
      required: [true, "Name is required"],
      trim: true,
      minlength: [2, "Name must be at least 2 characters"],
      maxlength: [50, "Name cannot exceed 50 characters"],
    },
    isActive: { type: Boolean, default: true },
    agreement: { type: { version: Number, acceptedAt: Date, _id: false }, select: false },
    email: {
      type: String,
      required: [true, "Email is required"],
      unique: true,
      lowercase: true,
      trim: true,
      match: [
        /^\w+([.-]?\w+)*@\w+([.-]?\w+)*(\.\w{2,})+$/,
        "Please enter a valid email",
      ],
    },
    pfNumber: { type: String, unique: true, sparse: true },
    profileComplete: { type: Boolean, default: false },
    dateOfBirth: { type: String, select: false },
    country: { type: String, select: false },
    city: { type: String, select: false },
    postalCode: { type: String, select: false },
    idKind: { type: String, select: false },
    idNumber: { type: String, select: false },
    photo: { type: Buffer, select: false },
    photoType: { type: String, select: false },
    phone: {
      type: mongoose.Schema.Types.Mixed,
    },
    password: {
      type: String,
      minlength: [6, "Password must be at least 6 characters"],
      select: false,
    },
    role: {
      type: String,
      enum: ["normal", "corporate", "partner", "admin", "super_admin","moderator"],
      default: "normal",
    },
    assignments: { type: [Schema.Types.Mixed], default: [] },
    scoped: { type: Boolean, default: false },
    accessHistory: { type: [Schema.Types.Mixed], select: false },
    isEmailVerified: {
      type: Boolean,
      default: false,
    },
    multifactorAuthentication: { type: Boolean, default: false },
    providers: {
      google: {
        id: String,
        email: String,
      },
      apple: {
        id: String,
        email: String,
      },
      facebook: {
        id: String,
        email: String,
      },
    },
    avatar: {
      type: String,
      default: null,
    },
    activePosition: { type: String, default: "" },
    sessionVersion: {
      type: Number,
      default: 0,
      min: [0, "Session version cannot be negative"],
    },
    passwordChangedAt: {
      type: Date,
      default: null,
    },
    lastLogin: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

UserSchema.pre("save", async function (next) {
  if (!this.isModified("password") || !this.password) return next();

  try {
    const salt = await bcrypt.genSalt(12);
    this.password = await bcrypt.hash(this.password, salt);

    if (!this.isNew) {
      this.passwordChangedAt = new Date();
    }

    next();
  } catch (error) {
    next(error as Error);
  }
});

UserSchema.methods.comparePassword = async function (
  candidatePassword: string
): Promise<boolean> {
  if (!this.password) return false;
  return bcrypt.compare(candidatePassword.toString(), this.password.toString());
};

UserSchema.methods.incrementSessionVersion = async function (): Promise<void> {
  this.sessionVersion = (this.sessionVersion || 0) + 1;
  await this.save({ validateBeforeSave: false });
};

UserSchema.methods.isPasswordChangedAfter = function (
  timestamp: Date
): boolean {
  if (!this.passwordChangedAt) return false;
  return this.passwordChangedAt > timestamp;
};

export default mongoose?.models?.User ||
  mongoose.model<IUser>("User", UserSchema);
