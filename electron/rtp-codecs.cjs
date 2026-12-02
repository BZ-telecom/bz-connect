// FICHIER GENERE depuis src/sip/codecs/rtp-codecs.ts (tsc --module commonjs) : ne pas modifier.
// Codecs du mode SIP classique pour l'app de bureau (G.722, G.711) ; voir le fichier source.
"use strict";
// Codecs audio du mode SIP classique (UDP), communs à l'app de bureau et à Android.
//
// La voix circule en 16 kHz, 16 bits, par trames de 20 ms (320 échantillons) :
//  - G.722 (type RTP 9) : audio « HD » 50-7000 Hz à 64 kbit/s (ITU-T G.722, libre de droits)
//  - G.711 u-law / A-law (types 0 et 8) : 8 kHz ; on rééchantillonne 16 kHz <-> 8 kHz
//
// Horloge RTP : 8000 Hz pour les trois (pour G.722, c'est une particularité historique de la
// RFC 3551), donc l'horodatage avance de 160 par trame de 20 ms dans tous les cas.
//
// electron/rtp-codecs.cjs est généré à partir de ce fichier (tsc --module commonjs) :
// ne pas le modifier à la main.
Object.defineProperty(exports, "__esModule", { value: true });
exports.RTP_CODECS = exports.G722Decoder = exports.G722Encoder = exports.RTP_TICKS_PER_FRAME = exports.FRAME_SAMPLES = exports.SAMPLE_RATE = void 0;
exports.linearToUlaw = linearToUlaw;
exports.ulawToLinear = ulawToLinear;
exports.linearToAlaw = linearToAlaw;
exports.alawToLinear = alawToLinear;
exports.SAMPLE_RATE = 16000;
/** Échantillons par trame de 20 ms à 16 kHz */
exports.FRAME_SAMPLES = 320;
/** Avance de l'horodatage RTP par trame de 20 ms */
exports.RTP_TICKS_PER_FRAME = 160;
const sat = (v) => (v > 32767 ? 32767 : v < -32768 ? -32768 : v);
// ------------------------------------------------------------------ rééchantillonnage 16 <-> 8 kHz
// Filtre passe-bas (sinus cardinal fenêtré, Blackman) : 63 coefficients, coupure 3,8 kHz à 16 kHz.
// Plat jusqu'à 3,4 kHz (la bande téléphonique), -70 dB au-delà de 4,5 kHz.
const TAPS = 63;
const LOWPASS = (() => {
    const h = new Float64Array(TAPS);
    const fc = 3800 / exports.SAMPLE_RATE;
    const m = (TAPS - 1) / 2;
    let sum = 0;
    for (let i = 0; i < TAPS; i++) {
        const n = i - m;
        const sinc = n === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * n) / (Math.PI * n);
        const w = 0.42 - 0.5 * Math.cos((2 * Math.PI * i) / (TAPS - 1)) + 0.08 * Math.cos((4 * Math.PI * i) / (TAPS - 1));
        h[i] = sinc * w;
        sum += h[i];
    }
    for (let i = 0; i < TAPS; i++)
        h[i] /= sum;
    return h;
})();
class Fir {
    constructor() {
        this.hist = new Float64Array(TAPS);
        this.pos = 0;
    }
    push(v) {
        this.hist[this.pos] = v;
        this.pos = (this.pos + 1) % TAPS;
    }
    out(gain = 1) {
        let acc = 0;
        for (let i = 0; i < TAPS; i++)
            acc += LOWPASS[i] * this.hist[(this.pos + i) % TAPS];
        return acc * gain;
    }
}
/** 16 kHz -> 8 kHz */
function downsampler() {
    const fir = new Fir();
    return (pcm) => {
        const out = new Int16Array(pcm.length >> 1);
        for (let i = 0; i < out.length; i++) {
            fir.push(pcm[2 * i]);
            fir.push(pcm[2 * i + 1]);
            out[i] = sat(Math.round(fir.out()));
        }
        return out;
    };
}
/** 8 kHz -> 16 kHz */
function upsampler() {
    const fir = new Fir();
    return (pcm) => {
        const out = new Int16Array(pcm.length * 2);
        for (let i = 0; i < pcm.length; i++) {
            fir.push(pcm[i]);
            out[2 * i] = sat(Math.round(fir.out(2)));
            fir.push(0);
            out[2 * i + 1] = sat(Math.round(fir.out(2)));
        }
        return out;
    };
}
// ------------------------------------------------------------------ G.711
const ULAW_BIAS = 0x84;
const ULAW_CLIP = 32635;
function linearToUlaw(sample) {
    const sign = (sample >> 8) & 0x80;
    if (sign)
        sample = -sample;
    if (sample > ULAW_CLIP)
        sample = ULAW_CLIP;
    sample += ULAW_BIAS;
    let exponent = 7;
    for (let mask = 0x4000; (sample & mask) === 0 && exponent > 0; mask >>= 1)
        exponent--;
    const mantissa = (sample >> (exponent + 3)) & 0x0f;
    return ~(sign | (exponent << 4) | mantissa) & 0xff;
}
function ulawToLinear(value) {
    value = ~value & 0xff;
    const sign = value & 0x80;
    const exponent = (value >> 4) & 0x07;
    const mantissa = value & 0x0f;
    const sample = (((mantissa << 3) + ULAW_BIAS) << exponent) - ULAW_BIAS;
    return sign ? -sample : sample;
}
function linearToAlaw(sample) {
    const sign = sample >= 0 ? 0xd5 : 0x55;
    if (sample < 0)
        sample = -sample - 1;
    if (sample > 32767)
        sample = 32767;
    let value;
    if (sample < 256)
        value = sample >> 4;
    else {
        let exponent = 1;
        for (let v = sample >> 8; v > 1; v >>= 1)
            exponent++;
        value = (exponent << 4) | ((sample >> (exponent + 3)) & 0x0f);
    }
    return (value ^ sign) & 0xff;
}
function alawToLinear(value) {
    value ^= 0x55;
    const sign = value & 0x80;
    const exponent = (value >> 4) & 0x07;
    const mantissa = value & 0x0f;
    const sample = exponent === 0 ? (mantissa << 4) + 8 : ((mantissa << 4) + 0x108) << (exponent - 1);
    return sign ? sample : -sample;
}
function g711(name, encodeSample, decodeSample) {
    const table = Int16Array.from({ length: 256 }, (_, i) => decodeSample(i));
    return {
        name,
        create() {
            const down = downsampler();
            const up = upsampler();
            return {
                encode(pcm) {
                    const narrow = down(pcm);
                    const out = new Uint8Array(narrow.length);
                    for (let i = 0; i < narrow.length; i++)
                        out[i] = encodeSample(narrow[i]);
                    return out;
                },
                decode(payload) {
                    const narrow = new Int16Array(payload.length);
                    for (let i = 0; i < payload.length; i++)
                        narrow[i] = table[payload[i]];
                    return up(narrow);
                },
            };
        },
    };
}
// ------------------------------------------------------------------ G.722 (64 kbit/s)
// Algorithme de la recommandation ITU-T G.722 : deux sous-bandes (filtre QMF), ADPCM 6 bits
// pour la bande basse et 2 bits pour la bande haute.
const QMF = [3, -11, 12, 32, -210, 951, 3876, -805, 362, -156, 53, -11];
const Q6 = [
    0, 35, 72, 110, 150, 190, 233, 276, 323, 370, 422, 473, 530, 587, 650, 714, 786, 858, 940, 1023, 1121, 1219, 1339,
    1458, 1612, 1765, 1980, 2195, 2557, 2919, 0, 0,
];
const ILN = [
    0, 63, 62, 31, 30, 29, 28, 27, 26, 25, 24, 23, 22, 21, 20, 19, 18, 17, 16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4,
    0,
];
const ILP = [
    0, 61, 60, 59, 58, 57, 56, 55, 54, 53, 52, 51, 50, 49, 48, 47, 46, 45, 44, 43, 42, 41, 40, 39, 38, 37, 36, 35, 34, 33,
    32, 0,
];
const WL = [-60, -30, 58, 172, 334, 538, 1198, 3042];
const RL42 = [0, 7, 6, 5, 4, 3, 2, 1, 7, 6, 5, 4, 3, 2, 1, 0];
const ILB = [
    2048, 2093, 2139, 2186, 2233, 2282, 2332, 2383, 2435, 2489, 2543, 2599, 2656, 2714, 2774, 2834, 2896, 2960, 3025,
    3091, 3158, 3228, 3298, 3371, 3444, 3520, 3597, 3676, 3756, 3838, 3922, 4008,
];
const QM4 = [0, -20456, -12896, -8968, -6288, -4240, -2584, -1200, 20456, 12896, 8968, 6288, 4240, 2584, 1200, 0];
const QM6 = [
    -136, -136, -136, -136, -24808, -21904, -19008, -16704, -14984, -13512, -12280, -11192, -10232, -9360, -8576, -7856,
    -7192, -6576, -6000, -5456, -4944, -4464, -4008, -3576, -3168, -2776, -2400, -2032, -1688, -1360, -1040, -728, 24808,
    21904, 19008, 16704, 14984, 13512, 12280, 11192, 10232, 9360, 8576, 7856, 7192, 6576, 6000, 5456, 4944, 4464, 4008,
    3576, 3168, 2776, 2400, 2032, 1688, 1360, 1040, 728, 432, 136, -432, -136,
];
const QM2 = [-7408, -1616, 7408, 1616];
const IHN = [0, 1, 0];
const IHP = [0, 3, 2];
const WH = [0, -214, 798];
const RH2 = [2, 1, 2, 1];
/** État d'une sous-bande (prédicteur adaptatif) */
class Band {
    constructor(det) {
        this.s = 0;
        this.sp = 0;
        this.sz = 0;
        this.r = [0, 0, 0];
        this.a = [0, 0, 0];
        this.ap = [0, 0, 0];
        this.p = [0, 0, 0];
        this.d = [0, 0, 0, 0, 0, 0, 0];
        this.b = [0, 0, 0, 0, 0, 0, 0];
        this.bp = [0, 0, 0, 0, 0, 0, 0];
        this.sg = [0, 0, 0, 0, 0, 0, 0];
        this.nb = 0;
        this.det = det;
    }
    /** Bloc 4 : reconstruction et mise à jour du prédicteur */
    update(dx) {
        this.d[0] = dx;
        this.r[0] = sat(this.s + dx);
        this.p[0] = sat(this.sz + dx);
        // UPPOL2
        for (let i = 0; i < 3; i++)
            this.sg[i] = this.p[i] >> 15;
        let wd1 = sat(this.a[1] * 4);
        let wd2 = this.sg[0] === this.sg[1] ? -wd1 : wd1;
        if (wd2 > 32767)
            wd2 = 32767;
        let wd3 = (wd2 >> 7) + (this.sg[0] === this.sg[2] ? 128 : -128);
        wd3 += (this.a[2] * 32512) >> 15;
        if (wd3 > 12288)
            wd3 = 12288;
        else if (wd3 < -12288)
            wd3 = -12288;
        this.ap[2] = wd3;
        // UPPOL1
        this.sg[0] = this.p[0] >> 15;
        this.sg[1] = this.p[1] >> 15;
        wd1 = this.sg[0] === this.sg[1] ? 192 : -192;
        wd2 = (this.a[1] * 32640) >> 15;
        this.ap[1] = sat(wd1 + wd2);
        wd3 = sat(15360 - this.ap[2]);
        if (this.ap[1] > wd3)
            this.ap[1] = wd3;
        else if (this.ap[1] < -wd3)
            this.ap[1] = -wd3;
        // UPZERO
        wd1 = dx === 0 ? 0 : 128;
        this.sg[0] = dx >> 15;
        for (let i = 1; i < 7; i++) {
            this.sg[i] = this.d[i] >> 15;
            wd2 = this.sg[i] === this.sg[0] ? wd1 : -wd1;
            wd3 = (this.b[i] * 32640) >> 15;
            this.bp[i] = sat(wd2 + wd3);
        }
        // DELAYA
        for (let i = 6; i > 0; i--) {
            this.d[i] = this.d[i - 1];
            this.b[i] = this.bp[i];
        }
        for (let i = 2; i > 0; i--) {
            this.r[i] = this.r[i - 1];
            this.p[i] = this.p[i - 1];
            this.a[i] = this.ap[i];
        }
        // FILTEP
        wd1 = sat(this.r[1] + this.r[1]);
        wd1 = (this.a[1] * wd1) >> 15;
        wd2 = sat(this.r[2] + this.r[2]);
        wd2 = (this.a[2] * wd2) >> 15;
        this.sp = sat(wd1 + wd2);
        // FILTEZ
        let sz = 0;
        for (let i = 6; i > 0; i--) {
            wd1 = sat(this.d[i] + this.d[i]);
            sz += (this.b[i] * wd1) >> 15;
        }
        this.sz = sat(sz);
        // PREDIC
        this.s = sat(this.sp + this.sz);
    }
    /** Blocs 3L / 3H : adaptation du pas de quantification */
    scale(code, table, max, shift) {
        let nb = ((this.nb * 127) >> 7) + table[code];
        if (nb < 0)
            nb = 0;
        else if (nb > max)
            nb = max;
        this.nb = nb;
        const wd1 = (nb >> 6) & 31;
        const wd2 = shift - (nb >> 11);
        this.det = (wd2 < 0 ? ILB[wd1] << -wd2 : ILB[wd1] >> wd2) << 2;
    }
}
class G722Encoder {
    constructor() {
        this.low = new Band(32);
        this.high = new Band(8);
        this.x = new Array(24).fill(0);
    }
    encode(pcm) {
        const out = new Uint8Array(pcm.length >> 1);
        const { low, high, x } = this;
        for (let j = 0, n = 0; n < out.length; n++) {
            // Filtre QMF d'émission
            for (let i = 0; i < 22; i++)
                x[i] = x[i + 2];
            x[22] = pcm[j++];
            x[23] = pcm[j++];
            let sumOdd = 0;
            let sumEven = 0;
            for (let i = 0; i < 12; i++) {
                sumOdd += x[2 * i] * QMF[i];
                sumEven += x[2 * i + 1] * QMF[11 - i];
            }
            const xlow = (sumEven + sumOdd) >> 14;
            const xhigh = (sumEven - sumOdd) >> 14;
            // Bande basse
            const el = sat(xlow - low.s);
            let wd = el >= 0 ? el : -(el + 1);
            let i = 1;
            for (; i < 30; i++)
                if (wd < (Q6[i] * low.det) >> 12)
                    break;
            const ilow = el < 0 ? ILN[i] : ILP[i];
            const ril = ilow >> 2;
            const dlow = (low.det * QM4[ril]) >> 15;
            low.scale(RL42[ril], WL, 18432, 8);
            low.update(dlow);
            // Bande haute
            const eh = sat(xhigh - high.s);
            wd = eh >= 0 ? eh : -(eh + 1);
            const mih = wd >= (564 * high.det) >> 12 ? 2 : 1;
            const ihigh = eh < 0 ? IHN[mih] : IHP[mih];
            const dhigh = (high.det * QM2[ihigh]) >> 15;
            high.scale(RH2[ihigh], WH, 22528, 10);
            high.update(dhigh);
            out[n] = (ihigh << 6) | ilow;
        }
        return out;
    }
}
exports.G722Encoder = G722Encoder;
class G722Decoder {
    constructor() {
        this.low = new Band(32);
        this.high = new Band(8);
        this.x = new Array(24).fill(0);
    }
    decode(payload) {
        const out = new Int16Array(payload.length * 2);
        const { low, high, x } = this;
        for (let j = 0, n = 0; j < payload.length; j++) {
            const code = payload[j];
            const ilow = code & 0x3f;
            const ihigh = (code >> 6) & 0x03;
            // Bande basse
            let rlow = low.s + ((low.det * QM6[ilow]) >> 15);
            if (rlow > 16383)
                rlow = 16383;
            else if (rlow < -16384)
                rlow = -16384;
            const ril = ilow >> 2;
            const dlow = (low.det * QM4[ril]) >> 15;
            low.scale(RL42[ril], WL, 18432, 8);
            low.update(dlow);
            // Bande haute
            const dhigh = (high.det * QM2[ihigh]) >> 15;
            let rhigh = dhigh + high.s;
            if (rhigh > 16383)
                rhigh = 16383;
            else if (rhigh < -16384)
                rhigh = -16384;
            high.scale(RH2[ihigh], WH, 22528, 10);
            high.update(dhigh);
            // Filtre QMF de réception
            for (let i = 0; i < 22; i++)
                x[i] = x[i + 2];
            x[22] = rlow + rhigh;
            x[23] = rlow - rhigh;
            let xout1 = 0;
            let xout2 = 0;
            for (let i = 0; i < 12; i++) {
                xout2 += x[2 * i] * QMF[i];
                xout1 += x[2 * i + 1] * QMF[11 - i];
            }
            out[n++] = sat(xout1 >> 11);
            out[n++] = sat(xout2 >> 11);
        }
        return out;
    }
}
exports.G722Decoder = G722Decoder;
const G722 = {
    name: "G722",
    create() {
        const enc = new G722Encoder();
        const dec = new G722Decoder();
        return { encode: (pcm) => enc.encode(pcm), decode: (payload) => dec.decode(payload) };
    },
};
/** Types RTP statiques (RFC 3551) */
exports.RTP_CODECS = {
    9: G722,
    0: g711("PCMU", linearToUlaw, ulawToLinear),
    8: g711("PCMA", linearToAlaw, alawToLinear),
};
