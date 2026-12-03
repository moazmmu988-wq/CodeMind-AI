// Parsing of model output. The model is untrusted: everything parsed here is validated again before it touches anything.
export interface FileBlock { path: string; content: string }

export function parseFileBlocks(text: string): { files: FileBlock[]; deletes: string[] } {
  const files: FileBlock[] = [];
  const re = /^###\s*FILE:\s*`?([^\n`]+?)`?\s*\n```[^\n]*\n([\s\S]*?)\n```[ \t]*$/gm;
  for (const m of text.matchAll(re)) files.push({ path: m[1].trim(), content: m[2] });
  const deletes = [...text.matchAll(/^###\s*DELETE:\s*`?([^\n`]+?)`?\s*$/gm)].map((m) => m[1].trim());
  return { files, deletes };
}

export function extractJson(text: string): unknown {
  const t = text.replace(/```(?:json)?/gi, "");
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a < 0 || b <= a) throw new Error("no JSON object in the answer");
  return JSON.parse(t.slice(a, b + 1));
}
