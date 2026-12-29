package cv.centraa.app;

import android.app.Activity;
import android.os.Bundle;
import android.view.*;
import android.widget.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import org.json.*;

public class Centra extends Activity {

  LinearLayout column;
  String token = "";
  boolean busy;
  JSONArray items = new JSONArray();

  javax.crypto.SecretKey deviceKey() throws Exception {
    java.security.KeyStore store = java.security.KeyStore.getInstance(
      "AndroidKeyStore"
    );
    store.load(null);
    if (!store.containsAlias("centra")) {
      javax.crypto.KeyGenerator gen = javax.crypto.KeyGenerator.getInstance(
        "AES",
        "AndroidKeyStore"
      );
      gen.init(
        new android.security.keystore.KeyGenParameterSpec.Builder("centra", 3)
          .setBlockModes("GCM")
          .setEncryptionPaddings("NoPadding")
          .build()
      );
      gen.generateKey();
    }
    return (javax.crypto.SecretKey) store.getKey("centra", null);
  }

  JSONArray pending = new JSONArray();
  String module = "Tasks";
  boolean conflict = false;
  final String[] modules =
    "Today Settings Tasks Notes Projects Habits Calendar Exams Bookmarks Knowledge Domains Sites Finance Budgets Goals Reminders Accounts Bills Subscriptions Milestones Vault Analytics Notifications".split(
      " "
    );

  void editor(JSONObject original) {
    LinearLayout form = new LinearLayout(this);
    form.setOrientation(LinearLayout.VERTICAL);
    String[] keys = { "title", "detail", "due", "amount" };
    EditText[] fields = new EditText[keys.length];
    for (int i = 0; i < keys.length; i++) {
      EditText e = (fields[i] = new EditText(this));
      e.setHint(i == 2 ? "YYYY-MM-DD" : i == 3 ? "Amount (INR)" : keys[i]);
      if (original != null) e.setText(
        i == 3
          ? java.math.BigDecimal.valueOf(
              original.optLong("amount"),
              2
            ).toString()
          : original.optString(keys[i])
      );
      form.addView(e);
    }
    android.app.AlertDialog.Builder builder =
      new android.app.AlertDialog.Builder(this);
    if (
      original != null &&
      original
        .optString("kind")
        .matches("Tasks|Notes|Bookmarks|Knowledge|Projects")
    ) {
      builder.setNeutralButton("Share", (d, w) -> {
        android.content.Intent share = new android.content.Intent(
          android.content.Intent.ACTION_SEND
        )
          .setType("text/plain")
          .putExtra(
            android.content.Intent.EXTRA_TEXT,
            fields[0].getText().toString() +
              "\n" +
              fields[1].getText().toString()
          );
        startActivity(
          android.content.Intent.createChooser(share, "Share record")
        );
      });
    }
    android.app.AlertDialog dialog = builder
      .setTitle(module)
      .setView(form)
      .setPositiveButton("Save", null)
      .setNegativeButton("Cancel", null)
      .show();
    dialog.getButton(-1).setOnClickListener(v -> {
      try {
        JSONObject row =
          original == null
            ? new JSONObject().put(
                "kind",
                module.equals("Today") ? "Tasks" : module
              )
            : new JSONObject(original.toString());
        for (int i = 0; i < 3; i++) row.put(
          keys[i],
          fields[i].getText().toString()
        );
        String amount = fields[3].getText().toString();
        row.put(
          "amount",
          amount.isEmpty()
            ? 0
            : new java.math.BigDecimal(amount)
                .movePointRight(2)
                .longValueExact()
        );
        if (row.getString("title").trim().isEmpty()) throw new Exception();
        if (!row.getString("due").isEmpty()) java.time.LocalDate.parse(
          row.getString("due")
        );
        if (!busy) {
          sync("save", row.toString(), "");
          dialog.dismiss();
        }
      } catch (Exception ex) {
        fields[0].setError("Check title, date and amount");
      }
    });
  }

  interface Work {
    void call() throws Exception;
  }

  void work(Work task) {
    if (busy) return;
    busy = true;
    new Thread(() -> {
      try {
        task.call();
      } catch (Exception ex) {
        runOnUiThread(() ->
          Toast.makeText(
            this,
            "Operation failed. Check connection, format and access.",
            Toast.LENGTH_LONG
          ).show()
        );
      } finally {
        runOnUiThread(() -> busy = false);
      }
    }).start();
  }

  String downloadId = "",
    selectedAccount = "";

  void pick(int code) {
    android.content.Intent pick = new android.content.Intent(
      android.content.Intent.ACTION_OPEN_DOCUMENT
    );
    pick.addCategory(android.content.Intent.CATEGORY_OPENABLE);
    pick.setType("*/*");
    startActivityForResult(pick, code);
  }

  void listDocuments() throws Exception {
    JSONArray docs = new JSONArray(request("/vault", null));
    runOnUiThread(() -> {
      if (!module.equals("Vault")) return;
      render();
      button("Upload private document", v -> pick(11));
      button("Lock now", v -> {
        render();
        work(() -> request("/vault/lock", new JSONObject()));
      });
      for (int i = 0; i < docs.length(); i++) {
        JSONObject doc = docs.optJSONObject(i);
        button(doc.optString("name"), v -> {
          downloadId = doc.optString("id");
          android.content.Intent save = new android.content.Intent(
            android.content.Intent.ACTION_CREATE_DOCUMENT
          );
          save.setType("application/octet-stream");
          save.putExtra(
            android.content.Intent.EXTRA_TITLE,
            doc.optString("name")
          );
          startActivityForResult(save, 12);
        });
      }
    });
  }

  protected void onActivityResult(
    int code,
    int result,
    android.content.Intent intent
  ) {
    super.onActivityResult(code, result, intent);
    if (code == 21 || code == 22) {
      if (workspace != null) workspace.result(
        code,
        result == RESULT_OK && intent != null ? intent.getData() : null
      );
      return;
    }
    if (
      result != RESULT_OK || intent == null || intent.getData() == null
    ) return;
    android.net.Uri uri = intent.getData();
    work(() -> {
      if (code == 12) {
        byte[] file = transfer("/vault/" + downloadId, null, false);
        try (OutputStream out = getContentResolver().openOutputStream(uri)) {
          out.write(file);
        }
        return;
      }
      String name = "upload";
      try (
        android.database.Cursor cursor = getContentResolver().query(
          uri,
          new String[] { "_display_name" },
          null,
          null,
          null
        )
      ) {
        if (cursor != null && cursor.moveToFirst()) name = cursor.getString(0);
      }
      byte[] data;
      try (
        InputStream in = getContentResolver().openInputStream(uri);
        ByteArrayOutputStream out = new ByteArrayOutputStream()
      ) {
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) != -1) {
          if (out.size() + n > 8388608) throw new IOException();
          out.write(buf, 0, n);
        }
        data = out.toByteArray();
      }
      if (code == 11) {
        transfer("/vault?name=" + URLEncoder.encode(name, "UTF-8"), data, true);
        listDocuments();
      } else if (code == 13) {
        String ext = name
          .substring(name.lastIndexOf('.') + 1)
          .toLowerCase(java.util.Locale.ROOT);
        if (
          !ext.matches("csv|tsv|ofx|qfx|qif|pdf|xlsx")
        ) throw new IOException();
        String csv = ext.matches("csv|tsv|ofx|qfx|qif")
          ? new String(data, StandardCharsets.UTF_8)
          : new JSONObject(
              new String(
                transfer("/extract/" + ext, data, true),
                StandardCharsets.UTF_8
              )
            ).getString("csv");
        JSONObject payload = new JSONObject()
          .put("csv", csv)
          .put("account", selectedAccount);
        JSONObject review = new JSONObject(request("/import", payload));
        String summary =
          "Import " +
          review.getInt("count") +
          " transactions? Skip " +
          review.getJSONArray("duplicates").length() +
          " possible duplicates.";
        runOnUiThread(() ->
          new android.app.AlertDialog.Builder(this)
            .setMessage(summary)
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Import", (dlg, n) ->
              work(() -> {
                request("/import", payload.put("commit", true));
                items = new JSONArray(request("/items", null));
                runOnUiThread(this::render);
              })
            )
            .show()
        );
      }
    });
  }

  boolean special() {
    if (module.equals("Settings")) {
      button("Load preferences", v ->
        work(() -> {
          JSONObject prefs = new JSONObject(
            request("/settings", null)
          ).getJSONObject("settings");
          runOnUiThread(() -> {
            render();
            EditText name = field("Display name");
            name.setText(prefs.optString("name"));
            CheckBox push = new CheckBox(this);
            push.setText("Push alerts");
            push.setChecked(!prefs.optString("push").equals("off"));
            column.addView(push);
            CheckBox mail = new CheckBox(this);
            mail.setText("Email alerts");
            mail.setChecked(!prefs.optString("email").equals("off"));
            column.addView(mail);
            button("Save preferences", b -> {
              String label = name.getText().toString(),
                pushValue = push.isChecked() ? "on" : "off",
                mailValue = mail.isChecked() ? "on" : "off";
              work(() -> {
                request(
                  "/settings",
                  new JSONObject()
                    .put("name", label)
                    .put("email", mailValue)
                    .put("push", pushValue)
                );
                runOnUiThread(this::render);
              });
            });
          });
        })
      );
      button("Sign out", v -> sync("logout", "", ""));
      return true;
    }
    if (module.equals("Vault")) {
      EditText pass = field("Re-enter password");
      pass.setInputType(129);
      button("Unlock", v -> {
        String value = pass.getText().toString();
        pass.setText("");
        work(() -> {
          request("/unlock", new JSONObject().put("password", value));
          listDocuments();
        });
      });
      return true;
    }
    if (module.equals("Finance")) {
      EditText account = field("Account name");
      button("Import statement", v -> {
        selectedAccount = account.getText().toString();
        if (!selectedAccount.trim().isEmpty()) pick(13);
      });
    }
    if (module.equals("Notifications") || module.equals("Analytics")) {
      boolean alerts = module.equals("Notifications");
      button("Refresh " + module, v ->
        work(() -> {
          JSONArray rows = alerts
            ? new JSONArray(request("/notifications", null))
            : new JSONObject(request("/traffic", null)).getJSONArray("path");
          runOnUiThread(() -> {
            render();
            for (int i = 0; i < rows.length(); i++) {
              JSONObject row = rows.optJSONObject(i);
              if (alerts) button(
                (row.optInt("seen") == 0 ? "● " : "") + row.optString("title"),
                b ->
                  work(() -> {
                    request(
                      "/notifications",
                      new JSONObject()
                        .put("id", row.optString("id"))
                        .put("seen", true)
                    );
                    runOnUiThread(() -> b.setEnabled(false));
                  })
              );
              else button(
                row.optString("label") + " · " + row.optInt("views") + " views",
                b -> {}
              );
            }
          });
        })
      );
      return true;
    }
    return false;
  }

  Workspace workspace;

  void onReady() {
    button("Open full workspace", v -> {
      if (!busy && workspace == null) try {
        workspace = new Workspace(this);
      } catch (IOException error) {
        Toast.makeText(this, "Workspace unavailable", Toast.LENGTH_LONG).show();
      }
    });
    EditText search = field("Search records");
    search.setImeOptions(android.view.inputmethod.EditorInfo.IME_ACTION_SEARCH);
    search.setOnEditorActionListener((v, action, event) -> {
      String text = v.getText().toString().toLowerCase(java.util.Locale.ROOT);
      if (text.isEmpty()) {
        render();
        return true;
      }
      column.removeAllViews();
      button("Back", b -> render());
      for (int n = 0; n < items.length(); n++) {
        JSONObject row = items.optJSONObject(n);
        if (
          (row.optString("title") + " " + row.optString("detail"))
            .toLowerCase(java.util.Locale.ROOT)
            .contains(text)
        ) button(row.optString("title") + " · " + row.optString("kind"), b -> {
          module = row.optString("kind");
          editor(row);
        });
      }
      return true;
    });
    button(module + "  ▾", v ->
      new android.app.AlertDialog.Builder(this)
        .setItems(modules, (dlg, n) -> {
          module = modules[n];
          render();
        })
        .show()
    );
    if (special()) return;
    button("New " + (module.equals("Today") ? "task" : module), v ->
      editor(null)
    );
    if (workspacePending()) {
      TextView hint = new TextView(this);
      hint.setText("Open full workspace to sync edits");
      column.addView(hint);
    }
    button("Sync · " + pending.length() + " pending", v -> sync("", "", ""));
    if (conflict) button("Save conflicting change as copy", v ->
      sync("copy", "", "")
    );
    button("Sign out", v -> sync("logout", "", ""));
    for (int i = 0; i < pending.length(); i++) button(
      "Pending · " + pending.optJSONObject(i).optString("title"),
      v -> sync("", "", "")
    );
    for (int i = 0; i < items.length(); i++) {
      JSONObject row = items.optJSONObject(i);
      if (
        module.equals("Today")
          ? row.optInt("done") != 0 ||
              !row.optString("due").equals(java.time.LocalDate.now().toString())
          : !module.equals(row.optString("kind"))
      ) continue;
      String money =
        row.optLong("amount") == 0
          ? ""
          : " · ₹" + java.math.BigDecimal.valueOf(row.optLong("amount"), 2);
      button(
        (row.optInt("done") == 1 ? "✓ " : "○ ") +
          row.optString("title") +
          money +
          "\n" +
          row.optString("due") +
          " " +
          row.optString("detail"),
        v -> editor(row)
      );
      column
        .getChildAt(column.getChildCount() - 1)
        .setOnLongClickListener(v -> {
          sync("toggle", row.toString(), "");
          return true;
        });
    }
  }

  final android.os.Handler handler = new android.os.Handler(
    android.os.Looper.getMainLooper()
  );
  final Runnable retry = new Runnable() {
    public void run() {
      if (!busy && !token.isEmpty() && !conflict && pending.length() > 0) sync(
        "",
        "",
        ""
      );
      handler.postDelayed(this, 30000);
    }
  };

  protected void onResume() {
    super.onResume();
    handler.postDelayed(retry, 30000);
  }

  protected void onPause() {
    handler.removeCallbacks(retry);
    super.onPause();
  }

  volatile String offline = "{}";

  boolean workspacePending() {
    try {
      JSONArray q = new JSONObject(offline).optJSONArray("queue");
      return q != null && q.length() > 0;
    } catch (Exception e) {
      return true;
    }
  }

  static class HTTPFailure extends IOException {

    final int status;

    HTTPFailure(int status) {
      this.status = status;
    }
  }

  JSONArray safeRows() {
    JSONArray safe = new JSONArray();
    for (int i = 0; i < items.length(); i++) {
      JSONObject row = items.optJSONObject(i);
      if (
        row != null &&
        !row
          .optString("kind")
          .matches("Finance|Bills|Subscriptions|Accounts|Goals|Budgets|Vault")
      ) safe.put(row);
    }
    return safe;
  }

  synchronized void persist() throws Exception {
    javax.crypto.Cipher c = javax.crypto.Cipher.getInstance(
      "AES/GCM/NoPadding"
    );
    c.init(javax.crypto.Cipher.ENCRYPT_MODE, deviceKey());
    JSONArray safe = safeRows();
    JSONObject state = new JSONObject()
      .put("token", token)
      .put("pending", pending)
      .put("offline", offline)
      .put("items", safe)
      .put("api", Config.API);
    byte[] bytes = c.doFinal(state.toString().getBytes(StandardCharsets.UTF_8));
    ByteArrayOutputStream out = new ByteArrayOutputStream();
    out.write(c.getIV());
    out.write(bytes);
    try (FileOutputStream file = openFileOutput("cache.new", MODE_PRIVATE)) {
      file.write(out.toByteArray());
    }
    if (
      !getFileStreamPath("cache.new").renameTo(getFileStreamPath("cache"))
    ) throw new IOException();
  }

  void restore() {
    try (FileInputStream in = openFileInput("cache")) {
      byte[] data = new byte[(int) in.getChannel().size()];
      new DataInputStream(in).readFully(data);
      javax.crypto.Cipher c = javax.crypto.Cipher.getInstance(
        "AES/GCM/NoPadding"
      );
      c.init(
        javax.crypto.Cipher.DECRYPT_MODE,
        deviceKey(),
        new javax.crypto.spec.GCMParameterSpec(128, data, 0, 12)
      );
      JSONObject state = new JSONObject(
        new String(
          c.doFinal(data, 12, data.length - 12),
          StandardCharsets.UTF_8
        )
      );
      if (Config.API.equals(state.getString("api"))) {
        if (state.has("pending")) pending = state.getJSONArray("pending");
        offline = state.optString("offline", "{}");
        items = state.getJSONArray("items");
        token = state.getString("token");
      }
    } catch (Exception ignored) {
      deleteFile("cache");
    }
  }

  void notifyDue() {
    if (
      android.os.Build.VERSION.SDK_INT >= 33 &&
      checkSelfPermission("android.permission.POST_NOTIFICATIONS") != 0
    ) {
      requestPermissions(
        new String[] { "android.permission.POST_NOTIFICATIONS" },
        1
      );
      return;
    }
    android.app.NotificationManager manager = getSystemService(
      android.app.NotificationManager.class
    );
    manager.createNotificationChannel(
      new android.app.NotificationChannel("due", "Due today", 3)
    );
    int due = 0;
    for (int i = 0; i < items.length(); i++) {
      JSONObject row = items.optJSONObject(i);
      if (
        row.optInt("done") == 0 &&
        java.time.LocalDate.now().toString().equals(row.optString("due"))
      ) due++;
    }
    if (due > 0) manager.notify(
      1,
      new android.app.Notification.Builder(this, "due")
        .setContentTitle("Centra")
        .setContentText(due + " due today")
        .setSmallIcon(android.R.drawable.ic_dialog_info)
        .setContentIntent(Alerts.inbox(this))
        .setAutoCancel(true)
        .setOnlyAlertOnce(true)
        .build()
    );
    else manager.cancel(1);
  }

  EditText email, password;

  @Override
  protected void onNewIntent(android.content.Intent intent) {
    super.onNewIntent(intent);
    setIntent(intent);
    if (
      intent.hasExtra("alert") ||
      "centra://notifications".equals(intent.getDataString())
    ) {
      module = "Notifications";
      if (workspace != null) workspace.inbox();
      else render();
    }
  }

  public void onCreate(Bundle state) {
    super.onCreate(state);
    getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
    ScrollView view = new ScrollView(this);
    column = new LinearLayout(this);
    column.setOrientation(LinearLayout.VERTICAL);
    column.setPadding(48, 96, 48, 48);
    view.addView(column);
    setContentView(view);
    restore();
    if (
      getIntent().hasExtra("alert") ||
      "centra://notifications".equals(getIntent().getDataString())
    ) module = "Notifications";
    render();
  }

  EditText field(String name) {
    EditText e = new EditText(this);
    e.setHint(name);
    e.setSingleLine();
    column.addView(e);
    return e;
  }

  void button(String name, View.OnClickListener action) {
    Button b = new Button(this);
    b.setText(name);
    b.setAllCaps(false);
    b.setOnClickListener(action);
    column.addView(b);
  }

  void render() {
    column.removeAllViews();
    TextView heading = new TextView(this);
    heading.setText("Centra");
    heading.setTextSize(34);
    column.addView(heading);
    if (token.isEmpty()) {
      email = field("Email");
      password = field("Password");
      password.setInputType(129);
      button("Sign in", v ->
        sync("login", email.getText().toString(), password.getText().toString())
      );
      return;
    }
    onReady();
  }

  String request(String path, JSONObject data) throws Exception {
    return new String(
      transfer(
        path,
        data == null ? null : data.toString().getBytes(StandardCharsets.UTF_8),
        false
      ),
      StandardCharsets.UTF_8
    );
  }

  byte[] transfer(String path, byte[] data, boolean binary) throws Exception {
    return transfer(path, data, binary, data == null ? "GET" : "POST");
  }

  byte[] transfer(
    String path,
    byte[] data,
    boolean binary,
    String method
  ) throws Exception {
    HttpURLConnection c = (HttpURLConnection) new URL(
      Config.API + path
    ).openConnection();
    c.setRequestMethod(method);
    c.setInstanceFollowRedirects(false);
    c.setConnectTimeout(10000);
    c.setReadTimeout(15000);
    c.setRequestProperty("Authorization", "Bearer " + token);
    try {
      if (data != null) {
        c.setDoOutput(true);
        c.setRequestProperty(
          "Content-Type",
          binary ? "application/octet-stream" : "application/json"
        );
        try (OutputStream out = c.getOutputStream()) {
          out.write(data);
        }
      }
      if (c.getResponseCode() == 401) {
        token = "";
        items = new JSONArray();
        persist();
      }
      if (c.getResponseCode() == 409 && workspace == null) conflict = true;
      if (c.getResponseCode() >= 400) throw new HTTPFailure(
        c.getResponseCode()
      );
      try (
        InputStream in = c.getInputStream();
        ByteArrayOutputStream out = new ByteArrayOutputStream()
      ) {
        byte[] buf = new byte[4096];
        int n;
        while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
        return out.toByteArray();
      }
    } finally {
      c.disconnect();
    }
  }

  void sync(String action, String a, String b) {
    if (busy) return;
    busy = true;
    new Thread(() -> {
      try {
        if (action.equals("login")) token = new JSONObject(
          request("/login", new JSONObject().put("email", a).put("password", b))
        ).getString("token");
        if (action.equals("copy") && pending.length() > 0) {
          JSONObject row = pending.getJSONObject(0);
          row.remove("id");
          row.remove("updated");
          row.put("operation", java.util.UUID.randomUUID().toString());
          conflict = false;
          persist();
        }
        if (action.equals("save") || action.equals("toggle")) {
          JSONObject row = new JSONObject(a);
          row.put("operation", java.util.UUID.randomUUID().toString());
          if (action.equals("toggle")) {
            row.put("done", 1 - row.optInt("done"));
            row.put("stage", row.optInt("done") == 1 ? "Done" : "Active");
          }
          if (
            !row
              .optString("kind")
              .matches(
                "Finance|Bills|Subscriptions|Accounts|Goals|Budgets|Vault"
              )
          ) {
            pending.put(row);
            persist();
          } else request("/items", row);
        }
        if (
          action.equals("logout") &&
          (pending.length() > 0 || workspacePending())
        ) throw new IOException();
        while (pending.length() > 0) {
          request("/items", pending.getJSONObject(0));
          pending.remove(0);
          persist();
        }
        if (action.equals("logout")) {
          try {
            request("/logout", new JSONObject());
          } catch (Exception ignored) {}
          deleteFile("cache");
          deleteFile("cache.new");
          offline = "{}";
          token = "";
          items = new JSONArray();
        } else {
          items = new JSONArray(request("/items", null));
          persist();
          runOnUiThread(() -> {
            notifyDue();
            Config.register(this);
          });
        }
        runOnUiThread(this::render);
      } catch (Exception error) {
        runOnUiThread(() -> {
          render();
          Toast.makeText(
            this,
            conflict
              ? "Changed elsewhere. Save as copy to preserve both."
              : "Sync failed. Check session and connection.",
            Toast.LENGTH_LONG
          ).show();
        });
      } finally {
        runOnUiThread(() -> busy = false);
      }
    }).start();
  }
}
