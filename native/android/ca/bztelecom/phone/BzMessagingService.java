package ca.bztelecom.phone;

import androidx.annotation.NonNull;
import com.getcapacitor.JSObject;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.Map;

/** Réception des messages FCM envoyés par la passerelle (appel entrant / annulation). */
public class BzMessagingService extends FirebaseMessagingService {

    @Override
    public void onNewToken(@NonNull String token) {
        JSObject d = new JSObject();
        d.put("platform", "android");
        d.put("token", token);
        BzCallBus.emit("tokenChanged", d);
    }

    @Override
    public void onMessageReceived(@NonNull RemoteMessage msg) {
        Map<String, String> d = msg.getData();
        String type = d.get("type");
        String id = d.get("id");
        if (id == null) return;

        if ("cancel".equals(type)) {
            BzCallNotifier.cancel(this, id);
            JSObject o = new JSObject();
            o.put("id", id);
            BzCallBus.emit("callCancelled", o);
            return;
        }
        if (!"incoming_call".equals(type)) return;

        String from = d.get("from") != null ? d.get("from") : BzCallNotifier.tr("Inconnu", "Unknown");
        String name = d.get("name") != null ? d.get("name") : from;
        String gw = d.get("gw") != null ? d.get("gw") : "";
        BzCallNotifier.rememberGateway(this, id, gw);

        JSObject o = new JSObject();
        o.put("id", id);
        o.put("from", from);
        o.put("name", name);
        o.put("gw", gw);
        o.put("at", System.currentTimeMillis());
        // Si l'app tourne, le JS s'enregistre tout de suite en SIP ; sinon l'événement attend
        // l'ouverture de l'app (réponse depuis la notification).
        BzCallBus.emit("incomingPush", o);

        // App à l'écran : elle sonne elle-même. Sinon : notification d'appel.
        if (!(BzCallBus.activityVisible && BzCallBus.jsReady())) {
            BzCallNotifier.showIncoming(this, id, from, name);
        }
    }
}
