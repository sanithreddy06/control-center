package cv.centraa.app;

class Config {

  static final String API = BuildConfig.API_BASE;

  static void register(Centra activity) {
    if (BuildConfig.FIREBASE_APP_ID.isEmpty()) return;
    if (com.google.firebase.FirebaseApp.getApps(activity).isEmpty()) {
      com.google.firebase.FirebaseApp.initializeApp(
        activity,
        new com.google.firebase.FirebaseOptions.Builder()
          .setApplicationId(BuildConfig.FIREBASE_APP_ID)
          .setApiKey(BuildConfig.FIREBASE_API_KEY)
          .setProjectId(BuildConfig.FIREBASE_PROJECT_ID)
          .setGcmSenderId(BuildConfig.FIREBASE_SENDER_ID)
          .build()
      );
    }
    com.google.firebase.messaging.FirebaseMessaging.getInstance()
      .getToken()
      .addOnSuccessListener(value -> {
        new Thread(() -> {
          try {
            activity.request(
              "/devices",
              new org.json.JSONObject()
                .put("platform", "android")
                .put("token", value)
            );
          } catch (Exception ignored) {}
        }).start();
      });
  }
}
