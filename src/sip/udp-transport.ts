import { EmitterImpl, TransportState, type Emitter, type Transport } from "sip.js";
import type { SipBridge } from "../platform/runtime";

export interface UdpTransportOptions {
  bridge: SipBridge;
  host: string;
  port: number;
  /** Appelée à chaque ouverture : l'adresse locale peut changer avec le réseau. */
  onLocalAddress?: (address: string, port: number) => void;
  traceSip?: boolean;
}

// Le pont Electron ne garde qu'un écouteur : il transmet au transport ouvert
let current: UdpTransport | undefined;
const hooked = new WeakSet<SipBridge>();

function setCurrent(transport: UdpTransport) {
  current = transport;
}

function hook(bridge: SipBridge) {
  if (hooked.has(bridge)) return;
  hooked.add(bridge);
  bridge.onMessage((text) => current?.receive(text));
  bridge.onError((message) => current?.fail(message));
}

/**
 * Transport SIP.js sur UDP (app de bureau) : les messages passent par electron/sip-udp.cjs.
 * Un datagramme = un message SIP.
 */
export class UdpTransport implements Transport {
  readonly protocol = "UDP";
  onConnect: (() => void) | undefined;
  onDisconnect: ((error?: Error) => void) | undefined;
  onMessage: ((message: string) => void) | undefined;

  private _state = TransportState.Disconnected;
  private _stateChange = new EmitterImpl<TransportState>();
  private readonly options: UdpTransportOptions;

  constructor(_logger: unknown, options: UdpTransportOptions) {
    this.options = options;
    hook(options.bridge);
  }

  get state(): TransportState {
    return this._state;
  }
  get stateChange(): Emitter<TransportState> {
    return this._stateChange;
  }

  isConnected() {
    return this._state === TransportState.Connected;
  }

  async connect() {
    if (this._state === TransportState.Connected) return;
    this.setState(TransportState.Connecting);
    try {
      const { localAddress, localPort } = await this.options.bridge.open(this.options.host, this.options.port);
      setCurrent(this);
      this.options.onLocalAddress?.(localAddress, localPort);
      this.setState(TransportState.Connected);
      this.onConnect?.();
    } catch (e) {
      this.setState(TransportState.Disconnected);
      const error = e instanceof Error ? e : new Error(String(e));
      this.onDisconnect?.(error);
      throw error;
    }
  }

  async disconnect() {
    if (this._state === TransportState.Disconnected) return;
    this.setState(TransportState.Disconnecting);
    this.close();
    this.onDisconnect?.();
  }

  async dispose() {
    this.close();
  }

  async send(message: string) {
    if (!this.isConnected()) throw new Error("Transport UDP fermé");
    if (this.options.traceSip) console.debug("SIP >>>\n" + message);
    this.options.bridge.send(message);
  }

  receive(text: string) {
    if (!this.isConnected()) return;
    if (this.options.traceSip) console.debug("SIP <<<\n" + text);
    this.onMessage?.(withoutViaPort(text));
  }

  fail(message: string) {
    if (!this.isConnected()) return;
    this.close();
    this.onDisconnect?.(new Error(message));
  }

  private close() {
    if (current === this) {
      current = undefined;
      this.options.bridge.close();
    }
    this.setState(TransportState.Disconnected);
  }

  private setState(state: TransportState) {
    if (this._state === state) return;
    this._state = state;
    this._stateChange.emit(state);
  }
}

/**
 * Certains SBC ajoutent un port (« :5060 ») au Via de nos requêtes dans leurs réponses, et SIP.js
 * rejette alors la réponse (Via sent-by différent). Notre Via est un nom fictif en .invalid : on retire
 * ce port dans le premier Via des réponses.
 */
function withoutViaPort(text: string): string {
  if (!text.startsWith("SIP/2.0 ")) return text;
  return text.replace(/^((?:Via|v):[ \t]*SIP\/2\.0\/UDP[ \t]+[^\s;:,]+\.invalid):\d+/im, "$1");
}
