---
name: subtitles
description: "Make subtitles for a video or sound file: transcribe it with timings, save an .srt next to it, and burn it in if asked"
triggers: [subtitles, captions, srt file, add subtitles, burn subtitles, transcribe video]
---
# subtitles

1. Find the file. If it is a video, you can pass it as is: the transcribe tool takes audio or video. If it fails, extract the sound with the ffmpeg skill.
2. Call the `transcribe` tool with `path` and `srt: true`. Add `lang` if the user said the language. If the tool is not loaded, find it with `reins_find`.
3. If the answer says the row gave no timings, tell the user. Do not invent times.
4. Save the SRT text next to the video with the same name and `.srt` (`talk.mp4` gives `talk.srt`). Do not replace an existing file; ask first.
5. Burn it in only when the user asks for a video with the words on it. Follow the "Burn in subtitles" part of the ffmpeg skill: load it, and run the command from the folder of the .srt. The output gets a new name such as `talk.subs.mp4`.
6. Tell the user the paths you made.

A long transcript may come back as a head and a file. Use the file.
