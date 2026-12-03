// Parsing of model output. The model is untrusted: everything parsed here is validated again before it touches anything.
export interface FileBlock { path: string; content: string }

const HEAD = /^#{2,4}\s*FILE:\s*`?(.+?)`?\s*$/;
const DEL = /^#{2,4}\s*DELETE:\s*`?(.+?)`?\s*$/;

/** Tolerant: the content may be fenced (```lang ... ```) or raw until the next header. */
export function parseFileBlocks(text: string): { files: FileBlock[]; deletes: string[] } {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const files: FileBlock[] = []; const deletes: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const del = DEL.exec(lines[i]);
    if (del) { deletes.push(del[1].trim()); continue; }
    const m = HEAD.exec(lines[i]);
    if (!m) continue;
    let j = i + 1;
    while (j < lines.length && lines[j].trim() === "") j++;
    const body: string[] = [];
    if (j < lines.length && /^```/.test(lines[j])) {
      j++;
      while (j < lines.length && lines[j].trim() !== "```") body.push(lines[j++]);
      i = j;
    } else {
      while (j < lines.length && !HEAD.test(lines[j]) && !DEL.test(lines[j]) && !/^NOTE:/.test(lines[j])) body.push(lines[j++]);
      while (body.length && (body[body.length - 1].trim() === "" || body[body.length - 1].trim() === "```")) body.pop();
      i = j - 1;
    }
    files.push({ path: m[1].trim(), content: body.join("\n") });
  }
  return { files, deletes };
}

export function extractJson(text: string): unknown {
  const t = text.replace(/```(?:json)?/gi, "");
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a < 0 || b <= a) throw new Error("no JSON object in the answer");
  return JSON.parse(t.slice(a, b + 1));
}
