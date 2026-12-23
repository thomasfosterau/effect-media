Small videos, committed so that the tests read what real software writes:

- `chromium.webm`, `chromium.mp4`: recorded by `MediaRecorder` in Chromium, which leaves the duration out.
- `android.mp4`, `fragmented.mp4`, `tagged.webm`: written by FFmpeg with a creation time, the first two with a location in a `loci` box. `android.mp4` is turned by its matrix, as a phone does.
- `ios.mov`: the same from FFmpeg, with an iPhone's metadata keys, user data and XMP added by ExifTool.
