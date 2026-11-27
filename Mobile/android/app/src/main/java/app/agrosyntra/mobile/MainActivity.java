package app.agrosyntra.mobile;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.speech.RecognizerIntent;
import android.text.InputType;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
import android.content.ContentValues;
import android.os.Environment;
import android.util.Base64;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.MimeTypeMap;

import androidx.core.content.FileProvider;
import androidx.webkit.WebViewAssetLoader;
import androidx.webkit.WebViewCompat;
import android.webkit.WebResourceResponse;
import androidx.webkit.WebViewFeature;

import java.io.File;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.Socket;
import java.net.URL;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/**
 * AgroSyntra for Android: the full AgroSyntra web app, served by the computer that runs AgroSyntra on the same Wi-Fi.
 * First start: find that computer on the network (or type its address); after that the app opens straight into it.
 */
public class MainActivity extends Activity {
    private static final int APP_PORT = 5173;
    private static final int REQ_PERMS = 1;
    private static final int REQ_FILE = 2;
    private static final int REQ_SPEECH = 3;
    private static final String PREFS = "agrosyntra";
    private static final String KEY_SERVER = "server";

    private static final int GREEN = Color.parseColor("#17824B");
    private static final int INK = Color.parseColor("#171717");
    private static final int INK2 = Color.parseColor("#525252");
    private static final int LINE = Color.parseColor("#E5E5E5");

    private final Handler main = new Handler(Looper.getMainLooper());
    private FrameLayout root;
    private WebView web;
    private ValueCallback<Uri[]> fileCallback;
    private Uri photoUri;
    private String server;
    /** The page of the app to open once the server is found (the landing page's "Sign in", "Start free"…). */
    private String pendingPath;
    private WebViewAssetLoader assets;

    /** The landing page is inside the app (assets/site, built from Landing/ by the APK workflow), so it opens at once
     *  and without the computer or the cloud server; its links into the app use this made-up host. */
    private static final String SITE = "https://appassets.androidplatform.net/site/";
    private static final String APP_LINK_HOST = "app.agrosyntra.invalid";

    // ---------------------------------------------------------------- lifecycle

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#0F3D27"));
        setContentView(root);
        fitSystemBars();
        askPermissions();
        server = prefs().getString(KEY_SERVER, null);
        if (!BuildConfig.APP_URL.isEmpty()) server = BuildConfig.APP_URL; // the Play build: always the AgroSyntra server
        openSite();
        lookAhead();
        if (Build.VERSION.SDK_INT >= 33) {
            // Android 16 (target 36) no longer calls onBackPressed: back goes through this callback (predictive back)
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::goBack);
        }
    }

    /** Finds the server in the background while the landing page shows, so "Sign in" opens the app at once. */
    private void lookAhead() {
        new Thread(() -> {
            String announced = announced();
            String found = announced != null && answers(announced) ? announced : server != null && answers(server) ? server : null;
            if (found != null) main.post(() -> { server = found; prefs().edit().putString(KEY_SERVER, found).apply(); });
        }).start();
    }

    /** The landing page from inside the app. */
    private void openSite() {
        ensureWeb();
        root.removeAllViews();
        root.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        web.loadUrl(SITE);
    }

    /** Android 15 draws apps under the status and navigation bars: keep the app clear of them (and of the keyboard),
     *  with the brand green behind the bars and light bar icons. */
    private void fitSystemBars() {
        if (Build.VERSION.SDK_INT >= 30) {
            root.setOnApplyWindowInsetsListener((v, insets) -> {
                android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                android.graphics.Insets ime = insets.getInsets(WindowInsets.Type.ime());
                v.setPadding(bars.left, bars.top, bars.right, Math.max(bars.bottom, ime.bottom));
                return WindowInsets.CONSUMED;
            });
            WindowInsetsController c = getWindow().getInsetsController();
            if (c != null) c.setSystemBarsAppearance(0, WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS);
        }
    }

    /** Where AgroSyntra is now: the address the computer announced (works on mobile data and any Wi-Fi), else the
     *  last address that worked (same Wi-Fi). */
    private void connect(String typed) {
        showBusy(typed != null ? "Connecting to " + Uri.parse(typed).getHost() + "…" : "Connecting to AgroSyntra…");
        new Thread(() -> {
            String found = null;
            if (typed != null) { if (answers(typed)) found = typed; }
            else {
                String announced = announced();
                if (announced != null && answers(announced)) found = announced;
                else if (server != null && answers(server)) found = server;
            }
            final String url = found;
            main.post(() -> {
                if (url != null) {
                    server = url;
                    prefs().edit().putString(KEY_SERVER, url).apply();
                    openApp(pendingPath != null ? pendingPath : "/dashboard");
                    pendingPath = null;
                } else {
                    showSetup(typed != null
                            ? "Could not reach AgroSyntra at " + Uri.parse(typed).getHost() + "."
                            : "AgroSyntra is not reachable right now. Open AgroSyntra on the computer (start.cmd or the desktop icon) and keep it connected to the internet; the app finds it by itself. Try again in a minute.");
                }
            });
        }).start();
    }

    /** The latest address the computer announced on the app's channel (ntfy.sh keeps it for 12 hours). */
    private static String announced() {
        if (!BuildConfig.APP_URL.isEmpty()) return BuildConfig.APP_URL;
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL("https://ntfy.sh/" + BuildConfig.CHANNEL + "/json?poll=1&since=12h").openConnection();
            c.setConnectTimeout(8000);
            c.setReadTimeout(10000);
            java.io.BufferedReader r = new java.io.BufferedReader(new java.io.InputStreamReader(c.getInputStream(), "UTF-8"));
            String line, last = null, cloud = null;
            while ((line = r.readLine()) != null) {
                try {
                    org.json.JSONObject o = new org.json.JSONObject(line);
                    String m = o.optString("message", "").trim();
                    if (!"message".equals(o.optString("event")) || !m.startsWith("https://")) continue;
                    if ("server".equals(o.optString("title"))) cloud = m; else last = m;
                } catch (Exception ignored) { }
            }
            return cloud != null ? cloud : last; // the cloud server first; else the computer's own link
        } catch (Exception e) {
            return null;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    private SharedPreferences prefs() { return getSharedPreferences(PREFS, Context.MODE_PRIVATE); }

    private void askPermissions() {
        if (Build.VERSION.SDK_INT < 23) return;
        List<String> need = new ArrayList<>();
        for (String p : new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.CAMERA}) {
            if (checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED) need.add(p);
        }
        if (!need.isEmpty()) requestPermissions(need.toArray(new String[0]), REQ_PERMS);
    }

    @Override
    public void onBackPressed() {
        goBack();
    }

    /** Back: the web page's history first, then a short menu; on the start screens it closes the app. */
    private void goBack() {
        if (web != null && web.getParent() != null) {
            if (web.canGoBack()) { web.goBack(); return; }
            new AlertDialog.Builder(this)
                    .setTitle("AgroSyntra")
                    .setItems(new CharSequence[]{"Reload", "Connect again", "Close the app"}, (d, which) -> {
                        if (which == 0) web.reload();
                        else if (which == 1) connect(null);
                        else finish();
                    })
                    .show();
            return;
        }
        finish();
    }

    // ---------------------------------------------------------------- setup screen

    private int dp(float v) { return (int) TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()); }

    private TextView text(String s, float size, int color, boolean bold) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, size);
        t.setTextColor(color);
        if (bold) t.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        t.setLineSpacing(0, 1.2f);
        return t;
    }

    private Button button(String label, boolean primary) {
        Button b = new Button(this);
        b.setText(label);
        b.setAllCaps(false);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        b.setTextColor(primary ? Color.WHITE : INK);
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dp(10));
        bg.setColor(primary ? GREEN : Color.WHITE);
        if (!primary) bg.setStroke(dp(1), LINE);
        b.setBackground(bg);
        b.setStateListAnimator(null);
        b.setMinHeight(dp(48));
        return b;
    }

    private LinearLayout.LayoutParams full(int top) {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(top);
        return lp;
    }

    private void showSetup(String error) {
        if (web != null) { root.removeView(web); }
        root.removeAllViews();

        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setPadding(dp(24), dp(48), dp(24), dp(24));
        scroll.addView(col);

        col.addView(text("AgroSyntra", 28, INK, true));
        col.addView(text("The app opens AgroSyntra from your computer, over mobile data or any Wi-Fi. AgroSyntra must be open on the computer.", 15, INK2, false), full(12));

        TextView status = text(error == null ? "" : error, 14, error == null ? INK2 : Color.parseColor("#DC2626"), false);

        Button retry = button("Try again", true);
        col.addView(retry, full(28));
        retry.setOnClickListener(v -> connect(null));

        Button home = button("Back to the home page", false);
        col.addView(home, full(12));
        home.setOnClickListener(v -> openSite());

        Button find = button("Find my computer on this Wi-Fi", false);
        col.addView(find, full(12));

        col.addView(text("Or type the address from .local\\phone-address.txt on the computer", 14, INK2, false), full(24));
        EditText input = new EditText(this);
        input.setHint("https://….trycloudflare.com");
        input.setSingleLine(true);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        input.setImeOptions(EditorInfo.IME_ACTION_GO);
        input.setTextSize(TypedValue.COMPLEX_UNIT_SP, 17);
        String saved = prefs().getString(KEY_SERVER, null);
        if (saved != null) input.setText(saved);
        col.addView(input, full(8));

        Button connect = button("Connect", false);
        col.addView(connect, full(12));

        ProgressBar spin = new ProgressBar(this);
        spin.setVisibility(View.GONE);
        col.addView(spin, full(20));
        col.addView(status, full(8));

        Runnable go = () -> {
            String url = normalize(input.getText().toString());
            if (url == null) { status.setTextColor(Color.parseColor("#DC2626")); status.setText("Type the computer's address."); return; }
            connect(url);
        };
        connect.setOnClickListener(v -> go.run());
        input.setOnEditorActionListener((v, id, e) -> { go.run(); return true; });
        find.setOnClickListener(v -> {
            find.setEnabled(false);
            retry.setEnabled(false);
            connect.setEnabled(false);
            spin.setVisibility(View.VISIBLE);
            status.setTextColor(INK2);
            status.setText("Looking for AgroSyntra on this Wi-Fi…");
            new Thread(() -> {
                String found = scan();
                main.post(() -> {
                    spin.setVisibility(View.GONE);
                    find.setEnabled(true);
                    retry.setEnabled(true);
                    connect.setEnabled(true);
                    if (found != null) { input.setText(found); connect(found); }
                    else {
                        status.setTextColor(Color.parseColor("#DC2626"));
                        status.setText("No computer with AgroSyntra on this Wi-Fi. Use Try again (works on mobile data too), or type the address.");
                    }
                });
            }).start();
        });

        root.addView(scroll, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    /** "192.168.1.20" / "192.168.1.20:5173" / "http://…" → "http://host:port" */
    private static String normalize(String raw) {
        String s = raw == null ? "" : raw.trim();
        if (s.isEmpty()) return null;
        if (!s.startsWith("http://") && !s.startsWith("https://")) s = "http://" + s;
        Uri u = Uri.parse(s);
        if (u.getHost() == null || u.getHost().isEmpty()) return null;
        if (u.getPort() > 0) return u.getScheme() + "://" + u.getHost() + ":" + u.getPort();
        return "https".equals(u.getScheme()) ? "https://" + u.getHost() : "http://" + u.getHost() + ":" + APP_PORT;
    }

    /** Every address on this phone's Wi-Fi (/24) with the app's port open; the first that answers like AgroSyntra wins. */
    private String scan() {
        Set<String> prefixes = new HashSet<>();
        try {
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp() || ni.isLoopback()) continue;
                for (InetAddress a : Collections.list(ni.getInetAddresses())) {
                    if (a instanceof Inet4Address && a.isSiteLocalAddress()) {
                        String ip = a.getHostAddress();
                        prefixes.add(ip.substring(0, ip.lastIndexOf('.') + 1));
                    }
                }
            }
        } catch (Exception ignored) { }
        AtomicReference<String> hit = new AtomicReference<>(null);
        ExecutorService pool = Executors.newFixedThreadPool(64);
        for (String prefix : prefixes) {
            for (int i = 1; i < 255; i++) {
                final String host = prefix + i;
                pool.execute(() -> {
                    if (hit.get() != null) return;
                    try (Socket s = new Socket()) {
                        s.connect(new InetSocketAddress(host, APP_PORT), 500);
                    } catch (Exception e) { return; }
                    String url = "http://" + host + ":" + APP_PORT;
                    if (answers(url)) hit.compareAndSet(null, url);
                });
            }
        }
        pool.shutdown();
        try { pool.awaitTermination(25, TimeUnit.SECONDS); } catch (InterruptedException ignored) { }
        pool.shutdownNow();
        return hit.get();
    }

    /** True when the address serves AgroSyntra (its page names it). */
    private static boolean answers(String url) {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(url + "/").openConnection();
            c.setConnectTimeout(url.startsWith("https") ? 10000 : 2500);
            c.setReadTimeout(url.startsWith("https") ? 15000 : 4000);
            if (c.getResponseCode() >= 500) return false;
            byte[] buf = new byte[4096];
            int n = c.getInputStream().read(buf);
            return n > 0 && new String(buf, 0, n).toLowerCase().contains("agrosyntra");
        } catch (Exception e) {
            return false;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    private void showBusy(String message) {
        if (web != null) root.removeView(web);
        root.removeAllViews();
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.addView(new ProgressBar(this));
        TextView t = text(message, 15, INK2, false);
        t.setGravity(Gravity.CENTER);
        box.addView(t, full(16));
        root.addView(box, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    // ---------------------------------------------------------------- the app

    /** navigator.geolocation needs https or localhost; on the local network the phone's own GPS answers instead. */
    private static final String GEO_SHIM =
            "(function(){if(window.__agsGeoShim||!window.AgsNative)return;window.__agsGeoShim=1;" +
            "var cb={},n=0,watches={};" +
            "window.__agsGeo=function(id,ok,lat,lng,acc,msg){var c=cb[id];if(!c)return;if(!watches[id])delete cb[id];" +
            "if(ok){c.s&&c.s({coords:{latitude:lat,longitude:lng,accuracy:acc,altitude:null,altitudeAccuracy:null,heading:null,speed:null},timestamp:Date.now()});}" +
            "else{c.e&&c.e({code:1,message:msg,PERMISSION_DENIED:1,POSITION_UNAVAILABLE:2,TIMEOUT:3});}};" +
            "var g={getCurrentPosition:function(s,e){var id=++n;cb[id]={s:s,e:e};AgsNative.locate(id);}," +
            "watchPosition:function(s,e){var id=++n;cb[id]={s:s,e:e};watches[id]=setInterval(function(){AgsNative.locate(id);},4000);AgsNative.locate(id);return id;}," +
            "clearWatch:function(id){clearInterval(watches[id]);delete watches[id];delete cb[id];}};" +
            "try{Object.defineProperty(navigator,'geolocation',{value:g,configurable:true});}catch(x){}})();";

    /** The web app saves reports and exports by clicking a link to a blob; a WebView ignores those, so the file is read
     *  in the page and handed to AgsNative.saveFile, which keeps it in Downloads and opens it. */
    private static final String SAVE_SHIM =
            "(function(){if(window.__agsSaveShim||!window.AgsNative)return;window.__agsSaveShim=1;" +
            "var click=HTMLAnchorElement.prototype.click;" +
            "HTMLAnchorElement.prototype.click=function(){var a=this,h=a.href||'';" +
            "if(!(a.hasAttribute('download')&&(h.indexOf('blob:')===0||h.indexOf('data:')===0)))return click.call(a);" +
            "fetch(h).then(function(r){return r.blob();}).then(function(b){var f=new FileReader();" +
            "f.onload=function(){var s=String(f.result);AgsNative.saveFile(a.getAttribute('download')||'file',b.type||'',s.slice(s.indexOf(',')+1));};" +
            "f.readAsDataURL(b);});};})();";

    /** The app itself, at ``path`` on the server. */
    private void openApp(String path) {
        ensureWeb();
        root.removeAllViews();
        root.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        web.loadUrl(server + path);
    }

    /** Serves assets/site at https://appassets.androidplatform.net/site/…; a page path without a file (/site/privacy)
     *  gets the site's index.html, as on the web server. */
    private WebResourceResponse sitePath(String path) {
        String p = path.isEmpty() ? "index.html" : path;
        String last = p.substring(p.lastIndexOf('/') + 1);
        if (!last.contains(".")) p = "index.html";
        try {
            java.io.InputStream in = getAssets().open("site/" + p);
            String ext = p.substring(p.lastIndexOf('.') + 1).toLowerCase();
            String mime = "js".equals(ext) || "mjs".equals(ext) ? "text/javascript" : "css".equals(ext) ? "text/css" : "svg".equals(ext) ? "image/svg+xml"
                    : "woff2".equals(ext) ? "font/woff2" : "woff".equals(ext) ? "font/woff" : "json".equals(ext) ? "application/json" : "html".equals(ext) ? "text/html"
                    : MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
            return new WebResourceResponse(mime == null ? "application/octet-stream" : mime, "html".equals(ext) || "js".equals(ext) || "css".equals(ext) ? "utf-8" : null, in);
        } catch (java.io.IOException e) {
            return null;
        }
    }

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    private void ensureWeb() {
        if (assets == null) assets = new WebViewAssetLoader.Builder().addPathHandler("/site/", this::sitePath).build();
        if (web == null) {
            web = new WebView(this);
            WebSettings s = web.getSettings();
            s.setJavaScriptEnabled(true);
            s.setDomStorageEnabled(true);
            s.setDatabaseEnabled(true);
            s.setGeolocationEnabled(true);
            s.setMediaPlaybackRequiresUserGesture(false);
            s.setAllowFileAccess(false);
            s.setLoadWithOverviewMode(true);
            s.setUseWideViewPort(true);
            s.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
            s.setUserAgentString(s.getUserAgentString() + " AgroSyntraAndroid/1");
            web.setBackgroundColor(Color.WHITE);
            web.addJavascriptInterface(new NativeBridge(), "AgsNative");
            if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
                Set<String> any = new HashSet<>();
                any.add("*");
                WebViewCompat.addDocumentStartJavaScript(web, GEO_SHIM, any);
                WebViewCompat.addDocumentStartJavaScript(web, SAVE_SHIM, any);
            }
            web.setWebViewClient(new WebViewClient() {
                @Override
                public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                    return assets.shouldInterceptRequest(req.getUrl());
                }

                @Override
                public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                    Uri u = req.getUrl();
                    if ("appassets.androidplatform.net".equals(u.getHost())) return false; // the landing page's own pages
                    if (APP_LINK_HOST.equals(u.getHost())) { // a landing-page link into the app
                        String path = (u.getEncodedPath() == null || u.getEncodedPath().isEmpty() ? "/" : u.getEncodedPath()) + (u.getEncodedQuery() != null ? "?" + u.getEncodedQuery() : "");
                        if (server != null) view.loadUrl(server + path);
                        else { pendingPath = path; connect(null); }
                        return true;
                    }
                    if (server == null) { try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (ActivityNotFoundException ignored) { } return true; }
                    String host = Uri.parse(server).getHost();
                    if (host != null && host.equals(u.getHost())) return false; // the app and the site (other port) stay inside
                    try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (ActivityNotFoundException ignored) { }
                    return true;
                }

                @Override
                public void onPageFinished(WebView view, String url) {
                    view.evaluateJavascript(GEO_SHIM, null);
                    view.evaluateJavascript(SAVE_SHIM, null);
                }

                @Override
                public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError err) {
                    // the computer restarted (new address) or went offline: look again (the landing page needs nothing)
                    if (req.isForMainFrame() && !"appassets.androidplatform.net".equals(req.getUrl().getHost())) {
                        String p = req.getUrl().getEncodedPath();
                        pendingPath = p == null || p.isEmpty() || "/".equals(p) ? null : p;
                        connect(null);
                    }
                }
            });
            web.setWebChromeClient(new WebChromeClient() {
                @Override
                public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
                    callback.invoke(origin, true, false);
                }

                @Override
                public void onPermissionRequest(PermissionRequest request) {
                    runOnUiThread(() -> request.grant(request.getResources()));
                }

                @Override
                public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                    if (fileCallback != null) fileCallback.onReceiveValue(null);
                    fileCallback = callback;
                    Intent pick = params.createIntent();
                    pick.addCategory(Intent.CATEGORY_OPENABLE);
                    if (params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                    Intent chooser = Intent.createChooser(pick, "Choose a file");
                    boolean images = false;
                    for (String t : params.getAcceptTypes()) if (t != null && t.startsWith("image")) images = true;
                    if (images) {
                        try {
                            File dir = new File(getCacheDir(), "photos");
                            //noinspection ResultOfMethodCallIgnored
                            dir.mkdirs();
                            File f = File.createTempFile("photo", ".jpg", dir);
                            photoUri = FileProvider.getUriForFile(MainActivity.this, "app.agrosyntra.mobile.files", f);
                            Intent cam = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
                            cam.putExtra(MediaStore.EXTRA_OUTPUT, photoUri);
                            cam.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                            chooser.putExtra(Intent.EXTRA_INITIAL_INTENTS, new Intent[]{cam});
                        } catch (Exception ignored) { photoUri = null; }
                    } else photoUri = null;
                    try {
                        startActivityForResult(chooser, REQ_FILE);
                    } catch (ActivityNotFoundException e) {
                        fileCallback = null;
                        return false;
                    }
                    return true;
                }
            });
        }
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        if (request == REQ_SPEECH) {
            String text = null;
            if (result == RESULT_OK && data != null) {
                java.util.ArrayList<String> heard = data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
                if (heard != null && !heard.isEmpty()) text = heard.get(0);
            }
            if (web != null) web.evaluateJavascript("window.__agsSpeech&&__agsSpeech(" + (text == null ? "null" : org.json.JSONObject.quote(text)) + ")", null);
            return;
        }
        if (request != REQ_FILE || fileCallback == null) { super.onActivityResult(request, result, data); return; }
        Uri[] uris = null;
        if (result == RESULT_OK) {
            if (data != null && data.getClipData() != null) {
                int n = data.getClipData().getItemCount();
                uris = new Uri[n];
                for (int i = 0; i < n; i++) uris[i] = data.getClipData().getItemAt(i).getUri();
            } else if (data != null && data.getData() != null) {
                uris = new Uri[]{data.getData()};
            } else if (photoUri != null) {
                uris = new Uri[]{photoUri};
            }
        }
        fileCallback.onReceiveValue(uris);
        fileCallback = null;
    }

    /** window.AgsNative: the phone's GPS and speech recognizer for the web app. */
    private class NativeBridge {
        /** Dictation with the phone's own speech recognizer (Arabic dialects, English, French…); the text goes to
         *  window.__agsSpeech(text), or null when nothing was heard or no recognizer is installed. */
        @JavascriptInterface
        public void listen(String lang) {
            main.post(() -> {
                Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                if (lang != null && !lang.isEmpty()) {
                    i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang);
                    i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, lang);
                }
                i.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
                i.putExtra(RecognizerIntent.EXTRA_PROMPT, lang != null && lang.startsWith("ar") ? "تحدّث بسؤالك" : lang != null && lang.startsWith("fr") ? "Posez votre question" : "Ask your question");
                try {
                    startActivityForResult(i, REQ_SPEECH);
                } catch (ActivityNotFoundException e) {
                    if (web != null) web.evaluateJavascript("window.__agsSpeech&&__agsSpeech(null)", null);
                }
            });
        }

        @JavascriptInterface
        public void locate(int id) {
            main.post(() -> locateNow(id));
        }

        /** A report or export from the web app (base64): kept in Downloads (Android 10+) and opened in a viewer. */
        @JavascriptInterface
        public void saveFile(String name, String mime, String base64) {
            new Thread(() -> saveAndOpen(name, mime, base64)).start();
        }
    }

    private void saveAndOpen(String rawName, String mime, String base64) {
        String name = rawName.replaceAll("[\\\\/:*?\"<>|]+", "_");
        try {
            byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
            if (mime == null || mime.isEmpty()) {
                String ext = MimeTypeMap.getFileExtensionFromUrl(name.replace(' ', '_'));
                mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext == null ? "" : ext.toLowerCase());
                if (mime == null) mime = "application/octet-stream";
            }
            boolean inDownloads = false;
            if (Build.VERSION.SDK_INT >= 29) {
                ContentValues cv = new ContentValues();
                cv.put(MediaStore.Downloads.DISPLAY_NAME, name);
                cv.put(MediaStore.Downloads.MIME_TYPE, mime);
                cv.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/AgroSyntra");
                Uri u = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
                if (u != null) {
                    try (java.io.OutputStream o = getContentResolver().openOutputStream(u)) { if (o != null) { o.write(bytes); inDownloads = true; } }
                }
            }
            File dir = new File(getCacheDir(), "reports");
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
            File f = new File(dir, name);
            try (java.io.FileOutputStream o = new java.io.FileOutputStream(f)) { o.write(bytes); }
            Uri open = FileProvider.getUriForFile(this, "app.agrosyntra.mobile.files", f);
            final String type = mime;
            final boolean saved = inDownloads;
            main.post(() -> {
                Toast.makeText(this, saved ? "Saved in Downloads/AgroSyntra: " + name : name, Toast.LENGTH_LONG).show();
                Intent view = new Intent(Intent.ACTION_VIEW).setDataAndType(open, type).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                try { startActivity(Intent.createChooser(view, name)); } catch (ActivityNotFoundException ignored) { }
            });
        } catch (Exception e) {
            main.post(() -> Toast.makeText(this, "Could not save " + name, Toast.LENGTH_LONG).show());
        }
    }

    @SuppressLint("MissingPermission")
    private void locateNow(int id) {
        if (Build.VERSION.SDK_INT >= 23 && checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED
                && checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            answer(id, null, "Location permission is off for AgroSyntra");
            askPermissions();
            return;
        }
        LocationManager lm = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        if (lm == null) { answer(id, null, "No location service"); return; }
        Location best = null;
        for (String p : lm.getProviders(true)) {
            Location l = lm.getLastKnownLocation(p);
            if (l != null && (best == null || l.getTime() > best.getTime())) best = l;
        }
        if (best != null && System.currentTimeMillis() - best.getTime() < 60_000) { answer(id, best, null); return; }
        String provider = lm.isProviderEnabled(LocationManager.GPS_PROVIDER) ? LocationManager.GPS_PROVIDER
                : lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER) ? LocationManager.NETWORK_PROVIDER : null;
        if (provider == null) { if (best != null) answer(id, best, null); else answer(id, null, "Location is turned off on the phone"); return; }
        final Location fallback = best;
        final boolean[] done = {false};
        LocationListener once = new LocationListener() {
            @Override public void onLocationChanged(Location l) { if (done[0]) return; done[0] = true; lm.removeUpdates(this); answer(id, l, null); }
            @Override public void onStatusChanged(String p, int s, Bundle b) { }
            @Override public void onProviderEnabled(String p) { }
            @Override public void onProviderDisabled(String p) { }
        };
        lm.requestLocationUpdates(provider, 0, 0, once, Looper.getMainLooper());
        main.postDelayed(() -> {
            if (done[0]) return;
            done[0] = true;
            lm.removeUpdates(once);
            if (fallback != null) answer(id, fallback, null); else answer(id, null, "No GPS fix yet - try outside");
        }, 15_000);
    }

    private void answer(int id, Location l, String error) {
        if (web == null) return;
        String js = l != null
                ? "window.__agsGeo&&__agsGeo(" + id + ",true," + l.getLatitude() + "," + l.getLongitude() + "," + l.getAccuracy() + ",'')"
                : "window.__agsGeo&&__agsGeo(" + id + ",false,0,0,0," + org.json.JSONObject.quote(error) + ")";
        web.evaluateJavascript(js, null);
    }
}
