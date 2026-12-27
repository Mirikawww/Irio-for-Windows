import type { SVGProps } from "react";
import { settingsPaths } from "./settingsPaths";

const paths = {
  ...settingsPaths,
  ArrowLeft: "M20.25 12H3.75M10.5 5.25 3.75 12l6.75 6.75",
  ArrowUp: "M12 20.25V3.75M4.75 11 12 3.75 19.25 11",
  ArrowDown: "M12 3.75V20.25M5 13.25 12 20.25l7-7",
  PanelLeftOpen: "M6.5 3.75h11q3.5 0 3.5 3.5v9.5q0 3.5-3.5 3.5h-11Q3 20.25 3 16.75v-9.5q0-3.5 3.5-3.5ZM8.25 4v16M13.5 9l3 3-3 3",
  PanelLeftClose: "M6.5 3.75h11q3.5 0 3.5 3.5v9.5q0 3.5-3.5 3.5h-11Q3 20.25 3 16.75v-9.5q0-3.5 3.5-3.5ZM8.25 4v16M15.75 9l-3 3 3 3",
  SquarePen: "M12 4H7.25Q3.5 4 3.5 7.75v9Q3.5 20.5 7.25 20.5h9q3.75 0 3.75-3.75V12M9 15l.8-3.65 7.5-7.5a2.02 2.02 0 0 1 2.85 2.85l-7.5 7.5Z",
  Square: "M7.25 4.5h9.5Q19.5 4.5 19.5 7.25v9.5q0 2.75-2.75 2.75h-9.5Q4.5 19.5 4.5 16.75v-9.5Q4.5 4.5 7.25 4.5Z",
  ChevronDown: "M5.5 9.1 12 15.6l6.5-6.5",
  Pin: "M13.25 3.25l7.5 7.5M14 4l-5.4 5.4-3.8.05-1.05 1.1 9.7 9.7 1.1-1.05.05-3.8L20 10M8.5 15.5 3 21",
  Download: "M12 3v12.5M6.75 10.25 12 15.5l5.25-5.25M3.75 15.5v2.25q0 2.75 2.75 2.75h11q2.75 0 2.75-2.75V15.5",
  RotateCw: "M20.25 4.25v5.5h-5.5M20 9.5A8.3 8.3 0 1 0 19.75 15.25",
  Code2: "M7 6.75 2 12l5 5.25M17 6.75 22 12l-5 5.25M13.85 4l-3.7 16",
  File: "M7.5 2.75h6L20 9.25V18q0 3.25-3.25 3.25h-9.5Q4 21.25 4 18V6q0-3.25 3.5-3.25ZM13 3v4.25q0 2.5 2.5 2.5h4.25M8 15h7",
  Trash2: "M3 6.25h18M8.25 6V5q0-2.25 2.25-2.25h3q2.25 0 2.25 2.25v1M5.25 6.5l.9 12Q6.3 21 9 21h6q2.7 0 2.85-2.5l.9-12M10 10.5l.25 6.25M14 10.5l-.25 6.25",
  Model: "M12 2.5 21 7.5v9L12 21.5l-9-5v-9ZM3.5 7.75 12 12.5l8.5-4.75M12 12.5v8.75M7.5 5l9 5",
} as const;

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function icon(name: keyof typeof paths) {
  function IrioIcon({ size = 24, className, ...props }: IconProps) {
    return (
      <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor"
        strokeWidth={size <= 14 ? 1.35 : 1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
        className={className ? "irio-icon " + className : "irio-icon"} data-icon={name} {...props}>
        <path d={paths[name]} vectorEffect="non-scaling-stroke" />
      </svg>
    );
  }
  IrioIcon.displayName = name;
  return IrioIcon;
}

export const Settings = icon("Settings");
export const Server = icon("Server");
export const Palette = icon("Palette");
export const Info = icon("Info");
export const UserRound = icon("UserRound");
export const Braces = icon("Braces");
export const Check = icon("Check");
export const Copy = icon("Copy");
export const EllipsisVertical = icon("EllipsisVertical");
export const Eye = icon("Eye");
export const EyeOff = icon("EyeOff");
export const List = icon("List");
export const Plus = icon("Plus");
export const RefreshCw = icon("RefreshCw");
export const X = icon("X");
export const ChevronRight = icon("ChevronRight");
export const ExternalLink = icon("ExternalLink");
export const CircleAlert = icon("CircleAlert");
export const ChevronsUpDown = icon("ChevronsUpDown");
export const ArrowLeft = icon("ArrowLeft");
export const ArrowUp = icon("ArrowUp");
export const ArrowDown = icon("ArrowDown");
export const PanelLeftOpen = icon("PanelLeftOpen");
export const PanelLeftClose = icon("PanelLeftClose");
export const SquarePen = icon("SquarePen");
export const Square = icon("Square");
export const ChevronDown = icon("ChevronDown");
export const Pin = icon("Pin");
export const Download = icon("Download");
export const RotateCw = icon("RotateCw");
export const Code2 = icon("Code2");
export const File = icon("File");
export const Trash2 = icon("Trash2");
export const Model = icon("Model");
