package dev.dshmobile.nsh;

import org.junit.Test;
import static org.junit.Assert.*;

public class UpdateRecoveryTest {
    private static final String SHA = "ab".repeat(32);
    private static final String NONE = "{\"result\":{\"ok\":true,\"value\":{\"available\":false}}}";
    private static final String NEXT = "{\"result\":{\"ok\":true,\"value\":{\"available\":true,\"versionName\":\"0.1.27\",\"versionCode\":35,\"bytes\":12345,\"sha256\":\"" + SHA + "\"}}}";

    // An in-memory source boundary: real parsing and decide, without Android services or network.
    private static final class Phone {
        boolean paired;
        String metadata = NONE;
        int downloads;
        Releases.Release candidate;
        String state, error;
        final UpdateRecovery recovery = new UpdateRecovery(this::check, () -> downloads++);
        void check() {
            Releases.Source internal = paired ? Releases.internal(metadata,33,candidate,false)
                : Releases.Source.failed("unpaired",null,false);
            Releases.Decision decision = Releases.decide(Releases.Source.none(),internal);
            candidate = decision.release; state = decision.state; error = decision.error;
        }
    }

    @Test public void pairingRecoversWithoutRestartingThePhone() {
        Phone phone = new Phone();
        phone.check();
        assertEquals("error",phone.state); assertEquals("unpaired",phone.error);
        phone.paired = true;
        phone.recovery.paired();
        assertEquals("upToDate",phone.state); assertEquals("",phone.error);
        assertEquals(0,phone.downloads);
    }

    @Test public void retryRechecksWithdrawnOrReplacedInternalCandidateBeforeDownloading() {
        for (String metadata : new String[]{NONE,NEXT}) {
            Phone phone = new Phone(); phone.paired = true;
            phone.candidate = new Releases.Release("v0.1.99",12345,999,SHA);
            phone.state = "error"; phone.error = "not_newer";
            phone.metadata = metadata;
            phone.recovery.download(phone.candidate,phone.error);
            assertEquals("A retry must not download the stale candidate",0,phone.downloads);
            assertEquals("",phone.error);
            if (metadata.equals(NONE)) {
                assertEquals("upToDate",phone.state); assertNull(phone.candidate);
            } else {
                assertEquals("available",phone.state); assertEquals(35,phone.candidate.code);
                phone.recovery.download(phone.candidate,phone.error);
                assertEquals("A subsequent Update downloads the refreshed candidate",1,phone.downloads);
            }
        }
        Phone ordinary = new Phone();
        ordinary.recovery.download(new Releases.Release("v0.1.28",12345,40,null),"not_newer");
        ordinary.recovery.download(new Releases.Release("v0.1.27",12345,34,SHA),"hash");
        assertEquals("Unrelated download retries retain their behavior",2,ordinary.downloads);
    }
}
