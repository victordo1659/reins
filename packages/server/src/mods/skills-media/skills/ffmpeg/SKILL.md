---
name: ffmpeg
description: Cut, convert, shrink, join and extract audio or frames from video and sound files with ffmpeg
triggers: [ffmpeg, extract audio, convert video, trim video, make a gif, shrink video, join videos, contact sheet]
---
# ffmpeg

Use your shell. Each command works in PowerShell and bash; quote paths.

Rules:
- First run `ffmpeg -version`. If it is not found, tell the user and stop.
- Never write over the input. Give the output a new name. Use `-n` so ffmpeg refuses to replace a file.
- Put outputs next to the input unless the user names a place.

## Cut
```
ffmpeg -n -ss 00:01:00 -to 00:01:30 -i in.mp4 -c copy cut.mp4
```
`-c copy` is fast but cuts on key frames. Drop it for an exact cut.

## Convert
```
ffmpeg -n -i in.mov out.mp4
ffmpeg -n -i in.wav out.mp3
```

## Extract audio
```
ffmpeg -n -i in.mp4 -vn -ac 1 -ar 16000 audio.wav
ffmpeg -n -i in.mp4 -vn -c:a libmp3lame -q:a 4 audio.mp3
```
16 kHz mono wav is a good input for transcription.

## Shrink
```
ffmpeg -n -i in.mp4 -vf scale=-2:720 -c:v libx264 -crf 28 -preset medium -c:a aac -b:a 96k small.mp4
```
Higher `-crf` means smaller and worse.

## GIF
```
ffmpeg -n -ss 5 -t 4 -i in.mp4 -vf "fps=12,scale=480:-1" out.gif
```

## Join (same codec and size)
Write `list.txt` with one line per file: `file 'a.mp4'`. Then:
```
ffmpeg -n -f concat -safe 0 -i list.txt -c copy joined.mp4
```
If the files differ, convert them to one format first.

## Contact sheet
```
ffmpeg -n -i in.mp4 -vf "fps=1/10,scale=320:-1,tile=4x3" sheet.png
```
One frame every 10 seconds in a 4 by 3 grid.

## Burn in subtitles
```
ffmpeg -n -i in.mp4 -vf "subtitles=subs.srt" burned.mp4
```
Keep `subs.srt` in the current folder. On Windows a path like `C:\x` breaks this filter, so run the command from the folder of the .srt.
