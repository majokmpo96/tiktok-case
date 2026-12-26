/** Demo of the TikTok Business authorization. Nothing leaves the app: it only flips the integration on. */
import React, { useState } from "react";
import type { Integration } from "../state";
import { api, json, when } from "./api";

export function Connect({ integration, onChange, fail }: { integration: Integration; onChange: (i: Integration) => void; fail: (e: unknown) => void }) {
  const [open, setOpen] = useState(false);
  const [account, setAccount] = useState("");
  const set = (connect: boolean) => api<Integration>("/api/integrations/tiktok", json("POST", { connect, account })).then((i) => { onChange(i); setOpen(false); }).catch(fail);
  if (integration.connected) return (
    <div className="integration on"><b>TikTok Business connected</b><span>{integration.account} · since {when(integration.connectedAt!)}</span><button className="btn small" onClick={() => set(false)}>Disconnect</button></div>
  );
  return <>
    <button className="btn dark" onClick={() => setOpen(true)}>Connect TikTok Business</button>
    {open && <div className="modal" role="dialog" aria-modal="true" aria-labelledby="connect-title"><div>
      <h3 id="connect-title">Authorize TikTok Business</h3>
      <p>Creative Studio will be able to:</p>
      <ul><li>Read your account's video list and performance (views, likes, comments, shares, saves)</li><li>Publish videos you approve here</li></ul>
      <label>Business account <small>Optional</small><input value={account} maxLength={40} placeholder="@yourbrand" onChange={(e) => setAccount(e.target.value)} /></label>
      <p className="demo">Demo integration: no TikTok sign-in happens and the numbers shown are sample data. In production this button opens TikTok's authorization page.</p>
      <div className="row"><button className="btn go" onClick={() => set(true)}>Authorize</button><button className="btn" onClick={() => setOpen(false)}>Cancel</button></div>
    </div></div>}
  </>;
}
