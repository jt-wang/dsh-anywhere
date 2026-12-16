package dev.dshmobile.nsh;

import org.junit.Test;
import java.util.Set;
import static org.junit.Assert.*;

public class ReleasesTest {
    private final String json = "{\"tag_name\":\"v0.1.10\",\"draft\":false,\"prerelease\":false,\"assets\":[{\"name\":\"dsh-anywhere.apk\",\"size\":12345,\"browser_download_url\":\"https://example.invalid/other\"},{\"name\":\"SHA256SUMS.txt\"}]}";
    @Test public void formalReleasesOnly() throws Exception {
        assertTrue(Releases.newer("0.1.10", "0.1.9"));
        assertFalse(Releases.newer("0.1.10", "0.1.10"));
        assertFalse(Releases.newer("0.1.27-rc1", "0.1.9"));
        assertFalse(Releases.newer("0.1.27", "local"));
        assertEquals(Releases.DOWNLOAD + "v0.1.10/dsh-anywhere.apk", Releases.parse(json).url(Releases.DOWNLOAD, Releases.APK));
        for (String s : new String[]{"\"draft\":false", "\"prerelease\":false"}) invalidPublic(json.replace(s, s.replace("false", "true")));
        for (String s : new String[]{"v0.1.10", "dsh-anywhere.apk", "SHA256SUMS.txt"}) invalidPublic(json.replace(s, "other"));
        assertTrue(Releases.shouldNotify("0.1.10", "0.1.9"));
        assertFalse(Releases.shouldNotify("0.1.10", "0.1.10"));
    }
    private final String sha = "ab".repeat(32);
    private final String meta = "{\"result\":{\"ok\":true,\"value\":{\"available\":true,\"versionName\":\"0.1.27\",\"versionCode\":33,\"sha256\":\"" + sha + "\",\"bytes\":12345}}}";
    private final String none = "{\"result\":{\"ok\":true,\"value\":{\"available\":false}}}", rpcError = "{\"result\":{\"ok\":false}}";
    private Releases.Source internal(String response) { return Releases.internal(response,32,null,false); }
    private void invalidPublic(String response) {
        assertThrows(org.json.JSONException.class,() -> Releases.parse(response));
    }
    @Test public void malformedPublicResponseCannotWithdrawVerifiedApk() {
        Releases.Release current = new Releases.Release("v0.1.28",12345,40,null);
        invalidPublic("{}");
        Releases.Decision d = Releases.decide(Releases.Source.failed("network",current,true),internal(none));
        assertFalse("Malformed public metadata must not delete the verified APK",d.deletePublic);
        assertSame(current,d.release); assertEquals("ready",d.state);
        assertFalse("Malformed public metadata must report a check failure",d.error.isEmpty());
    }
    @Test public void offlineInternalCannotHideNewPublicRelease() {
        Releases.Release current = internal(meta).release, pub = new Releases.Release("v0.1.28",12345,40,null);
        Releases.Decision d = Releases.decide(Releases.Source.update(pub,false),Releases.internal(rpcError,32,current,true));
        assertSame("A failed internal source cannot hide a confirmed public update",pub,d.release);
        assertEquals("available",d.state); assertEquals("offline",d.error);
        assertFalse("The offline source's verified APK must remain",d.deleteInternal);
    }
    @Test public void failedComputerCheckKeepsVerifiedInternalApk() {
        Releases.Release current = internal(meta).release;
        for (String response : new String[]{rpcError, meta.replace(sha,"xyz")}) {
            Releases.Decision d = Releases.decide(Releases.Source.none(),Releases.internal(response,32,current,true));
            assertSame(current,d.release); assertFalse(d.deleteInternal); assertEquals("offline",d.error); assertEquals("ready",d.state);
        }
    }
    @Test public void failedComputerCheckWithoutCandidateReportsOffline() {
        for (boolean publicOk : new boolean[]{true,false}) {
            Releases.Decision d = Releases.decide(publicOk ? Releases.Source.none() : Releases.Source.failed("network",null,false),internal(rpcError));
            assertNull(d.release); assertEquals(publicOk ? "offline" : "network",d.error); assertEquals("error",d.state);
        }
    }
    @Test public void validNoBuildWithdrawsVerifiedInternalApk() {
        Releases.Decision d = Releases.decide(Releases.Source.none(),internal(none));
        assertNull(d.release); assertTrue(d.deleteInternal); assertEquals("",d.error); assertEquals("upToDate",d.state);
    }
    @Test public void internalMetadata() {
        assertEquals(Releases.Kind.UPDATE, internal(meta).kind);
        Releases.Release r = internal(meta).release;
        assertTrue(r.internal); assertEquals("0.1.27", r.version); assertEquals(33, r.code); assertEquals(sha, r.sha256); assertEquals(12345, r.bytes);
        assertEquals(Releases.Kind.NONE, internal(none).kind); assertNull(internal(none).release);
        for (String bad : new String[]{rpcError, "garbage", none + "garbage", none.replace("false","\"false\""), none.replace("available","missing"),
                none.replace("true","\"true\""), meta.replace(sha,"xyz"), meta.replace(":33",":0"), meta.replace(":33",":-1"),
                meta.replace(":33",":33.5"), meta.replace(":33",":\"33\""), meta.replace("12345","536870913"), meta.replace("12345","1.5"),
                meta.replace("0.1.27","0.1.27-beta")}) assertEquals(bad, Releases.Kind.FAILED, internal(bad).kind);
        assertTrue(Releases.newerCode(r.code,32));
        assertEquals(Releases.Kind.NONE,internal(meta.replace(":33",":31")).kind);
        for (long code : new long[]{34,33,32}) {
            Releases.Release p = new Releases.Release("v0.1.26",12345,code,null);
            assertSame(code < 33 ? r : p, Releases.pick(p,r)); assertSame(p, Releases.pick(p,null));
        }
        assertSame(r, Releases.pick(null,r)); assertNull(Releases.pick(null,null));
    }
    @Test public void publicMetadataIsStrictAndBuildComesFromTaggedManifest() throws Exception {
        for (String bad : new String[]{"{}","garbage",json + "x",json.replace("false","\"false\""),json.replace("12345","\"12345\""),json.replace("12345","0"),json.replace("12345","1.5"),json.replace("tag_name","missing")}) invalidPublic(bad);
        String manifest = "{\"id\":\"io.jingtao.dshanywhere\",\"version\":\"0.1.10\",\"build\":40}";
        Releases.Release r = Releases.publicBuild(Releases.parse(json),manifest);
        assertEquals(40,r.code); assertFalse(r.internal);
        for (String bad : new String[]{"{}",manifest.replace("0.1.10","0.1.11"),manifest.replace("40","\"40\""),manifest.replace("40","0"),manifest.replace("40","40.5"),manifest.replace("build","missing"),manifest.replace("io.jingtao.dshanywhere","other")})
            assertThrows(org.json.JSONException.class,() -> Releases.publicBuild(Releases.parse(json),bad));
    }
    @Test public void sourceCrossProduct() {
        // Rows public, columns internal: failed, none, verified update, not-downloaded update.
        // P=public available, R=public ready, I=internal ready, J=internal available, E=error, U=up to date.
        String[][] expected = {{"E","E","I","J"},{"E","U","I","J"},{"R","R","R","R"},{"P","P","P","P"}};
        String[] disabled = {"E","U","R","P"};
        Releases.Release p = new Releases.Release("v0.1.28",12345,40,null), i = internal(meta).release;
        Releases.Source[] pubs = {Releases.Source.failed("network",null,false),Releases.Source.none(),Releases.Source.update(p,true),Releases.Source.update(p,false)};
        Releases.Source[] ins = {Releases.Source.failed("offline",null,false),Releases.Source.none(),Releases.Source.update(i,true),Releases.Source.update(i,false)};
        for (boolean enabled : new boolean[]{false,true}) for (int row=0; row<4; row++) for (int col=0; col<4; col++) {
            String cell = "internal=" + enabled + " public=" + row + " internal=" + col;
            Releases.Decision d = Releases.decide(pubs[row],enabled ? ins[col] : null);
            String e = enabled ? expected[row][col] : disabled[row];
            assertEquals(cell,e.equals("E") ? "error" : e.equals("U") ? "upToDate" : e.equals("R") || e.equals("I") ? "ready" : "available",d.state);
            assertSame(cell,e.equals("R") || e.equals("P") ? p : e.equals("I") || e.equals("J") ? i : null,d.release);
            assertEquals(cell,e.equals("R") || e.equals("I"),d.verified);
            assertEquals(cell,row == 1,d.deletePublic); assertEquals(cell,enabled && col == 1,d.deleteInternal);
            assertEquals(cell,row == 0 ? "network" : enabled && col == 0 ? "offline" : "",d.error);
        }
        // Failure retains a previously verified file but never wins over a higher code from the other source.
        for (boolean enabled : new boolean[]{false,true}) {
            Releases.Decision a = Releases.decide(Releases.Source.failed("network",p,true),enabled ? Releases.Source.none() : null);
            assertSame(p,a.release); assertEquals("ready",a.state); assertFalse(a.deletePublic); assertEquals(enabled,a.deleteInternal);
            Releases.Decision b = Releases.decide(Releases.Source.update(p,false),enabled ? Releases.Source.failed("offline",i,true) : null);
            assertSame(p,b.release); assertEquals("available",b.state); assertFalse(b.deletePublic); assertFalse(b.deleteInternal);
        }
        // Version name is deliberately reversed: only code orders sources; ties select public.
        for (long code : new long[]{39,40,41}) {
            Releases.Release other = new Releases.Release("v0.1.26",12345,code,sha);
            Releases.Decision d = Releases.decide(Releases.Source.update(p,false),Releases.Source.update(other,true));
            assertSame(code > 40 ? other : p,d.release); assertEquals(code > 40 ? "ready" : "available",d.state);
            assertFalse(d.deletePublic); assertFalse(d.deleteInternal);
        }
        // Successful checks with no installable build: reviewer cases, both toggle positions.
        // Columns: source (0 public / 1 internal), candidate code, installed code.
        long[][] installedBuilds = {{1,34,34},{1,33,34},{0,40,41},{0,40,40},{0,42,41},{1,35,34}};
        for (boolean enabled : new boolean[]{false,true}) for (long[] row : installedBuilds) {
            boolean isInternal = row[0] == 1, update = row[1] > row[2] && (!isInternal || enabled);
            Releases.Source checked = isInternal ? Releases.internal(meta.replace(":33",":" + row[1]),row[2],null,false)
                : Releases.Source.update(new Releases.Release("v0.1.28",12345,row[1],null),false).installable(row[2]);
            Releases.Decision d = Releases.decide(isInternal ? Releases.Source.none() : checked,enabled ? isInternal ? checked : Releases.Source.none() : null);
            String cell = "source=" + row[0] + " candidate=" + row[1] + " installed=" + row[2] + " enabled=" + enabled;
            assertEquals(cell,update ? "available" : "upToDate",d.state); assertEquals(cell,"",d.error);
            assertEquals(cell,update,d.release != null); assertFalse(cell,d.verified);
            assertEquals(cell,isInternal,d.deletePublic); assertEquals(cell,enabled && !isInternal,d.deleteInternal);
        }
    }
    @Test public void checksumsAndIdentity() {
        String h = "ab".repeat(32); Set<String> key = Set.of("first", "second");
        for (String separator : new String[]{"  ", " *"}) assertEquals(h, Releases.expectedSha256("0".repeat(64) + "  other\n" + h.toUpperCase(java.util.Locale.ROOT) + separator + Releases.APK));
        assertNull(Releases.expectedSha256(h.substring(1) + "  " + Releases.APK));
        assertNull(Releases.verify(h,h,"app","app",8,9,key,key));
        assertEquals("hash", Releases.verify(h,null,"app","other",8,9,key,key));
        assertEquals("hash", Releases.verify(h,"00".repeat(32),"app","app",8,9,key,key));
        assertEquals("package", Releases.verify(h,h,"app","other",8,9,key,key));
        assertEquals("not_newer", Releases.verify(h,h,"app","app",8,8,key,key));
        assertEquals("signature", Releases.verify(h,h,"app","app",8,9,key,Set.of("first")));
        assertEquals("signature", Releases.verify(h,h,"app","app",8,9,Set.of(),Set.of()));
    }
}
