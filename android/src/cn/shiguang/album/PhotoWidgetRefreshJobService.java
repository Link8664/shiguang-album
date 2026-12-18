package cn.shiguang.album;

import android.app.job.JobParameters;
import android.app.job.JobService;

/** Gives widget indexing a system-owned lifecycle beyond the originating broadcast. */
public final class PhotoWidgetRefreshJobService extends JobService {
    private volatile JobParameters active;

    @Override public boolean onStartJob(final JobParameters parameters) {
        active = parameters;
        PhotoWidgetProvider.runScheduledRefresh(this, () -> active == parameters, new Runnable() {
            @Override public void run() {
                if (active == parameters) {
                    active = null;
                    jobFinished(parameters, false);
                }
            }
        });
        return true;
    }

    @Override public boolean onStopJob(JobParameters parameters) {
        if (active == parameters) active = null;
        return true;
    }
}
