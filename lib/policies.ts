import mongoose from "mongoose";
import { connectDB } from "@/lib/db";

const initial = {
  version: 1,
  terms: `Using LUNA Admin

LUNA Admin is the internal workspace of Luna Dynamics. By creating an account you agree to these terms. Registration is subject to email verification and authorization by Luna Dynamics. Your access depends on your assigned duties.

Your account

Use your own identity and provide accurate, current information. Keep your password and verification codes private. Report suspected misuse promptly to a system administrator. Use only the permissions granted to you and do not bypass restrictions or use another person's account.

Company information

Use project, staff, customer, supplier and financial information only for authorized work. Keep it confidential. Share records only with authorized recipients and use approved storage. Do not upload harmful files or content you lack permission to use.

Records and approvals

Submit truthful entries with supporting documents. Check dates, amounts and recipients before submitting. Follow the company's approval procedures and report errors promptly. An entry in the system does not guarantee payment or approval.

Access and changes

Luna Dynamics may review activity, change access as duties change, or suspend accounts to protect information or investigate misuse. Access ends when authorization is withdrawn. Administrators may publish updated terms here. Contact your administrator or info.lunadynamics@gmail.com with questions.`,
  privacy: `Who handles your information

Luna Dynamics manages personal information in LUNA Admin for company operations. For privacy questions or requests, contact info.lunadynamics@gmail.com.

Information we collect

We collect your registration details, verification status and agreement history. Your profile includes contact details, photo, date of birth, location, ID or passport number and staff number. Work records may include assignments, project documents, messages, invoices, claims, supporting evidence and payment details. Security and activity records may include device or network information, sign-ins, actions and timestamps.

How we use information

We use these details to verify identity, secure accounts, manage permissions, coordinate work, process financial records, send notifications including birthday greetings, investigate incidents and maintain accountability. Provide only information needed for your duties.

Access and sharing

Authorized staff can access information according to their responsibilities. Service providers support hosting, storage, security and email delivery. Information may be disclosed when required by law. Protect other people's information when entering or sharing records.

Retention and safeguards

We keep information for operational, security, accounting and legal needs. Some records may remain after access ends. We use access controls and protect credentials and identity details. Report suspected exposure promptly.

Your choices

You can update your profile and contact us to request access, correction, deletion or restriction of your information, or to raise a concern about its use. We may need to verify your identity and retain records required for legitimate obligations. This policy may be updated here.`,
};

const schema = new mongoose.Schema({
  version: { type: Number, required: true, unique: true },
  terms: { type: String, required: true },
  privacy: { type: String, required: true },
  publisher: { type: String, required: true },
  publishedAt: { type: Date, default: Date.now },
});

export const Policy = mongoose.models.SignupPolicy || mongoose.model("SignupPolicy", schema);

export async function getPolicy(version?: number) {
  await connectDB();
  const record = await Policy.findOne(version ? { version } : {})
    .sort({ version: -1 }).select("version terms privacy -_id").lean<typeof initial>();
  return record ?? (version && version !== 1 ? null : initial);
}
