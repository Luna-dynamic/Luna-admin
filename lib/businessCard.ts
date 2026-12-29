import type { CardTemplate } from "./membershipTemplates";

export type CardMember = { name: string; phone: string; title: string };
export type CardPosition = { id: string; title: string; department?: string };

export function positionTitle(title: string, department: string) {
  const full = title.trim().replace(/^VP\b/i, "Vice President")
    .replace(/^CEO$/i, "Chief Executive Officer").replace(/^CTO$/i, "Chief Technical Officer")
    .replace(/^CFO$/i, "Chief Financial Officer").replace(/^COO$/i, "Chief Operating Officer");
  if (/^(Executive Director|Director|Vice President|Manager)$/i.test(full) && department.trim()) {
    return full + " of " + department.trim();
  }
  return full;
}

// One canvas unit is 1/24 mm. Both the preview and PDF use these same pixels.
export function drawContact(ctx: CanvasRenderingContext2D, background: CanvasImageSource, member: CardMember, style?: CardTemplate) {
  ctx.drawImage(background, 0, 0, 2160, 1200);
  function label(text: string, font: string, x: number, y: number, width: number, size: number, color: string) {
    ctx.font = size + "px " + font;
    const measured = ctx.measureText(text).width;
    if (measured > width) ctx.font = Math.floor(size * width / measured) + "px " + font;
    ctx.fillStyle = color;
    ctx.fillText(text, x, y, width);
  }
  const title = member.title;
  ctx.font = "58px CardTitle, sans-serif";
  const length = (s: string) => ctx.measureText(s).width;
  const single = length(title) <= 1510;
  label(style?.uppercaseName ? member.name.toUpperCase() : member.name, "CardName, sans-serif", 172, single ? 287 : 252, 1240, 116, style?.nameColor || "#000000");
  if (single) {
    label(title, "CardTitle, sans-serif", 172, 366, 1290, 58, style?.titleColor || "#d10405");
  } else {
    // Balance long job titles above the two hand-drawn strokes.
    const points = Array.from(title);
    const breaks = points.flatMap((c, i) => c === " " ? [i] : []);
    const line = (at: number) => [points.slice(0, at).join("").trim(), points.slice(at).join("").trim()];
    const widest = (at: number) => Math.max(...line(at).map(length));
    const middle = Math.ceil(points.length / 2);
    const split = breaks.reduce((best, at) => widest(at) < widest(best) ? at : best, breaks[0] ?? middle);
    const lines = line(widest(split) > 1.45 * widest(middle) ? middle : split);
    const size = Math.min(40, Math.floor(58 * 1290 / Math.max(...lines.map(length))));
    lines.forEach((text, i) => label(text, "CardTitle, sans-serif", 172, 328 + i * 44, 1290, size, style?.titleColor || "#d10405"));
  }
  label(member.phone, "CardPhone, sans-serif", 295, 632, 810, 61, style?.contactColor || "#050000");
  if (style) {
    label(style.email, "CardPhone, sans-serif", 295, 742, 860, 61, style.contactColor);
    label(style.company, "CardName, sans-serif", 1477, 229, 490, 54, style.nameColor);
  }
}

export async function cardPDF(brand: string, contact: string) {
  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF({ orientation: "landscape", unit: "mm", format: [90, 50], compress: true });
  pdf.addImage(brand, "PNG", 0, 0, 90, 50);
  pdf.addPage([90, 50], "landscape");
  pdf.addImage(contact, "PNG", 0, 0, 90, 50);
  return pdf;
}
