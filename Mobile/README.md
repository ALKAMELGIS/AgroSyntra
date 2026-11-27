# Mobile

| Folder | What |
|---|---|
| [`android/`](android) | The Android app: a WebView of the web app that finds the server by itself (it reads the address the computer or the cloud server announces on the channel in `channel.txt`). Built by `.github/workflows/android.yml`, which also builds the landing page into the app (`assets/site`), so it opens at once even when no server is reachable; its links into the app wait for the server. |
| [`flutter/`](flutter) | The Flutter field app for Android and iOS: see its README. |

Publishing to Google Play / the App Store: [`STORE.md`](STORE.md).
