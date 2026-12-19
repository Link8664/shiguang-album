package cn.shiguang.album;

import android.app.job.JobParameters;
import android.app.job.JobService;
import android.os.Build;

/** Resumes the private weather queue under JobScheduler's network and battery constraints. */
public final class PhotoWeatherJobService extends JobService {
    private volatile JobParameters active;
    private volatile PhotoWeatherStore.JobRun activeRun;

    @Override public boolean onStartJob(final JobParameters parameters) {
        active = parameters;
        PhotoWeatherStore store = PhotoWeatherStore.get(this);
        PhotoWeatherStore.JobRun run = store.runJob(new Runnable() {
            @Override public void run() {
                if (active == parameters) {
                    active = null;
                    activeRun = null;
                    jobFinished(parameters, false);
                }
            }
        });
        if (run == null) {
            active = null;
            return false;
        }
        if (active == parameters) activeRun = run;
        return true;
    }

    @Override public boolean onStopJob(JobParameters parameters) {
        if (active == parameters) {
            active = null;
            PhotoWeatherStore.JobRun run = activeRun;
            activeRun = null;
            int reason = Build.VERSION.SDK_INT >= 31 ? parameters.getStopReason() : -1;
            PhotoWeatherStore.get(this).stopJob(run, reason);
        }
        return PhotoWeatherStore.get(this).enabled();
    }
}
