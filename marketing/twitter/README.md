# SaveEZ X (Twitter) brand kit

Everything for the SaveEZ X account: profile picture, header, bio, launch post and thread, and a short promo. Status, 3 December 2026: the SaveEZ contracts are **live on Robinhood Chain mainnet** at https://saveez.app (real money), and the testnet build (test money, no real value) moved to https://testnet.saveez.app. The default header, card and video still say "testnet"; the mainnet versions are ready, and the remaining gate for swapping them in is the legal review (see "At mainnet" below).

## Files

| File | Size on disk | What it is |
|---|---|---|
| `avatar-400.png` | 400 x 400 px, 61 KB | Profile picture. Chartreuse "S" tile centred on ink, clears X's round crop. |
| `avatar-1024.png` | 1024 x 1024 px, 299 KB | Master of the profile picture (sharper upload, other uses). |
| `banner-1500x500.png` | 1500 x 500 px, 122 KB | Header. Ink stage, dot-grid signature, "Stock SIPs, made ez." and the vault line. Text sits clear of the avatar area (bottom left) and the strips phones crop. |
| `promo-card-1200x675.png` | 1200 x 675 px, 170 KB | Image for the launch post. Sample plan card labelled "Sample data", testnet line and the notice line. |
| `banner-mainnet-1500x500.png` | 1500 x 500 px, 121 KB | Same header with "Now live on mainnet" (cobalt dot). **Use only once SaveEZ is live on mainnet.** |
| `promo-card-mainnet-1200x675.png` | 1200 x 675 px, 169 KB | Same card with "Now live on mainnet". **Use only once SaveEZ is live on mainnet.** |
| `promo-video-1280x720.mp4` | 1280 x 720 px, 20 s, 30 fps, H.264 with AAC stereo music, 9.6 MB | The promo video with its music. Plays in Chrome with sound; not yet test-uploaded to X. |
| `promo-video-mainnet-1280x720.mp4` | 1280 x 720 px, 20 s, 30 fps, H.264 with AAC stereo music, 9.6 MB | Same video, end card "Now live on mainnet". **Post only once SaveEZ is actually live on mainnet** (it is, since 3 December 2026; the legal review is still open). |
| `promo-music.wav` | 20 s, 48 kHz stereo, 3.8 MB | The music on its own (original, composed in code, nothing to license). |
| `promo-720x405.gif` | 720 x 405 px, 20 s, 10 fps, 3.8 MB | GIF copy of the promo (no sound: GIFs cannot carry it), for places that do not take video. Under 5 MB, so it also uploads from the phone app. |
| `README.md` | 5 KB | This file. |
| `profile.md` | 3.6 KB | Display name, 3 handle ideas, bio, location, website, pinned post, 5 brand voice rules. |
| `launch-post.md` | 5.4 KB | Launch post, a 6 post thread, alt text, the notice line, and what each claim is checked against. |
| `promo.md` | 3.8 KB | Shot list and on-screen text of the promo, with post copy for it. |
| `source/base.css` | 2.7 KB | Shared colours (copied from web/app/globals.css), font, logo tile, dot grid. |
| `source/avatar.html` | 0.8 KB | Profile picture design. |
| `source/banner.html` | 1.6 KB | Header design. |
| `source/card.html` | 3.9 KB | Promo card design. |
| `source/banner-mainnet.html` | 1.6 KB | Header design, mainnet version. |
| `source/card-mainnet.html` | 4.0 KB | Promo card design, mainnet version. |
| `source/promo.html` | 9.3 KB | The promo video as a frame-by-frame timeline (scene changes on a 120 BPM beat). |
| `source/promo-mainnet.html` | 9.3 KB | The same timeline with the mainnet end card. |
| `source/music.py` | 7.2 KB | Composes the music (Python with numpy) and writes `music.wav` and `music.f32`. |
| `source/render.mjs` | 3.6 KB | Renders an HTML file to PNG (or to video frames) with headless Chrome. No packages. |
| `source/encode.mjs` | 2.5 KB | Turns the frames and the music into the MP4 with Chrome's built-in encoders. |
| `source/encode.html` | 7.5 KB | The page `encode.mjs` runs in Chrome. |
| `source/mp4mux.js` | 4.9 KB | Small MP4 writer used by `encode.html` (video and audio tracks, index at the front, colour tag included). |
| `source/hanken.woff2` | 34.7 KB | Hanken Grotesk, the app's font (SIL Open Font License). |

## How to upload on X

Do these on x.com in a desktop browser (the phone app works too).

1. **Profile picture.** Profile > **Edit profile** > click the camera on the round picture > choose `avatar-1024.png` (or `avatar-400.png`) > **Apply** (keep the zoom at the default so the tile stays centred) > **Save**.
2. **Header.** Profile > **Edit profile** > click the camera on the header > choose `banner-1500x500.png` > **Apply** without zooming > **Save**. Check it on your phone too: the text should be fully visible above your profile picture.
3. **Name, bio, location, website.** Profile > **Edit profile**. Paste from `profile.md`: Name, Bio, Location, Website. **Save**.
4. **Handle.** Settings and privacy > **Your account** > **Account information** > **Username**. Pick one of the handles in `profile.md` that is free.
5. **Launch post.** Click **Post**, paste the launch post from `launch-post.md`, click the image icon and choose `promo-card-1200x675.png` (or the video). After it uploads, click **Add description** (or **+ALT**) and paste the alt text from `launch-post.md`. Post it.
6. **Thread.** Open your launch post, click **Reply**, paste post 1/6, post it. Reply to 1/6 with 2/6, and so on until 6/6. (Or, while writing the launch post, use the **+** button to add each thread post before you post them all together.)
7. **Pin.** On the launch post, click the **...** menu > **Pin to your profile**.
8. **Video.** X takes MP4 with H.264 up to 512 MB and 2 minutes 20 seconds for most accounts, so `promo-video-1280x720.mp4` fits. Upload it like an image in step 5. Use `promo-720x405.gif` only where video is not accepted.

## Must stay true in every post

- Add **"Not investment advice. Not for US persons or restricted countries."** to every post that pitches SaveEZ.
- When a post uses the Robinhood name to describe SaveEZ, add **"SaveEZ is independent and is not affiliated with Robinhood."** (or keep it in the same thread).
- Say "testnet" and "test money, no real value" until mainnet. No return figures, growth rates, price predictions or "guaranteed". No "open source" or "audited". The full list is in `profile.md` (voice rule 5) and `launch-post.md` (claims checked).

## At mainnet

Update the website in the profile, the link in the launch post, the bio and location ("testnet"), and swap in the ready-made mainnet files: `banner-mainnet-1500x500.png` (header), `promo-card-mainnet-1200x675.png` (post image) and `promo-video-mainnet-1280x720.mp4` (video). Do that only after the legal review (docs/LEGAL-REVIEW-PACK.md).

## Re-render

Needs Node (already installed) and Google Chrome at `C:\Program Files\Google\Chrome\Application\chrome.exe`. No packages to install. Open PowerShell in the `source` folder:

```powershell
cd C:\SaveEz\marketing\twitter\source
```

Images (edit the `.html` file first if you want to change text):

```powershell
node render.mjs still avatar.html ..\avatar-1024.png 1024 1024
```

```powershell
node render.mjs still banner.html ..\banner-1500x500.png 1500 500
```

```powershell
node render.mjs still card.html ..\promo-card-1200x675.png 1200 675
```

The 400 px avatar is the 1024 master scaled down (any image editor, or Python with Pillow).

Video (takes about 5 minutes; the first command writes 600 frames into `source\frames`, the second composes the music, the third puts frames and music together into the MP4):

```powershell
node render.mjs frames promo.html frames 1280 720 20 30
```

```powershell
python music.py
```

```powershell
node encode.mjs ..\promo-video-1280x720.mp4 av
```

Delete the `source\frames` folder, `source\music.wav` and `source\music.f32` afterwards. The GIF was made from the same frames with Python and Pillow (every third frame, scaled to 720 x 405).
