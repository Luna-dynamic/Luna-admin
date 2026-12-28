import { unzipSync } from "fflate";

const word = "word/document.xml";
const slides = "ppt/slides/slide1.xml";
const sheet = "xl/worksheets/sheet1.xml";
const strings = "xl/sharedStrings.xml";

// Read only the parts needed for a text thumbnail. Never render uploaded markup.
export function previewParts(data: Uint8Array, extension: string) {
  const wanted = new Set(extension === "docx" ? [word] : extension === "pptx" ? [slides] : [sheet, strings]);
  let remaining = 2 * 1024 * 1024;
  return unzipSync(data, { filter(entry) {
    if (!wanted.delete(entry.name)) return false;
    remaining -= entry.originalSize;
    return remaining >= 0 && entry.originalSize > 0;
  } });
}

function elements(root: Document | Element, tag: string) {
  return root.getElementsByTagNameNS("*", tag);
}

export function officePreview(data: Uint8Array, extension: string) {
  const parts = previewParts(data, extension);
  function parse(path: string) {
    if (!parts[path]) return;
    const xml = new TextDecoder().decode(parts[path]);
    if (/<!DOCTYPE/i.test(xml)) return;
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    if (!doc.querySelector("parsererror")) return doc;
  }
  const doc = parse(extension === "docx" ? word : extension === "pptx" ? slides : sheet);
  if (!doc) return "";
  const shared = extension === "xlsx" && parse(strings);
  const labels = shared ? elements(shared, "si") : undefined;
  const rows = elements(doc, extension === "xlsx" ? "row" : "p");
  const lines: string[] = [];
  for (let i = 0; i < Math.min(rows.length, 100) && lines.length < 10; i++) {
    const parts = elements(rows[i], extension === "xlsx" ? "c" : "t");
    const values: string[] = [];
    for (let j = 0; j < Math.min(parts.length, 80); j++) {
      const cell = parts[j];
      const value = elements(cell, "v")[0]?.textContent ?? cell.textContent ?? "";
      values.push((cell.getAttribute("t") === "s" ? labels?.[Number(value)]?.textContent || "" : value).slice(0, 180));
    }
    const line = values.join(extension === "xlsx" ? "  |  " : "").trim();
    if (line) lines.push(line);
  }
  return lines.join("\n").slice(0, 1500);
}
