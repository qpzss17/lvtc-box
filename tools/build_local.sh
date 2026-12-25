#!/usr/bin/env bash
# 有 Mac 的时候本地出未签名 IPA（和 GitHub Actions 里做的是同一件事）
set -euo pipefail
cd "$(dirname "$0")/.."

if ! command -v xcodegen >/dev/null 2>&1; then
  echo "缺 xcodegen：先运行 brew install xcodegen"
  exit 1
fi

xcodegen generate

xcodebuild archive \
  -project LVTCBox.xcodeproj \
  -scheme LVTCBox \
  -configuration Release \
  -destination 'generic/platform=iOS' \
  -archivePath "$PWD/build/LVTCBox.xcarchive" \
  CODE_SIGNING_ALLOWED=NO \
  CODE_SIGNING_REQUIRED=NO \
  CODE_SIGN_IDENTITY="" \
  DEVELOPMENT_TEAM="" \
  PROVISIONING_PROFILE_SPECIFIER=""

mkdir -p build/Payload
cp -R "build/LVTCBox.xcarchive/Products/Applications/LVTCBox.app" build/Payload/
(cd build && zip -qry LVTCBox-unsigned.ipa Payload)

echo "产物：build/LVTCBox-unsigned.ipa"
shasum -a 256 build/LVTCBox-unsigned.ipa
