// Ce que la couche téléphonie utilise du média d'un appel, en WebRTC comme en RTP classique.
// Web.SessionDescriptionHandler (SIP.js) et RtpSessionDescriptionHandler y répondent tous les deux.

export interface MediaSender {
  readonly track: MediaStreamTrack | null;
  replaceTrack(track: MediaStreamTrack | null): Promise<void>;
}

export interface MediaConnection {
  getSenders(): MediaSender[];
  readonly signalingState: string;
  readonly iceConnectionState: string;
  addEventListener(type: string, listener: () => void): void;
}

export interface CallMedia {
  readonly remoteMediaStream: MediaStream;
  readonly peerConnection: MediaConnection | undefined;
  sendDtmf(tones: string): boolean;
}
