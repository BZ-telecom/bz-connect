// Traitement audio du mode SIP classique (contexte audio a 16 kHz) :
//  - bz-capture : micro -> trames de 20 ms (320 echantillons, 16 bits) envoyees a l'app
//  - bz-playback : trames recues -> haut-parleur, avec une petite file anti-gigue

// 20 ms a la frequence du contexte audio (sampleRate est fourni par AudioWorkletGlobalScope)
const FRAME = Math.round(sampleRate / 50);

class BzCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.frame = new Int16Array(FRAME);
    this.fill = 0;
  }

  process(inputs) {
    const input = inputs[0] && inputs[0][0];
    const length = input ? input.length : 128;
    for (let i = 0; i < length; i++) {
      const v = input ? input[i] : 0;
      this.frame[this.fill++] = v >= 1 ? 32767 : v <= -1 ? -32768 : Math.round(v * 32767);
      if (this.fill === FRAME) {
        this.port.postMessage(this.frame, [this.frame.buffer]);
        this.frame = new Int16Array(FRAME);
        this.fill = 0;
      }
    }
    return true;
  }
}

const PREBUFFER = 3; // 60 ms avant de commencer a jouer
const MAX_QUEUE = 10; // au-dela de 200 ms de retard, on rattrape

class BzPlayback extends AudioWorkletProcessor {
  constructor() {
    super();
    this.queue = [];
    this.current = null;
    this.offset = 0;
    this.playing = false;
    this.port.onmessage = (e) => {
      this.queue.push(e.data);
      while (this.queue.length > MAX_QUEUE) this.queue.shift();
    };
  }

  process(_inputs, outputs) {
    const out = outputs[0][0];
    if (!this.playing && this.queue.length >= PREBUFFER) this.playing = true;
    for (let i = 0; i < out.length; i++) {
      if (!this.current || this.offset >= this.current.length) {
        this.current = this.playing ? this.queue.shift() || null : null;
        this.offset = 0;
        if (!this.current) {
          this.playing = false; // file vide : on attend de nouveau quelques trames
          out[i] = 0;
          continue;
        }
      }
      out[i] = this.current[this.offset++] / 32768;
    }
    for (let c = 1; c < outputs[0].length; c++) outputs[0][c].set(out);
    return true;
  }
}

registerProcessor("bz-capture", BzCapture);
registerProcessor("bz-playback", BzPlayback);
