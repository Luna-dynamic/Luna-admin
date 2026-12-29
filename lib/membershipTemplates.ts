import { z } from "zod";

export const documentTypes = ["certificate", "agreement"] as const;
export type DocumentType = typeof documentTypes[number];
export const documentLabels = { certificate: "Membership certificate", agreement: "Service agreement" };
export const fields = {
  name: "Member name", pfNumber: "PF number", department: "Department", position: "Position",
  supervisor: "Supervisor", scope: "Approved duties and project role", timeline: "Review schedule",
  payment: "Approved payment terms", term: "Start and end dates", date: "Issue date",
  project: "Project name", projectRole: "Project role", email: "Email", phone: "Phone",
  company: "Company name",
};

const color = z.string().regex(/^#[0-9a-f]{6}$/i);
export const cardSchema = z.object({
  company: z.string().trim().min(1).max(36).regex(/^[^\r\n{}]+$/),
  email: z.string().trim().email().max(52),
  nameColor: color, titleColor: color, contactColor: color,
  uppercaseName: z.boolean(), showDepartment: z.boolean(),
}).strict();
export type CardTemplate = z.infer<typeof cardSchema>;
export const defaultCard: CardTemplate = {
  company: "Luna Dynamics Ltd.", email: "info.lunadynamics@gmail.com",
  nameColor: "#000000", titleColor: "#d10405", contactColor: "#050000",
  uppercaseName: false, showDepartment: false,
};

export const initialTemplates = {
  card: defaultCard,
  version: 1,
  company: "Luna Dynamics Limited",
  contact: "Engineering Africa's Next Generation of Solutions\nAerospace • Autonomous Systems • Robotics • AI • Manufacturing • Research & Innovation\nTel. +254 797 344 147\ninfo.lunadynamics@gmail.com",
  certificateTitle: "Certificate of Membership",
  certificateBody: "This certifies membership in {{company}}.\n\n{{position}} • {{department}}\n\nWe welcome you to our team and look forward to the work we will accomplish together.",
  agreementTitle: "Service Agreement Contract Letter",
  subject: "Contract Agreement for {{name}} - {{position}}",
  agreementBody: `Dear {{name}},

This letter sets out the service agreement between {{company}} and {{name}} for the position of {{position}} in {{department}}.

Scope of Work & Deliverables: {{scope}} Any changes to the scope require written approval by both parties.

Timeline: {{term}} {{timeline}}

Compensation & Payment Terms: {{payment}}

Confidentiality: Both parties agree to keep proprietary and confidential information shared during this engagement private.

Termination: Either party may terminate this agreement with 30 days' written notice. Luna Dynamics will pay for all approved work completed up to the termination date.

Governing Law: This agreement is governed by the laws of Kenya.

This contract is sent as a digital version and requires no physical signing or stamp.`,
  closing: "Sincerely,\nJosephat Irungu Macharia\nCOO, Luna Dynamics Limited",
};

const text = (length: number) => z.string().trim().min(1).max(length);
export const templateSchema = z.object({
  card: cardSchema.default(defaultCard),
  version: z.number().int().positive(),
  company: text(90), contact: text(380), certificateTitle: text(100), certificateBody: text(700),
  agreementTitle: text(100), subject: text(240), agreementBody: text(16000), closing: text(240),
}).strict().superRefine((value, ctx) => {
  for (const [key, content] of Object.entries(value)) {
    if (typeof content !== "string") continue;
    const rest = content.replace(/\{\{([^{}]+)\}\}/g, (_, token) => Object.hasOwn(fields, token) ? "" : "{{");
    if (/[{}]/.test(rest)) ctx.addIssue({ code: "custom", path: [key], message: "Use only the listed placeholders." });
  }
});

export type Templates = z.infer<typeof templateSchema>;
export type MemberFields = Record<keyof typeof fields, string>;
export const sampleMember: Omit<MemberFields, "company"> = {
  name: "Alex Morgan", pfNumber: "LD0001", position: "Design Engineer", department: "Technical Operations",
  supervisor: "Jordan Lee", project: "Luna PumpTracker", projectRole: "CAD Designer",
  scope: "Design pump assemblies and deliver technical drawings for Luna PumpTracker as CAD Designer.",
  payment: "Payment is made by bank transfer for approved work at the end of each month.",
  term: "From 1 January 2027 to 31 December 2027.", timeline: "Submit progress reports every Friday.",
  date: "1 January 2027", email: "alex@example.test", phone: "+254 700 000 000",
};
