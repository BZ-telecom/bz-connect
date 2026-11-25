package ca.bztelecom.phone;

import android.util.Pair;
import com.getcapacitor.JSObject;
import java.util.ArrayList;
import java.util.List;

/**
 * Relais d'événements natif → JavaScript.
 * Quand l'app est lancée par un push, le JS n'existe pas encore : les événements sont mis
 * en file et livrés dès que src/wake.ts appelle BzCall.ready().
 */
public final class BzCallBus {
    private static BzCallPlugin plugin;
    private static final List<Pair<String, JSObject>> queue = new ArrayList<>();

    /** Vrai quand l'activité est à l'écran (l'app gère alors elle-même la sonnerie). */
    static volatile boolean activityVisible = false;

    private BzCallBus() {}

    static synchronized void attach(BzCallPlugin p) {
        plugin = p;
        for (Pair<String, JSObject> e : queue) p.emit(e.first, e.second);
        queue.clear();
    }

    static synchronized void detach(BzCallPlugin p) {
        if (plugin == p) plugin = null;
    }

    static synchronized boolean jsReady() {
        return plugin != null;
    }

    static synchronized void emit(String event, JSObject data) {
        if (plugin != null) plugin.emit(event, data);
        else queue.add(new Pair<>(event, data));
    }
}
