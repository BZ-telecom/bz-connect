// SIP classique (UDP) : disponible dans l'app de bureau (Electron) et l'app Android (plugin BzUdp).
// Le web et iOS restent en WebRTC.

import { androidSipBridge } from "./sip-android";
import { desktop, isNative, platform, type SipBridge } from "./runtime";

export const sipBridge: SipBridge | undefined =
  desktop?.sip ?? (isNative && platform === "android" ? androidSipBridge() : undefined);
