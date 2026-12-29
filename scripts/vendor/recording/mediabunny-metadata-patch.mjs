// Require one exact match per edit so upgrades fail on changed patch contexts.
export const patchName = "review-opus-metadata-v1";
export const replacements = {
  "src/input-track.d.ts": [
    [
      "export interface InputAudioTrackBacking extends InputTrackBacking {",
      `export interface InputAudioTrackBacking extends InputTrackBacking {
    getDecoderDelay?(): MaybePromise<number | null>;`,
    ],
    [
      "export declare class InputAudioTrack extends InputTrack {",
      `export declare class InputAudioTrack extends InputTrack {
    /** Original container decoder delay in seconds, or null if unavailable. */
    getDecoderDelay(): Promise<number | null>;`,
    ],
  ],
  "src/output.d.ts": [
    [
      "export type AudioTrackMetadata = BaseTrackMetadata & {",
      `export type AudioTrackMetadata = BaseTrackMetadata & {
    /** Explicit original decoder delay in seconds; otherwise inferred as before. */
    decoderDelay?: number;`,
    ],
  ],
  "src/packet.d.ts": [
    [
      "export type EncodedPacketSideData = {",
      `export type EncodedPacketSideData = {
    /** Signed discard padding in seconds: positive at the end, negative at the start. */
    discardPadding?: number;`,
    ],
  ],
  "src/input-track.js": [
    [
      "    async getPreRollDuration() {",
      `    async getDecoderDelay() {
        return this._backing.getDecoderDelay?.() ?? null;
    }
    async getPreRollDuration() {`,
    ],
  ],
  "src/packet.js": [
    [
      "        if (sideData?.alpha !== undefined",
      `        if (sideData?.discardPadding !== undefined &&
            (!Number.isFinite(sideData.discardPadding) || !Number.isSafeInteger(Math.round(sideData.discardPadding * 1e9)))) {
            throw new TypeError('sideData.discardPadding must be a finite, representable duration in seconds.');
        }
        if (sideData?.alpha !== undefined`,
    ],
  ],
  "src/output.js": [
    [
      "        const metadataCopy = { ...metadata };\n        metadataCopy.group ??= this.defaultTrackGroup;\n        return this._addTrack(new OutputAudioTrack(",
      `        if (metadata.decoderDelay !== undefined &&
            (!Number.isFinite(metadata.decoderDelay) || metadata.decoderDelay < 0 || !Number.isSafeInteger(Math.round(metadata.decoderDelay * 1e9)))) {
            throw new TypeError('metadata.decoderDelay must be a nonnegative, representable duration in seconds.');
        }
        const metadataCopy = { ...metadata };
        metadataCopy.group ??= this.defaultTrackGroup;
        return this._addTrack(new OutputAudioTrack(`,
    ],
  ],
  "src/matroska/ebml.js": [
    [
      '    EBMLId[EBMLId["CodecDelay"] = 22186] = "CodecDelay";',
      `    EBMLId[EBMLId["CodecDelay"] = 22186] = "CodecDelay";
    EBMLId[EBMLId["DiscardPadding"] = 30114] = "DiscardPadding";`,
    ],
  ],
  "src/matroska/matroska-demuxer.js": [
    [
      "track.codecDelay = Math.round((this.currentSegment.timestampFactor * track.codecDelayNs) / 1e9);",
      "track.codecDelay = (this.currentSegment.timestampFactor * track.codecDelayNs) / 1e9;",
    ],
    [
      "    getTimeResolution() {\n        return this.internalTrack.segment.timestampFactor;\n    }",
      `    getTimeResolution() {
        let a = this.internalTrack.segment.timestampScale, b = this.internalTrack.codecDelayNs;
        while (b) { const remainder = a % b; a = b; b = remainder; }
        return 1e9 / a;
    }`,
    ],
    [
      "class MatroskaAudioTrackBacking extends MatroskaTrackBacking {",
      `class MatroskaAudioTrackBacking extends MatroskaTrackBacking {
    getDecoderDelay() { return this.internalTrack.codecDelayNs / 1e9; }`,
    ],
    [
      "        const sideData = {};",
      `        const sideData = {};
        if (block.discardPaddingNs) sideData.discardPadding = block.discardPaddingNs / 1e9;`,
    ],
    [
      "                    this.readContiguousElements(slice.slice(dataStartPos, size));\n                    this.currentBlock = null;",
      `                    this.currentDiscardPaddingNs = 0;
                    this.readContiguousElements(slice.slice(dataStartPos, size));
                    if (this.currentBlock) this.currentBlock.discardPaddingNs = this.currentDiscardPaddingNs;
                    this.currentBlock = null;`,
    ],
    [
      "            case EBMLId.BlockDuration:",
      `            case EBMLId.DiscardPadding:
                this.currentDiscardPaddingNs = Number(readSignedBigInt(slice, size));
                if (!Number.isSafeInteger(this.currentDiscardPaddingNs)) throw new Error('Unsafe DiscardPadding');
                break;
            case EBMLId.BlockDuration:`,
    ],
    [
      "            const blockDuration = originalBlock.duration ||",
      `            if (originalBlock.discardPaddingNs) throw new Error('Padded laced blocks are outside this research patch');
            const blockDuration = originalBlock.duration ||`,
    ],
  ],
  "src/matroska/matroska-muxer.js": [
    ["                codecDelay: null,", "                codecDelay: track.metadata.decoderDelay ?? null,"],
    [
      "            trackData.chunkQueue.push(audioChunk);",
      `            audioChunk.discardPaddingNs = Math.round((packet.sideData.discardPadding ?? 0) * 1e9);
            trackData.chunkQueue.push(audioChunk);`,
    ],
    [
      "        const needsBlockGroup = !!chunk.additions",
      "        const needsBlockGroup = !!chunk.discardPaddingNs || !!chunk.additions",
    ],
    [
      "                msDuration > 0 ? { id: EBMLId.BlockDuration, data: msDuration } : null,",
      `                chunk.discardPaddingNs ? { id: EBMLId.DiscardPadding, data: new EBMLSignedInt(chunk.discardPaddingNs) } : null,
                msDuration > 0 ? { id: EBMLId.BlockDuration, data: msDuration } : null,`,
    ],
  ],
};
