//  BzCallManager.swift — réveil par push VoIP (PushKit) + écran d'appel natif (CallKit).
//
//  À copier dans ios/App/App/ et à démarrer dans AppDelegate :
//      func application(_ application: UIApplication, didFinishLaunchingWithOptions ...) -> Bool {
//          BzCallManager.shared.start()
//          return true
//      }
//  Il doit démarrer AVANT la WebView : iOS lance l'app en arrière-plan à la réception d'un
//  push VoIP et exige que chaque push soit signalé à CallKit immédiatement, sinon l'app est tuée
//  (et, à force, ne reçoit plus de push VoIP).

import AVFoundation
import CallKit
import Foundation
import PushKit
import UIKit

final class BzCallManager: NSObject {
    static let shared = BzCallManager()

    private var registry: PKPushRegistry?
    private let callController = CXCallController()
    private lazy var provider: CXProvider = {
        let config = CXProviderConfiguration()
        config.supportsVideo = false
        config.maximumCallGroups = 1
        config.maximumCallsPerCallGroup = 1
        config.supportedHandleTypes = [.phoneNumber, .generic]
        config.includesCallsInRecents = true
        // Icône monochrome affichée dans l'écran d'appel (asset « CallKitIcon », 40×40 pt, fond transparent)
        if let icon = UIImage(named: "CallKitIcon") { config.iconTemplateImageData = icon.pngData() }
        let p = CXProvider(configuration: config)
        p.setDelegate(self, queue: nil)
        return p
    }()

    private(set) var voipToken = ""
    /// Identifiant d'appel de la passerelle ↔ UUID CallKit
    private var uuids: [String: UUID] = [:]
    private var gateways: [String: String] = [:]
    private var answered: Set<String> = []

    /// Événements reçus avant que le JavaScript soit prêt (app lancée par un push)
    private var queued: [(String, [String: Any])] = []
    weak var plugin: BzCallPlugin? {
        didSet { flush() }
    }

    func start() {
        guard registry == nil else { return }
        let r = PKPushRegistry(queue: .main)
        r.delegate = self
        r.desiredPushTypes = [.voIP]
        registry = r
        _ = provider
    }

    // MARK: événements vers le JS

    func emit(_ event: String, _ data: [String: Any]) {
        if let p = plugin { p.emit(event, data) } else { queued.append((event, data)) }
    }

    private func flush() {
        guard let p = plugin else { return }
        let events = queued
        queued.removeAll()
        events.forEach { p.emit($0.0, $0.1) }
    }

    private func callId(for uuid: UUID) -> String? {
        uuids.first(where: { $0.value == uuid })?.key
    }

    private func forget(_ id: String) {
        uuids[id] = nil
        gateways[id] = nil
        answered.remove(id)
    }

    /// Prévient la passerelle (ex. refus) même si le JavaScript ne tourne pas encore.
    private func postToGateway(_ id: String, _ action: String) {
        guard let gw = gateways[id], let url = URL(string: "\(gw)/v1/calls/\(id)/\(action)") else { return }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = 5
        URLSession.shared.dataTask(with: req).resume()
    }

    // MARK: appels depuis le JS

    func endCall(id: String, reason: String?) {
        guard let uuid = uuids[id] else { return }
        let r: CXCallEndedReason
        switch reason {
        case "unanswered": r = .unanswered
        case "failed": r = .failed
        case "elsewhere": r = .answeredElsewhere
        default: r = .remoteEnded
        }
        provider.reportCall(with: uuid, endedAt: Date(), reason: r)
        forget(id)
    }

    /// Muet changé dans l'app : on aligne CallKit (le délégué renverra « callMuted », sans effet).
    func setMuted(id: String, muted: Bool) {
        guard let uuid = uuids[id] else { return }
        callController.request(CXTransaction(action: CXSetMutedCallAction(call: uuid, muted: muted))) { error in
            if let error = error { NSLog("[BzCall] muet : \(error.localizedDescription)") }
        }
    }

    /// L'utilisateur a répondu avec le bouton de l'app : on aligne CallKit.
    func answerFromApp(id: String) {
        guard let uuid = uuids[id], !answered.contains(id) else { return }
        answered.insert(id)
        callController.request(CXTransaction(action: CXAnswerCallAction(call: uuid))) { error in
            if let error = error { NSLog("[BzCall] answer: \(error.localizedDescription)") }
        }
    }
}

// MARK: - PushKit

extension BzCallManager: PKPushRegistryDelegate {
    func pushRegistry(_ registry: PKPushRegistry, didUpdate pushCredentials: PKPushCredentials, for type: PKPushType) {
        voipToken = pushCredentials.token.map { String(format: "%02x", $0) }.joined()
        emit("tokenChanged", ["platform": "ios", "token": voipToken])
    }

    func pushRegistry(_ registry: PKPushRegistry, didInvalidatePushTokenFor type: PKPushType) {
        voipToken = ""
        emit("tokenChanged", ["platform": "ios", "token": ""])
    }

    func pushRegistry(_ registry: PKPushRegistry, didReceiveIncomingPushWith payload: PKPushPayload,
                      for type: PKPushType, completion: @escaping () -> Void) {
        let d = payload.dictionaryPayload
        let kind = d["type"] as? String ?? "incoming_call"
        let id = d["id"] as? String ?? UUID().uuidString
        let from = d["from"] as? String ?? "Inconnu"
        let name = d["name"] as? String ?? from
        let gw = d["gw"] as? String ?? ""

        if kind == "cancel" {
            if let uuid = uuids[id] {
                // L'appelant a raccroché (ou quelqu'un d'autre a répondu) pendant que ça sonnait
                let reason: CXCallEndedReason = (d["reason"] as? String) == "answered" ? .answeredElsewhere : .unanswered
                provider.reportCall(with: uuid, endedAt: Date(), reason: reason)
                forget(id)
                emit("callCancelled", ["id": id])
                completion()
            } else {
                // Appel déjà terminé. iOS exige quand même de signaler un appel à CallKit pour
                // chaque push VoIP : on en signale un et on le termine aussitôt.
                let uuid = UUID()
                let u = CXCallUpdate()
                u.remoteHandle = CXHandle(type: .generic, value: from)
                provider.reportNewIncomingCall(with: uuid, update: u) { _ in
                    self.provider.reportCall(with: uuid, endedAt: Date(), reason: .remoteEnded)
                    completion()
                }
            }
            return
        }

        let uuid = UUID()
        uuids[id] = uuid
        gateways[id] = gw
        let update = CXCallUpdate()
        update.remoteHandle = CXHandle(type: .phoneNumber, value: from)
        update.localizedCallerName = name
        update.hasVideo = false
        update.supportsDTMF = true
        update.supportsHolding = true
        update.supportsGrouping = false
        update.supportsUngrouping = false

        provider.reportNewIncomingCall(with: uuid, update: update) { error in
            if let error = error {
                // Ex. mode Concentration, numéro bloqué : on refuse proprement côté FreePBX
                NSLog("[BzCall] appel refusé par iOS : \(error.localizedDescription)")
                self.postToGateway(id, "decline")
                self.forget(id)
            } else {
                self.emit("incomingPush", ["id": id, "from": from, "name": name, "gw": gw])
            }
            completion()
        }
    }
}

// MARK: - CallKit

extension BzCallManager: CXProviderDelegate {
    func providerDidReset(_ provider: CXProvider) {
        uuids.keys.forEach { emit("callEnded", ["id": $0]) }
        uuids.removeAll()
        gateways.removeAll()
        answered.removeAll()
    }

    func provider(_ provider: CXProvider, perform action: CXAnswerCallAction) {
        guard let id = callId(for: action.callUUID) else { action.fail(); return }
        answered.insert(id)
        configureAudioSession()
        emit("callAnswered", ["id": id])
        action.fulfill()
    }

    func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
        if let id = callId(for: action.callUUID) {
            // Refus avant décrochage : FreePBX doit le savoir même si le JS n'a pas encore démarré
            if !answered.contains(id) { postToGateway(id, "decline") }
            emit("callEnded", ["id": id])
            forget(id)
        }
        action.fulfill()
    }

    func provider(_ provider: CXProvider, perform action: CXSetMutedCallAction) {
        if let id = callId(for: action.callUUID) { emit("callMuted", ["id": id, "muted": action.isMuted]) }
        action.fulfill()
    }

    func provider(_ provider: CXProvider, perform action: CXSetHeldCallAction) {
        if let id = callId(for: action.callUUID) { emit("callHeld", ["id": id, "held": action.isOnHold]) }
        action.fulfill()
    }

    func provider(_ provider: CXProvider, perform action: CXPlayDTMFCallAction) {
        if let id = callId(for: action.callUUID) { emit("callDtmf", ["id": id, "digits": action.digits]) }
        action.fulfill()
    }

    func provider(_ provider: CXProvider, didActivate audioSession: AVAudioSession) {
        emit("audioActivated", [:])
    }

    func provider(_ provider: CXProvider, didDeactivate audioSession: AVAudioSession) {
        emit("audioDeactivated", [:])
    }

    private func configureAudioSession() {
        let s = AVAudioSession.sharedInstance()
        try? s.setCategory(.playAndRecord, mode: .voiceChat, options: [.allowBluetooth, .allowBluetoothA2DP])
    }
}
