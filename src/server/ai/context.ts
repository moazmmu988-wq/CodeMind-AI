// Sends the model only the files that matter for the request, within a fixed character budget.
export interface CtxFile { path: string; content: string }
export const CTX_BUDGET = 24_000;
const PER_FILE = 6_000;
const ENTRY = /(^|\/)(index\.html|app\.js|main\.(js|ts)|server\.js|package\.json)$/;

const words = (s: string) => Array.from(new Set(s.toLowerCase().split(/[^\p{L}\p{N}_.-]+/u).filter((w) => w.length >= 3)));

export function selectContext(files: CtxFile[], request: string, budget = CTX_BUDGET) {
  const ws = words(request);
  const scored = files.map((f) => {
    const p = f.path.toLowerCase(), c = f.content.toLowerCase();
    let s = ENTRY.test(f.path) ? 1 : 0;
    for (const w of ws) {
      if (p.includes(w)) s += 5;
      if (c.includes(w)) s += 2;
    }
    return { f, s };
  }).sort((a, b) => b.s - a.s || (a.f.path < b.f.path ? -1 : 1)); // stable order, so identical requests give identical prompts (cache hits)
  const included: string[] = [];
  let text = "", used = 0;
  for (const { f } of scored) {
    const body = f.content.length > PER_FILE ? f.content.slice(0, PER_FILE) + "\n/* ...truncated... */" : f.content;
    const block = `### FILE: ${f.path}\n${body}\n`;
    if (used + block.length > budget) continue;
    text += block + "\n"; used += block.length; included.push(f.path);
  }
  return { text, included, omitted: files.length - included.length, chars: used };
}
