package cv.centraa.app;

import android.app.Dialog;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.*;
import org.json.JSONObject;

final class Workspace {

  private final Centra host;
  private final Dialog dialog;
  private final WebView web;
  private final ExecutorService worker = Executors.newSingleThreadExecutor();
  private ValueCallback<Uri[]> picker;
  private byte[] export;
  private volatile boolean open = true;

  Workspace(Centra activity) throws IOException {
    host = activity;
    dialog = new Dialog(host, android.R.style.Theme_Material_NoActionBar);
    dialog.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
    web = new WebView(host);
    WebSettings settings = web.getSettings();
    settings.setJavaScriptEnabled(true);
    settings.setAllowFileAccess(false);
    settings.setAllowContentAccess(false);
    settings.setBlockNetworkLoads(true);
    settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
    settings.setDomStorageEnabled(false);
    web.setWebViewClient(
      new WebViewClient() {
        public boolean shouldOverrideUrlLoading(
          WebView view,
          WebResourceRequest request
        ) {
          return true;
        }
      }
    );
    web.setWebChromeClient(
      new WebChromeClient() {
        public boolean onShowFileChooser(
          WebView view,
          ValueCallback<Uri[]> callback,
          FileChooserParams params
        ) {
          if (picker != null) picker.onReceiveValue(null);
          picker = callback;
          Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT)
            .setType("*/*")
            .addCategory(Intent.CATEGORY_OPENABLE);
          host.startActivityForResult(pick, 21);
          return true;
        }
      }
    );
    web.addJavascriptInterface(this, "CentraHost");
    StringBuilder html = new StringBuilder();
    try (
      Reader r = new InputStreamReader(
        host.getAssets().open("index.html"),
        StandardCharsets.UTF_8
      )
    ) {
      char[] buf = new char[8192];
      int n;
      while ((n = r.read(buf)) != -1) html.append(buf, 0, n);
    }
    dialog.setContentView(web);
    dialog.setOnDismissListener(d -> {
      open = false;
      export = null;
      worker.shutdownNow();
      web.removeJavascriptInterface("CentraHost");
      web.destroy();
      host.workspace = null;
      if (host.token.isEmpty()) host.render();
      else host.sync("", "", "");
    });
    dialog.show();
    web.loadDataWithBaseURL(
      "https://centra.invalid/",
      html.toString(),
      "text/html",
      "UTF-8",
      null
    );
  }

  void inbox() {
    if (open) web.evaluateJavascript(
      "window.dispatchEvent(new Event('centra-inbox'))",
      null
    );
  }

  void result(int code, Uri uri) {
    if (code == 21 && picker != null) {
      picker.onReceiveValue(uri == null ? null : new Uri[] { uri });
      picker = null;
    }
    if (code == 22 && export != null) {
      byte[] bytes = export;
      export = null;
      if (uri != null) worker.execute(() -> {
        try (
          OutputStream out = host.getContentResolver().openOutputStream(uri)
        ) {
          out.write(bytes);
        } catch (Exception e) {
          host.runOnUiThread(() ->
            Toast.makeText(host, "Export failed", Toast.LENGTH_LONG).show()
          );
        }
      });
    }
  }

  @JavascriptInterface
  public void post(String raw) {
    if (!open) return;
    try {
      JSONObject msg = new JSONObject(raw);
      if (msg.optBoolean("close")) {
        host.runOnUiThread(dialog::dismiss);
        return;
      }
      if (msg.has("visit")) {
        Uri link = Uri.parse(msg.getString("visit"));
        if (
          ("https".equals(link.getScheme()) ||
            "http".equals(link.getScheme())) &&
          link.getHost() != null &&
          link.getUserInfo() == null
        ) host.runOnUiThread(() -> {
          try {
            host.startActivity(
              new Intent(Intent.ACTION_VIEW, link).addCategory(
                Intent.CATEGORY_BROWSABLE
              )
            );
          } catch (android.content.ActivityNotFoundException ex) {
            Toast.makeText(
              host,
              "No browser available",
              Toast.LENGTH_SHORT
            ).show();
          }
        });
        return;
      }
      if (msg.has("save")) {
        String filename = new File(msg.getString("save")).getName();
        export = Base64.decode(msg.getString("data"), Base64.DEFAULT);
        host.runOnUiThread(() ->
          host.startActivityForResult(
            new Intent(Intent.ACTION_CREATE_DOCUMENT)
              .setType("application/octet-stream")
              .putExtra(Intent.EXTRA_TITLE, filename),
            22
          )
        );
        return;
      }
      int id = msg.getInt("id");
      String path = msg.getString("path"),
        method = msg.getString("method");
      if (
        !path.matches(
          "/(local|automation|items|settings|checks|stats|traffic|history|habits|notifications|transfer|providers|verify-site|unlock|vault|email|sessions|extract|import)([/?].*)?"
        ) ||
        path.contains("..") ||
        !method.matches("GET|POST|DELETE")
      ) return;
      boolean binary = msg.optBoolean("binary");
      String text = msg.getString("body");
      byte[] body = text.isEmpty()
        ? null
        : binary
          ? Base64.decode(text, Base64.DEFAULT)
          : text.getBytes(StandardCharsets.UTF_8);
      worker.execute(() -> {
        if (!open) return;
        try {
          byte[] bytes;
          if (path.equals("/local")) {
            synchronized (host) {
              if (method.equals("POST")) {
                String prior = host.offline;
                host.offline = text;
                try {
                  host.persist();
                } catch (Exception e) {
                  host.offline = prior;
                  throw e;
                }
              }
              bytes = (
                host.offline.equals("{}")
                  ? new JSONObject().put("items", host.safeRows()).toString()
                  : host.offline
              ).getBytes(StandardCharsets.UTF_8);
            }
          } else bytes = host.transfer(path, body, binary, method);
          reply(id, 200, Base64.encodeToString(bytes, Base64.NO_WRAP));
        } catch (Exception ex) {
          if (host.token.isEmpty()) host.runOnUiThread(dialog::dismiss);
          else reply(
            id,
            ex instanceof Centra.HTTPFailure
              ? ((Centra.HTTPFailure) ex).status
              : path.equals("/local")
                ? 507
                : 503,
            ""
          );
        }
      });
    } catch (Exception ignored) {
      reply(0, 400, "");
    }
  }

  void reply(int id, int status, String encoded) {
    host.runOnUiThread(() -> {
      if (open) web.evaluateJavascript(
        "window.centraResult(" + id + "," + status + ",'" + encoded + "')",
        null
      );
    });
  }
}
