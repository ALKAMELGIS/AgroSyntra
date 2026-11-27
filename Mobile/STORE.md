# Google Play and App Store: what to submit

## Google Play (the Android app, `Mobile/android`, flavour `store`)

**Build.** Repository secrets: `ANDROID_UPLOAD_KEYSTORE_B64` (base64 of the upload `.jks`), `ANDROID_UPLOAD_STORE_PASSWORD`,
`ANDROID_UPLOAD_KEY_ALIAS`, `ANDROID_UPLOAD_KEY_PASSWORD`, `AGS_APP_URL` (the https address of the web app). Then
Actions ▸ Android APK ▸ Run workflow: the `play` job leaves `agrosyntra-play-aab` (an `.aab`) as a private artifact.
Create the upload key once (`keytool -genkeypair -v -keystore upload.jks -keyalg RSA -keysize 2048 -validity 10000
-alias upload`), keep it outside the repository, and turn on Play App Signing in Play Console.

The store build: targets API 36 (required since 31 Aug 2026), https only, always opens `AGS_APP_URL` (no address
discovery), predictive back (Android 16), edge to edge with the system bars handled. It sells nothing: plans, credit
packs and pay links are hidden in the app (`lib/storeApp.ts`, user agent `AgroSyntraAndroid/…`).

**Store listing.** App name "AgroSyntra"; category Business (or Productivity); contact email = the privacy email.
Graphics: icon 512 × 512 PNG, feature graphic 1024 × 500, at least 2 phone screenshots (1080 × 1920 or larger, 9:16),
and 7- and 10-inch tablet screenshots (the app supports tablets).

**Policy links.** Privacy policy: `<site>/privacy`. Account deletion (Data safety ▸ Data deletion):
`<site>/privacy#delete-account` (in-app path: Settings ▸ Account ▸ Delete account).

**Data safety form** (matches the privacy policy; update both together):

| Data type | Collected | Shared | Optional | Purpose |
|---|---|---|---|---|
| Name, email address | yes | no | no | Account management, app functionality |
| User IDs | yes | no | no | Account management |
| Phone number (WhatsApp) | yes | yes (Meta / Twilio, to deliver the message) | yes | App functionality (alerts) |
| Precise location | yes (only when the user asks, never in the background) | no | yes | App functionality |
| Photos | yes (saved scouting photos) | no | yes | App functionality |
| Files and docs (uploads) | yes | no | yes | App functionality |
| Purchase history | yes | no | no | App functionality (invoices; payment is on the web) |
| App interactions, crash logs, diagnostics | yes | yes (Sentry, if on) | no | Analytics of failures, app functionality |
| Other user-generated content (advisor questions) | yes | yes (Anthropic / Google, to answer) | yes | App functionality |

Data is encrypted in transit: yes. Users can request deletion: yes (in the app and at the link above). Not sold. Field
coordinates sent to imagery and weather providers are not personal data on their own, but declare "Approximate location
— shared — app functionality" if Play's reviewer asks.

**Content rating.** Questionnaire: utility / productivity, no user-to-user public content, no ads, no gambling.
**Ads:** none. **Target audience:** 18+. **Government app:** no. **Financial features:** none.
**Permissions to justify:** location (find the user in a field, place scouting notes), camera (scouting photos, plant
check); no background location.

## Apple App Store

There is no iOS app to submit yet: `Mobile/flutter` has never been compiled and has no `ios/` project, and a
wrapper that only shows the website is usually refused (guideline 4.2, minimum functionality). The way in is the Flutter
field app (native map, GPS scouting, camera, plant check on the device), built on a Mac with Xcode. When it is
submitted:

- it must not sell plans or credits, nor link out to buy them (3.1.1 / 3.1.3); it may let paying organisations sign in;
- if it lets people create an account it must also delete one (5.1.1(v)): call `POST /api/v1/auth/me/delete`;
- usage strings for location, camera and photos (see `flutter/README.md`), a privacy policy URL, and the App Privacy
  answers that match the table above;
- a demo account for the reviewer (not the owner's password).
