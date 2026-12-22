# Android APK builds and 1.3.0 releases

See [the three Android editions](ediciones.md) for package IDs, native permissions, build commands, and backup instructions. Source code for **Libre** and **Local** (and the community repository) is available to read and study at [github.com/Nick0oo/rencash](https://github.com/Nick0oo/rencash) under the [Elastic License 2.0](../LICENSE).

## Official 1.3.0 releases vs. local test builds

**Do not confuse local test/preview builds with official signed APKs.**

Official **1.3.0** APKs are all signed with the **same official Rencash release certificate** (`d3b25830b0aa46bec90c042aec7151fd65706671f19f0a5c85a7e7a9d2f695a6`) and published with matching checksums at [SHA256SUMS.txt](https://rencash-android.pages.dev/SHA256SUMS.txt):

- **Libre** (free for own use · Android 8.0 / API 26+): `https://rencash-android.pages.dev/Rencash-Libre.apk`
- **Local** (free for own use · Android 7.0 / API 24+): `https://rencash-android.pages.dev/Rencash-Local.apk`
- **Pro** (exclusively paid, managed by Rencash · Android 7.0 / API 24+): `https://rencash-android.pages.dev/Rencash.apk`

Official **Pro** points directly to `https://rencash.nico-salas2205.workers.dev` with **no server URL setup**. It requires manual commercial activation by Rencash via [WhatsApp](https://wa.me/573138467773); accounts are created with an invitation/activation code provided by the Rencash team, email, and phone number. Factus Pay supports live payments in production. Check [which environment the app uses](ediciones.md#pagos-reales-y-pruebas) before taking a payment. WhatsApp templates are under review.

Local builds written to `dist/android/rencash-preview.apk` or `dist/android/rencash-*.apk` use Expo's debug signing key and are **test builds only**.

## Install a local test build

Copy `rencash-preview.apk` (or `rencash-libre.apk` / `rencash-local.apk` / `rencash-pro.apk`) to your Android phone and open it. If Android prompts you to allow installs from the app that opened the APK, enable that permission to finish installing. With USB debugging enabled, you can also install or update it using ADB.

```sh
adb install -r dist/android/rencash-preview.apk
```

The default preview build targets Android 7.0 (API 24) or newer. Libre requires Android 8.0 (API 26) or newer. Use the web client on the same origin for a self-hosted installation.

## Build locally

Install Node.js 22.13+ or 24.3+, pnpm, and JDK 17 or 21. In the [Android SDK Manager](https://developer.android.com/studio/intro/update#sdk-manager), install the Android SDK, Platform-Tools, and the following SDK packages.

- Android SDK Platform 37.0
- Android SDK Build-Tools 36.0.0 and 37.0.0
- NDK (Side by side) 27.1.12297006
- CMake 3.31.6 on Windows, or CMake 3.22.1 on macOS and Linux

Set `JAVA_HOME` to your JDK and `ANDROID_HOME` to your Android SDK. If you use the Android command-line tools, you can [install those SDK packages with `sdkmanager`](https://developer.android.com/tools/sdkmanager) using their identifiers.

```sh
sdkmanager "platforms;android-37.0" "build-tools;36.0.0" "build-tools;37.0.0" "ndk;27.1.12297006" "platform-tools"
```

Install CMake with `sdkmanager "cmake;3.31.6"` on Windows or `sdkmanager "cmake;3.22.1"` on macOS and Linux.

Run these commands at the repository root.

```sh
pnpm install --frozen-lockfile
pnpm android:apk
```

The default build writes `dist/android/rencash-preview.apk` with the application ID `com.rencash.app`. The first run downloads Gradle and native dependencies. Subsequent runs reuse the local Gradle cache. The build embeds the app bundle, so it runs without Metro or Expo Go.

The script generates the `android/` directory on the first run. After changing the Expo app config, icons, or native dependencies, move the generated `android/` directory aside and run the build again.

Enable Windows long paths before building on Windows. The script selects CMake 3.31.6 for that build so its bundled Ninja can use long paths. [Expo troubleshooting for Windows paths](https://docs.expo.dev/troubleshooting/windows-long-paths/)

Official Pro builds connect directly to `https://rencash.nico-salas2205.workers.dev`. A customer with a pre-existing account can activate it during sign-in using the code issued for their email. The web app uses the origin it was opened from.

Local preview builds use Expo's bundled debug signing key for sideloading. Use the private official release signing key for production distribution. [Expo local production builds](https://docs.expo.dev/guides/local-app-production/)

## Publish the signed APK separately

When building local previews, open `dist/android/ediciones.md` for local test links and SHA-256 checksums. Keep development/debug signatures completely out of public releases.

The release orchestrator publishes and verifies the signed official files **before** publishing the website or enabling public download links. After verifying that all three production APKs share the same official release signer and have the expected application IDs (`com.rencash.app`, `com.rencash.local`, `com.rencash.libre`), prepare the download site with the signed files in Pro, Local, Libre order:

```sh
node scripts/android-download.mjs path/to/pro.apk path/to/local.apk path/to/libre.apk
```

Deploy only the printed folder to the dedicated Cloudflare Pages project with `pnpm exec wrangler pages deploy <folder> --project-name <project> --branch main`. The public paths for release 1.3.0 are:

- `/Rencash.apk` (Pro, Android 7+)
- `/Rencash-Local.apk` (Local, Android 7+)
- `/Rencash-Libre.apk` (Libre, Android 8+)
- `/SHA256SUMS.txt`

Verify each HTTP response, signature, and SHA-256 checksum **before** publishing the website. Passing only the Pro file preserves the previous single-edition packaging mode. Deploying that folder replaces all files served by the download site.
