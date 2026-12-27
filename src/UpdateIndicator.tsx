import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { ArrowDown, Download, RotateCw } from "lucide-react";
import type { Language } from "./appearance";
import { readStoredUpdateChannel, updateChannelChangedEvent, type UpdateChannel } from "./updateChannel";
import "./UpdateIndicator.css";

type Phase = "ready" | "downloading" | "downloaded" | "retry" | "retryInstall" | "installing";
type Update = { version: string; channel: UpdateChannel; phase: Phase };
type Check = { updateAvailable: boolean; latestVersion: string | null; downloaded: boolean };
type Progress = { kind: string; version: string; received: number; total: number | null };

function UpdateButton({ language, phase, percent, onAction }: {
  language: Language; phase: Phase; percent: number | null; onAction: () => void;
}) {
  const zh = language === "zh";
  const downloading = phase === "downloading";
  const retry = phase === "retry" || phase === "retryInstall";
  const updateLabel = zh ? "更新" : "Update";
  const label = downloading ? (zh ? "取消" : "Cancel")
    : retry ? (zh ? "重试" : "Retry")
    : phase === "ready" ? updateLabel : (zh ? "安装" : "Install");
  const reference = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const text = reference.current;
    if (!text) return;
    const context = document.createElement("canvas").getContext("2d");
    if (!context) return;
    const measure = () => {
      const style = getComputedStyle(text);
      context.font = [style.fontWeight, style.fontSize, style.fontFamily].join(" ");
      const metrics = context.measureText(updateLabel);
      text.style.setProperty("--text-end-space", (metrics.width - metrics.actualBoundingBoxRight) + "px");
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(text);
    return () => observer.disconnect();
  }, [updateLabel]);
  const Icon = retry ? RotateCw : phase === "ready" ? ArrowDown : Download;
  return (
    <button type="button" className="sidebar-update" data-phase={phase}
      aria-label={downloading ? (zh ? "取消下载" : "Cancel download") : label}
      disabled={phase === "installing"} onClick={onAction}>
      {downloading ? (
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
          <circle cx="8" cy="8" r="6" opacity="0.2" />
          <circle cx="8" cy="8" r="6" pathLength="100" strokeDasharray="100" strokeDashoffset={100 - (percent ?? 0)} transform="rotate(-90 8 8)" />
        </svg>
      ) : <Icon size={16} aria-hidden="true" />}
      <span className="update-label">
        <span className="update-reference" aria-hidden="true"><span ref={reference}>{updateLabel}</span></span>
        {downloading && <span role="progressbar" aria-label={zh ? "下载进度" : "Download progress"}
          aria-valuenow={percent ?? undefined}>{percent === null ? "…" : percent + "%"}</span>}
        <span className="update-action">{label}</span>
      </span>
    </button>
  );
}

export function UpdatePreview({ language }: { language: Language }) {
  const [percent, setPercent] = useState<number | null>(null);
  const phase = percent === null ? "ready" : percent === 100 ? "downloaded" : "downloading";
  useEffect(() => {
    if (phase !== "downloading") return;
    const timer = window.setInterval(() => setPercent(p => p === null ? null : Math.min(100, p + 1)), 120);
    return () => window.clearInterval(timer);
  }, [phase]);
  return <UpdateButton language={language} phase={phase} percent={percent}
    onAction={() => setPercent(phase === "ready" ? 0 : null)} />;
}

export function UpdateIndicator({ language, version }: { language: Language; version: string }) {
  const [channel, setChannel] = useState(readStoredUpdateChannel);
  const [update, setUpdate] = useState<Update | null>(null);
  const [percent, setPercent] = useState<number | null>(0);
  const pending = useRef<Update | null>(null);
  const busy = update?.phase === "downloading" || update?.phase === "installing";

  useEffect(() => {
    const changed = (event: Event) => setChannel((event as CustomEvent<UpdateChannel>).detail);
    window.addEventListener(updateChannelChangedEvent, changed);
    return () => window.removeEventListener(updateChannelChangedEvent, changed);
  }, []);

  useEffect(() => {
    if (busy) return;
    let disposed = false;
    let checking = false;
    async function refresh() {
      if (checking || document.hidden || pending.current) return;
      checking = true;
      try {
        const result = await invoke<Check>("check_windows_update", { currentVersion: version, channel });
        if (disposed || pending.current) return;
        const target = result.latestVersion;
        if (!result.updateAvailable || !target) setUpdate(null);
        else setUpdate(previous => {
          if (previous?.channel === channel && previous.version === target &&
            (result.downloaded ? previous.phase === "retryInstall" : previous.phase === "retry")) return previous;
          return { version: target, channel, phase: result.downloaded ? "downloaded" : "ready" };
        });
      } catch {
        // Keep the last known update while offline.
      } finally {
        checking = false;
      }
    }
    void refresh();
    const timer = window.setInterval(refresh, 60000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [channel, version, busy]);

  if (!update || (!busy && update.channel !== channel)) return null;
  const target = update;
  async function act() {
    if (pending.current) {
      if (target.phase === "downloading") await invoke("cancel_windows_build_download").catch(console.error);
      return;
    }
    const install = target.phase === "downloaded" || target.phase === "retryInstall";
    pending.current = target;
    setPercent(0);
    let stop: (() => void) | undefined;
    try {
      if (install) {
        setUpdate({ ...target, phase: "installing" });
        await invoke("install_windows_build", { version: target.version });
        setUpdate(null);
      } else {
        stop = await listen<Progress>("windows-build-download", ({ payload }) => {
          if (pending.current !== target || payload.version !== target.version || payload.kind !== "progress") return;
          setPercent(payload.total && payload.total > 0
            ? Math.min(100, Math.max(0, Math.round(payload.received * 100 / payload.total))) : null);
        });
        setUpdate({ ...target, phase: "downloading" });
        await invoke("download_windows_build", { version: target.version });
        setUpdate({ ...target, phase: "downloaded" });
      }
    } catch (error) {
      setUpdate({ ...target, phase: install ? "retryInstall" : String(error).includes("取消") ? "ready" : "retry" });
    } finally {
      pending.current = null;
      stop?.();
    }
  }
  return <UpdateButton language={language} phase={target.phase} percent={percent} onAction={act} />;
}
