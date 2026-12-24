# Singalong

Sing along to songs on YouTube, record your voice, and change how it sounds. It is free and runs on your own computer.

[![A 15-second tour: paste a link, sing while the lyrics follow, change your voice](docs/singalong.gif)](docs/singalong.mp4?raw=true)

This preview has no sound. [Download the video with sound](docs/singalong.mp4?raw=true).

![The lyrics follow the song while you sing](docs/sing.png)

## What it does

- Plays the song in YouTube's own player, or from an audio file you have.
- Finds the lyrics and moves them with the song.
- Records only your voice, in step with the song.
- Changes your voice afterwards: volume, timing, pitch, auto-tune, reverb, echo and more.
- Keeps everything on your computer. There is no account and no server.

![Changing the voice after recording](docs/edit.png)

## Start it

1. Press the green **Code** button above, then **Download ZIP**, and unzip it.
2. Windows: double-click `start-windows.bat`. Mac: double-click `start-mac.command`.
3. Your browser opens. Chrome or Edge works best. Keep the small black window open while you sing.

[READ-ME.txt](READ-ME.txt) explains each step.

## Good to know

- Some videos may only be played on YouTube itself. Another upload of the song usually works.
- With YouTube you can download only your voice, not the music. The sound of YouTube is never recorded or saved.
- Searching songs by name needs a free key from Google. The app shows how to get it. Pasting links works without a key.

## Privacy and rules

Singalong uses YouTube API Services. By using it you agree to [YouTube's Terms of Service](https://www.youtube.com/t/terms), and [Google's Privacy Policy](https://www.google.com/policies/privacy) applies to what YouTube receives. The app explains under "privacy notes" what stays on your computer and what is sent where.

Singalong is not made or supported by YouTube, Google or LRCLIB.

## For developers

Plain JavaScript, HTML and CSS, with no framework and no build step. The code is in [`app`](app). READ-ME.txt lists what each file does.

Lyrics come from [LRCLIB](https://lrclib.net). The typeface is [Zen Kaku Gothic New](https://fonts.google.com/specimen/Zen+Kaku+Gothic+New).

## Licence

[MIT](LICENSE): you may use, change and share the code for free, as long as you keep the licence text with it. Songs, videos and lyrics belong to their owners and are not part of this licence.
