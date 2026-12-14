# Android preview APK

## Install

Copy `rencash-preview.apk` to your Android phone and open it. If Android prompts you to allow installs from the app that opened the APK, enable that permission to finish installing Rencash. With USB debugging enabled, you can also install or update it using ADB.

```sh
adb install -r dist/android/rencash-preview.apk
```

The APK runs as a standalone app on Android 7.0 (API 24) or newer. On first launch, enter the HTTPS origin of your Rencash server under **Conecta tu servidor**. You can change it later from the sign-in screen.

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

The build writes `dist/android/rencash-preview.apk` with the application ID `com.rencash.app`. The first run downloads Gradle and native dependencies. Subsequent runs reuse the local Gradle cache. The build embeds the app bundle, so it runs without Metro or Expo Go.

The script generates the `android/` directory on the first run. After changing the Expo app config, icons, or native dependencies, move the generated `android/` directory aside and run the build again.

Enable Windows long paths before building on Windows. The script selects CMake 3.31.6 for that build so its bundled Ninja can use long paths. [Expo troubleshooting for Windows paths](https://docs.expo.dev/troubleshooting/windows-long-paths/)

The server field starts empty. The app saves the HTTPS origin on the device only after a successful connection. Updating the APK keeps the selected server. The web app uses the origin it was opened from.

This preview uses Expo's bundled debug signing key for sideloading. Use a private release signing key for production distribution. [Expo local production builds](https://docs.expo.dev/guides/local-app-production/)

## Publish the signed APK separately

After verifying your production signature, run `node scripts/android-download.mjs path/to/Rencash.apk`. Deploy only the printed folder to a dedicated Cloudflare Pages project with `pnpm exec wrangler pages deploy <folder> --project-name <project> --branch main`. This serves `/Rencash.apk` and `/SHA256SUMS.txt` together. It does not host the merchant API.
