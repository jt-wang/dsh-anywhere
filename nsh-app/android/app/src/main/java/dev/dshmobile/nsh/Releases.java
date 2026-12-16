package dev.dshmobile.nsh;

import org.json.*;
import java.math.BigInteger;
import java.util.Locale;
import java.util.Set;
import java.util.regex.*;

final class Releases {
    static final String REPO_API = "https://api.github.com/repos/jt-wang/dsh-anywhere/releases/latest";
    static final String DOWNLOAD = "https://github.com/jt-wang/dsh-anywhere/releases/download/";
    static final String APK = "dsh-anywhere.apk", SUMS = "SHA256SUMS.txt";
    private static final Pattern VERSION = Pattern.compile("[0-9]+\\.[0-9]+\\.[0-9]+"),
        CHECKSUM = Pattern.compile("(?m)^([0-9a-fA-F]{64}) [ *]" + Pattern.quote(APK) + "\\r?$");

    static int compare(String a, String b) {
        if (a == null || b == null || !VERSION.matcher(a).matches() || !VERSION.matcher(b).matches()) return 0;
        String[] x = a.split("\\."), y = b.split("\\.");
        for (int i = 0; i < 3; i++) {
            int c = new BigInteger(x[i]).compareTo(new BigInteger(y[i]));
            if (c != 0) return c;
        }
        return 0;
    }
    static boolean newer(String candidate, String installed) { return compare(candidate, installed) > 0; }
    static final class Release {
        final String tag, version;
        final long bytes, code;
        final String sha256;
        final boolean internal;
        Release(String t, long size) { this(t, size, 0, null); }
        Release(String t, long size, long code, String sha) {
            tag = t; version = t.substring(1); bytes = size; this.code = code; sha256 = sha; internal = sha != null;
        }
        String notificationKey() { return internal ? "internal-" + code : version; }
        String url(String base, String asset) { return base + tag + "/" + asset; }
    }
    enum Kind { FAILED, NONE, UPDATE }
    static final class Source {
        final Kind kind;
        final Release release;
        final boolean verified, withdraw;
        final String error;
        private Source(Kind kind, Release release, boolean verified, String error, boolean withdraw) {
            this.kind = kind; this.release = release; this.verified = verified; this.error = error; this.withdraw = withdraw;
        }
        static Source failed(String error, Release cached, boolean verified) { return new Source(Kind.FAILED,cached,verified,error,false); }
        static Source none() { return new Source(Kind.NONE,null,false,"",true); }
        static Source update(Release release, boolean verified) { return new Source(Kind.UPDATE,release,verified,"",false); }
        Source installable(long installedCode) {
            // An installed build is a successful check, not a source withdrawal or a connection failure.
            return kind == Kind.UPDATE && release.code <= installedCode ? new Source(Kind.NONE,null,false,"",false) : this;
        }
    }
    static Source internal(String json, long installedCode, Release cached, boolean verified) {
        try {
            JSONObject result = object(json).getJSONObject("result");
            if (!Boolean.TRUE.equals(result.get("ok"))) throw new JSONException("RPC failed");
            JSONObject v = result.getJSONObject("value");
            Object available = v.get("available");
            if (Boolean.FALSE.equals(available)) return Source.none();
            if (!Boolean.TRUE.equals(available) || !(v.get("versionName") instanceof String) || !(v.get("sha256") instanceof String)) throw new JSONException("Invalid metadata");
            String name = v.getString("versionName"), sha = v.getString("sha256");
            long code = integer(v.get("versionCode")), bytes = integer(v.get("bytes"));
            if (!VERSION.matcher(name).matches() || code <= 0 || code > 2100000000L || bytes <= 0 || bytes > 512L*1024*1024 || !sha.matches("[0-9a-fA-F]{64}")) throw new JSONException("Invalid metadata");
            Release release = new Release("v" + name,bytes,code,sha.toLowerCase(Locale.ROOT));
            return Source.update(release,verified && same(cached,release)).installable(installedCode);
        } catch (JSONException e) { return Source.failed("offline",cached,verified); }
    }
    private static long integer(Object n) {
        return n instanceof Integer || n instanceof Long ? ((Number)n).longValue() : -1;
    }
    static boolean newerCode(long candidate, long installed) { return candidate > installed; }
    static Release pick(Release pub, Release internal) {
        return pub == null || (internal != null && internal.code > pub.code) ? internal : pub;
    }
    static boolean same(Release a, Release b) {
        return a != null && b != null && a.internal == b.internal && a.tag.equals(b.tag) && a.code == b.code && java.util.Objects.equals(a.sha256,b.sha256);
    }
    static final class Decision {
        final Release release;
        final boolean deletePublic, deleteInternal, verified;
        final String state, error;
        Decision(Release release, boolean verified, String state, String error, boolean deletePublic, boolean deleteInternal) {
            this.release = release; this.verified = verified; this.state = state; this.error = error;
            this.deletePublic = deletePublic; this.deleteInternal = deleteInternal;
        }
    }
    static Decision decide(Source pub, Source internal) {
        Release release = pick(pub.release,internal == null ? null : internal.release);
        String error = !pub.error.isEmpty() ? pub.error : internal == null ? "" : internal.error;
        boolean verified = release != null && (release == pub.release ? pub.verified : internal.verified);
        String state = release != null ? verified ? "ready" : "available" : error.isEmpty() ? "upToDate" : "error";
        return new Decision(release,verified,state,error,pub.withdraw,internal != null && internal.withdraw);
    }
    private static JSONObject object(String json) throws JSONException {
        JSONTokener input = new JSONTokener(json);
        JSONObject value = new JSONObject(input);
        if (input.nextClean() != 0) throw new JSONException("Trailing metadata");
        return value;
    }
    static Release parse(String json) throws JSONException {
            JSONObject j = object(json);
            if (!(j.get("tag_name") instanceof String) || !Boolean.FALSE.equals(j.get("draft")) || !Boolean.FALSE.equals(j.get("prerelease"))) throw new JSONException("Invalid release");
            String tag = j.getString("tag_name");
            if (!tag.startsWith("v") || !VERSION.matcher(tag.substring(1)).matches()) throw new JSONException("Invalid version");
            boolean apk = false, sums = false; long bytes = 0;
            JSONArray assets = j.getJSONArray("assets");
            for (int i = 0; i < assets.length(); i++) {
                JSONObject asset = assets.getJSONObject(i);
                if (!(asset.get("name") instanceof String)) throw new JSONException("Invalid asset");
                if (APK.equals(asset.getString("name"))) { apk = true; bytes = integer(asset.get("size")); }
                if (SUMS.equals(asset.optString("name"))) sums = true;
            }
            if (!apk || !sums || bytes <= 0 || bytes > 512L*1024*1024) throw new JSONException("Missing release assets");
            return new Release(tag, bytes);
    }
    static Release publicBuild(Release release, String json) throws JSONException {
        JSONObject manifest = object(json);
        long code = integer(manifest.get("build"));
        if (!"io.jingtao.dshanywhere".equals(manifest.get("id")) || !release.version.equals(manifest.get("version")) || code <= 0 || code > 2100000000L) throw new JSONException("Invalid public build");
        return new Release(release.tag,release.bytes,code,null);
    }
    static String expectedSha256(String text) {
        Matcher m = CHECKSUM.matcher(text);
        return m.find() ? m.group(1).toLowerCase(Locale.ROOT) : null;
    }
    static String verify(String hash, String expected, String installed, String pkg, long current, long code, Set<String> keys, Set<String> archiveKeys) {
        if (expected == null || !expected.matches("[a-fA-F0-9]{64}") || !expected.equalsIgnoreCase(hash)) return "hash";
        if (!installed.equals(pkg)) return "package";
        if (code <= current) return "not_newer";
        if (keys.isEmpty() || !keys.equals(archiveKeys)) return "signature";
        return null;
    }
    static boolean shouldNotify(String version, String lastNotified) { return !version.equals(lastNotified); }
}
