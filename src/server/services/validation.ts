import { HttpError } from "../errors.ts";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function parseEmail(v: unknown): string {
  if (typeof v !== "string") throw new HttpError(400, "invalid_email", "الإيميل مش صحيح");
  const e = v.trim().toLowerCase();
  if (e.length > 254 || !EMAIL_RE.test(e)) throw new HttpError(400, "invalid_email", "الإيميل مش صحيح");
  return e;
}

export function parsePassword(v: unknown): string {
  if (typeof v !== "string") throw new HttpError(400, "invalid_password", "الباسورد مطلوب");
  if (v.length < 8) throw new HttpError(400, "weak_password", "الباسورد لازم يكون 8 حروف على الأقل");
  if (v.length > 128) throw new HttpError(400, "invalid_password", "الباسورد طويل جداً (الحد 128)");
  if (!/[A-Za-z\u0600-\u06FF]/.test(v) || !/[0-9]/.test(v))
    throw new HttpError(400, "weak_password", "الباسورد لازم فيه حرف ورقم على الأقل");
  return v;
}

export function parseDisplayName(v: unknown): string | null {
  if (v === undefined || v === null || v === "") return null;
  if (typeof v !== "string") throw new HttpError(400, "invalid_name", "الاسم مش صحيح");
  const s = v.trim();
  if (s.length > 60) throw new HttpError(400, "invalid_name", "الاسم طويل (الحد 60 حرف)");
  return s || null;
}

export function parseProjectInput(body: Record<string, unknown>): { name: string; description: string | null } {
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (name.length < 1 || name.length > 80)
    throw new HttpError(400, "invalid_project_name", "اسم المشروع لازم يكون من 1 لـ 80 حرف");
  let description: string | null = null;
  if (body.description !== undefined && body.description !== null && body.description !== "") {
    if (typeof body.description !== "string") throw new HttpError(400, "invalid_description", "الوصف مش صحيح");
    description = body.description.trim().slice(0, 1000) || null;
    if (body.description.trim().length > 1000)
      throw new HttpError(400, "invalid_description", "الوصف طويل (الحد 1000 حرف)");
  }
  return { name, description };
}
