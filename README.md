# Creative Studio for Apps

Turns app screenshots and screen recordings into a 15 to 20 second vertical ad without redrawing the interface, then checks the finished MP4 against the originals.
Independent interview concept. Not a TikTok product.

## Run

**In GitHub Codespaces:** add `ANTHROPIC_API_KEY` as a Codespaces secret, then Code > Codespaces > Create. The app opens on port 4300.

**On a computer:** needs Node 22 and ffmpeg.

    npm install
    npm run build
    ANTHROPIC_API_KEY=... npm start

Open http://localhost:4300. Without a key everything works except the agent. The first render downloads a headless Chromium.

**On a server:** the `Dockerfile` runs the app on a machine with at least 4 GB of memory and refuses to start without `APP_PASSWORD`. Set `DATA_DIR` to a persistent disk to keep projects between restarts.

**On Hugging Face Spaces (Docker Spaces need a PRO plan):** add the Actions secrets `HF_TOKEN` (a Hugging Face token with write access) and `APP_PASSWORD`, plus `ANTHROPIC_API_KEY` and `GEMINI_API_KEY` if you want the agent and realistic hands. Run "Deploy to Hugging Face" in Actions to deploy to a private Space called `creative-studio`; make it public in the Space's settings to share the link. Sign in with the user name `demo`. Projects are lost when the Space restarts.

**On Railway:** New Project > Deploy from GitHub repo. In Variables set `PORT=4300`, `APP_PASSWORD`, and the API keys; then Settings > Networking > Generate Domain on port 4300. Renders need about 3 GB of memory, more than the trial's 1 GB per service.

**Realistic hands:** with `GEMINI_API_KEY` set, the everyday template asks a Gemini image model for photos of hands holding a phone with a blank green screen. Code finds the green screen and places the real UI there; a photo with a tilted or covered screen is discarded. `GEMINI_IMAGE_MODEL` picks the model.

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

## Preview media (Gemini and Veo)

The template previews and the story sample use media made once with Gemini (photos) and Veo (clips), then committed, so pages play them at once and nothing calls Gemini on page load.

1. Add `GEMINI_API_KEY` under **Settings → Secrets and variables → Actions**. Veo needs billing turned on for the key.
2. Open **Actions → Make preview media → Run workflow**. It makes what's missing in `demo/media`, redraws the sample app's screens with the product photos, renders `public/previews`, and commits them. Tick *force* to make everything again.

In real projects, the story format films its two opening scenes with Veo (2 to 4 minutes) and falls back to Gemini photos if Veo fails. Set `STORY_VIDEO=0` on the server to use photos only.

## Creator review: the creator on camera

With a Gemini key, the Creator review template films an AI-generated creator with `gemini-omni-1.2-flash` (`GEMINI_VIDEO_MODEL` to change it): one take where she says the whole script to camera (hook, step captions, payoff, closing line) with a pause between lines, plus room b-roll behind the steps and her face in a corner circle. A script too long for one 15-second take goes into a second take of the same woman. Her phone's screen always faces away, so no app UI is ever generated: the real screens are still placed only by the locked layer, and the audit checks them as before (the payoff screen is a card in the corner).

The voiceover is her own voice: the take is split at her pauses and each line is transcribed (`GEMINI_TRANSCRIBE_MODEL`, default `gemini-3.5-flash`). A line is used only if she says it word for word with nothing else on the sound (no music or second voice); the hook and payoff start where she says them, in sync with her lips, and those scenes get the time her pace needs. A line she didn't say cleanly, or one edited later, is read by a similar stock voice. The take itself is always muted. Frames with the creator carry an "AI-generated creator" label.

In the Length and prompt step the person can add one effect, filmed into her opening: **Millennial pause** (a silent, slightly awkward beat to camera before the hook) or **Gen Z shake** (she props the phone up and it wobbles into place before she talks). The app screens never take part.

Music takes are listened to as well: one with singing, a choir or speech is made again.

## Music and voiceover

Every generated video gets an original music bed from a Lyria model and a voiceover from a Gemini speech model, both with the server's `GEMINI_API_KEY`. The voice reads the ad's own copy (hook, each step, payoff, closing line), word for word: it can't add claims, and the music sits under it. In Review, the person picks a music mood and a voice, or turns either off; *Auto* follows the template. A caption edited by hand gets its line made again at the next render, and the video never plays a line made from old text. Without a Gemini key the video is silent.

`GEMINI_TTS_MODEL` and `GEMINI_MUSIC_MODEL` pick other models. **Actions → Probe audio models** tries the key's music and voice models once and keeps what they return on the `media-debug` branch.
