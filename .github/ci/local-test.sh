#!/usr/bin/env bash
# Trusted exact-commit Mac lane. No Play credentials, real devices or user data.
set -euo pipefail
umask 077

# The central request remains exact-SHA and owner-authorized. This status is
# supplemental; hosted selection remains authoritative for all product gates.
# An explicitly requested full host repeat is a stronger diagnostic mode.
profile="${AURA_MAC_PROFILE:-complementary}"
case "$profile" in
  complementary|full) ;;
  *) echo "::error::Unsupported Aura Mac profile" >&2; exit 2 ;;
esac
echo "AURA_MAC_PROFILE $profile"

[[ "$(uname -s)" == Darwin && "$(uname -m)" == arm64 ]] || {
  echo "::error::Aura Mac CI requires macOS ARM64"; exit 2;
}
[[ -n "${RUNNER_TEMP:-}" && -d "$RUNNER_TEMP" &&
   -n "${GITHUB_WORKSPACE:-}" && -d "$GITHUB_WORKSPACE" &&
   "$(pwd -P)" == "$(cd "$GITHUB_WORKSPACE" && pwd -P)" ]] || {
  echo "::error::Expected central runner checkout and temporary directory"; exit 2;
}
[[ "${SOURCE_REPO:-}" == daniele21/personal-budget &&
   "${SOURCE_SHA:-}" =~ ^[0-9a-f]{40}$ &&
   "$(git rev-parse HEAD)" == "$SOURCE_SHA" ]] || {
  echo "::error::Source identity mismatch"; exit 2;
}
[[ "$(node --version)" == v22.* && -x "${JAVA_HOME:-}/bin/java" ]] || {
  echo "::error::Node 22 and JDK 21 must be provisioned by central CI"; exit 2;
}
"$JAVA_HOME/bin/java" -version 2>&1 | grep -Eq 'version "21([."-])' || {
  echo "::error::Wrong JDK"; exit 2;
}

# A disposable clone keeps generated assets, credentials, signing files and
# untracked files out of the reused central checkout and the user's home.
scratch="$(mktemp -d "$RUNNER_TEMP/aura-ci.XXXXXXXX")"
cache=""
cleanup() {
  result=$?
  trap - EXIT
  if [[ -n "$cache" ]]; then
    node "$scratch/source/.github/ci/mac-cache.mjs" release "$scratch" "$result" || true
  fi
  rm -rf -- "$scratch" || result=1
  exit "$result"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
git clone --local --no-hardlinks --no-checkout . "$scratch/source"
cd "$scratch/source"
git checkout --detach "$SOURCE_SHA"
[[ "$(git rev-parse HEAD)" == "$SOURCE_SHA" ]] || exit 2
export CI=true
export npm_config_cache="$scratch/npm"
export npm_config_userconfig="$scratch/npmrc"
export npm_config_globalconfig="$scratch/npm-globalrc"
export npm_config_registry=https://registry.npmjs.org/
export PLAYWRIGHT_BROWSERS_PATH="$scratch/browsers"
export GRADLE_USER_HOME="$scratch/gradle"
export ANDROID_USER_HOME="$scratch/android-user"
export GRADLE_OPTS="-Dorg.gradle.daemon=false -Dorg.gradle.workers.max=2"
export PATH="$JAVA_HOME/bin:$PATH"
mkdir -p "$ANDROID_USER_HOME"

# Match the repository's synthetic hosted preflight configuration. Never
# read an existing local Firebase configuration or production signing key.
export VITE_FIREBASE_API_KEY=AIzaSyA1234567890abcdefghijklmnopqrstuv
export VITE_FIREBASE_AUTH_DOMAIN=aura-ci-release.invalid
export VITE_FIREBASE_PROJECT_ID=aura-ci-release
export VITE_FIREBASE_STORAGE_BUCKET=aura-ci-release.invalid
export VITE_FIREBASE_MESSAGING_SENDER_ID=100000000010
export VITE_FIREBASE_APP_ID=1:100000000010:web:0000000000000000
export VITE_FIRESTORE_DATABASE_ID='(default)'
export VITE_ANDROID_FIREBASE_API_KEY=ci-debug-api-key
export VITE_ANDROID_FIREBASE_AUTH_DOMAIN=aura-ci-debug.invalid
export VITE_ANDROID_FIREBASE_PROJECT_ID=aura-ci-debug
export VITE_ANDROID_FIREBASE_STORAGE_BUCKET=aura-ci-debug.invalid
export VITE_ANDROID_FIREBASE_MESSAGING_SENDER_ID=100000000001
export VITE_ANDROID_FIREBASE_APP_ID=1:100000000001:web:0000000000000000
export VITE_ANDROID_FIRESTORE_DATABASE_ID='(default)'
unset GOOGLE_APPLICATION_CREDENTIALS FIREBASE_TOKEN NPM_TOKEN NODE_AUTH_TOKEN
unset AURA_ANDROID_UPLOAD_STORE_FILE AURA_ANDROID_UPLOAD_STORE_PASSWORD AURA_ANDROID_UPLOAD_KEY_ALIAS AURA_ANDROID_UPLOAD_KEY_PASSWORD

node <<'NODE'
const fs = require('node:fs');
for (const variant of ['debug', 'release']) {
  const debug = variant === 'debug';
  const number = debug ? '100000000001' : '100000000010';
  const project = 'aura-ci-' + variant;
  const dir = 'android/app/src/' + variant;
  fs.mkdirSync(dir, { recursive: true });
  const path = dir + '/google-services.json';
  if (fs.existsSync(path)) throw new Error('Unexpected tracked Google Services configuration');
  fs.writeFileSync(path, JSON.stringify({
    project_info: { project_number: number, project_id: project, storage_bucket: project + '.invalid' },
    client: [{
      client_info: {
        mobilesdk_app_id: '1:' + number + ':android:0000000000000000',
        android_client_info: { package_name: 'com.staituned.aura' + (debug ? '.debug' : '') },
      },
      oauth_client: [{ client_id: number + '-' + variant + '.apps.googleusercontent.com', client_type: 3 }],
      api_key: [{ current_key: 'ci-' + variant + '-api-key' }],
    }],
    configuration_version: '1',
  }));
}
NODE

# Cache only public dependency downloads, never the job-owned workspace,
# config, npm logs, Gradle user home or signing material.
if [[ -f .github/ci/mac-cache.mjs && -f package-lock.json ]]; then
  cache="$(node .github/ci/mac-cache.mjs prepare "$scratch")"
  if [[ -n "$cache" ]]; then
    mkdir -p "$npm_config_cache"
    ln -s "$cache/npm-cacache" "$npm_config_cache/_cacache"
    export PLAYWRIGHT_BROWSERS_PATH="$cache/browsers"
  fi
fi
npm ci --no-audit --no-fund
if [[ "$profile" == full ]]; then
  npm run test:regression
  echo 'AURA_MAC_GATE web_regression PASS'
else
  echo 'AURA_MAC_GATE web_regression NOT_RUN_HOSTED_OWNER'
fi

# Playwright owns its own Vite child process. Never kill another project or
# reuse a server already on the fixed repository E2E port.
if lsof -nP -iTCP:4173 -sTCP:LISTEN >/dev/null 2>&1; then
  echo "::error::Aura E2E port 4173 is occupied; refusing to reuse or kill it"; exit 2;
fi
if [[ "$profile" == full ]]; then
  npx --no-install playwright install chromium webkit
  npm run test:e2e
  echo 'AURA_MAC_GATE browser_e2e PASS'
else
  npx --no-install playwright install webkit
  npm run test:e2e -- --project=webkit --project=mobile-webkit
  echo 'AURA_MAC_GATE mac_webkit_e2e PASS'
  echo 'AURA_MAC_GATE browser_e2e NOT_RUN_HOSTED_OWNER'
fi

sdk="$(bash .github/ci/bootstrap-android-sdk.sh)"
[[ -d "$sdk/platforms/android-36" && -d "$sdk/build-tools/36.0.0" ]] || exit 2
export ANDROID_HOME="$sdk" ANDROID_SDK_ROOT="$sdk"
# The debug build also needs the synthetic upload-signing variables to
# configure the release variant. Never use a real key, even in complementary mode.
# Only ephemeral signing material; never a Play-uploadable build.
export AURA_ANDROID_UPLOAD_STORE_FILE="$scratch/aura-ci.jks"
export AURA_ANDROID_UPLOAD_STORE_PASSWORD=ci-release-password
export AURA_ANDROID_UPLOAD_KEY_ALIAS=aura-ci-release
export AURA_ANDROID_UPLOAD_KEY_PASSWORD=ci-release-password
"$JAVA_HOME/bin/keytool" -genkeypair -keystore "$AURA_ANDROID_UPLOAD_STORE_FILE" \
  -storepass "$AURA_ANDROID_UPLOAD_STORE_PASSWORD" -keypass "$AURA_ANDROID_UPLOAD_KEY_PASSWORD" \
  -alias "$AURA_ANDROID_UPLOAD_KEY_ALIAS" -keyalg RSA -keysize 2048 -validity 2 \
  -dname 'CN=Aura CI, OU=CI, O=Staituned, L=CI, ST=CI, C=IT'
npm run android:sync:debug
if [[ "$profile" == full ]]; then
  npm run android:test
  npm run android:lint
fi
bash scripts/run-android-gradle.sh :app:assembleDebugAndroidTest
if [[ "$profile" == full ]]; then
  echo 'AURA_MAC_GATE android_jvm_lint_test_apk PASS'
else
  echo 'AURA_MAC_GATE mac_arm64_test_apk PASS'
  echo 'AURA_MAC_GATE android_jvm_lint_test_apk NOT_RUN_HOSTED_OWNER'
fi

if [[ "$profile" == full ]]; then
  npm run android:sync
  npm run android:verify:release-readiness
  bash scripts/run-android-gradle.sh :app:bundleRelease
  aab=android/app/build/outputs/bundle/release/app-release.aab
  mapping=android/app/build/outputs/mapping/release/mapping.txt
  [[ -s "$aab" && -s "$mapping" ]]
  verify_output="$("$JAVA_HOME/bin/jarsigner" -verify "$aab" 2>&1)"
  grep -q 'jar verified' <<< "$verify_output"
  shasum -a 256 "$aab" "$mapping"
  echo 'AURA_MAC_GATE android_release_r8 PASS'
else
  echo 'AURA_MAC_GATE android_release_r8 NOT_RUN_HOSTED_OWNER'
fi
echo 'AURA_MAC_GATE api36_emulator_instrumentation NOT_RUN'
echo "AURA_MAC_RESULT profile=$profile source=$SOURCE_SHA; selected Mac gates passed; NOT hosted preflight or release qualification"
