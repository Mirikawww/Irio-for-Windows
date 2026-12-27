import { useMemo } from "react";
import type { Language } from "./appearance";
import type { Message } from "./ChatMessage";
import type { ComposerModel } from "./providerStore";
import { contextUsage } from "./generationMetrics";

export function ContextRing({ messages, model, language }: {
  messages: Message[]; model?: ComposerModel; language: Language;
}) {
  const usage = useMemo(() => contextUsage(messages, model), [messages, model]);
  if (!usage) return null;
  const { used, limit } = usage;
  const ratio = used / limit;
  const zh = language === "zh";
  const locale = zh ? "zh-CN" : "en-US";
  const counts = used.toLocaleString(locale) + " / " + limit.toLocaleString(locale) + " tokens";
  return (
    <span className="context-ring" tabIndex={0} role="meter" aria-label={zh ? "上下文" : "Context"}
      aria-valuemin={0} aria-valuemax={limit} aria-valuenow={Math.min(used, limit)} aria-valuetext={counts}
      data-tooltip={counts} data-level={ratio >= 1 ? "full" : ratio >= 0.9 ? "high" : undefined}>
      <svg width="18" height="18" viewBox="0 0 18 18" fill="none" strokeWidth="2" aria-hidden="true">
        <circle cx="9" cy="9" r="7" stroke="currentColor" opacity="0.24" />
        <circle className="context-arc" cx="9" cy="9" r="7" pathLength="100" transform="rotate(-90 9 9)"
          stroke="currentColor" strokeDasharray="100" strokeDashoffset={100 - Math.min(100, ratio * 100)} />
      </svg>
    </span>
  );
}
