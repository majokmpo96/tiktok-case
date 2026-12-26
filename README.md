# Locked UI 

Turns app screenshots and screen recordings into a 15 to 20 second vertical ad without redrawing the interface, then checks the finished MP4 against the originals.
Independent interview concept. Not a TikTok product.

## Run

**In GitHub Codespaces:** add `ANTHROPIC_API_KEY` as a Codespaces secret, then Code > Codespaces > Create. The app opens on port 4300.

**On a computer:** needs Node 22 and ffmpeg.

    npm install
    npm run build
    ANTHROPIC_API_KEY=... npm start

Open http://localhost:4300. Without a key everything works except the agent. The first render downloads a headless Chromium.

**On Render (fixed public link):** in the Render dashboard choose New > Blueprint and pick this repository. `render.yaml` sets up the server and a disk, asks for `ANTHROPIC_API_KEY`, and generates `APP_PASSWORD` (find it in the service's Environment tab). Sign in as `demo`. It uses a paid plan, because rendering video needs about 2 GB of memory. New commits don't deploy by themselves: use Manual Deploy.

**On another host:** the `Dockerfile` runs the app and refuses to start without `APP_PASSWORD`. Set `DATA_DIR` to a persistent disk to keep projects between restarts.

**From GitHub Actions:** add `ANTHROPIC_API_KEY` as an Actions secret and run "Make an ad with the live agent". The video and the agent's log are attached to the run.

Never commit a key. `.env*` is ignored by git.

## The rules are code, not prompt

The prompt (`server/agent.ts`) talks about advertising only. Fidelity holds whatever the model answers:

| Layer | What enforces it | File |
|---|---|---|
| The model can't express it | One tool. Its draft has no field for pixels, colours, prices, coordinates or timing. Unknown fields are refused | `server/lock.ts` |
| Real things only | Screens must be uploads; taps must land on elements found on that screen | `server/lock.ts` |
| No invented claims | Amounts and strong claims must exist in the brief or on a screen | `server/lock.ts` |
| Protected values are copied | Brand, brief and CTA colour come from the project, never from the draft | `compile` in `server/lock.ts` |
| One place draws UI | No prop for filters, tints or stretching | `src/video/LockedScreen.tsx` |
| Uploads can't change | Hashes are checked before each render | `verifyAssets` in `server/media.ts` |
| The result is measured | The finished MP4 is compared with the original uploads | `server/qa.ts` |
| Nothing altered gets out | Download needs a QA pass (or a person's approval of a "review") and the exact file that was checked | `server/index.ts` |

`npm test` attacks these rules with a scripted hostile model. `npm run test:qa` renders one clean ad and four damaged ones.

## Known limits

- The QA checks set moments of each scene (11 frames in the sample), not every frame.
- Claim checks cover amounts and a list of strong words in English and some Spanish. A subtle false claim in plain words can get through, so a person should read the copy.
- Text and button detection can miss icons without labels. The person can place any tap by hand.
- One shared project, no user accounts. No audio.
- Remotion needs a paid licence for larger companies: https://remotion.dev/license
