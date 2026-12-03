export class HttpError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
export const QUOTA_MESSAGE = "وصلت حد إنشاء المشاريع النهاردة، بيتجدد بكرة";
