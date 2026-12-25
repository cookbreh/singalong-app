# Singalong

Sing along to songs on YouTube, record your voice, and hear it with the song. It is free and runs in your browser.

**[Open Singalong](https://cookbreh.github.io/singalong-app/)** in Chrome or Edge, or [run it on your own computer](#run-it-on-your-own-computer).

[![An 18-second tour: paste a link, sing while the lyrics follow, sing together with a phone, listen to yourself, and the next song comes by itself](docs/singalong.gif)](https://cookbreh.github.io/singalong-app/docs/singalong.mp4)

This preview has no sound. [Watch it with sound](https://cookbreh.github.io/singalong-app/docs/singalong.mp4).

![The lyrics follow the song while you sing](docs/sing.png)

## What it does

- Plays the song in YouTube's own player, or from an audio file you have.
- Finds the lyrics and moves them with the song.
- Makes the video small and gives its room to the lyrics, if you tick "Mostly lyrics".
- Asks for a few taps when the lyrics have no line times: one on each line with a dot. Then they follow the song.
- Or finds the line times itself by listening to the song once while it plays, in Chrome and Edge on a computer, if you turn that on.
- Or by listening to your singing, in any browser. It was tested with songs in German, English, French and Spanish, and with spoken Serbian, Croatian and Bosnian.
- Takes the link of a whole YouTube playlist: its songs come one after the other.
- Shows more songs by the same singer and similar ones, also while a song plays. A plus puts one on the list of next songs.
- Offers three more songs after each song. The first one starts by itself if you don't press anything.
- Records the next song with one click: "Sing now" opens it and records from the first second.
- Records only your voice, in step with the song.
- Films you while you sing, with your webcam or your phone: scan a QR code, and the computer shows live what the phone sees. In a duet, the phone can film too.
- Adds a second voice, so two people can sing one song.
- Sings duets with a phone in the same room: scan a QR code, and the phone shows the lyrics and records the second voice. It can also add songs and start them.
- Party mode: type in who is playing, sing three rounds, and get points for lines that begin in time. The app only listens, on your own computer, and records nothing.
- Plays the song on a TV, with large lyrics: open a page in the TV's browser, scan its code with your phone or type four letters on your computer. There you choose the songs.
- Afterwards you set how loud your voice and the music are, and move your voice if it is early or late.
- Brings a song from YouTube into Singalong with one click: with the button "Sing this" in your bookmarks bar, or as a small browser extension.
- Saves your voice, or your video with your voice, as one file, and helps you send it to WhatsApp, Instagram or TikTok.
- Keeps your recordings on your computer. There is no account.
- Saves every second while you record. If the browser closes, what you sang until then is in the list at the next start.
- Copies your recordings to your other device: scan a QR code, and phone and computer send each other what is missing.

![Listening to the recording, with the lyrics, its volume and timing](docs/edit.png)

## Run it on your own computer

1. Press the green **Code** button above, then **Download ZIP**, and unzip it.
2. Windows: double-click `start-windows.bat`. Mac: double-click `start-mac.command`.
3. Your browser opens. Chrome or Edge works best. Keep the small black window open while you sing.

[READ-ME.txt](READ-ME.txt) explains each step.

## Good to know

- Some videos may only be played on YouTube itself. Another upload of the song usually works.
- With YouTube you can download only your voice, not the music. Use headphones: with loudspeakers, the microphone would record YouTube's sound too, and YouTube doesn't allow that.
- On a TV: press "TV". If the TV has no browser or an old one, connect the laptop with an HDMI cable, or cast the tab from Chrome (Mac: Screen Mirroring, Windows: Win+K). Open a song and press "Big screen". "Layout" there changes the size of the video and the lyrics. The buttons hide while the song plays: move the mouse or tap, and they are back. Sing for fun there, and record with headphones, because the microphone would record the TV's sound too.
- When Singalong listens to a song to find its line times, it only hears it. The sound is not kept, not sent anywhere, and never put into a recording or a download.
- A video holds your picture and your voice, not the music: with headphones, the microphone hears only you. It stays in the browser that made it, like the recordings. Only a phone that films for the computer sends its video there, directly and encrypted, and keeps nothing.
- A duet with a phone, or a phone as the camera, works in a normal home Wi-Fi. Many guest and hotel networks keep devices apart, so it can't work there.
- Searching songs by name needs a free key from Google. The app shows how to get it. Pasting links works without a key.

## Privacy and rules

Singalong uses YouTube API Services. By using it you agree to [YouTube's Terms of Service](https://www.youtube.com/t/terms), and [Google's Privacy Policy](https://www.google.com/policies/privacy) applies to what YouTube receives. The app explains under "privacy notes" what stays on your computer and what is sent where.

If you let Singalong listen to a song, the page hears the sound of its own tab while the song plays, only to find when each line is sung. The sound is not kept and not sent anywhere. This works in Chrome and Edge on a computer, and your browser asks you before each song. Recordings still hold only your voice.

Singalong is not made or supported by YouTube, Google or LRCLIB.

## For developers

Plain JavaScript, HTML and CSS, with no framework and no build step. The code is in [`app`](app), and the browser extension in [`extension`](extension) (`app/singalong-button.zip` holds the same files). READ-ME.txt lists what each file does. `node --test` in the main folder runs the tests, and also checks that the version number is the same in all files.

The line finder uses NVIDIA's multilingual FastConformer speech model, in the int8 ONNX version made by the [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) project. The model is not part of this repository: your browser downloads it from [Hugging Face](https://huggingface.co/cqwerity/nemo-fastconformer-ctc-int8), where it is offered under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). It runs with [ONNX Runtime Web](https://github.com/microsoft/onnxruntime) ([MIT](app/ort-LICENSE.txt)).

In a duet, phone and computer talk directly (WebRTC). Public [Nostr](https://nostr.com) relays only pass on the first, encrypted notes. Only for a TV that allows no direct connection they also pass on the title, the lyrics and the buttons, encrypted with a key that both devices make anew. They are signed with [noble-secp256k1](https://github.com/paulmillr/noble-secp256k1) (MIT, licence in [`app/schnorr.js`](app/schnorr.js)).

Lyrics come from [LRCLIB](https://lrclib.net). The typeface is [Finlandica](https://github.com/HelsinkiTypeStudio/Finlandica) ([SIL Open Font License](app/finlandica-LICENSE.txt)), in its Latin and Cyrillic letters.

## Licence

[MIT](LICENSE): you may use, change and share the code for free, as long as you keep the licence text with it. Songs, videos and lyrics belong to their owners and are not part of this licence.
