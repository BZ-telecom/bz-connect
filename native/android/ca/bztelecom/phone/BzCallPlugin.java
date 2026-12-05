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
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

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
    // ---- Coffre des secrets (src/platform/secret-vault.ts)
    // Le JS confie ici tous les secrets des comptes (mot de passe SIP, jetons) en un seul bloc JSON.
    // Le bloc est chiffré en AES-256-GCM avec une clé de l'Android Keystore : elle ne quitte jamais
    // le matériel sécurisé du téléphone et n'est pas exportable. Rien n'est écrit en clair.

    private static final String VAULT_ALIAS = "bzconnect.vault";
    private static final String VAULT_PREFS = "bzvault";

    private SecretKey vaultKey() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        KeyStore.Entry entry = ks.getEntry(VAULT_ALIAS, null);
        if (entry instanceof KeyStore.SecretKeyEntry) return ((KeyStore.SecretKeyEntry) entry).getSecretKey();
        KeyGenerator gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        gen.init(new KeyGenParameterSpec.Builder(VAULT_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build());
        return gen.generateKey();
    }

    /** Renvoie { data: "<JSON des secrets>" } ("" si le coffre est vide). */
    @PluginMethod
    public void secretLoad(PluginCall call) {
        try {
            String stored = getContext().getSharedPreferences(VAULT_PREFS, Context.MODE_PRIVATE).getString("blob", null);
            JSObject r = new JSObject();
            if (stored == null || !stored.contains(":")) {
                r.put("data", "");
                call.resolve(r);
                return;
            }
            String[] parts = stored.split(":", 2);
            byte[] iv = Base64.decode(parts[0], Base64.NO_WRAP);
            byte[] enc = Base64.decode(parts[1], Base64.NO_WRAP);
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, vaultKey(), new GCMParameterSpec(128, iv));
            r.put("data", new String(c.doFinal(enc), StandardCharsets.UTF_8));
            call.resolve(r);
        } catch (Exception e) {
            call.reject("Coffre des secrets illisible", e);
        }
    }

    /** Remplace tout le coffre par { data: "<JSON des secrets>" }. */
    @PluginMethod
    public void secretSave(PluginCall call) {
        String data = call.getString("data", "");
        try {
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.ENCRYPT_MODE, vaultKey());
            byte[] enc = c.doFinal(data.getBytes(StandardCharsets.UTF_8));
            String stored = Base64.encodeToString(c.getIV(), Base64.NO_WRAP) + ":" + Base64.encodeToString(enc, Base64.NO_WRAP);
            getContext().getSharedPreferences(VAULT_PREFS, Context.MODE_PRIVATE).edit().putString("blob", stored).apply();
            call.resolve();
        } catch (Exception e) {
            call.reject("Coffre des secrets indisponible", e);
        }
    }
}
