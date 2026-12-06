package com.studentboard.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.BroadcastReceiver;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.Settings;
import android.text.InputType;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.SslErrorHandler;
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
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 学生状态管理系统 · 安卓壳
 *
 * 只有一块 WebView，业务全在服务端。壳内不放第二套界面：
 *  - 启动按地址簿顺序选第一个连得上的地址加载（公网 Tailscale 与局域网二选一都能用）
 *  - 白名单放行地址簿里所有 host 及其子域，其余链接交系统浏览器
 *  - https 任意公网地址；http 只放行局域网/回环（明文不出内网）
 *  - SSL 错误一律 cancel，不提供「继续访问」
 *  - 返回键先回退历史，到根页再退出
 *  - 主文档加载失败显示内置重试页，不白屏
 *  - JS 桥只暴露 copyText(String)
 */
public class MainActivity extends Activity {

    /** 构建期可覆盖：-PserverUrl=...；为空则用 res/values/strings.xml 的 server_url */
    private static final String BUILD_SERVER_URL = BuildConfig.SERVER_URL;

    private static final String ERROR_PAGE_URL = "about:blank#student-board-error";
    private static final String RETRY_SCHEME = "studentboard";

    /** 壳设置：服务器地址存在 SharedPreferences 里，只在本机保存 */
    private static final String PREFS_NAME = "shell_settings";
    /** 旧版单地址键（保留兼容，读到就迁进地址簿） */
    private static final String KEY_SERVER_URL = "server_url";
    /** 地址簿：JSON 字符串数组，一行一个，按优先级排列 */
    private static final String KEY_SERVER_URLS = "server_urls";

    /** 探活路径：服务端的健康检查，不需要登录 */
    private static final String PROBE_PATH = "/api/healthz";
    /** 单个地址的探活超时（毫秒）：Tailscale 没开时 ts.net 走 DNS/连接超时会落到这里 */
    private static final int PROBE_TIMEOUT_MS = 1500;

    /** 自动更新：版本查询接口（服务端代理 GitHub Release，免登录） */
    private static final String UPDATE_VERSION_PATH = "/api/app/version";
    private static final String UPDATE_APK_PATH = "/api/app/apk";
    /** 服务端自报的可用入口地址（局域网 + Tailscale），用来补全地址簿 */
    private static final String ENDPOINTS_PATH = "/api/app/endpoints";
    /** 页面加载完后等一会儿再查，别和首屏抢带宽 */
    private static final int UPDATE_CHECK_DELAY_MS = 2500;
    /** 下载到应用专属外部目录的固定文件名，重下直接覆盖 */
    private static final String UPDATE_APK_FILE = "update-student-board.apk";
    /** 用户点过「以后再说」的版本号（记住它，同一版本不再弹） */
    private static final String KEY_SKIPPED_VERSION = "skipped_version_code";

    /** IPv4 字面量匹配，只在地址校验里用 */
    private static final Pattern IPV4 = Pattern.compile("^(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})$");

    /**
     * 注入到页面的剪贴板垫片：
     * 网页现有代码是 navigator.clipboard.writeText → execCommand('copy') 兜底；
     * 壳里 navigator.clipboard 依赖 WebView 的权限代理，未必可用，所以把
     * writeText 和 execCommand('copy') 都接到 NativeBridge.copyText（系统 ClipboardManager），
     * 网页侧不用改一行代码。
     */
    private static final String CLIPBOARD_SHIM_JS =
            "(function(){"
            + "if(!window.NativeBridge||!window.NativeBridge.copyText)return;"
            + "if(window.__sbClipboardShim)return;"
            + "window.__sbClipboardShim=true;"
            + "var orig=(navigator.clipboard&&navigator.clipboard.writeText)?"
            + "navigator.clipboard.writeText.bind(navigator.clipboard):null;"
            + "var bridge=function(t){"
            + "  return new Promise(function(resolve,reject){"
            + "    try{ if(typeof t!=='string'){ if(orig){ orig(t).then(resolve,reject); return; } "
            + "reject(new Error('unsupported')); return; }"
            + "      window.NativeBridge.copyText(t); resolve();"
            + "    }catch(e){ if(orig){ orig(t).then(resolve,reject); } else { reject(e); } }"
            + "  });"
            + "};"
            + "try{"
            + "  if(navigator.clipboard){ navigator.clipboard.writeText=bridge; }"
            + "  else{ Object.defineProperty(navigator,'clipboard',{value:{writeText:bridge},configurable:true}); }"
            + "}catch(e){"
            + "  try{ navigator.clipboard.writeText=bridge; }catch(e2){}"
            + "}"
            // execCommand('copy') 兜底也接到系统剪贴板
            + "var origExec=document.execCommand?document.execCommand.bind(document):null;"
            + "document.execCommand=function(cmd){"
            + "  if(String(cmd).toLowerCase()==='copy'){"
            + "    var t=''; var el=document.activeElement;"
            + "    if(el&&typeof el.value==='string'&&el.selectionStart!=null&&el.selectionEnd!=null){"
            + "      t=el.value.substring(el.selectionStart,el.selectionEnd); }"
            + "    if(!t&&window.getSelection){ var s=window.getSelection(); if(s) t=String(s.toString()); }"
            + "    if(t){ try{ window.NativeBridge.copyText(t); return true; }catch(e){} }"
            + "  }"
            + "  return origExec?origExec.apply(document,arguments):false;"
            + "};"
            + "})();";

    private FrameLayout rootLayout;
    private WebView webView;
    /** 首次启动 / 修改地址时的原生设置页（有值时盖在 WebView 上） */
    private View setupView;
    private EditText setupInput;
    private TextView setupError;
    /** 探活等待页（选中地址前先显示，避免白屏） */
    private View loadingView;
    /** 白名单根域名集合：地址簿里所有地址的 host，外加当前加载的 host */
    private final Set<String> allowedHosts = new LinkedHashSet<>();
    private String serverUrl = "";
    private boolean showingErrorPage = false;
    /** 这次导航是不是从错误页点「重试」发起的（用来清掉错误页历史） */
    private boolean retriedFromError = false;
    /** 地址选路的后台线程池（网络请求不能占主线程） */
    private ExecutorService probePool;
    /** 本次进程是否已经查过更新（一次就够） */
    private boolean updateChecked = false;
    /** 本次进程是否已经同步过入口地址 */
    private boolean endpointsSynced = false;
    /** 正在下载的更新包（DownloadManager 任务 id，-1 = 没有） */
    private long pendingDownloadId = -1L;
    /** 正在下载的版本号：下载文件名带上它，避免覆盖旧的包触发 ERROR_FILE_ALREADY_EXISTS */
    private int pendingUpdateCode = 0;
    /** 下载完成回调：系统 DownloadManager 的广播 */
    private BroadcastReceiver downloadReceiver;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        rootLayout = new FrameLayout(this);
        rootLayout.setBackgroundColor(Color.parseColor("#F6F7F9"));
        setContentView(rootLayout, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        // Android 15（API 35）对 targetSdk 35 强制 edge-to-edge，给内容让出状态栏/导航栏，
        // 否则页面顶部会被状态栏压住；低版本沿用系统默认的 fitSystemWindows，不做二次 padding。
        if (Build.VERSION.SDK_INT >= 35) {
            rootLayout.setOnApplyWindowInsetsListener((v, insets) -> {
                v.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                        insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
                return insets;
            });
            rootLayout.requestApplyInsets();
        }

        probePool = Executors.newCachedThreadPool();
        registerDownloadReceiver();

        List<String> saved = loadServerUrls();
        if (saved.isEmpty()) {
            // 首次启动：不直接 loadUrl，先让用户确认服务器地址
            showSetupPage(defaultServerUrls());
        } else {
            connectFirstReachable(saved);
        }
    }

    // ------------------------------------------------------------------
    // WebView 生命周期
    // ------------------------------------------------------------------

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    private void createWebView() {
        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#F6F7F9"));
        webView.setLayoutParams(new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setGeolocationEnabled(false);
        s.setSaveFormData(false);
        s.setSupportMultipleWindows(false);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setTextZoom(100);
        // 不做混合内容：https 页面里的 http 资源直接拦掉
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        // 便于服务端识别壳版本（可选用途）
        s.setUserAgentString(s.getUserAgentString() + " StudentStatusBoard/1.0.0");

        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            cm.setAcceptThirdPartyCookies(webView, false);
        }

        webView.addJavascriptInterface(new NativeBridge(this), "NativeBridge");

        webView.setWebViewClient(new ShellWebViewClient());
        webView.setWebChromeClient(new WebChromeClient());

        rootLayout.addView(webView);
    }

    @Override
    protected void onPause() {
        super.onPause();
        // 把 Cookie 落盘，保证 30 天会话在进程被杀后还在
        CookieManager.getInstance().flush();
        if (webView != null) webView.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) webView.onResume();
    }

    @Override
    protected void onDestroy() {
        CookieManager.getInstance().flush();
        if (downloadReceiver != null) {
            try {
                unregisterReceiver(downloadReceiver);
            } catch (IllegalArgumentException ignored) {
                // 没注册成功或已反注册
            }
            downloadReceiver = null;
        }
        if (probePool != null) probePool.shutdownNow();
        destroyWebView();
        super.onDestroy();
    }

    private void destroyWebView() {
        if (webView == null) return;
        try {
            rootLayout.removeView(webView);
            webView.stopLoading();
            webView.setWebChromeClient(null);
            webView.setWebViewClient(null);
            webView.removeJavascriptInterface("NativeBridge");
            webView.loadUrl("about:blank");
            webView.destroy();
        } catch (Throwable ignored) {
            // 销毁失败不影响退出
        }
        webView = null;
    }

    // ------------------------------------------------------------------
    // 首次启动 / 修改地址的设置页（原生 View，不是 WebView）
    // ------------------------------------------------------------------

    /** 设置页：一个多行输入框，每行一个地址，按优先级排列 */
    private void showSetupPage(List<String> prefill) {
        showingErrorPage = false;
        retriedFromError = false;
        destroyWebView();
        hideLoadingPage();
        if (setupView != null) {
            rootLayout.removeView(setupView);
            setupView = null;
        }

        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.setBackgroundColor(Color.parseColor("#F6F7F9"));

        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER_HORIZONTAL);
        box.setPadding(dp(24), dp(48), dp(24), dp(32));
        scroll.addView(box, new ScrollView.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        TextView title = new TextView(this);
        title.setText("连接服务器");
        title.setTextSize(24);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        title.setTextColor(Color.parseColor("#111827"));
        box.addView(title, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        TextView desc = new TextView(this);
        desc.setText("一行一个地址，按顺序尝试，第一个连得上的会先用：\n"
                + "· 公网：https://你的机器名.xxx.ts.net（需开 Tailscale）\n"
                + "· 局域网：http://电脑IP:3210（同一 Wi-Fi，不开 Tailscale 也能用）");
        desc.setTextSize(14);
        desc.setTextColor(Color.parseColor("#6B7280"));
        desc.setLineSpacing(dp(4), 1.0f);
        LinearLayout.LayoutParams descLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        descLp.topMargin = dp(10);
        box.addView(desc, descLp);

        setupInput = new EditText(this);
        setupInput.setHint("https://xxx.ts.net\nhttp://192.168.1.5:3210");
        StringBuilder prefillText = new StringBuilder();
        if (prefill != null) {
            for (String u : prefill) {
                if (u == null || u.trim().isEmpty()) continue;
                if (prefillText.length() > 0) prefillText.append('\n');
                prefillText.append(u.trim());
            }
        }
        setupInput.setText(prefillText.toString());
        setupInput.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        setupInput.setSingleLine(false);
        setupInput.setMinLines(3);
        setupInput.setGravity(Gravity.TOP | Gravity.START);
        setupInput.setTextSize(16);
        setupInput.setSelectAllOnFocus(true);
        LinearLayout.LayoutParams inputLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        inputLp.topMargin = dp(20);
        box.addView(setupInput, inputLp);

        setupError = new TextView(this);
        setupError.setTextSize(13);
        setupError.setTextColor(Color.parseColor("#DC2626"));
        setupError.setVisibility(View.GONE);
        LinearLayout.LayoutParams errLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        errLp.topMargin = dp(8);
        box.addView(setupError, errLp);

        Button save = new Button(this);
        save.setText("保存并连接");
        save.setAllCaps(false);
        save.setTextSize(16);
        save.setTextColor(Color.WHITE);
        save.setBackgroundTintList(ColorStateList.valueOf(Color.parseColor("#2563EB")));
        LinearLayout.LayoutParams saveLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(52));
        saveLp.topMargin = dp(20);
        box.addView(save, saveLp);
        save.setOnClickListener(v -> saveAndConnect());

        TextView tip = new TextView(this);
        tip.setText("地址只保存在本机。之后要改，可在加载失败页点「修改服务器地址」。\n"
                + "http:// 只允许局域网/回环地址，公网必须 https://。");
        tip.setTextSize(12);
        tip.setTextColor(Color.parseColor("#9CA3AF"));
        LinearLayout.LayoutParams tipLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        tipLp.topMargin = dp(16);
        box.addView(tip, tipLp);

        setupView = scroll;
        rootLayout.addView(setupView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setupInput.requestFocus();
    }

    private void saveAndConnect() {
        if (setupInput == null) return;
        String raw = setupInput.getText().toString().trim();
        if (raw.isEmpty()) {
            showSetupError("请输入服务器地址");
            return;
        }

        List<String> parsed = new ArrayList<>();
        List<String> rejected = new ArrayList<>();
        for (String line : raw.split("[\\r\\n]+")) {
            String one = line.trim();
            if (one.isEmpty()) continue;
            String normalized = normalizeServerUrl(one);
            if (normalized == null) {
                rejected.add(one);
                continue;
            }
            if (!parsed.contains(normalized)) parsed.add(normalized);
        }
        if (parsed.isEmpty()) {
            boolean looksHttp = raw.toLowerCase().contains("http://");
            showSetupError(looksHttp
                    ? "http:// 只能填局域网地址（如 http://192.168.1.5:3210），公网请用 https://"
                    : "地址格式不对，例如 https://xxx.ts.net 或 http://192.168.1.5:3210");
            return;
        }

        saveServerUrls(parsed);
        if (!rejected.isEmpty()) {
            Toast.makeText(this, "已忽略 " + rejected.size() + " 个不合法地址", Toast.LENGTH_SHORT).show();
        }
        hideSetupPage();
        connectFirstReachable(parsed);
    }

    private void hideSetupPage() {
        if (setupView != null) {
            rootLayout.removeView(setupView);
            setupView = null;
        }
        setupInput = null;
        setupError = null;
    }

    private void showSetupError(String message) {
        if (setupError == null) return;
        setupError.setText(message);
        setupError.setVisibility(View.VISIBLE);
    }

    private int dp(int value) {
        return Math.round(getResources().getDisplayMetrics().density * value);
    }

    // ------------------------------------------------------------------
    // 返回键：先回退，到根页再退出
    // ------------------------------------------------------------------

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_BACK) {
            handleBack();
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() {
        // 手势返回（Android 13+ 已在 manifest 关掉 predictive back，走这条老路）
        if (!handleBack()) {
            super.onBackPressed();
        }
    }

    /** @return true 表示已消费返回事件 */
    private boolean handleBack() {
        if (setupView != null) {
            // 设置页上按返回 = 退出
            finish();
            return true;
        }
        if (showingErrorPage) {
            // 错误页上按返回 = 退出，不留空白壳
            finish();
            return true;
        }
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
            return true;
        }
        finish();
        return true;
    }

    // ------------------------------------------------------------------
    // 地址与白名单
    // ------------------------------------------------------------------

    /**
     * 默认地址簿：BuildConfig.SERVER_URL（-PserverUrl 或 local.properties 的 serverUrl）
     * > res/values/strings.xml 的 server_url。
     * 已保存到 SharedPreferences 的地址簿优先于这里，见 onCreate。
     */
    private List<String> defaultServerUrls() {
        List<String> out = new ArrayList<>();
        String url = BUILD_SERVER_URL == null ? "" : BUILD_SERVER_URL.trim();
        if (isPlaceholderUrl(url)) {
            String fallback = getString(R.string.server_url);
            fallback = fallback == null ? "" : fallback.trim();
            url = isPlaceholderUrl(fallback) ? "" : fallback;
        }
        String normalized = normalizeServerUrl(url);
        if (normalized != null) out.add(normalized);
        return out;
    }

    private static boolean isPlaceholderUrl(String url) {
        if (url == null || url.trim().isEmpty()) return true;
        String lower = url.toLowerCase();
        return lower.contains("example.com")
                || lower.contains("your-machine")
                || lower.contains("your-tailnet")
                || url.contains("你的");
    }

    // ------------------------------------------------------------------
    // 地址簿读写（多地址：公网 Tailscale + 局域网并存）
    // ------------------------------------------------------------------

    /** 读地址簿：新键 server_urls(JSON) 优先，老键 server_url(单值) 自动迁进来 */
    private List<String> loadServerUrls() {
        List<String> out = new ArrayList<>();
        SharedPreferences sp = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        String json = sp.getString(KEY_SERVER_URLS, "");
        if (json != null && !json.trim().isEmpty()) {
            try {
                JSONArray arr = new JSONArray(json);
                for (int i = 0; i < arr.length(); i++) {
                    String one = normalizeServerUrl(arr.optString(i, ""));
                    if (one != null && !out.contains(one)) out.add(one);
                }
            } catch (JSONException ignored) {
                // 坏值当空处理，下面回落到旧单值键
            }
        }
        if (out.isEmpty()) {
            String single = normalizeServerUrl(sp.getString(KEY_SERVER_URL, ""));
            if (single != null) out.add(single);
        }
        for (String one : out) rememberHost(one);
        return out;
    }

    /** 写地址簿（已规范化的地址，按优先级存），顺手把 host 累进白名单 */
    private void saveServerUrls(List<String> urls) {
        JSONArray arr = new JSONArray();
        for (String u : urls) {
            String one = normalizeServerUrl(u);
            if (one == null) continue;
            arr.put(one);
            rememberHost(one);
        }
        getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                .edit()
                .putString(KEY_SERVER_URLS, arr.toString())
                .putString(KEY_SERVER_URL, arr.optString(0, ""))
                .apply();
    }

    private void rememberHost(String url) {
        if (url == null) return;
        String host = Uri.parse(url).getHost();
        if (host == null || host.trim().isEmpty()) return;
        String h = host.toLowerCase();
        if (h.startsWith("[") && h.endsWith("]")) h = h.substring(1, h.length() - 1);
        // 地址同步在后台线程写，WebView 在主线程读，加锁
        synchronized (allowedHosts) {
            allowedHosts.add(h);
        }
    }

    // ------------------------------------------------------------------
    // 启动选路：并发探活，按地址簿顺序取第一个通的
    // ------------------------------------------------------------------

    private void connectFirstReachable(List<String> urls) {
        final List<String> candidates = new ArrayList<>();
        for (String u : urls) {
            String one = normalizeServerUrl(u);
            if (one != null && !candidates.contains(one)) candidates.add(one);
        }
        if (candidates.isEmpty()) {
            showSetupPage(defaultServerUrls());
            return;
        }
        showLoadingPage(candidates.get(0));

        if (probePool == null) probePool = Executors.newCachedThreadPool();
        probePool.execute(() -> {
            final boolean[] ok = new boolean[candidates.size()];
            List<Future<?>> futures = new ArrayList<>(candidates.size());
            for (int i = 0; i < candidates.size(); i++) {
                final int idx = i;
                futures.add(probePool.submit(() -> ok[idx] = probe(candidates.get(idx))));
            }
            // 每个探测自己带超时，这里只等它们收尾，不串行累加
            for (Future<?> f : futures) {
                try {
                    f.get(PROBE_TIMEOUT_MS + 800L, TimeUnit.MILLISECONDS);
                } catch (Exception ignored) {
                    // 超时 / 被取消：按不通处理
                }
            }
            String chosen = null;
            for (int i = 0; i < candidates.size(); i++) {
                if (ok[i]) {
                    chosen = candidates.get(i);
                    break;
                }
            }
            // 全都不通时仍加载第一个，让内置错误页出来（那里能重试 / 改地址）
            final String target = chosen != null ? chosen : candidates.get(0);
            runOnUiThread(() -> openServer(target));
        });
    }

    /** 探活：能拿到 HTTP 状态码（含 401/403/404）就算服务活着 */
    private boolean probe(String base) {
        HttpURLConnection conn = null;
        try {
            String root = base.endsWith("/") ? base.substring(0, base.length() - 1) : base;
            conn = (HttpURLConnection) new URL(root + PROBE_PATH).openConnection();
            conn.setConnectTimeout(PROBE_TIMEOUT_MS);
            conn.setReadTimeout(PROBE_TIMEOUT_MS);
            conn.setInstanceFollowRedirects(false);
            conn.setRequestMethod("GET");
            int code = conn.getResponseCode();
            if (code <= 0 || code >= 500) return false;
            // 光看状态码不够：Tailscale 没配 serve 时 443 也可能有响应，
            // 认一下 healthz 的 {"ok":true} 才算真的是这个服务
            String body;
            try (InputStream in = conn.getInputStream()) {
                byte[] buf = new byte[256];
                int n = in.read(buf);
                body = n > 0 ? new String(buf, 0, n, StandardCharsets.UTF_8) : "";
            } catch (Exception ignored) {
                // 读不到 body（重定向 / 空响应）就退回按状态码判断
                return true;
            }
            return body.contains("\"ok\"");
        } catch (Exception e) {
            return false;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    /** 套用地址并加载（主线程） */
    private void openServer(String url) {
        if (isFinishing() || isDestroyed()) return;
        hideLoadingPage();
        if (!applyServerUrl(url)) {
            showSetupPage(defaultServerUrls());
            return;
        }
        destroyWebView();
        createWebView();
        webView.loadUrl(serverUrl);
    }

    // ------------------------------------------------------------------
    // 探活等待页
    // ------------------------------------------------------------------

    private void showLoadingPage(String url) {
        hideLoadingPage();
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setBackgroundColor(Color.parseColor("#F6F7F9"));
        box.setPadding(dp(24), dp(24), dp(24), dp(24));

        TextView title = new TextView(this);
        title.setText("正在连接服务器…");
        title.setTextSize(16);
        title.setTextColor(Color.parseColor("#111827"));
        title.setGravity(Gravity.CENTER);
        box.addView(title, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        TextView host = new TextView(this);
        host.setText(url == null ? "" : url);
        host.setTextSize(12);
        host.setTextColor(Color.parseColor("#9CA3AF"));
        host.setGravity(Gravity.CENTER);
        host.setPadding(0, dp(8), 0, 0);
        box.addView(host, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        loadingView = box;
        rootLayout.addView(loadingView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    private void hideLoadingPage() {
        if (loadingView != null && rootLayout != null) {
            rootLayout.removeView(loadingView);
        }
        loadingView = null;
    }

    // ------------------------------------------------------------------
    // 自动更新：查版本 → 提示 → DownloadManager 下载 → 调系统安装器
    // 版本数据来自服务端 /api/app/version（它代理 GitHub Release，手机不必直连 GitHub）
    // ------------------------------------------------------------------

    private void registerDownloadReceiver() {
        if (downloadReceiver != null) return;
        downloadReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                if (intent == null) return;
                if (!DownloadManager.ACTION_DOWNLOAD_COMPLETE.equals(intent.getAction())) return;
                long id = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1L);
                if (pendingDownloadId < 0 || id != pendingDownloadId) return;
                pendingDownloadId = -1L;
                onUpdateDownloaded(id);
            }
        };
        IntentFilter filter = new IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(downloadReceiver, filter, Context.RECEIVER_EXPORTED);
        } else {
            registerReceiver(downloadReceiver, filter);
        }
    }

    /**
     * 连上任意入口后跟服务端要一次「这台电脑还有哪些地址能连我」，补进本地地址簿。
     * 作用：换电脑 / 换网段 / 第一次只填了一个地址时，不用再手动补第二行。
     */
    private void maybeSyncEndpoints() {
        if (endpointsSynced) return;
        endpointsSynced = true;
        if (probePool == null) return;
        final String base = serverUrl;
        if (base == null || base.isEmpty()) return;

        rootLayout.postDelayed(() -> {
            probePool.execute(() -> {
                String text = httpGetText(base + ENDPOINTS_PATH);
                if (text == null) return;

                final List<String> incoming = new ArrayList<>();
                try {
                    JSONObject obj = new JSONObject(text);
                    if (!obj.optBoolean("ok", false)) return;
                    addIfValid(incoming, obj.optString("tailscale", ""));
                    JSONArray suggestions = obj.optJSONArray("suggestions");
                    if (suggestions == null) suggestions = obj.optJSONArray("lan");
                    if (suggestions != null) {
                        for (int i = 0; i < suggestions.length(); i++) {
                            addIfValid(incoming, suggestions.optString(i, ""));
                        }
                    }
                } catch (JSONException ignored) {
                    return;
                }
                if (incoming.isEmpty()) return;

                // 只追加，不动用户手填的顺序和内容
                List<String> merged = loadServerUrls();
                boolean changed = false;
                for (String one : incoming) {
                    if (!merged.contains(one)) {
                        merged.add(one);
                        changed = true;
                    }
                }
                if (changed) saveServerUrls(merged);
            });
        }, UPDATE_CHECK_DELAY_MS);
    }

    private void addIfValid(List<String> out, String raw) {
        String one = normalizeServerUrl(raw);
        if (one != null && !out.contains(one)) out.add(one);
    }

    /** 页面首次加载完成后查一次更新；失败静默，不打扰用户 */
    private void maybeCheckUpdate() {
        if (updateChecked) return;
        updateChecked = true;
        if (probePool == null) return;
        rootLayout.postDelayed(() -> {
            final String base = serverUrl;
            if (base == null || base.isEmpty()) return;
            probePool.execute(() -> {
                String text = httpGetText(base + UPDATE_VERSION_PATH);
                if (text == null) return;
                try {
                    JSONObject obj = new JSONObject(text);
                    if (!obj.optBoolean("ok", false)) return;
                    JSONObject apk = obj.optJSONObject("apk");
                    if (apk == null) return;
                    final int latestCode = apk.optInt("versionCode", 0);
                    final String latestName = apk.optString("versionName", "");
                    if (latestCode <= BuildConfig.VERSION_CODE) return;
                    int skipped = getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                            .getInt(KEY_SKIPPED_VERSION, 0);
                    if (latestCode <= skipped) return;
                    final String notes = obj.optString("notes", "");
                    runOnUiThread(() -> showUpdateDialog(latestName, latestCode, notes));
                } catch (JSONException ignored) {
                    // 服务端返回非预期结构：当作没有更新
                }
            });
        }, UPDATE_CHECK_DELAY_MS);
    }

    private void showUpdateDialog(String versionName, int versionCode, String notes) {
        if (isFinishing() || isDestroyed()) return;
        pendingUpdateCode = versionCode;
        StringBuilder body = new StringBuilder();
        body.append("当前 ").append(BuildConfig.VERSION_NAME)
                .append("（").append(BuildConfig.VERSION_CODE).append("）")
                .append("  →  最新 ").append(versionName)
                .append("（").append(versionCode).append("）");
        String trimmed = notes == null ? "" : notes.trim();
        if (!trimmed.isEmpty()) {
            if (trimmed.length() > 200) trimmed = trimmed.substring(0, 200) + "…";
            body.append("\n\n").append(trimmed);
        }
        new AlertDialog.Builder(this)
                .setTitle("发现新版本 " + versionName)
                .setMessage(body.toString())
                .setPositiveButton("立即更新", (d, w) -> downloadUpdate())
                .setNegativeButton("以后再说", (d, w) ->
                        getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                                .edit().putInt(KEY_SKIPPED_VERSION, versionCode).apply())
                .show();
    }

    private void downloadUpdate() {
        final String base = serverUrl;
        if (base == null || base.isEmpty()) {
            toast("服务器地址还没配置");
            return;
        }
        try {
            DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
            if (dm == null) {
                toast("系统下载服务不可用");
                return;
            }
            DownloadManager.Request request = new DownloadManager.Request(Uri.parse(base + UPDATE_APK_PATH));
            request.setTitle("学生状态管理 · 更新包");
            request.setDescription("正在下载新版本…");
            request.setMimeType("application/vnd.android.package-archive");
            request.setNotificationVisibility(
                    DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            // 文件名带版本号：同一个名字重复下载会撞 ERROR_FILE_ALREADY_EXISTS
            String fileName = pendingUpdateCode > 0
                    ? "update-student-board-" + pendingUpdateCode + ".apk"
                    : UPDATE_APK_FILE;
            request.setDestinationInExternalFilesDir(this, Environment.DIRECTORY_DOWNLOADS, fileName);
            pendingDownloadId = dm.enqueue(request);
            toast("开始下载更新包");
        } catch (Exception e) {
            pendingDownloadId = -1L;
            toast("下载失败：" + e.getMessage());
        }
    }

    private void onUpdateDownloaded(long downloadId) {
        DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
        if (dm == null) return;
        try {
            int status = -1;
            int reason = -1;
            DownloadManager.Query query = new DownloadManager.Query().setFilterById(downloadId);
            android.database.Cursor cursor = dm.query(query);
            if (cursor != null) {
                try {
                    if (cursor.moveToFirst()) {
                        status = cursor.getInt(
                                cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
                        reason = cursor.getInt(
                                cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON));
                    }
                } finally {
                    cursor.close();
                }
            }
            if (status != DownloadManager.STATUS_SUCCESSFUL) {
                toast(describeDownloadFailure(reason));
                return;
            }
            installApk(dm.getUriForDownloadedFile(downloadId));
        } catch (Exception e) {
            toast("安装包打开失败：" + e.getMessage());
        }
    }

    /** 把 DownloadManager 的错误码翻成人话，别只丢一句「失败」 */
    private String describeDownloadFailure(int reason) {
        switch (reason) {
            case DownloadManager.ERROR_INSUFFICIENT_SPACE:
                return "下载失败：手机存储空间不够";
            case DownloadManager.ERROR_FILE_ALREADY_EXISTS:
                return "下载失败：上次的文件还在，再点一次更新";
            case DownloadManager.ERROR_CANNOT_RESUME:
                return "下载失败：连接断了，再点一次更新";
            case DownloadManager.ERROR_TOO_MANY_REDIRECTS:
                return "下载失败：跳转次数太多";
            case DownloadManager.ERROR_UNHANDLED_HTTP_CODE:
            case DownloadManager.ERROR_HTTP_DATA_ERROR:
                return "下载失败：服务器返回异常";
            default:
                if (reason >= 400) return "下载失败：服务器返回 HTTP " + reason;
                return "下载失败（错误码 " + reason + "）";
        }
    }

    private void installApk(Uri apkUri) {
        if (apkUri == null) {
            toast("找不到下载好的安装包");
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                && !getPackageManager().canRequestPackageInstalls()) {
            toast("请先允许本应用安装未知来源应用");
            try {
                startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + getPackageName())));
            } catch (Exception ignored) {
                // 个别机型没有这个设置页，只能手动去系统设置里开
            }
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(apkUri, "application/vnd.android.package-archive");
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(intent);
        } catch (Exception e) {
            toast("打不开安装器：" + e.getMessage());
        }
    }

    private String httpGetText(String url) {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(url).openConnection();
            conn.setConnectTimeout(4000);
            conn.setReadTimeout(8000);
            conn.setRequestMethod("GET");
            if (conn.getResponseCode() != HttpURLConnection.HTTP_OK) return null;
            try (InputStream in = conn.getInputStream()) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buf = new byte[4096];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                return new String(out.toByteArray(), StandardCharsets.UTF_8);
            }
        } catch (Exception e) {
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private void toast(String message) {
        if (isFinishing() || isDestroyed()) return;
        Toast.makeText(this, message, Toast.LENGTH_SHORT).show();
    }

    /** 校验并套用地址；返回 false 表示地址不合法 */
    private boolean applyServerUrl(String raw) {
        String normalized = normalizeServerUrl(raw);
        if (normalized == null) return false;
        String host = Uri.parse(normalized).getHost();
        if (host == null || host.trim().isEmpty()) return false;
        serverUrl = normalized;
        rememberHost(normalized);
        return true;
    }

    /**
     * 合法化规则：
     *  - 不写 scheme 自动补 https://
     *  - https：任意主机（公网 Tailscale / 自签域名都行）
     *  - http：只允许局域网、回环、内网名（明文不出内网）
     *  - host 必须非空，且不能带空格
     * 返回 null = 不合法。
     */
    private String normalizeServerUrl(String raw) {
        if (raw == null) return null;
        String s = raw.trim();
        if (s.isEmpty() || s.matches(".*\\s.*")) return null;
        if (!s.matches("(?i)^[a-z][a-z0-9+.-]*://.*")) {
            s = "https://" + s;
        }
        try {
            java.net.URI uri = new java.net.URI(s);
            String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase();
            String host = uri.getHost();
            if (host == null || host.trim().isEmpty()) return null;
            if (host.startsWith("[") && host.endsWith("]")) {
                host = host.substring(1, host.length() - 1);
            }
            if ("http".equals(scheme)) {
                // 明文只给局域网，公网必须 https
                if (!isPrivateHost(host)) return null;
            } else if (!"https".equals(scheme)) {
                return null;
            }
            int port = uri.getPort();
            String path = uri.getPath() == null ? "" : uri.getPath();
            while (path.endsWith("/")) path = path.substring(0, path.length() - 1);
            // 只保留 scheme://host[:port]/path，丢掉 query / fragment / userinfo
            return new java.net.URI(scheme, null, host, port, path, null, null).toString();
        } catch (Exception e) {
            return null;
        }
    }

    /**
     * http 明文只放行内网地址：
     * 127.x / 10.x / 172.16-31.x / 192.168.x / 169.254.x，
     * localhost、*.local、*.lan，IPv6 回环 / 链路本地 / ULA。
     */
    private static boolean isPrivateHost(String rawHost) {
        if (rawHost == null) return false;
        String h = rawHost.trim().toLowerCase();
        if (h.startsWith("[") && h.endsWith("]")) h = h.substring(1, h.length() - 1);
        if (h.isEmpty()) return false;
        if (h.equals("localhost") || h.endsWith(".local")
                || h.endsWith(".lan") || h.endsWith(".home.arpa")) {
            return true;
        }
        if (h.contains(":")) {
            return h.equals("::1") || h.startsWith("fe80") || h.startsWith("fc") || h.startsWith("fd");
        }
        Matcher m = IPV4.matcher(h);
        if (!m.matches()) return false;
        int a = Integer.parseInt(m.group(1));
        int b = Integer.parseInt(m.group(2));
        if (a == 127) return true;
        if (a == 10) return true;
        if (a == 192 && b == 168) return true;
        if (a == 172 && b >= 16 && b <= 31) return true;
        return a == 169 && b == 254;
    }

    /** 只放行地址簿里的 host（含子域）；http / https 都认，局域网页面内部导航才不会被踢到系统浏览器 */
    private boolean isInternalUrl(Uri uri) {
        if (uri == null) return false;
        String scheme = uri.getScheme();
        if (scheme == null) return false;
        if (!scheme.equalsIgnoreCase("https") && !scheme.equalsIgnoreCase("http")) return false;
        String host = uri.getHost();
        if (host == null) return false;
        host = host.toLowerCase();
        if (host.startsWith("[") && host.endsWith("]")) {
            host = host.substring(1, host.length() - 1);
        }
        synchronized (allowedHosts) {
            if (allowedHosts.isEmpty()) return false;
            for (String base : allowedHosts) {
                if (host.equals(base) || host.endsWith("." + base)) return true;
            }
        }
        return false;
    }

    private void openExternally(Uri uri) {
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, uri);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, "没有可打开该链接的应用", Toast.LENGTH_SHORT).show();
        }
    }

    // ------------------------------------------------------------------
    // WebViewClient
    // ------------------------------------------------------------------

    private class ShellWebViewClient extends WebViewClient {

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return handleUrl(request.getUrl());
        }
        @SuppressWarnings("deprecation")
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, String url) {
            return handleUrl(Uri.parse(url));
        }

        private boolean handleUrl(Uri uri) {
            if (uri == null) return true;

            // 内置错误页的两个按钮：自定义 scheme，不额外开 JS 桥
            if (RETRY_SCHEME.equalsIgnoreCase(uri.getScheme())) {
                String action = uri.getHost();
                if ("setup".equalsIgnoreCase(action)) {
                    final List<String> prefill = loadServerUrls();
                    if (prefill.isEmpty() && serverUrl != null && !serverUrl.isEmpty()) {
                        prefill.add(serverUrl);
                    }
                    // 不在 WebView 回调里直接 destroy，挪到下一帧
                    rootLayout.post(() -> showSetupPage(prefill));
                } else {
                    retryLoad();
                }
                return true;
            }

            if (isInternalUrl(uri)) {
                // 从错误页点重试链接触发的是正常 https 导航，这里把错误态清掉
                if (showingErrorPage) {
                    retriedFromError = true;
                    showingErrorPage = false;
                }
                return false; // 壳内加载
            }

            // 外链 / 非 https / 其他 scheme 一律交系统
            openExternally(uri);
            return true;
        }

        @Override
        public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
            // 自签、过期、域名不匹配：一律拒绝，不给「继续」的余地
            handler.cancel();
            String host = error != null && error.getUrl() != null
                    ? Uri.parse(error.getUrl()).getHost() : "";
            Toast.makeText(MainActivity.this,
                    "证书校验失败，已阻止连接" + (host == null || host.isEmpty() ? "" : "：" + host),
                    Toast.LENGTH_LONG).show();
            showErrorPage("TLS_CERT_INVALID", "证书校验未通过，已拒绝连接");
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request == null || !request.isForMainFrame()) return;
            if (request.getUrl() != null && "about".equals(request.getUrl().getScheme())) return;
            CharSequence desc = (error != null) ? error.getDescription() : "";
            int code = (error != null) ? error.getErrorCode() : -1;
            showErrorPage(String.valueOf(code), desc == null ? "" : desc.toString());
        }

        @SuppressWarnings("deprecation")
        @Override
        public void onReceivedError(WebView view, int errorCode, String description, String failingUrl) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) return; // 新回调已处理
            showErrorPage(String.valueOf(errorCode), description == null ? "" : description);
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            super.onPageFinished(view, url);
            if (url != null && url.startsWith("http")) {
                boolean wasError = retriedFromError;
                retriedFromError = false;
                showingErrorPage = false;
                // 从重试页回来时把错误页从历史里清掉，避免按返回又退回错误页
                if (wasError) view.clearHistory();
                // 页面就绪后装上剪贴板垫片（SPA 路由切换不影响，垫片改的是 navigator 本身）
                view.evaluateJavascript(CLIPBOARD_SHIM_JS, null);
                // 首屏就绪后再查更新，避免和加载抢带宽
                maybeCheckUpdate();
                maybeSyncEndpoints();
            }
        }

        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            // 渲染进程崩溃：重建 WebView 并回到首页，避免整个 App 被杀
            destroyWebView();
            createWebView();
            if (webView != null) webView.loadUrl(serverUrl);
            return true;
        }
    }

    // ------------------------------------------------------------------
    // 失败重试页（内置 HTML，不联网、不白屏）
    // ------------------------------------------------------------------

    private void retryLoad() {
        if (showingErrorPage) retriedFromError = true;
        showingErrorPage = false;
        if (webView == null) {
            createWebView();
        }
        if (webView != null) {
            webView.loadUrl(serverUrl);
        }
    }

    private void showErrorPage(String code, String description) {
        if (showingErrorPage) return; // 避免 SSL 错误 + onReceivedError 连续回调时反复重载
        showingErrorPage = true;
        final String html = buildErrorHtml(code, description);
        if (webView == null) return;
        // 在回调里直接 loadData 可能被当前导航覆盖，post 到下一帧更稳
        webView.post(() -> {
            if (webView != null) {
                webView.loadDataWithBaseURL(null, html, "text/html", "UTF-8", ERROR_PAGE_URL);
            }
        });
    }

    private String buildErrorHtml(String code, String description) {
        String safeHost = escapeHtml(serverUrl);
        String safeDesc = escapeHtml(description == null ? "" : description);
        String safeCode = escapeHtml(code == null ? "" : code);
        return "<!DOCTYPE html><html lang=\"zh-CN\"><head>"
                + "<meta charset=\"utf-8\">"
                + "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1,viewport-fit=cover\">"
                + "<title>页面没打开</title><style>"
                + "*{box-sizing:border-box}"
                + "html,body{margin:0;height:100%}"
                + "body{display:flex;align-items:center;justify-content:center;padding:24px;"
                + "background:#F6F7F9;color:#1F2937;"
                + "font-family:-apple-system,'Noto Sans SC','PingFang SC','Microsoft YaHei',sans-serif}"
                + ".card{width:100%;max-width:420px;background:#fff;border-radius:16px;padding:28px 24px;"
                + "box-shadow:0 8px 28px rgba(17,24,39,.08);text-align:center}"
                + ".dot{width:48px;height:48px;margin:0 auto 16px;border-radius:24px;"
                + "background:#FEF2F2;color:#DC2626;font-size:26px;line-height:48px}"
                + "h1{font-size:19px;margin:0 0 8px;font-weight:600}"
                + "p{font-size:14px;line-height:1.6;color:#6B7280;margin:0 0 18px}"
                + ".host{display:block;font-size:12px;color:#9CA3AF;word-break:break-all;margin-bottom:18px}"
                + "a.btn{display:block;padding:13px 0;border-radius:12px;background:#2563EB;color:#fff;"
                + "font-size:15px;font-weight:600;text-decoration:none}"
                + "a.btn:active{background:#1E40AF}"
                + "a.btn.secondary{margin-top:10px;background:#fff;color:#2563EB;border:1px solid #DBEAFE}"
                + "a.btn.secondary:active{background:#EFF6FF}"
                + ".meta{margin-top:16px;font-size:11px;color:#C3C8D0;word-break:break-all}"
                + "</style></head><body><div class=\"card\">"
                + "<div class=\"dot\">!</div>"
                + "<h1>页面没打开</h1>"
                + "<p>检查手机网络，或确认电脑端服务和 Tailscale 正在运行</p>"
                + "<span class=\"host\">" + safeHost + "</span>"
                + "<a class=\"btn\" href=\"" + safeHost + "\">重试</a>"
                + "<a class=\"btn secondary\" href=\"" + RETRY_SCHEME + "://setup\">修改服务器地址</a>"
                + "<div class=\"meta\">" + safeCode
                + (safeDesc.isEmpty() ? "" : " · " + safeDesc) + "</div>"
                + "</div></body></html>";
    }

    private static String escapeHtml(String raw) {
        if (raw == null) return "";
        return raw.replace("&", "&amp;")
                .replace("<", "&lt;")
                .replace(">", "&gt;")
                .replace("\"", "&quot;")
                .replace("'", "&#39;");
    }

    // ------------------------------------------------------------------
    // JS 桥：只有 copyText 一个方法
    // ------------------------------------------------------------------

    static class NativeBridge {
        private final Activity activity;

        NativeBridge(Activity activity) {
            this.activity = activity;
        }

        @JavascriptInterface
        public void copyText(String text) {
            if (text == null || text.isEmpty()) return;
            final Activity act = activity;
            act.runOnUiThread(() -> {
                ClipboardManager cm = (ClipboardManager)
                        act.getSystemService(Context.CLIPBOARD_SERVICE);
                if (cm == null) return;
                cm.setPrimaryClip(ClipData.newPlainText("家长反馈", text));
                Toast.makeText(act, "已复制，可直接发给家长", Toast.LENGTH_SHORT).show();
            });
        }
    }
}
