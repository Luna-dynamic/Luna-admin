import luna from "@/public/invoice-generator/assets/logo.png";

// The project name stays intact. Only the word below LUNA has a 12-character limit.
export function projectLogoWord(name: string) {
  const title = name.trim();
  const prefixed = /^luna(?=$|[^\p{L}])/iu.test(title) || /^(?:Luna|LUNA)[A-Z]/.test(title);
  const suffix = prefixed ? title.slice(4) : title;
  const joined = suffix.normalize("NFKD").toUpperCase().replace(/[^\p{L}\p{N}]/gu, "");
  return Array.from(joined).slice(0, 12).join("") || "DYNAMICS";
}

// The source is a 500 px PNG. These uppercase strokes match its wide, rounded
// letterforms and 18 px cap height. Widths exclude the stroke on both sides.
const letters: Record<string, [number, string]> = {
  A: [24, "M0 16L10 1Q12 -1 14 1L24 16M5 10H19"],
  B: [21, "M0 0H16Q21 0 21 4T16 8H0M16 8Q21 8 21 12T16 16H0V0"],
  C: [18, "M18 0H5Q0 0 0 5V11Q0 16 5 16H18"],
  D: [20, "M0 0H13Q20 0 20 7V9Q20 16 13 16H0Z"],
  E: [19, "M19 0H0V16H19M0 8H17"],
  F: [18, "M18 0H0V16M0 8H16"],
  G: [21, "M21 0H5Q0 0 0 5V11Q0 16 5 16H21V8H12"],
  H: [21, "M0 0V16M21 0V16M0 8H21"],
  I: [0, "M0 0V16"],
  J: [18, "M18 0V11Q18 16 13 16H5Q0 16 0 11"],
  K: [20, "M0 0V16M20 0L0 8L20 16"],
  L: [18, "M0 0V16H18"],
  M: [25, "M0 16V0L12.5 16L25 0V16"],
  N: [21, "M0 16V0L21 16V0"],
  O: [21, "M5 0H16Q21 0 21 5V11Q21 16 16 16H5Q0 16 0 11V5Q0 0 5 0Z"],
  P: [20, "M0 16V0H15Q20 0 20 4.5T15 9H0"],
  Q: [21, "M5 0H16Q21 0 21 5V11Q21 16 16 16H5Q0 16 0 11V5Q0 0 5 0ZM14 11L22 17"],
  R: [21, "M0 16V0H16Q21 0 21 4.5T16 9H0M11 9L21 16"],
  S: [18, "M18 0H5Q0 0 0 4T5 8H13Q18 8 18 12T13 16H0"],
  T: [22, "M0 0H22M11 0V16"],
  U: [21, "M0 0V11Q0 16 5 16H16Q21 16 21 11V0"],
  V: [22, "M0 0L11 16L22 0"],
  W: [29, "M0 0L7 16L14.5 0L22 16L29 0"],
  X: [21, "M0 0L21 16M21 0L0 16"],
  Y: [21, "M0 0L10.5 8V16M21 0L10.5 8"],
  Z: [20, "M0 0H20L0 16H20"],
  0: [19, "M5 0H14Q19 0 19 5V11Q19 16 14 16H5Q0 16 0 11V5Q0 0 5 0Z"],
  1: [7, "M0 5L7 0V16"],
  2: [19, "M0 4Q0 0 5 0H14Q19 0 19 4T14 8H5Q0 8 0 12V16H19"],
  3: [19, "M0 0H14Q19 0 19 4T14 8H5M14 8Q19 8 19 12T14 16H0"],
  4: [20, "M15 16V0L0 11H20"],
  5: [19, "M19 0H0V8H14Q19 8 19 12T14 16H0"],
  6: [19, "M19 0H5Q0 0 0 5V11Q0 16 5 16H14Q19 16 19 12T14 8H0"],
  7: [19, "M0 0H19L7 16"],
  8: [19, "M5 8Q0 8 0 4T5 0H14Q19 0 19 4T14 8H5Q0 8 0 12T5 16H14Q19 16 19 12T14 8"],
  9: [19, "M0 16H14Q19 16 19 11V5Q19 0 14 0H5Q0 0 0 4T5 8H19"],
};

function Word({ value }: { value: string }) {
  const chars = Array.from(value);
  if (chars.some(c => !letters[c])) {
    return <text x="190" y="321" textAnchor="middle" fill="#81242e" fontFamily="sans-serif" fontWeight="600"
      fontSize="22" letterSpacing="3" textLength={Math.min(328, 25 * chars.length)} lengthAdjust="spacingAndGlyphs">{value}</text>;
  }
  const width = chars.reduce((sum, c) => sum + letters[c][0] + 4, 0);
  const gap = Math.min(22, Math.max(4, (331 - width) / Math.max(1, chars.length - 1)));
  const total = width + gap * (chars.length - 1);
  const scale = Math.min(1, 331 / total);
  let offset = 0;
  return <g fill="none" stroke="#81242e" strokeWidth="3.6" strokeLinejoin="round"
    transform={"translate(" + (190 - total * scale / 2) + " 304.5) scale(" + scale + " 1)"}>
    {chars.map((c, index) => {
      const [advance, path] = letters[c];
      const x = offset + 2;
      offset += advance + 4 + gap;
      return <path key={index} d={path} transform={"translate(" + x + " 0)"}/>;
    })}
  </g>;
}

export default function ProjectLogo({ name, className }: { name: string; className: string }) {
  const word = projectLogoWord(name);
  return <span className={"relative block shrink-0 aspect-[500/270] overflow-hidden " + className}
    role="img" aria-label={"Luna " + word + " logo"}>
    <img alt="" src={luna.src} className="absolute w-full left-0" style={{
      top: "-42.5926%",
      clipPath: "polygon(0 0,100% 0,100% 100%,0 100%,0 65.2%,72% 65.2%,72% 59.5%,0 59.5%)",
    }}/>
    <svg aria-hidden="true" viewBox="0 115 500 270" className="absolute inset-0 w-full h-full">
      <Word value={word}/>
    </svg>
  </span>;
}
