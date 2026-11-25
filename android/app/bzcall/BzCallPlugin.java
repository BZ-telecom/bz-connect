package ca.bztelecom.phone;

import android.Manifest;
import android.app.NotificationManager;
import android.content.Context;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.firebase.messaging.FirebaseMessaging;

/** Pont Capacitor entre le natif Android et le JavaScript (src/wake.ts). */
@CapacitorPlugin(name = "BzCall")
public class BzCallPlugin extends Plugin {

    void emit(String event, JSObject data) {
        notifyListeners(event, data, true);
    }

    @Override
    protected void handleOnDestroy() {
        BzCallBus.detach(this);
    }

    @PluginMethod
    public void ready(PluginCall call) {
        BzCallBus.attach(this);
        call.resolve();
    }

    @PluginMethod
    public void getTokens(PluginCall call) {
        try {
            FirebaseMessaging.getInstance().getToken().addOnCompleteListener(task -> {
                JSObject r = new JSObject();
                r.put("platform", "android");
                r.put("token", task.isSuccessful() && task.getResult() != null ? task.getResult() : "");
                call.resolve(r);
            });
        } catch (Exception e) {
            // Firebase non configuré (pas de google-services.json) : pas de réveil par push
            JSObject r = new JSObject();
            r.put("platform", "android");
            r.put("token", "");
            call.resolve(r);
        }
    }

    /** Appel reçu alors que l'app tourne en arrière-plan : notification d'appel du système. */
    @PluginMethod
    public void showIncoming(PluginCall call) {
        BzCallNotifier.showIncoming(getContext(), call.getString("id", ""), call.getString("from", ""), call.getString("name", ""));
        call.resolve();
    }

    @PluginMethod
    public void askNotificationPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 33
            && ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
            && getActivity() != null) {
            ActivityCompat.requestPermissions(getActivity(), new String[] { Manifest.permission.POST_NOTIFICATIONS }, 7301);
        }
        // Android 14+ : l'écran d'appel plein écran (téléphone verrouillé) demande une autorisation
        // spéciale. On ouvre le réglage une seule fois si elle n'est pas accordée.
        if (Build.VERSION.SDK_INT >= 34) {
            NotificationManager nm = getContext().getSystemService(NotificationManager.class);
            SharedPreferences prefs = getContext().getSharedPreferences("bzcall", 0);
            if (nm != null && !nm.canUseFullScreenIntent() && !prefs.getBoolean("fsi_asked", false)) {
                prefs.edit().putBoolean("fsi_asked", true).apply();
                Intent i = new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT,
                    Uri.parse("package:" + getContext().getPackageName()));
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                try {
                    getContext().startActivity(i);
                } catch (Exception ignored) {
                }
            }
        }
        call.resolve();
    }

    @PluginMethod
    public void endCall(PluginCall call) {
        BzCallNotifier.cancel(getContext(), call.getString("id", ""));
        getContext().stopService(new Intent(getContext(), BzCallService.class));
        call.resolve();
    }

    @PluginMethod
    public void reportAnswered(PluginCall call) {
        BzCallNotifier.cancel(getContext(), call.getString("id", ""));
        call.resolve();
    }

    @PluginMethod
    public void callUiShown(PluginCall call) {
        BzCallNotifier.cancel(getContext(), call.getString("id", ""));
        call.resolve();
    }

    /** Haut-parleur : bascule la sortie des appels entre l'écouteur et le haut-parleur. */
    @PluginMethod
    public void setSpeaker(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        AudioManager am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        if (am != null) {
            if (Build.VERSION.SDK_INT >= 31) {
                if (on) {
                    for (AudioDeviceInfo d : am.getAvailableCommunicationDevices()) {
                        if (d.getType() == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER) {
                            am.setCommunicationDevice(d);
                            break;
                        }
                    }
                } else {
                    am.clearCommunicationDevice();
                }
            } else {
                am.setMode(AudioManager.MODE_IN_COMMUNICATION);
                am.setSpeakerphoneOn(on);
            }
        }
        call.resolve();
    }

    /** iPhone seulement (CallKit) : rien à faire sur Android. */
    @PluginMethod
    public void setMuted(PluginCall call) {
        call.resolve();
    }

    /** Plantage natif du lancement précédent (enregistré par BzMainActivity), effacé après lecture. */
    @PluginMethod
    public void getLastCrash(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences("bzcall", 0);
        JSObject r = new JSObject();
        String crash = prefs.getString("last_crash", null);
        if (crash != null) {
            r.put("crash", crash);
            r.put("at", prefs.getLong("last_crash_at", 0));
            prefs.edit().remove("last_crash").remove("last_crash_at").apply();
        }
        call.resolve(r);
    }

    @PluginMethod
    public void setCallActive(PluginCall call) {
        Intent i = new Intent(getContext(), BzCallService.class);
        if (Boolean.TRUE.equals(call.getBoolean("active", false))) {
            try {
                ContextCompat.startForegroundService(getContext(), i);
            } catch (Exception e) {
                // Android 12+ refuse un service au premier plan démarré depuis l'arrière-plan
            }
        } else {
            getContext().stopService(i);
        }
        call.resolve();
    }
}
