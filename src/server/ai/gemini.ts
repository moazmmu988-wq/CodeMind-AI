import { ProviderError, type GenerateRequest, type GenerateResult, type Provider } from "./provider.ts";

export interface GeminiOptions { baseUrl?: string; timeoutMs?: number; fetchImpl?: typeof fetch }

const redact = (s: string, key: string) => (key ? s.split(key).join("[key]") : s).slice(0, 300);

function parseRetryDelay(body: any, header: string | null): number | undefined {
  const h = header ? Number(header) : NaN;
  if (Number.isFinite(h) && h >= 0) return h * 1000;
  const details = body?.error?.details;
  if (Array.isArray(details)) for (const d of details) {
    const m = typeof d?.retryDelay === "string" ? /^(\d+(?:\.\d+)?)s$/.exec(d.retryDelay) : null;
    if (m) return Math.ceil(Number(m[1]) * 1000);
  }
  return undefined;
}

/** Gemini REST adapter. The API key travels in the x-goog-api-key header, never in the URL, so it cannot land in logs. */
export function geminiProvider(opts: GeminiOptions = {}): Provider {
  const base = (opts.baseUrl ?? "https://generativelanguage.googleapis.com").replace(/\/$/, "");
  const doFetch = opts.fetchImpl ?? fetch;
  return {
    name: "gemini",
    async generate(apiKey: string, req: GenerateRequest): Promise<GenerateResult> {
      const body: Record<string, unknown> = {
        contents: [{ role: "user", parts: [{ text: req.prompt }] }],
        generationConfig: { maxOutputTokens: req.maxOutputTokens, temperature: 0.2 },
      };
      // Verified live against gemini-3.5-flash-lite: generationConfig.thinkingConfig.thinkingLevel accepts minimal|low|medium|high.
      if (req.thinking) (body.generationConfig as Record<string, unknown>).thinkingConfig = { thinkingLevel: req.thinking };
      if (req.system) body.systemInstruction = { parts: [{ text: req.system }] };
      let res: Response;
      try {
        res = await doFetch(`${base}/v1beta/models/${encodeURIComponent(req.model)}:generateContent`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(opts.timeoutMs ?? 90_000),
        });
      } catch (e) {
        throw new ProviderError("network", "تعذر الوصول لـ Gemini: " + redact(String((e as Error).message), apiKey));
      }
      const text = await res.text();
      let json: any = null;
      try { json = JSON.parse(text); } catch { /* not JSON */ }
      if (!res.ok) {
        const msg = redact(String(json?.error?.message ?? `HTTP ${res.status}`), apiKey);
        if (res.status === 429) {
          throw new ProviderError("rate_limit", msg, {
            retryAfterMs: parseRetryDelay(json, res.headers.get("retry-after")),
            daily: /PerDay/i.test(text),
          });
        }
        const reason = JSON.stringify(json?.error?.details ?? "");
        if (res.status === 401 || res.status === 403 || /API_KEY_INVALID|API key not valid/i.test(reason + msg))
          throw new ProviderError("auth", msg);
        if (res.status >= 500) throw new ProviderError("server", msg);
        throw new ProviderError("bad_request", msg, { status: res.status });
      }
      const parts = json?.candidates?.[0]?.content?.parts;
      const out = Array.isArray(parts) ? parts.map((p: any) => (typeof p?.text === "string" ? p.text : "")).join("") : "";
      if (!out.trim()) throw new ProviderError("empty", "Gemini رجّع رد فاضي (" + String(json?.candidates?.[0]?.finishReason ?? json?.promptFeedback?.blockReason ?? "unknown") + ")");
      return {
        text: out,
        inputTokens: Number(json?.usageMetadata?.promptTokenCount ?? 0),
        outputTokens: Number(json?.usageMetadata?.candidatesTokenCount ?? 0),
        thinkingTokens: Number(json?.usageMetadata?.thoughtsTokenCount ?? 0),
      };
    },
  };
}
