import type { Message } from "./ChatMessage";
import type { ComposerModel } from "./providerStore";

function estimateTokens(text: string) {
  let ascii = 0;
  let other = 0;
  for (const character of text) {
    if (character.charCodeAt(0) < 128) ascii++;
    else other++;
  }
  return Math.ceil(ascii / 4 + other / 1.5);
}

type ReplyMetrics = { text: string; outputTokens?: number; decodeMs?: number; elapsedMs?: number };

export function responseSpeed({ text, outputTokens, decodeMs, elapsedMs }: ReplyMetrics) {
  const hasUsage = outputTokens !== undefined && Number.isFinite(outputTokens) && outputTokens > 0;
  // A provider-independent fallback. Token boundaries vary by model and language.
  const tokens = hasUsage ? outputTokens : estimateTokens(text);
  const hasDecodeTime = decodeMs !== undefined && Number.isFinite(decodeMs) && decodeMs > 0;
  const milliseconds = hasDecodeTime ? decodeMs : elapsedMs;
  if (!tokens || milliseconds === undefined || !Number.isFinite(milliseconds) || milliseconds <= 0) return null;
  const count = hasDecodeTime && tokens > 1 ? tokens - 1 : tokens;
  return { value: (count * 1000 / milliseconds).toFixed(1), estimated: !hasUsage || !hasDecodeTime };
}

// Walk back to the latest server count for this model. Its prompt already includes earlier turns.
export function contextUsage(messages: readonly Message[], model?: Pick<ComposerModel, "modelId" | "providerId" | "contextLength">) {
  const limit = model?.contextLength;
  if (!model || !limit || !Number.isSafeInteger(limit) || limit <= 0 || !messages.length) return null;
  let used = 0;
  let estimated = false;
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message.role === "assistant") {
      if (message.error || !message.text) continue;
      const prompt = messages[i - 1];
      const sameModel = prompt?.role === "user" && prompt.model?.providerId === model.providerId
        && prompt.model.modelId === model.modelId;
      const count = message.contextTokens;
      if (sameModel && !message.streaming && count && Number.isSafeInteger(count) && count > 0) {
        return { used: used + count, limit, estimated };
      }
      used += sameModel && message.outputTokens ? message.outputTokens : estimateTokens(message.text);
    } else {
      used += estimateTokens(message.text);
    }
    estimated = true;
  }
  return { used, limit, estimated: true };
}
