import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const android = join(root, 'android')
const windows = process.platform === 'win32'
const env = { ...process.env, EXPO_NO_DOTENV: '1', NODE_ENV: 'production' }

if (windows && !env.ANDROID_HOME && !env.ANDROID_SDK_ROOT && env.LOCALAPPDATA) {
  env.ANDROID_HOME = join(env.LOCALAPPDATA, 'Android', 'Sdk')
}
if (env.JAVA_HOME) {
  env.JAVA_HOME = resolve(env.JAVA_HOME)
}

function run(command, args, cwd) {
  const child = spawnSync(command, args, { cwd, env, stdio: 'inherit' })
  if (child.error) throw child.error
  if (child.status !== 0) {
    throw new Error(`${command} failed with ${child.signal ?? `exit code ${child.status}`}.`)
  }
}

try {
  const expo = join(root, 'node_modules', 'expo', 'bin', 'cli')
  if (!existsSync(expo)) throw new Error('Run pnpm install --frozen-lockfile first.')

  if (!existsSync(android)) {
    // Expo prebuild can rewrite the starter scripts and dependency ranges.
    const manifestPath = join(root, 'package.json')
    const manifest = readFileSync(manifestPath)
    try {
      run(process.execPath, [expo, 'prebuild', '--platform', 'android', '--no-install'], root)
    } finally {
      if (!readFileSync(manifestPath).equals(manifest)) writeFileSync(manifestPath, manifest)
    }
  }

  if (windows) {
    // CMake 3.31.6 ships with a Ninja version that supports Windows long paths.
    env['ORG_GRADLE_PROJECT_android.cmakeVersion'] ??= '3.31.6'
    run('cmd.exe', ['/d', '/c', '.\\gradlew.bat', ':app:assembleRelease'], android)
  } else {
    run('sh', ['./gradlew', ':app:assembleRelease'], android)
  }

  const apk = join(root, 'dist', 'android', 'rencash-preview.apk')
  mkdirSync(dirname(apk), { recursive: true })
  copyFileSync(join(android, 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk'), apk)
  console.log(`\nAPK ready at ${apk}`)
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
