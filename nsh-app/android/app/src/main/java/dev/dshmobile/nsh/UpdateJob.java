package dev.dshmobile.nsh;

import android.app.job.*;
import android.content.*;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

public final class UpdateJob extends JobService {
    private static final int ID = 6311;
    private Future<?> task;
    private JobParameters running;
    static void schedule(Context c) {
        JobScheduler jobs = c.getSystemService(JobScheduler.class);
        if (jobs.getPendingJob(ID) == null) jobs.schedule(new JobInfo.Builder(ID,new ComponentName(c,UpdateJob.class))
            .setPeriodic(TimeUnit.DAYS.toMillis(1)).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPersisted(true).build());
    }
    @Override public boolean onStartJob(JobParameters p) {
        running = p;
        task = Update.get(this).check(true, () -> getMainExecutor().execute(() -> {
            if (running == p) { running = null; jobFinished(p,false); }
        }));
        return true;
    }
    @Override public boolean onStopJob(JobParameters p) { running = null; if (task != null) task.cancel(true); return true; }
}
