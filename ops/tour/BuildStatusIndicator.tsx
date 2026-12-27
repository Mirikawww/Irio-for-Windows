import { useEffect, useState } from "react";
import { ArrowDown, Download } from "../../src/icons";
import {
  buildProgressFraction,
  buildSegmentFill,
  buildStageCount,
  buildStageIndex,
  buildStageLabel,
  buildStages,
  buildStatusDetail,
  buildStatusLabel,
  clampBuildProgress,
  isBuildActive,
} from "./buildStatus";
import "./BuildStatusIndicator.css";

const ringRadius = 5.5;

// Steps the integer percentage by exactly +/-1 at a time; never skips integers.
function useSteppedDownloadPercent(target: number, active: boolean, reducedMotion: boolean) {
  const [value, setValue] = useState(0);
  useEffect(() => {
    if (!active) {
      if (value !== 0) setValue(0);
      return;
    }
    if (reducedMotion) {
      if (value !== target) setValue(target);
      return;
    }
    if (value === target) return;
    const timer = window.setTimeout(() => {
      setValue((prev) => {
        const diff = target - prev;
        if (diff === 0) return prev;
        return prev + (diff > 0 ? 1 : -1);
      });
    }, 24);
    return () => window.clearTimeout(timer);
  }, [value, target, active, reducedMotion]);
  return active ? value : 0;
}

function DownloadRing({ percent, className = "" }: { percent: number; className?: string }) {
  const pct = clampBuildProgress(percent);
  return (
    <svg className={`download-ring ${className}`.trim()} viewBox="0 0 16 16" aria-hidden="true">
      <circle className="download-ring-track" cx="8" cy="8" r={ringRadius} />
      <circle
        className="download-ring-arc"
        cx="8"
        cy="8"
        r={ringRadius}
        pathLength={100}
        strokeDasharray="100"
        strokeDashoffset={100 - pct}
        transform="rotate(-90 8 8)"
      />
    </svg>
  );
}

export function BuildStatusIndicator({language,reducedMotion,frame}) {
  const progressSteps = [0,8,16,32,51,66,77,93,100];
  const readyPrompt = frame >= progressSteps.length - 1;
  const build = {progress:progressSteps[frame] ?? 100,status:readyPrompt?'success':frame?'running':'queued',
    version:readyPrompt?'0.1.0-nightly.26122501':null, phase:''};
  const isDownloading=frame>=9 && frame<16;
  const download={kind:frame>=16?'done':isDownloading?'downloading':'idle'};
  const displayPct=useSteppedDownloadPercent([12,28,49,66,82,96,100][frame-9]??0,isDownloading,reducedMotion);
  const actionError='';
  const startDownload=()=>{},cancelDownload=()=>{},runInstallerAction=()=>{};

  const zh = language === "zh";
  const progress = clampBuildProgress(build.progress);
  const percent = Math.round(progress);
  const active = isBuildActive(build.status);
  const queued = build.status === "queued";
  const interrupted = build.status === "failure" || build.status === "cancelled";
  const stageIndex = buildStageIndex(progress);
  const label = buildStatusLabel(build.status, language);
  const progressLabel = zh ? "Nightly 构建进度" : "Nightly build progress";

  const showReady = build.status === "success" && readyPrompt;

  const iconMode = isDownloading
    ? "ring"
    : showReady
      ? (download.kind === "done" ? "install" : "arrow")
      : "dot";

  const capsuleLabel = isDownloading
    ? `${displayPct}%`
    : showReady
      ? (download.kind === "done" ? (zh ? "安装" : "Install") : (zh ? "新版本" : "New version"))
      : label;

  const isStageCurrent = (index: number) => {
    if (index !== stageIndex) return false;
    if (active) return true;
    return interrupted;
  };

  return (
    <div
      className="window-build-status"
      data-status={build.status}
      data-ready={showReady || undefined}
      data-active={active || undefined}
      data-motion={reducedMotion ? "reduced" : "full"}
      data-tauri-drag-region="deep"
      role="group"
      aria-label={showReady ? (zh ? `新版本 ${build.version ?? ""} 已就绪` : `New version ${build.version ?? ""} ready`) : buildStatusDetail(build, language)}
    >
      <div className="build-status-capsule" data-ready={showReady || undefined}>
        <span className="build-icon-slot" data-mode={iconMode} aria-hidden="true">
          <span className="build-icon-layer layer-dot">
            <svg className="build-status-glyph" viewBox="0 0 16 16">
              <circle className="build-glyph-pulse" cx="8" cy="8" r={5.4} />
              <circle className="build-glyph-dot" cx="8" cy="8" r={3.4} />
            </svg>
          </span>
          <span className="build-icon-layer layer-arrow">
            <ArrowDown className="build-download-icon" size={14} />
          </span>
          <span className="build-icon-layer layer-ring">
            <DownloadRing percent={displayPct} className="capsule-ring" />
          </span>
          <span className="build-icon-layer layer-install">
            <Download className="build-install-icon" size={14} />
          </span>
        </span>
        <span className="build-status-copy">
          <span className="build-capsule-plain-label" data-accent={showReady || undefined}>{capsuleLabel}</span>
          {!showReady && active && <span className="build-status-percent">{percent}%</span>}
        </span>
        <span
          className="build-capsule-progress"
          data-ready={showReady || undefined}
          role={showReady ? undefined : "progressbar"}
          aria-hidden={showReady || undefined}
          aria-label={progressLabel}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={queued ? undefined : percent}
        >
          <span
            className="build-capsule-progress-fill"
            style={{ transform: `scaleX(${buildProgressFraction(progress)})` }}
          />
        </span>
      </div>
      <div className="build-status-popover" data-compact={showReady || undefined}>
        <div className="build-popover-head">
          <span className="build-popover-title">{showReady ? (zh ? "新版本" : "New version") : label}</span>
          {active && !showReady && <span className="build-popover-percent">{percent}%</span>}
        </div>
        <div className="build-stage-collapse" data-collapsed={showReady || undefined} aria-hidden={showReady || undefined}>
          <div className="build-stage-collapse-inner">
            <ol
              className="build-stage-list"
              style={{ gridTemplateColumns: buildStages.map((stage) => `minmax(${stage.minWidth}px, ${stage.weight}fr)`).join(" ") }}
            >
              {Array.from({ length: buildStageCount }, (_, index) => {
                const current = isStageCurrent(index);
                const failed = Boolean(build.status === "failure" && current);
                const fill = failed ? 1 : buildSegmentFill(progress, index);
                return (
                  <li
                    key={index}
                    className="build-stage-item"
                    data-current={current || undefined}
                    data-failed={build.status === "failure" && current || undefined}
                  >
                    <span className="build-stage-bar">
                      <span className="build-stage-fill" style={{ transform: `scaleX(${fill})` }} />
                    </span>
                    <span className="build-stage-name">{buildStageLabel(index, language)}</span>
                  </li>
                );
              })}
            </ol>
          </div>
        </div>
        {build.status === "running" && build.phase && <p className="build-popover-phase">{build.phase}</p>}
        {build.version && (
          <p className={build.status === "success" ? "build-popover-version build-success-version" : "build-popover-version"} dir="ltr">{build.version}</p>
        )}
        {build.status === "success" && (
          <div className="build-download-area" data-dl={download.kind}>
            <button
              type="button"
              data-dl={download.kind}
              className={`dl-main-btn dl-state-${download.kind}`}
              aria-label={
                isDownloading
                  ? (zh ? "取消下载" : "Cancel download")
                  : download.kind === "done"
                    ? (zh ? "安装" : "Install")
                    : (zh ? "下载安装包" : "Download")
              }
              onClick={
                isDownloading
                  ? cancelDownload
                  : download.kind === "done"
                    ? () => void runInstallerAction("install_windows_build")
                    : () => void startDownload()
              }
            >
              <span className="dl-btn-layer layer-dl-idle" aria-hidden={isDownloading || download.kind === "done" || undefined}>
                <span className="btn-ic-slot">
                  <ArrowDown className="dl-icon-dl" size={15} aria-hidden="true" />
                </span>
                <span className="btn-label-text">{download.kind === "error" ? (zh ? "重试下载" : "Retry") : (zh ? "下载安装包" : "Download")}</span>
              </span>
              <span className="dl-btn-layer layer-dl-downloading" aria-hidden={!isDownloading || undefined}>
                <span className="btn-ic-slot">
                  <DownloadRing percent={displayPct} className="btn-ring" />
                </span>
                <span className="btn-text-swap">
                  <span className="btn-swap-pct">{displayPct}%</span>
                  <span className="btn-swap-cancel">{zh ? "取消" : "Cancel"}</span>
                </span>
              </span>
              <span className="dl-btn-layer layer-dl-done" aria-hidden={download.kind !== "done" || undefined}>
                <span className="btn-ic-slot">
                  <Download className="dl-icon-done" size={15} aria-hidden="true" />
                </span>
                <span className="btn-label-text">{zh ? "安装" : "Install"}</span>
              </span>
            </button>

            <div className="download-sub-collapse" data-open={download.kind === "done" || undefined} aria-hidden={download.kind !== "done" || undefined}>
              <div className="download-sub-inner">
                <button
                  type="button"
                  className="download-secondary-btn"
                  tabIndex={download.kind === "done" ? 0 : -1}
                  onClick={() => void runInstallerAction("reveal_windows_build")}
                >
                  {zh ? "打开文件夹" : "Open folder"}
                </button>
              </div>
            </div>

            <div className="download-sub-collapse error-collapse" data-open={download.kind === "error" || Boolean(actionError) || undefined} aria-hidden={!(download.kind === "error" || actionError) || undefined}>
              <div className="download-sub-inner">
                {download.kind === "error" && <p className="download-error-text">{download.message}</p>}
                {actionError && <p className="download-error-text">{actionError}</p>}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
