package ca.bztelecom.phone;

import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import java.io.PrintWriter;
import java.io.StringWriter;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.JSObject;

/** Activité principale de l'app (remplace MainActivity générée par Capacitor, voir AndroidManifest.xml). */
public class BzMainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        installCrashRecorder();
        registerPlugin(BzCallPlugin.class);
        registerPlugin(BzUdpPlugin.class);
        normalizeDialIntent(getIntent());
        super.onCreate(savedInstanceState);
        handleCallIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        normalizeDialIntent(intent);
        super.onNewIntent(intent);
        handleCallIntent(intent);
    }

    @Override
    public void onResume() {
        super.onResume();
        BzCallBus.activityVisible = true;
    }

    @Override
    public void onPause() {
        super.onPause();
        BzCallBus.activityVisible = false;
    }

    /**
     * Rapport de plantage natif : la trace est enregistrée avant que l'app se ferme, puis
     * envoyée par le JavaScript au lancement suivant (src/crash.ts → passerelle /v1/report).
     */
    private void installCrashRecorder() {
        final Thread.UncaughtExceptionHandler previous = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((thread, error) -> {
            try {
                StringWriter sw = new StringWriter();
                error.printStackTrace(new PrintWriter(sw));
                String trace = sw.toString();
                if (trace.length() > 6000) trace = trace.substring(0, 6000);
                getSharedPreferences("bzcall", 0).edit()
                    .putString("last_crash", "Plantage Android (" + Build.MODEL + ", API " + Build.VERSION.SDK_INT + ") : " + trace)
                    .putLong("last_crash_at", System.currentTimeMillis())
                    .commit();
            } catch (Throwable ignored) {
            }
            if (previous != null) previous.uncaughtException(thread, error);
        });
    }

    /**
     * Clic pour appeler : un numéro touché ailleurs (site web, courriel, Contacts) arrive en
     * ACTION_DIAL ou ACTION_VIEW avec tel: / sip:. Le plugin App de Capacitor ne transmet au
     * JavaScript (appUrlOpen) que les ACTION_VIEW : on convertit DIAL en VIEW.
     */
    private void normalizeDialIntent(Intent intent) {
        if (intent == null || intent.getData() == null) return;
        if (Intent.ACTION_DIAL.equals(intent.getAction())) intent.setAction(Intent.ACTION_VIEW);
    }

    private void handleCallIntent(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        String id = intent.getStringExtra("id");
        if (id == null) return;
        boolean answer = BzCallNotifier.ACTION_ANSWER.equals(action);
        if (!answer && !BzCallNotifier.ACTION_OPEN.equals(action)) return;

        // Afficher l'appel par-dessus l'écran verrouillé
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        }
        if (answer) {
            BzCallNotifier.cancel(this, id);
            JSObject o = new JSObject();
            o.put("id", id);
            BzCallBus.emit("callAnswered", o); // le JS répondra dès que l'INVITE arrive
        }
    }
}
