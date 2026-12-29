#!/bin/sh
# Run after npm ci, npm run prepare:media and npm run prepare:svg in this directory.
set -eu
cd "$(dirname "$0")"
out=../../../assets/vendor/recording
mkdir -p "$out"
echo 'export {Input,CustomSource,WEBM,Output,WebMOutputFormat,StreamTarget,EncodedPacketSink,EncodedVideoPacketSource,EncodedAudioPacketSource,RECORDING_METADATA_PATCH,CanvasSource,MediaStreamAudioTrackSource,AudioSampleSource,AudioSample} from "./generated/mediabunny-preserving.mjs"' |
  esbuild --bundle --platform=browser --format=esm --target=es2022 --minify --legal-comments=eof --outfile="$out/mediabunny.mjs"
cp generated/canvg.mjs generated/build.json generated/canvg-build.json generated/mediabunny-metadata.patch "$out"
for file in node_modules/*/[Ll][Ii][Cc][Ee][Nn]*; do
  printf '\n%s\n\n' "$file"
  cat "$file"
done > "$out/NOTICES.txt"
