// G.711 u-law (PCMU) et A-law (PCMA) : un octet par échantillon, sans état.
// Même algorithme que electron/sip-udp.cjs (app de bureau).

const ULAW_BIAS = 0x84;
const ULAW_CLIP = 32635;

function linearToUlaw(sample: number): number {
  const sign = (sample >> 8) & 0x80;
  if (sign) sample = -sample;
  if (sample > ULAW_CLIP) sample = ULAW_CLIP;
  sample += ULAW_BIAS;
  let exponent = 7;
  for (let mask = 0x4000; (sample & mask) === 0 && exponent > 0; mask >>= 1) exponent--;
  const mantissa = (sample >> (exponent + 3)) & 0x0f;
  return ~(sign | (exponent << 4) | mantissa) & 0xff;
}

function ulawToLinear(value: number): number {
  value = ~value & 0xff;
  const sign = value & 0x80;
  const exponent = (value >> 4) & 0x07;
  const mantissa = value & 0x0f;
  const sample = (((mantissa << 3) + ULAW_BIAS) << exponent) - ULAW_BIAS;
  return sign ? -sample : sample;
}

function linearToAlaw(sample: number): number {
  const sign = sample >= 0 ? 0xd5 : 0x55;
  if (sample < 0) sample = -sample - 1;
  if (sample > 32767) sample = 32767;
  let value: number;
  if (sample < 256) value = sample >> 4;
  else {
    let exponent = 1;
    for (let v = sample >> 8; v > 1; v >>= 1) exponent++;
    value = (exponent << 4) | ((sample >> (exponent + 3)) & 0x0f);
  }
  return (value ^ sign) & 0xff;
}

function alawToLinear(value: number): number {
  value ^= 0x55;
  const sign = value & 0x80;
  const exponent = (value >> 4) & 0x07;
  const mantissa = value & 0x0f;
  const sample = exponent === 0 ? (mantissa << 4) + 8 : ((mantissa << 4) + 0x108) << (exponent - 1);
  return sign ? sample : -sample;
}

export interface AudioCodec {
  encode(pcm: Int16Array): Uint8Array;
  decode(payload: Uint8Array): Int16Array;
  close(): void;
}

function g711(encodeSample: (s: number) => number, decodeSample: (v: number) => number): AudioCodec {
  const table = Int16Array.from({ length: 256 }, (_, i) => decodeSample(i));
  return {
    encode(pcm) {
      const out = new Uint8Array(pcm.length);
      for (let i = 0; i < pcm.length; i++) out[i] = encodeSample(pcm[i]);
      return out;
    },
    decode(payload) {
      const pcm = new Int16Array(payload.length);
      for (let i = 0; i < payload.length; i++) pcm[i] = table[payload[i]];
      return pcm;
    },
    close() {},
  };
}

export const PCMU = g711(linearToUlaw, ulawToLinear);
export const PCMA = g711(linearToAlaw, alawToLinear);
