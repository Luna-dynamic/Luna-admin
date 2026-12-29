import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { jsPDF } from "jspdf";
import { documentLabels, type DocumentType, type MemberFields, type Templates } from "./membershipTemplates";

const navy = "#112956";
const blue = "#1654A4";
const red = "#AE2436";
const ink = "#172038";
const logo = () => readFile(join(process.cwd(), "public", "invoice-generator", "assets", "logo.png"));

function fill(text: string, member: MemberFields) {
  return text.replace(/\{\{([^{}]+)\}\}/g, (_, key: keyof MemberFields) => member[key] || "")
    .replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f]/g, " ");
}

function document(type: DocumentType, member: MemberFields) {
  const doc = new jsPDF({ orientation: type === "certificate" ? "landscape" : "portrait",
    unit: "pt", format: "a4", compress: true, putOnlyUsedFonts: true });
  doc.setProperties({ title: documentLabels[type], author: member.company });
  return doc;
}

function brand(doc: jsPDF, image: Uint8Array, center: number, top: number, width: number) {
  // The invoice logo is a square PNG with transparent padding above and below the artwork.
  doc.addImage(image, "PNG", center - width / 2, top - width * 0.242, width, width, "luna");
}

function watermark(doc: jsPDF, image: Uint8Array, center: number, top: number, size: number) {
  doc.setGState(doc.GState({ opacity: 0.065 }));
  brand(doc, image, center, top, size);
  doc.setGState(doc.GState({ opacity: 1 }));
}

function fit(doc: jsPDF, text: string, width: number, maxSize: number) {
  doc.setFontSize(maxSize);
  doc.setFontSize(Math.min(maxSize, maxSize * width / Math.max(1, doc.getTextWidth(text))));
}

function certificate(template: Templates, member: MemberFields, image: Uint8Array) {
  const doc = document("certificate", member);
  const width = doc.internal.pageSize.getWidth();
  const height = doc.internal.pageSize.getHeight();
  const middle = width / 2;
  const center = { align: "center" as const };
  doc.setDrawColor(blue).setLineWidth(1.6).rect(18, 18, width - 36, height - 36);
  doc.setDrawColor("#9CC8EE").setLineWidth(0.7).rect(25, 25, width - 50, height - 50);
  doc.setFillColor(blue).rect(25, 25, width - 50, 5, "F");
  doc.setFillColor(red).rect(middle - 68, 25, 136, 5, "F");
  watermark(doc, image, middle, 202, 400);
  brand(doc, image, middle, 45, 148);
  const title = fill(template.certificateTitle, member);
  doc.setFont("times", "bold").setTextColor(navy);
  fit(doc, title, width - 104, 34);
  doc.text(title, middle, 163, center);
  doc.setDrawColor(red).setLineWidth(1.3).line(middle - 58, 181, middle + 58, 181);
  doc.setFont("times", "bold").setTextColor(blue);
  fit(doc, member.name, width - 110, 40);
  doc.text(member.name, middle, 239, center);
  doc.setFont("helvetica", "bold").setFontSize(16).setTextColor(navy).text("PF Number   " + member.pfNumber, middle, 276, center);
  const body = fill(template.certificateBody, member);
  doc.setFont("times", "normal").setTextColor(ink);
  let font = 17;
  let lines: string[];
  do {
    doc.setFontSize(font);
    lines = doc.splitTextToSize(body, width - 154);
    if (lines.length * font * 1.22 <= 124) break;
    font -= 0.5;
  } while (font >= 10);
  if (font < 10) throw new Error("Shorten the certificate text so it fits on one page.");
  doc.text(lines, middle, 310, { ...center, lineHeightFactor: 1.22 });
  doc.setDrawColor("#8EABC8").setLineWidth(0.6).line(80, 458, width - 80, 458);
  doc.setFont("helvetica", "normal").setFontSize(11).setTextColor(blue).text("Issued " + member.date, 82, 486);
  const closing = fill(template.closing, member).split("\n").filter(line => line && !/^sincerely,?$/i.test(line.trim()));
  doc.setFont("helvetica", "bold").setTextColor(navy);
  const issuer = closing[0] || member.company;
  fit(doc, issuer, 300, 12);
  doc.text(issuer, width - 82, 486, { align: "right" });
  doc.setFont("helvetica", "normal").setFontSize(10).setTextColor(ink);
  const signoff: string[] = doc.splitTextToSize(closing.slice(1).join("\n"), 300);
  if (signoff.length > 4) throw new Error("Shorten the company sign-off.");
  doc.text(signoff, width - 82, 503, { align: "right" });
  doc.setFont("helvetica", "bold").setTextColor(navy);
  fit(doc, member.company, 320, 12);
  doc.text(member.company, middle, 552, center);
  return doc;
}

function agreement(template: Templates, member: MemberFields, image: Uint8Array) {
  const doc = document("agreement", member);
  const width = doc.internal.pageSize.getWidth();
  const height = doc.internal.pageSize.getHeight();
  const left = 68;
  const right = width - 66;
  const size = right - left;
  const bottom = height - 50;
  let y = 0;
  const pageHeader = () => {
    doc.setDrawColor(blue).setLineWidth(0.65).rect(20, 10, width - 30, height - 20);
    doc.setFillColor(red).rect(width - 29, 17, 13, 95, "F");
    watermark(doc, image, width / 2, 333, 249);
    brand(doc, image, width / 2, 22, 112);
    doc.setFont("helvetica", "bold").setTextColor(navy);
    fit(doc, member.company.toUpperCase(), 182, 7);
    doc.text(member.company.toUpperCase(), width - 35, 24, { align: "right" });
    doc.setFont("helvetica", "normal").setFontSize(6.5).setTextColor(ink);
    const contact: string[] = doc.splitTextToSize(fill(template.contact, member), 182);
    if (contact.length > 9) throw new Error("Shorten the letterhead contact details.");
    doc.text(contact, width - 35, 35, { align: "right", lineHeightFactor: 1.25 });
    y = 108;
  };
  const space = (heightNeeded: number) => {
    if (y + heightNeeded <= bottom) return;
    doc.addPage();
    pageHeader();
  };
  const lines = (text: string, x: number, length: number, font: number, weight = "normal", gap = 0) => {
    doc.setFont("times", weight).setFontSize(font).setTextColor(ink);
    const rows: string[] = doc.splitTextToSize(text, length);
    const advance = font * 1.23;
    if (rows.length <= 3) space(rows.length * advance);
    for (const row of rows) {
      space(advance);
      doc.setFont("times", weight).setFontSize(font).setTextColor(ink).text(row, x, y);
      y += advance;
    }
    y += gap;
  };
  pageHeader();
  const title = fill(template.agreementTitle, member);
  doc.setFont("times", "bold").setTextColor(navy);
  fit(doc, title, size, 19);
  doc.text(title, width / 2, 123, { align: "center" });
  const half = doc.getTextWidth(title) / 2;
  doc.setDrawColor(navy).setLineWidth(0.8).line(width / 2 - half, 128, width / 2 + half, 128);
  y = 158;
  lines(member.name, left, size, 12, "bold");
  if (member.phone) lines(member.phone, left, size, 11.5);
  lines(member.email, left, size, 11.5);
  lines(member.date, left, size, 11.5, "bold", 16);
  doc.setFont("times", "bold").setFontSize(13).text("Subject", left, y);
  lines(fill(template.subject, member), left + 62, size - 62, 13, "bold", 11);
  const paragraphs = template.agreementBody.split(/\r?\n\s*\r?\n/);
  for (const paragraph of paragraphs) {
    const clause = /^([^:\n]{1,70}):\s+([\s\S]+)$/.exec(paragraph.trim());
    if (!clause) {
      lines(fill(paragraph.trim(), member), left, size, 11.6, "normal", 8);
      continue;
    }
    const label = fill(clause[1], member) + ":";
    const body = fill(clause[2], member);
    space(30);
    doc.setFont("times", "bold").setFontSize(11.6).setTextColor(ink);
    doc.text("•", left + 12, y);
    doc.text(label, left + 29, y);
    const indent = 34 + doc.getTextWidth(label);
    doc.setFont("times", "normal");
    if (size - indent > 80) {
      const first: string = doc.splitTextToSize(body, size - indent)[0];
      doc.text(first, left + indent, y);
      y += 14.27;
      const rest = body.slice(first.length).trimStart();
      if (rest) lines(rest, left + 29, size - 29, 11.6);
    } else {
      y += 14.27;
      lines(body, left + 29, size - 29, 11.6);
    }
    y += 8;
  }
  const closing = fill(template.closing, member).split("\n").filter(Boolean);
  space(45 + closing.length * 18);
  y += 13;
  lines(closing[0], left, size, 11.5, "normal", 6);
  doc.setDrawColor("#8592A5").setLineWidth(0.7).line(left, y, right, y);
  y += 16;
  closing.slice(1).forEach((part, index) => lines(part, left, size, 11.5, index === 0 ? "bold" : "normal"));
  const count = doc.getNumberOfPages();
  for (let n = 1; n <= count; n++) {
    doc.setPage(n);
    brand(doc, image, left + 14, height - 36, 29);
    doc.setFont("helvetica", "normal").setFontSize(8).setTextColor(blue)
      .text(member.company + "   •   PF Number " + member.pfNumber, left + 37, height - 25);
    doc.setTextColor(navy).text(n + " / " + count, right, height - 25, { align: "right" });
  }
  return doc;
}

export async function membershipPDFs(template: Templates, details: Omit<MemberFields, "company">, preview = false) {
  const member = { ...details, company: template.company };
  const image = await logo();
  const render = (doc: jsPDF) => {
    if (preview) {
      for (let page = 1; page <= doc.getNumberOfPages(); page++) {
        doc.setPage(page);
        const width = doc.internal.pageSize.getWidth();
        doc.setFillColor(red).rect(0, 0, width, 17, "F");
        doc.setTextColor("#ffffff").setFont("helvetica", "bold").setFontSize(9)
          .text("PREVIEW ONLY - NOT ISSUED BY HR", width / 2, 12, { align: "center" });
      }
    }
    return Buffer.from(doc.output("arraybuffer"));
  };
  return { certificate: render(certificate(template, member, image)), agreement: render(agreement(template, member, image)) };
}
