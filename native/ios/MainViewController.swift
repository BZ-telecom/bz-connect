//  MainViewController.swift — enregistre le plugin local BzCall auprès de Capacitor.
//  Dans Main.storyboard, remplacer la classe du contrôleur « CAPBridgeViewController »
//  par « MainViewController » (module : App).

import Capacitor
import UIKit

class MainViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(BzCallPlugin())
    }
}
