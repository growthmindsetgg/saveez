# SaveEZ 20 second promo

Rendered file: `promo-video-1280x720.mp4` (H.264, 1280x720, 30 fps, 20 seconds, with music: AAC stereo, 48 kHz). A GIF copy, `promo-720x405.gif` (720x405, 10 fps, 3.8 MB, no sound), is there for places that do not take video.

## Two versions

| File | End card says | When to use it |
|---|---|---|
| `promo-video-1280x720.mp4` | "Live on testnet · test money, no real value" (amber dot) | With posts about the testnet (https://testnet.saveez.app). |
| `promo-video-mainnet-1280x720.mp4` | "Now live on mainnet" (cobalt dot, the app's mainnet colour) | **Only on launch day or later**, once the SaveEZ contracts are deployed on Robinhood Chain mainnet and the legal review is done. The contracts went live on mainnet on 3 December 2026; the legal review is still open (docs/MAINNET-READINESS.md). |

Everything else (scenes, music, timing) is the same in both. The mainnet post must still carry the notice line and, if it names Robinhood, the not-affiliated line.

## Music

An original 20 second track, composed in code for this video (`source/music.py`). No samples and no stock music, so there is nothing to license. The track on its own is `promo-music.wav`.

- Calm and warm: soft pads, light plucked notes, a quiet kick and shaker, a bell on the logo. 120 beats per minute, in D major.
- Tuned to the picture: every scene change lands on a beat with a new chord (D, B minor, G, E minor, A, back to D on the end card). The headline, each ticker chip, the SPY pick, every dot in the plan and each feature row get their own note, so the dots "play" a rising line as they fill.
- The beat drops out on the end card and the track fades over the last 1.4 seconds.
- Every message is still on screen, so the video works with the sound off too (most people scroll X muted).

## Look

Ink stage (the app's `--rail` colour), the faint dot grid drifting very slowly, Hanken Grotesk, chartreuse only as light on ink (logo tile, filled plan dots, small markers). Motion is a short fade and a 14px rise per line, nothing flashy. No number is hidden or delayed by motion: the counter always matches the dots. The end card carries the testnet line ("Live on testnet · test money, no real value").

## Shot list

| # | Time | Picture | On-screen text |
|---|---|---|---|
| 1 | 0.0 to 3.5 s | The logo tile and wordmark are on screen from the first frame (the first frame is X's thumbnail). The promise rises in under them. | **SaveEZ** / **Stock SIPs, made ez.** |
| 2 | 3.5 to 7.5 s | A row of five ticker chips (text only, no company logos). SPY lights up as the pick. A pill shows the plan. | **Pick a stock token.** / NVDA · SPY · AAPL · GOOGL · SPCX / *Choose an amount and how often.* / **$50 · every Friday · 52 buys** |
| 3 | 7.5 to 11.5 s | A plan card marked **Sample data**. 52 dots fill one by one up to 12 (one per half beat), the next dot shown as a ring. The count updates with each dot. | **Each dot is one buy.** / SPY plan, $50 every Friday · 52 buys / **12 of 52 buys**, next Fri 9:00 |
| 4 | 11.5 to 14.5 s | A dark vault tile with a small chartreuse light. | **It lands in your own vault.** / *No admin can take your money.* / *Buys you switch on run on schedule, within your limits.* |
| 5 | 14.5 to 17.5 s | Three rows rise in one after another. | **There is more.** / **Borrow against stock on Morpho**: 5 stock tokens. No repayment date. Loans can be liquidated. / **Payroll that can invest a share of pay**: Each employee chooses. It is optional. / **An agent API for AI agents**: Returns unsigned transactions. Never holds keys. |
| 6 | 17.5 to 20.0 s | End card: logo, promise, network chip, notice line. | **SaveEZ** / **Stock SIPs, made ez.** / Live on testnet · test money, no real value (mainnet version: Now live on mainnet) / *Not investment advice. Not for US persons or restricted countries.* |

## Why it says what it says

- "Pick a stock token", not a company name or logo: the video never uses the Robinhood name, so it needs no "not affiliated" line on screen. The post that carries the video does (see `launch-post.md`).
- The plan numbers are labelled **Sample data**, as the app's landing page does.
- "No admin can take your money" comes with the keeper exception on the same screen (docs/LEGAL-REVIEW-PACK.md 8.0 item 4).
- Borrowing says "No repayment date. Loans can be liquidated.", not "never forced to repay" (8.0 item 2).
- No returns, growth rates, prices or "guaranteed" anywhere.

## Post copy for the video

Use the launch post from `launch-post.md` and the video alt text there. If you post the video on its own later:

```
Stock SIPs, made ez. Pick a stock token, set a recurring buy, and watch each buy land in your own vault.

Live on testnet with test money: https://testnet.saveez.app

Not investment advice. Not for US persons or restricted countries.
```

(230 characters, the link counts as 23)

## Re-rendering

The video is built from `source/promo.html` (a timeline that `source/render.mjs` steps through frame by frame in headless Chrome), then encoded with the music to an H.264 and AAC MP4 by `source/encode.mjs` (Chrome's built-in WebCodecs encoders and a small MP4 writer, `source/mp4mux.js`). See `README.md`.
