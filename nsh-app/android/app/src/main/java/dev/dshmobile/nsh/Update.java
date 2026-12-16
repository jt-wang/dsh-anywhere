package dev.dshmobile.nsh;

import android.app.*;
import android.content.*;
import android.content.pm.*;
import android.net.*;
import android.os.*;
import android.provider.Settings;
import android.system.*;
import com.longbridge.nsh.NshView;
import org.json.*;
import java.io.*;
import java.net.*;
import java.security.*;
import java.util.*;
import java.util.concurrent.*;

/** The activity, installer callbacks and daily job share one serial queue. Only a verified APK gets its final name. */
final class Update {
    static final String EXTRA = "dev.dshmobile.nsh.update";
    private static final int NOTICE = 6312;
    private static Update singleton;
    static synchronized Update get(Context c) {
        if (singleton == null) singleton = new Update(c.getApplicationContext());
        return singleton;
    }
    private final Context ctx;
    private final SharedPreferences prefs;
    private final ExecutorService work = Executors.newSingleThreadExecutor();
    private final Handler main = new Handler(Looper.getMainLooper());
    final UpdateRecovery recovery = new UpdateRecovery(() -> check(false), () -> download(false));
    private final String current = BuildConfig.VERSION_NAME;
    private final File dir;
    private NshView view;
    private volatile String computer = "";
    private String state = "idle", error = "";
    private double progress;
    private Releases.Release latest;
    private Releases.Source publicSource, internalSource;
    private Intent confirmation;
    private Update(Context c) {
        ctx = c; prefs = c.getSharedPreferences("update", Context.MODE_PRIVATE); dir = new File(c.getFilesDir(), "update");
        String v = prefs.getString("latestVersion", ""), t = prefs.getString("latestTag", "");
        long bytes = prefs.getLong("latestBytes",0), code = prefs.getLong("latestCode",0);
        if ("internal".equals(prefs.getString("latestChannel","public"))) {
            if (Releases.newerCode(code,BuildConfig.VERSION_CODE)) latest = new Releases.Release(t,bytes,code,prefs.getString("latestSha",null));
        } else if (Releases.newer(v,current) && t.equals("v" + v)) latest = new Releases.Release(t,bytes);
        Releases.Release pub = restore("public",false), internal = restore("internal",true);
        // Migrate the old single-candidate preference without deleting either source's APK.
        if (latest != null) {
            if (latest.internal && internal == null) internal = latest; else if (!latest.internal && pub == null) pub = latest;
            if (apk().isFile()) prefs.edit().putString(latest.internal ? "internalVerified" : "publicVerified",identity(latest)).apply();
        }
        publicSource = Releases.Source.failed("network",pub,verified(pub)); internalSource = Releases.Source.failed("offline",internal,verified(internal));
        Releases.Decision decision = Releases.decide(publicSource,internalUpdates() ? internalSource : null);
        latest = decision.release;
        if (latest != null) state = decision.state;
    }
    private File apk(Releases.Release release) { return new File(dir, "dsh-anywhere-" + release.version + (release.internal ? "-" + release.code : "") + ".apk"); }
    private File apk() { return apk(latest); }
    private Releases.Release restore(String prefix, boolean internal) {
        String tag = prefs.getString(prefix + "Tag",""); long code = prefs.getLong(prefix + "Code",0);
        if (!tag.matches("v[0-9]+\\.[0-9]+\\.[0-9]+") || (internal ? code <= BuildConfig.VERSION_CODE : !Releases.newer(tag.substring(1),current))) return null;
        return new Releases.Release(tag,prefs.getLong(prefix + "Bytes",0),code,internal ? prefs.getString(prefix + "Sha",null) : null);
    }
    private void save(SharedPreferences.Editor e, String prefix, Releases.Source source) {
        Releases.Release r = source.release;
        if (r == null) e.remove(prefix + "Tag").remove(prefix + "Code").remove(prefix + "Bytes").remove(prefix + "Sha");
        else e.putString(prefix + "Tag",r.tag).putLong(prefix + "Code",r.code).putLong(prefix + "Bytes",r.bytes).putString(prefix + "Sha",r.sha256);
    }
    private synchronized void candidate(Releases.Decision decision) {
        Releases.Release next = decision.release;
        File[] files = dir.listFiles();
        if (files != null) for (File file : files) {
            String name = file.getName();
            if ((decision.deletePublic && name.matches("dsh-anywhere-[0-9]+\\.[0-9]+\\.[0-9]+\\.apk")) ||
                (decision.deleteInternal && name.matches("dsh-anywhere-[0-9]+\\.[0-9]+\\.[0-9]+-[0-9]+\\.apk"))) file.delete();
        }
        if (!Releases.same(latest,next)) {
            confirmation = null; ctx.getSystemService(NotificationManager.class).cancel(NOTICE);
        }
        latest = next;
        SharedPreferences.Editor e = prefs.edit();
        save(e,"public",publicSource); save(e,"internal",internalSource);
        e.remove("latestVersion").remove("latestTag").remove("latestChannel").remove("latestCode").remove("latestSha").remove("latestBytes");
        e.apply();
    }
    private String identity(Releases.Release release) { return release.tag + ":" + release.code + ":" + release.sha256; }
    private boolean verified(Releases.Release release) {
        return release != null && apk(release).isFile() && identity(release).equals(prefs.getString(release.internal ? "internalVerified" : "publicVerified",""));
    }
    private boolean verified() { return verified(latest); }
    private boolean allowed() { return ctx.getPackageManager().canRequestPackageInstalls(); }
    private boolean auto() { return prefs.getBoolean("autoUpdate", false); }
    private boolean internalUpdates() { return prefs.getBoolean("internalUpdates",true); }
    private boolean unmetered() { return !ctx.getSystemService(ConnectivityManager.class).isActiveNetworkMetered(); }
    private synchronized Map<String,Object> snapshot() {
        Map<String,Object> value = new HashMap<>(Map.of("state", state, "current", current, "latest", latest == null ? "" : latest.version,
            "progress", progress, "error", error, "autoUpdate", auto(), "canInstall", allowed(), "verified", verified()));
        value.put("channel",latest == null ? "" : latest.internal ? "internal" : "public"); value.put("latestCode",latest == null ? 0 : latest.code);
        value.put("currentCode",BuildConfig.VERSION_CODE); value.put("internalUpdates",internalUpdates()); value.put("computer",computer);
        return value;
    }
    private synchronized void publish() {
        Map<String,Object> value = snapshot();
        main.post(() -> { if (view != null) view.send("update.state", value); });
    }
    private synchronized void change(String next, String reason, double fraction) {
        state = next; error = reason; progress = fraction; publish();
    }
    private void change(String next) { change(next, "", 0); }
    private void fail(String reason) { change("error", reason, 0); }
    void attach(NshView v) {
        view = v;
        v.handle("update.state", (d,r) -> r.resolve(snapshot()));
        v.handle("update.check", (d,r) -> { check(false); r.resolve(null); });
        v.handle("update.download", (d,r) -> { work.execute(() -> recovery.download(latest,error)); r.resolve(null); });
        v.handle("update.install", (d,r) -> { install(); r.resolve(null); });
        v.handle("update.auto", (d,r) -> {
            boolean on = d instanceof Map && Boolean.TRUE.equals(((Map<?,?>)d).get("on"));
            prefs.edit().putBoolean("autoUpdate",on).apply(); publish();
            if (on) work.execute(() -> { if (state.equals("available") && auto() && unmetered()) download(true); });
            r.resolve(null);
        });
        v.handle("update.internal", (d,r) -> {
            boolean on = d instanceof Map && Boolean.TRUE.equals(((Map<?,?>)d).get("on"));
            prefs.edit().putBoolean("internalUpdates",on).apply(); publish();
            if (on) check(false); else work.execute(() -> {
                computer = "";
                Releases.Decision decision = Releases.decide(publicSource,null);
                candidate(decision); change(decision.state,decision.error,0);
            });
            r.resolve(null);
        });
        v.handle("update.allowInstalls", (d,r) -> {
            try { ctx.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + ctx.getPackageName())).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); r.resolve(null); }
            catch (RuntimeException e) { work.execute(() -> fail("permission")); r.reject("settings/unavailable"); }
        });
    }
    void detach(NshView v) { if (view == v) view = null; }
    void refresh() { work.execute(() -> { if (error.equals("permission") && allowed() && latest != null && apk().exists()) change("ready"); else publish(); }); }
    void check(boolean background) { check(background, () -> {}); }
    Future<?> check(boolean background, Runnable done) {
        return work.submit(() -> {
            try {
                if (state.equals("installing") || confirmation != null) return;
                boolean ready = verified();
                if (!ready) change("checking");
                String source = BuildConfig.UPDATE_SOURCE.isEmpty() ? "https://api.github.com" : BuildConfig.UPDATE_SOURCE;
                Releases.Release cachedPublic = publicSource.release, cachedInternal = internalSource.release;
                Releases.Source pub;
                try {
                    Releases.Release release = Releases.parse(text(source + "/repos/jt-wang/dsh-anywhere/releases/latest", true));
                    if (!Releases.newer(release.version,current)) pub = Releases.Source.none();
                    else {
                        release = Releases.publicBuild(release,text(source + "/repos/jt-wang/dsh-anywhere/contents/nsh-app/nsh.json?ref=" + release.tag,true));
                        pub = Releases.Source.update(release,verified(cachedPublic) && Releases.same(cachedPublic,release)).installable(BuildConfig.VERSION_CODE);
                    }
                } catch (IOException | JSONException e) { pub = Releases.Source.failed("network",cachedPublic,verified(cachedPublic)); }
                Releases.Source internal = null;
                if (internalUpdates()) {
                    try {
                        HttpURLConnection c = companion("android/internal",null);
                        try {
                            int status = c.getResponseCode();
                            internal = status == 200 ? Releases.internal(body(c,true),BuildConfig.VERSION_CODE,cachedInternal,verified(cachedInternal)) : Releases.Source.failed(computerError(status),cachedInternal,verified(cachedInternal));
                        } finally { c.disconnect(); }
                    } catch (IOException e) { internal = Releases.Source.failed(computerError(e),cachedInternal,verified(cachedInternal)); }
                }
                if (!internalUpdates()) internal = null;
                computer = internal == null ? "" : internal.error.isEmpty() ? "ok" : internal.error;
                if (Thread.currentThread().isInterrupted()) { change(ready ? "ready" : "cancelled"); return; }
                prefs.edit().putLong("lastCheck",System.currentTimeMillis()).apply();
                Releases.Decision decision = Releases.decide(pub,internal);
                publicSource = pub; if (internal != null) internalSource = internal;
                candidate(decision);
                Releases.Release release = decision.release;
                change(decision.state,decision.error,0);
                if (release == null) return;
                if (decision.verified) { if (background && auto()) afterReady(); return; }
                if (Releases.shouldNotify(release.notificationKey(), prefs.getString("lastNotified","")) && notify(false)) prefs.edit().putString("lastNotified",release.notificationKey()).apply();
                if (auto() && unmetered()) download(true);
            } finally { done.run(); }
        });
    }
    private HttpURLConnection get(String url, boolean api) throws IOException {
        HttpURLConnection c = (HttpURLConnection)new URL(url).openConnection();
        c.setConnectTimeout(15000); c.setReadTimeout(15000);
        c.setRequestProperty("User-Agent","DSH-Anywhere-Android");
        if (api) c.setRequestProperty("Accept",url.contains("/contents/") ? "application/vnd.github.raw+json" : "application/vnd.github+json");
        try { if (c.getResponseCode() != 200) throw new IOException("HTTP " + c.getResponseCode()); return c; }
        catch (IOException e) { c.disconnect(); throw e; }
    }
    private String text(String url, boolean api) throws IOException {
        HttpURLConnection c = get(url,api);
        try { return body(c,api); } finally { c.disconnect(); }
    }
    private HttpURLConnection companion(String method, String sha) throws IOException {
        Link.Endpoint endpoint;
        if (!BuildConfig.INTERNAL_SOURCE.isEmpty()) {
            String[] fields = BuildConfig.INTERNAL_SOURCE.split("\\|",2); endpoint = new Link.Endpoint(fields[0],fields[1]);
        } else endpoint = Link.endpoint(ctx);
        HttpURLConnection c = (HttpURLConnection)new URL(endpoint.origin + "/companion/" + method).openConnection();
        c.setInstanceFollowRedirects(false); c.setConnectTimeout(15000); c.setReadTimeout(15000);
        try {
            c.setRequestMethod("POST"); c.setDoOutput(true); c.setRequestProperty("Authorization","Bearer " + endpoint.token); c.setRequestProperty("Content-Type","application/json");
            JSONObject args = new JSONObject(); if (sha != null) args.put("sha256",sha);
            byte[] bytes = new JSONObject().put("type","client-request").put("rpcId",UUID.randomUUID().toString()).put("method",method)
                .put("payload",new JSONObject().put("args",args)).toString().getBytes(java.nio.charset.StandardCharsets.UTF_8);
            c.setFixedLengthStreamingMode(bytes.length);
            try (OutputStream out = c.getOutputStream()) { out.write(bytes); }
            return c;
        } catch (JSONException | IOException e) { c.disconnect(); throw new IOException(e); }
    }
    private static String computerError(int status) { return status == 401 ? "unpaired" : status == 403 ? "forbidden" : "offline"; }
    private static String computerError(IOException e) { return "link/not-linked".equals(e.getMessage()) ? "unpaired" : "offline"; }
    private String body(HttpURLConnection c, boolean metadata) throws IOException {
        try (InputStream in = c.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            for (int n; (n = in.read(buf)) != -1;) { if (out.size() + n > 1024*1024) throw new IOException("oversized metadata"); out.write(buf,0,n); }
            if (c.getContentLengthLong() >= 0 && out.size() != c.getContentLengthLong()) throw new IOException("incomplete metadata");
            String json = out.toString("UTF-8");
            if (metadata) {
                try (android.util.JsonReader reader = new android.util.JsonReader(new StringReader(json))) {
                    if (reader.peek() != android.util.JsonToken.BEGIN_OBJECT) throw new IOException("invalid metadata");
                    reader.skipValue();
                    if (reader.peek() != android.util.JsonToken.END_DOCUMENT) throw new IOException("invalid metadata");
                }
            }
            return json;
        }
    }
    private static MessageDigest digest() {
        try { return MessageDigest.getInstance("SHA-256"); } catch (NoSuchAlgorithmException e) { throw new AssertionError(e); }
    }
    private static String hex(byte[] bytes) {
        StringBuilder out = new StringBuilder(); for (byte b : bytes) out.append(String.format(Locale.ROOT,"%02x",b)); return out.toString();
    }
    private Set<String> signers(PackageInfo info) {
        Set<String> result = new HashSet<>();
        if (info != null && info.signingInfo != null) for (android.content.pm.Signature key : info.signingInfo.getApkContentsSigners()) result.add(hex(digest().digest(key.toByteArray())));
        return result;
    }
    private String verify(File file, String expected) throws IOException {
        MessageDigest sha = digest(); byte[] buf = new byte[65536];
        try (InputStream in = new FileInputStream(file)) { for (int n; (n = in.read(buf)) != -1;) sha.update(buf,0,n); }
        String hash = hex(sha.digest());
        if (!hash.equals(expected)) return "hash";
        PackageManager pm = ctx.getPackageManager();
        PackageInfo apk = pm.getPackageArchiveInfo(file.toString(), PackageManager.GET_SIGNING_CERTIFICATES);
        if (apk == null) return "package";
        if (!latest.version.equals(apk.versionName) || (latest.code > 0 && latest.code != apk.getLongVersionCode())) return "not_newer";
        try {
            PackageInfo installed = pm.getPackageInfo(ctx.getPackageName(),PackageManager.GET_SIGNING_CERTIFICATES);
            return Releases.verify(hash,expected,installed.packageName,apk.packageName,installed.getLongVersionCode(),apk.getLongVersionCode(),signers(installed),signers(apk));
        } catch (PackageManager.NameNotFoundException e) { return "package"; }
    }
    private static boolean full(IOException e) {
        for (Throwable t = e; t != null; t = t.getCause()) if ((t instanceof ErrnoException && ((ErrnoException)t).errno == OsConstants.ENOSPC) || String.valueOf(t.getMessage()).contains("ENOSPC")) return true;
        return false;
    }
    private boolean fits(long size) { return size <= (ctx.getFilesDir().getUsableSpace() - 50L*1024*1024)/2; }
    private void download(boolean automatic) {
        if (latest == null || state.equals("installing")) return;
        if (verified()) { if (automatic) afterReady(); else install(false); return; }
        if (!fits(latest.bytes) || (!dir.isDirectory() && !dir.mkdirs())) { fail("storage"); return; }
        String base = BuildConfig.UPDATE_SOURCE.isEmpty() ? Releases.DOWNLOAD : BuildConfig.UPDATE_SOURCE + "/jt-wang/dsh-anywhere/releases/download/";
        File partial = new File(dir, "download.part.apk");
        try {
            change("downloading");
            String sum = latest.internal ? latest.sha256 : Releases.expectedSha256(text(latest.url(base, Releases.SUMS),false));
            if (sum == null) { fail("hash"); return; }
            HttpURLConnection c = latest.internal ? companion("android/internal-apk",sum) : get(latest.url(base,Releases.APK),false);
            try {
                if (latest.internal) {
                    int status = c.getResponseCode();
                    if (status != 200) { computer = computerError(status); fail(computer); return; }
                    String type = String.valueOf(c.getContentType()).split(";",2)[0].trim();
                    if (type.equalsIgnoreCase("application/json")) {
                        JSONObject result = new JSONObject(body(c,true)).getJSONObject("result");
                        if (!result.getBoolean("ok") && "android-internal/changed".equals(result.getJSONObject("error").optString("code"))) { check(false); return; }
                    }
                    if (!type.equalsIgnoreCase("application/vnd.android.package-archive") || c.getContentLengthLong() != latest.bytes) throw new IOException("offline");
                }
                try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(partial)) {
                    long size = Math.max(latest.bytes,c.getContentLengthLong()), received = 0; int last = 0;
                    if (!fits(size)) { fail("storage"); return; }
                    byte[] buf = new byte[65536];
                    for (int n; (n = in.read(buf)) != -1;) {
                        if (latest.internal && !internalUpdates()) return;
                        if (automatic && !unmetered()) { change("available"); return; }
                        if (Thread.currentThread().isInterrupted() || (automatic && !auto())) { change("cancelled"); return; }
                        out.write(buf,0,n); received += n;
                        int p = size > 0 ? (int)Math.min(100,received*100/size) : 0;
                        if (p != last) { last = p; change("downloading","",p/100.0); }
                    }
                    if (latest.internal && received != latest.bytes) throw new IOException("incomplete APK");
                }
            } finally { c.disconnect(); }
            change("verifying"); String reason = verify(partial,sum);
            if (reason != null) { fail(reason); return; }
            if (!partial.renameTo(apk())) { fail("storage"); return; }
            prefs.edit().putString(latest.internal ? "internalVerified" : "publicVerified",identity(latest)).apply();
            if (latest.internal) internalSource = Releases.Source.update(latest,true); else publicSource = Releases.Source.update(latest,true);
            change("ready"); if (!automatic) install(false); else if (auto()) afterReady();
        } catch (IOException e) {
            if (automatic && !full(e) && !unmetered()) change("available");
            else if (full(e)) fail("storage"); else if (latest.internal) { computer = computerError(e); fail(computer); } else fail("network");
        } catch (JSONException e) { computer = "offline"; fail("offline"); }
        finally { partial.delete(); }
    }
    private void afterReady() {
        if (!Thread.currentThread().isInterrupted()) install(true);
    }
    private boolean canAutoInstall() { return Build.VERSION.SDK_INT >= 31 && allowed() && !Notify.active && Notify.watch == null; }
    private void notifyReady() {
        if (Releases.shouldNotify(latest.notificationKey(),prefs.getString("lastReadyNotified","")) && notify(true)) prefs.edit().putString("lastReadyNotified",latest.notificationKey()).apply();
    }
    private boolean notify(boolean ready) {
        NotificationManager nm = ctx.getSystemService(NotificationManager.class); Notify.channels(ctx,nm);
        if (!nm.areNotificationsEnabled() || nm.getNotificationChannel("updates").getImportance() == NotificationManager.IMPORTANCE_NONE) return false;
        Intent open = new Intent(ctx,MainActivity.class).putExtra(EXTRA,true).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        // Android retains this exact confirmation even if our process dies. Back returns to the update page;
        // the exported launcher never accepts an intent to execute from its caller.
        int flags = PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT;
        PendingIntent tap = ready && confirmation != null
            ? PendingIntent.getActivities(ctx,NOTICE,new Intent[]{open, confirmation},flags)
            : PendingIntent.getActivity(ctx,NOTICE,ready ? new Intent(ctx,UpdateInstall.class) : open,flags);
        nm.notify(NOTICE,new Notification.Builder(ctx,"updates").setSmallIcon(R.drawable.ic_notify)
            .setContentTitle(ctx.getString(latest.internal ? (ready ? R.string.update_ready_internal : R.string.update_available_internal) : (ready ? R.string.update_ready : R.string.update_available),
                latest.internal ? latest.version + " (" + latest.code + ")" : latest.version))
            .setContentText(ctx.getString(ready ? R.string.update_install_body : R.string.update_open_body)).setAutoCancel(true)
            .setContentIntent(tap).build());
        return true;
    }
    void install() { work.execute(() -> install(false)); }
    private void install(boolean automatic) {
        if (!verified() || state.equals("installing") || (latest.internal && !internalUpdates())) return;
        if (automatic && !auto()) return;
        if (automatic && !canAutoInstall()) { notifyReady(); return; }
        if (!allowed()) { fail("permission"); return; }
        if (confirmation != null) { confirm(confirmation); return; }
        PackageInstaller pi = ctx.getPackageManager().getPackageInstaller(); int id = -1;
        try {
            PackageInstaller.SessionParams p = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
            p.setAppPackageName(ctx.getPackageName());
            if (Build.VERSION.SDK_INT >= 31 && automatic) p.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
            id = pi.createSession(p);
            try (PackageInstaller.Session s = pi.openSession(id)) {
                try (InputStream in = new FileInputStream(apk()); OutputStream out = s.openWrite("base.apk",0,apk().length())) {
                    byte[] buf = new byte[65536]; for (int n; (n = in.read(buf)) != -1;) out.write(buf,0,n); s.fsync(out);
                }
                if (latest.internal && !internalUpdates()) { s.abandon(); return; }
                if (automatic && (!auto() || Thread.currentThread().isInterrupted() || !canAutoInstall())) { s.abandon(); if (auto()) notifyReady(); return; }
                PendingIntent result = PendingIntent.getBroadcast(ctx,id,new Intent(ctx,InstallStatus.class),Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
                change("installing"); s.commit(result.getIntentSender());
            }
        } catch (IOException | RuntimeException e) {
            if (id != -1) try { pi.abandonSession(id); } catch (RuntimeException ignored) { }
            fail(e instanceof IOException && full((IOException)e) ? "storage" : "install");
        }
    }
    private void confirm(Intent intent) {
        try { ctx.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); confirmation = null; change("installing"); }
        catch (RuntimeException e) { fail("install"); }
    }
    void status(int code, Intent intent, Runnable done) {
        work.execute(() -> { try {
            if (code == PackageInstaller.STATUS_PENDING_USER_ACTION && intent != null && latest != null) {
                confirmation = intent;
                if (Notify.active) confirm(intent); else { change("ready"); notify(true); }
            } else if (code == PackageInstaller.STATUS_SUCCESS) replaced();
            else { confirmation = null; if (code == PackageInstaller.STATUS_FAILURE_ABORTED) change("cancelled"); else fail("install"); }
        } finally { done.run(); } });
    }
    synchronized void replaced() {
        File[] files = dir.listFiles(); if (files != null) for (File f : files) f.delete(); dir.delete();
        ctx.getSystemService(NotificationManager.class).cancel(NOTICE);
        publicSource = Releases.Source.none(); internalSource = Releases.Source.none();
        candidate(Releases.decide(publicSource,internalSource)); confirmation = null; change("idle");
    }
}
