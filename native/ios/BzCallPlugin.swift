//  BzCallPlugin.swift — pont Capacitor entre BzCallManager et le JavaScript (src/wake.ts).
//  À copier dans ios/App/App/ et à enregistrer dans MainViewController (voir ce fichier).

import AVFoundation
import Capacitor
import Foundation
import Security

@objc(BzCallPlugin)
public class BzCallPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "BzCallPlugin"
    public let jsName = "BzCall"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "ready", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getTokens", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "askNotificationPermission", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "endCall", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "reportAnswered", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "callUiShown", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "showIncoming", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setSpeaker", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setMuted", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getLastCrash", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setCallActive", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "secretLoad", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "secretSave", returnType: CAPPluginReturnPromise),
    ]

    func emit(_ event: String, _ data: [String: Any]) {
        notifyListeners(event, data: data, retainUntilConsumed: true)
    }

    /// Le JS a branché ses écouteurs : on livre les événements en attente.
    @objc func ready(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            BzCallManager.shared.plugin = self
            call.resolve()
        }
    }

    @objc func getTokens(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            call.resolve(["platform": "ios", "token": BzCallManager.shared.voipToken])
        }
    }

    /// Les push VoIP ne demandent pas d'autorisation à l'utilisateur.
    @objc func askNotificationPermission(_ call: CAPPluginCall) {
        call.resolve()
    }

    @objc func endCall(_ call: CAPPluginCall) {
        let id = call.getString("id") ?? ""
        let reason = call.getString("reason")
        DispatchQueue.main.async {
            BzCallManager.shared.endCall(id: id, reason: reason)
            call.resolve()
        }
    }

    @objc func reportAnswered(_ call: CAPPluginCall) {
        let id = call.getString("id") ?? ""
        DispatchQueue.main.async {
            BzCallManager.shared.answerFromApp(id: id)
            call.resolve()
        }
    }

    /// Android seulement : sur iOS, le JavaScript est suspendu en arrière-plan, les appels
    /// arrivent par push VoIP + CallKit (BzCallManager).
    @objc func showIncoming(_ call: CAPPluginCall) {
        call.resolve()
    }

    /// Android seulement (retire la notification) : rien à faire sur iOS.
    @objc func callUiShown(_ call: CAPPluginCall) {
        call.resolve()
    }

    /// Haut-parleur : force la sortie sur le haut-parleur ou revient à l'écouteur / au casque.
    @objc func setSpeaker(_ call: CAPPluginCall) {
        let on = call.getBool("on") ?? false
        DispatchQueue.main.async {
            let session = AVAudioSession.sharedInstance()
            do {
                if on {
                    try session.setCategory(.playAndRecord, mode: .voiceChat, options: [.allowBluetooth, .defaultToSpeaker])
                }
                try session.overrideOutputAudioPort(on ? .speaker : .none)
            } catch {
                NSLog("[BzCall] haut-parleur : \(error.localizedDescription)")
            }
            call.resolve()
        }
    }

    /// Muet changé dans l'app : met à jour le bouton muet de l'écran d'appel CallKit.
    @objc func setMuted(_ call: CAPPluginCall) {
        let id = call.getString("id") ?? ""
        let muted = call.getBool("muted") ?? false
        DispatchQueue.main.async {
            BzCallManager.shared.setMuted(id: id, muted: muted)
            call.resolve()
        }
    }

    /// Sur iOS, les plantages sont collectés par Apple (Xcode → Organizer → Crashes, TestFlight).
    @objc func getLastCrash(_ call: CAPPluginCall) {
        call.resolve([:])
    }

    /// Android seulement (service au premier plan) : CallKit garde l'audio actif sur iOS.
    @objc func setCallActive(_ call: CAPPluginCall) {
        call.resolve()
    }
    // MARK: - Coffre des secrets (src/platform/secret-vault.ts)
    // Tous les secrets des comptes (mot de passe SIP, jetons) en un seul bloc JSON, gardé dans le
    // Trousseau iOS : chiffré par le système, lisible après le premier déverrouillage, jamais
    // synchronisé vers un autre appareil (ThisDeviceOnly).

    private let vaultService = "ca.bztelecom.bzconnect.vault"
    private let vaultAccount = "secrets"

    private func vaultQuery() -> [String: Any] {
        return [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: vaultService,
            kSecAttrAccount as String: vaultAccount,
        ]
    }

    /// Renvoie { data: "<JSON des secrets>" } ("" si le coffre est vide).
    @objc func secretLoad(_ call: CAPPluginCall) {
        var query = vaultQuery()
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &out)
        if status == errSecItemNotFound {
            call.resolve(["data": ""])
            return
        }
        guard status == errSecSuccess, let data = out as? Data, let text = String(data: data, encoding: .utf8) else {
            call.reject("Coffre des secrets illisible (\(status))")
            return
        }
        call.resolve(["data": text])
    }

    /// Remplace tout le coffre par { data: "<JSON des secrets>" }.
    @objc func secretSave(_ call: CAPPluginCall) {
        let data = Data((call.getString("data") ?? "").utf8)
        let attributes: [String: Any] = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        ]
        var status = SecItemUpdate(vaultQuery() as CFDictionary, attributes as CFDictionary)
        if status == errSecItemNotFound {
            var add = vaultQuery()
            add.merge(attributes) { _, new in new }
            status = SecItemAdd(add as CFDictionary, nil)
        }
        if status == errSecSuccess {
            call.resolve()
        } else {
            call.reject("Coffre des secrets indisponible (\(status))")
        }
    }
}
