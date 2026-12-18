package cn.shiguang.album;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.location.Criteria;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;

/** One-shot, foreground-only device location. Coordinates remain raw WGS84. */
final class DeviceLocation {
    interface Callback {
        void success(Location location);
        void error(String message);
    }

    private static final long TIMEOUT_MS = 12_000L;
    private final Context context;
    private final LocationManager manager;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private long generation;
    private LocationListener listener;
    private Runnable timeout;

    DeviceLocation(Context context) {
        this.context = context;
        this.manager = (LocationManager) context.getSystemService(Context.LOCATION_SERVICE);
    }

    boolean active() {
        return listener != null;
    }

    void start(final Callback callback) {
        cancel();
        final boolean fine = context.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)
                == PackageManager.PERMISSION_GRANTED;
        final boolean coarse = context.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION)
                == PackageManager.PERMISSION_GRANTED;
        if (!fine && !coarse) {
            callback.error("未获得设备定位权限");
            return;
        }
        if (manager == null || !manager.isLocationEnabled()) {
            callback.error("系统定位服务未开启");
            return;
        }

        Criteria criteria = new Criteria();
        criteria.setAccuracy(fine ? Criteria.ACCURACY_FINE : Criteria.ACCURACY_COARSE);
        criteria.setPowerRequirement(Criteria.POWER_MEDIUM);
        String provider;
        try {
            provider = manager.getBestProvider(criteria, true);
            if (provider == null && coarse && manager.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                provider = LocationManager.NETWORK_PROVIDER;
            }
            if (provider == null && fine && manager.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                provider = LocationManager.GPS_PROVIDER;
            }
        } catch (RuntimeException unavailable) {
            callback.error("无法访问系统定位服务");
            return;
        }
        if (provider == null) {
            callback.error("当前没有可用的系统定位来源");
            return;
        }

        final long request = ++generation;
        listener = new LocationListener() {
            @Override public void onLocationChanged(Location location) {
                if (request != generation || listener != this) return;
                finishListener();
                if (location == null || !valid(location)) callback.error("系统返回了无效位置");
                else callback.success(location);
            }

            @Override public void onProviderDisabled(String provider) {
                if (request != generation || listener != this) return;
                finishListener();
                callback.error("定位来源已关闭");
            }

            @Override public void onProviderEnabled(String provider) { }
            @Override public void onStatusChanged(String provider, int status, Bundle extras) { }
        };
        timeout = new Runnable() {
            @Override public void run() {
                if (request != generation || listener == null) return;
                finishListener();
                callback.error("设备定位超时，请稍后重试");
            }
        };
        try {
            manager.requestSingleUpdate(provider, listener, Looper.getMainLooper());
            handler.postDelayed(timeout, TIMEOUT_MS);
        } catch (SecurityException denied) {
            finishListener();
            callback.error("设备定位权限已被撤销");
        } catch (IllegalArgumentException unavailable) {
            finishListener();
            callback.error("当前定位来源不可用");
        }
    }

    void cancel() {
        generation++;
        finishListener();
    }

    private void finishListener() {
        LocationListener previous = listener;
        listener = null;
        if (previous != null && manager != null) {
            try {
                manager.removeUpdates(previous);
            } catch (SecurityException ignored) { }
        }
        if (timeout != null) handler.removeCallbacks(timeout);
        timeout = null;
    }

    private static boolean valid(Location location) {
        double latitude = location.getLatitude();
        double longitude = location.getLongitude();
        return !Double.isNaN(latitude) && !Double.isInfinite(latitude)
                && !Double.isNaN(longitude) && !Double.isInfinite(longitude)
                && latitude >= -90.0d && latitude <= 90.0d
                && longitude >= -180.0d && longitude <= 180.0d;
    }
}
