package ca.bztelecom.phone;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.os.Build;
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.Person;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/** Notification d'appel entrant (style « appel » d'Android 12+, plein écran sur écran verrouillé). */
public final class BzCallNotifier {
    static final String CHANNEL_INCOMING = "incoming_calls_v1";
    static final String CHANNEL_ONGOING = "ongoing_call";
    static final String ACTION_OPEN = "ca.bztelecom.phone.OPEN_CALL";
    static final String ACTION_ANSWER = "ca.bztelecom.phone.ANSWER";
    static final String ACTION_DECLINE = "ca.bztelecom.phone.DECLINE";
    /** Texte selon la langue du téléphone (français par défaut au Québec, anglais sinon). */
    static String tr(String fr, String en) {
        String l = java.util.Locale.getDefault().getLanguage();
        return "en".equals(l) || !"fr".equals(l) && !l.isEmpty() ? en : fr;
    }

    private static final String PREFS = "bzcall";

    private BzCallNotifier() {}

    static int notifId(String id) {
        return 1000 + (id.hashCode() & 0x0fffffff);
    }

    static void ensureChannels(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm.getNotificationChannel(CHANNEL_INCOMING) == null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL_INCOMING, tr("Appels entrants", "Incoming calls"), NotificationManager.IMPORTANCE_HIGH);
            ch.setDescription(tr("Sonnerie des appels Bz Direct", "Bz Direct call ringtone"));
            ch.setSound(
                RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE),
                new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build()
            );
            ch.enableVibration(true);
            ch.setVibrationPattern(new long[] { 0, 1000, 1000 });
            ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            nm.createNotificationChannel(ch);
        }
        if (nm.getNotificationChannel(CHANNEL_ONGOING) == null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL_ONGOING, tr("Appel en cours", "Ongoing call"), NotificationManager.IMPORTANCE_LOW);
            nm.createNotificationChannel(ch);
        }
    }

    static void showIncoming(Context c, String id, String from, String name) {
        ensureChannels(c);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        int n = notifId(id);

        Intent open = new Intent(c, BzMainActivity.class).setAction(ACTION_OPEN).putExtra("id", id)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        Intent answer = new Intent(c, BzMainActivity.class).setAction(ACTION_ANSWER).putExtra("id", id)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        Intent decline = new Intent(c, BzCallActionReceiver.class).setAction(ACTION_DECLINE).putExtra("id", id);

        PendingIntent piOpen = PendingIntent.getActivity(c, n, open, flags);
        PendingIntent piAnswer = PendingIntent.getActivity(c, n + 1, answer, flags);
        PendingIntent piDecline = PendingIntent.getBroadcast(c, n + 2, decline, flags);

        String title = (name != null && !name.isEmpty()) ? name : from;
        Person caller = new Person.Builder().setName(title).setImportant(true).build();

        NotificationCompat.Builder b = new NotificationCompat.Builder(c, CHANNEL_INCOMING)
            .setSmallIcon(android.R.drawable.sym_call_incoming)
            .setContentTitle(title)
            .setContentText(from)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setAutoCancel(false)
            .setContentIntent(piOpen)
            // Écran verrouillé : ouvre directement l'écran d'appel de l'app
            .setFullScreenIntent(piOpen, true)
            .setTimeoutAfter(45_000)
            .setStyle(NotificationCompat.CallStyle.forIncomingCall(caller, piDecline, piAnswer));
        if (Build.VERSION.SDK_INT < 26) b.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE));

        Notification notification = b.build();
        notification.flags |= Notification.FLAG_INSISTENT; // la sonnerie se répète jusqu'à la réponse

        if (Build.VERSION.SDK_INT >= 33
            && ActivityCompat.checkSelfPermission(c, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            return;
        }
        NotificationManagerCompat.from(c).notify(n, notification);
    }

    static void cancel(Context c, String id) {
        if (id == null || id.isEmpty()) return;
        NotificationManagerCompat.from(c).cancel(notifId(id));
    }

    // -------------------------------------------------------------- passerelle

    static void rememberGateway(Context c, String id, String gw) {
        prefs(c).edit().putString("gw_" + id, gw).apply();
    }

    /** Prévient la passerelle (ex. refus) sans attendre le JavaScript. */
    static void postToGateway(Context c, String id, String action) {
        final String gw = prefs(c).getString("gw_" + id, null);
        if (gw == null) return;
        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(gw + "/v1/calls/" + id + "/" + action).openConnection();
                conn.setRequestMethod("POST");
                conn.setConnectTimeout(5000);
                conn.setReadTimeout(5000);
                conn.setDoOutput(true);
                try (OutputStream os = conn.getOutputStream()) {
                    os.write(new byte[0]);
                }
                conn.getResponseCode();
            } catch (Exception ignored) {
            } finally {
                if (conn != null) conn.disconnect();
            }
        }).start();
    }

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }
}
