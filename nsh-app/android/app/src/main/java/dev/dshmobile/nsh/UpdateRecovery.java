package dev.dshmobile.nsh;

/** Recovery events use the updater's existing queue and source checks, never a second candidate cache. */
final class UpdateRecovery {
    private final Runnable check, download;
    UpdateRecovery(Runnable check, Runnable download) { this.check = check; this.download = download; }

    void paired() { check.run(); }

    void download(Releases.Release candidate, String error) {
        if (candidate != null && candidate.internal && "not_newer".equals(error)) check.run();
        else download.run();
    }
}
