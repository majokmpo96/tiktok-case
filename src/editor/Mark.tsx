/** Creative Studio's own mark: a phone frame with a play button and a spark. Original, not any company's logo. */
import React from "react";

export const Mark: React.FC<{ size?: number; className?: string }> = ({ size = 30, className }) => (
  <svg className={className} width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
    <rect width="40" height="40" rx="11" fill="#FFFFFF" />
    <rect x="11.5" y="6.5" width="17" height="27" rx="4.5" fill="none" stroke="#000" strokeWidth="2.6" />
    <path className="mark-play" d="M17.5 15.2v9.6l8-4.8z" fill="#FE2C55" />
    <path className="mark-spark" d="M31.5 5.5l1.1 2.6 2.6 1.1-2.6 1.1-1.1 2.6-1.1-2.6-2.6-1.1 2.6-1.1z" fill="#25F4EE" stroke="#000" strokeWidth=".6" />
  </svg>
);

/** Shown while a view loads. */
export const Loader: React.FC<{ label?: string }> = ({ label = "Loading…" }) => (
  <div className="loader" role="status"><Mark size={44} className="pulse" /><span>{label}</span></div>
);
