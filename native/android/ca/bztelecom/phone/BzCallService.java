package ca.bztelecom.phone;

import android.app.Notification;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import androidx.core.app.NotificationCompat;

/** Service au premier plan pendant une communication : garde le micro actif écran éteint. */
public class BzCallService extends Service {
    private static final int NOTIF_ID = 42;

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        BzCallNotifier.ensureChannels(this);
        PendingIntent open = PendingIntent.getActivity(
            this, 0,
            new Intent(this, BzMainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE
        );
        Notification n = new NotificationCompat.Builder(this, BzCallNotifier.CHANNEL_ONGOING)
            .setSmallIcon(android.R.drawable.sym_action_call)
            .setContentTitle(BzCallNotifier.tr("Appel en cours", "Ongoing call"))
            .setContentText("Bz Direct")
            .setOngoing(true)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setContentIntent(open)
            .build();
        if (Build.VERSION.SDK_INT >= 30) {
            startForeground(NOTIF_ID, n,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL | ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
        } else if (Build.VERSION.SDK_INT >= 29) {
            startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL);
        } else {
            startForeground(NOTIF_ID, n);
        }
        return START_NOT_STICKY;
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
