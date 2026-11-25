package ca.bztelecom.phone;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import com.getcapacitor.JSObject;

/** Bouton « Refuser » de la notification : fonctionne même si l'app n'est pas ouverte. */
public class BzCallActionReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (!BzCallNotifier.ACTION_DECLINE.equals(intent.getAction())) return;
        String id = intent.getStringExtra("id");
        if (id == null) return;
        BzCallNotifier.cancel(context, id);
        BzCallNotifier.postToGateway(context, id, "decline"); // FreePBX bascule sur « occupé »
        JSObject o = new JSObject();
        o.put("id", id);
        BzCallBus.emit("callEnded", o);
    }
}
