# Zen (native)

Native iOS and Android app for Zen, built with Expo / React Native and native SwiftUI controls
(Liquid Glass on iOS 26+).

Sign in has exactly two ways in:

- **Google**, checked by our server against Google's ID token keys.
- **Phone number**, with a one-time code delivered through **Telegram Gateway**
  ([gateway.telegram.org](https://gateway.telegram.org)).

Email + password, sign up, and Apple sign in are gone.

## What is in the repo

| Path | What it is |
| --- | --- |
| `App.tsx`, `src/` | The app. `src/AuthScreen.tsx` is the start screen, `src/PhoneAuth.tsx` is the phone flow, `src/auth.tsx` holds the session in expo-secure-store. |
| `server/` | Auth API: Node + TypeScript + Fastify. `POST /auth/phone/start`, `POST /auth/phone/verify`, `POST /auth/google`, `GET /auth/me`. |
| `eas.json` | `preview` profile builds an installable APK. `production` profile builds for the stores. |
| `codemagic.yaml` | `ios-unsigned` workflow: unsigned IPA on a Mac, no Apple account needed. |

## Run it

App:

```bash
npm install
cp .env.example .env      # fill in the Google client IDs and the API URL
npx expo start
```

Server:

```bash
cd server
npm install
cp .env.example .env      # fill in SESSION_SECRET at least
npm run dev               # http://localhost:8787
```

With no Telegram token the server runs in **dev mode** and prints the code to its log:

```
[zen-auth][dev] code 123456 for +14155550123 (expires in 300s)
```

The code screen also shows that code as a small dev hint while the server is in dev mode.

## How phone sign in works

1. The app sends the country code and the number to `POST /auth/phone/start`.
2. The server builds E.164, applies the rate limits, makes a 6-digit code and asks Telegram Gateway
   to deliver it (`sendVerificationMessage`, with our own `code`, `ttl` = 300 s).
3. The app shows the code screen: resend timer, "change number", expiry countdown.
4. `POST /auth/phone/verify` checks the code, deletes it, and answers with a session JWT.
5. The app stores the session in expo-secure-store and opens the chat.

Limits (in `server/src/codes.ts`): codes die after 5 minutes, 5 attempts per code, one send per
number per 60 seconds, 5 sends per number per hour.

## What the owner must do

### 1. Telegram Gateway

The account owner must do this. I cannot create the account or the token.

1. Open <https://gateway.telegram.org> and log in with your own Telegram phone number
   (Telegram asks you to confirm in the app).
2. Open **Settings → API token** and copy the token.
3. Add credit (TON) to the account. Sending a code costs money after the free checks.
4. Put the token in `server/.env`:

   ```
   TELEGRAM_GATEWAY_TOKEN=<the token>
   TELEGRAM_GATEWAY_MODE=gateway
   ```

5. Restart the server and open `GET /health`. It must answer `"telegramMode":"gateway"`.

The server logs an error if production starts without a token, because dev mode would write codes
into the production log. A number without Telegram gets
`PHONE_NUMBER_NOT_REGISTERED` from Telegram; the app shows "That number has no Telegram account yet."

### 2. Google Cloud console

1. Open <https://console.cloud.google.com> and pick (or create) the Zen project.
2. **APIs & Services → OAuth consent screen**: type External, app name `Zen`, your support email,
   scopes `openid`, `email`, `profile`. Publish the app before public release.
3. **APIs & Services → Credentials → Create credentials → OAuth client ID**, three times:
   - **Web application** — name `Zen web`. Authorized redirect URIs:
     `https://auth.expo.io/@<your-expo-username>/zen-native` (only needed for Expo Go) and
     `https://<your-auth-server>/auth/google/callback`.
   - **iOS** — bundle ID `ai.zen.app`. The app returns through
     `com.googleusercontent.apps.<ios client id>:/oauthredirect`, so keep that reversed client ID
     in `ios.infoPlist.CFBundleURLSchemes`.
   - **Android** — the app returns through `ai.zen.app:/oauthredirect` (already in `scheme`).
     Package `ai.zen.app`, plus the SHA-1 of the signing key. Get it with
     `eas credentials -p android` (or `cd android && ./gradlew signingReport`). Add one Android
     client per key (debug and release keys are different).
4. Copy the client IDs:

   ```
   # .env (app)
   EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID=...apps.googleusercontent.com
   EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID=...apps.googleusercontent.com
   EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID=...apps.googleusercontent.com

   # server/.env
   GOOGLE_CLIENT_IDS=<web id>,<ios id>,<android id>
   ```

5. In `app.json`, replace `REPLACE_WITH_IOS_CLIENT_ID` in `ios.infoPlist.CFBundleURLTypes` with the
   iOS client ID **reversed** (for example `com.googleusercontent.apps.123456-abcdef`). This is the
   URL scheme Google uses to come back to the app.

### 3. Supabase (keeps the chats working)

The chat screen still reads threads from Supabase. The session JWT must be one Supabase accepts, and
the user must exist there, so set:

```
SUPABASE_URL=https://<project>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<service role key>
SUPABASE_JWT_SECRET=<project JWT secret>
```

- Dashboard → Project settings → API: project URL and `service_role` key.
- Dashboard → Project settings → JWT keys: the JWT secret (legacy HS256 secret).
- Email sign in must stay enabled in Supabase only if you keep the web app.

When `SUPABASE_JWT_SECRET` is set, the server signs sessions with it. Then Supabase Row Level
Security (`auth.uid()`) and the Zen web backend `/api/chat` both accept the token. Without it, sign in
still works but chats stay empty.

## Builds

### Android APK (installable)

EAS cloud build (needs an Expo account, `eas login`):

```bash
npm install -g eas-cli
eas build -p android --profile preview
```

The `preview` profile uses `"buildType": "apk"`, so the result installs with `adb install Zen.apk`.

A local build was made with Gradle in this workspace: `builds/Zen-preview.apk` (26 MB,
package `ai.zen.app`, version 1.0.0). It is signed with the default Android debug key, so it installs
for testing but cannot go to Google Play. That debug key has SHA-1
`5E:8F:16:06:2E:A3:CD:2C:4A:0D:54:78:76:BA:A6:F3:8C:AB:F6:25` — add it to the Android OAuth client
in Google Cloud console to test Google sign in with this file.

Local build (needs JDK 17 and the Android SDK):

```bash
npx expo prebuild -p android
cd android && ./gradlew assembleRelease
# android/app/build/outputs/apk/release/app-release.apk
```

Pushing to `main` also runs `.github/workflows/build.yml`, which builds an APK and an unsigned IPA
and publishes them to the `builds` branch.

### iOS IPA

An installable IPA needs Apple signing (certificate, provisioning profile, App Store Connect app).
Only the account owner can do that.

```bash
eas build -p ios --profile production
```

For an unsigned IPA on Codemagic, use the `ios-unsigned` workflow in `codemagic.yaml` and start it
from the Codemagic UI on `main`. It needs no Apple account and no certificates.

Or locally, after `npx expo prebuild -p ios && cd ios && pod install`:

```bash
xcodebuild -workspace Zen.xcworkspace -scheme Zen -configuration Release \
  -archivePath build/Zen.xcarchive archive
xcodebuild -exportArchive -archivePath build/Zen.xcarchive \
  -exportOptionsPlist ExportOptions.plist -exportPath build/ipa
```

I cannot sign an IPA in a Linux workspace.

## Tests

```bash
cd server && npm test        # 8 tests: wrong code, expired code, attempts, resend limit, unknown request
npm run typecheck            # app typecheck (npm run typecheck in server/ for the server)
```
