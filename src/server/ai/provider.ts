// Provider port. Only Gemini is implemented (user decision); the interface keeps a later swap a one-file change.
export type ErrorKind = "rate_limit" | "auth" | "bad_request" | "server" | "network" | "empty";

export class ProviderError extends Error {
  kind: ErrorKind;
  retryAfterMs?: number;
  status?: number;
  /** true when the provider said the daily quota is gone (cooldown should be long). */
  daily?: boolean;
  constructor(kind: ErrorKind, message: string, opts: { retryAfterMs?: number; daily?: boolean; status?: number } = {}) {
    super(message);
    this.kind = kind; this.retryAfterMs = opts.retryAfterMs; this.daily = opts.daily; this.status = opts.status;
  }
}

export const THINKING_LEVELS = ["minimal", "low", "medium", "high"] as const;
export type ThinkingLevel = (typeof THINKING_LEVELS)[number];
export interface GenerateRequest { model: string; system?: string; prompt: string; maxOutputTokens: number; thinking?: ThinkingLevel }
export interface GenerateResult { text: string; inputTokens: number; outputTokens: number; thinkingTokens?: number }
export interface Provider {
  readonly name: string;
  generate(apiKey: string, req: GenerateRequest): Promise<GenerateResult>;
}
