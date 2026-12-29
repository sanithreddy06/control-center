package cv.centraa.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

public final class Alerts extends FirebaseMessagingService {

  static PendingIntent inbox(Context context) {
    Intent i = new Intent(context, Centra.class)
      .setAction(Intent.ACTION_VIEW)
      .setData(Uri.parse("centra://notifications"))
      .addFlags(
        Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP
      );
    return PendingIntent.getActivity(
      context,
      1,
      i,
      PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
    );
  }

  @Override
  public void onMessageReceived(RemoteMessage message) {
    String id = message.getData().get("alert");
    if (id == null || id.length() > 256) return;
    if (
      android.os.Build.VERSION.SDK_INT >= 33 &&
      checkSelfPermission("android.permission.POST_NOTIFICATIONS") != 0
    ) return;
    NotificationManager manager = getSystemService(NotificationManager.class);
    manager.createNotificationChannel(
      new NotificationChannel(
        "due",
        "Workspace reminders",
        NotificationManager.IMPORTANCE_DEFAULT
      )
    );
    Notification note = new Notification.Builder(this, "due")
      .setSmallIcon(android.R.drawable.ic_dialog_info)
      .setContentTitle("Centra")
      .setContentText("New workspace reminder")
      .setVisibility(Notification.VISIBILITY_PRIVATE)
      .setContentIntent(inbox(this))
      .setAutoCancel(true)
      .setOnlyAlertOnce(true)
      .build();
    manager.notify(id, 0, note);
  }
}
