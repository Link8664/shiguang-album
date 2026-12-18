package cn.shiguang.album;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;

import com.amap.api.services.core.AMapException;
import com.amap.api.services.core.LatLonPoint;
import com.amap.api.services.core.ServiceSettings;
import com.amap.api.services.district.DistrictItem;
import com.amap.api.services.district.DistrictResult;
import com.amap.api.services.district.DistrictSearch;
import com.amap.api.services.district.DistrictSearchQuery;
import com.amap.api.services.help.Inputtips;
import com.amap.api.services.help.InputtipsQuery;
import com.amap.api.services.help.Tip;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Searches AMap directly on the device. No photo or device coordinates are submitted. */
final class PlaceLookup {
    interface Callback {
        void onResult(int request, JSONArray places, String error);
    }

    private static final int MAX_RESULTS = 12;
    private final Context context;
    private final Handler main = new Handler(Looper.getMainLooper());
    private int generation;

    PlaceLookup(Context context) {
        this.context = context.getApplicationContext();
    }

    void search(String keyword, int request, String apiKey, Callback callback) {
        if (Looper.myLooper() != Looper.getMainLooper()) {
            main.post(() -> search(keyword, request, apiKey, callback));
            return;
        }
        final String query = keyword == null ? "" : keyword.trim();
        final int token = ++generation;
        if (query.isEmpty()) {
            callback.onResult(request, new JSONArray(), "请输入城市或地点");
            return;
        }
        if (query.length() > 80) {
            callback.onResult(request, new JSONArray(), "地点名称过长，请缩短后重试");
            return;
        }
        try {
            ServiceSettings.updatePrivacyShow(context, true, true);
            ServiceSettings.updatePrivacyAgree(context, true);
            ServiceSettings.getInstance().setApiKey(apiKey);
            ServiceSettings.getInstance().setProtocol(ServiceSettings.HTTPS);
        } catch (RuntimeException failure) {
            callback.onResult(request, new JSONArray(), "高德搜索初始化失败");
            return;
        }
        final Pending pending = new Pending(token, request, callback);
        searchDistrict(query, pending);
        searchTips(query, pending);
    }

    void cancel() {
        if (Looper.myLooper() == Looper.getMainLooper()) generation++;
        else main.post(() -> generation++);
    }

    private void searchDistrict(String keyword, Pending pending) {
        try {
            DistrictSearch search = new DistrictSearch(context);
            DistrictSearchQuery query = new DistrictSearchQuery();
            query.setKeywords(keyword);
            query.setShowBoundary(true);
            query.setShowChild(false);
            query.setSubDistrict(0);
            query.setPageNum(1);
            query.setPageSize(20);
            search.setQuery(query);
            search.setOnDistrictSearchListener(result -> main.post(() -> {
                if (!current(pending)) return;
                AMapException failure = result == null ? null : result.getAMapException();
                if (failure == null || failure.getErrorCode() == AMapException.CODE_AMAP_SUCCESS) {
                    addDistricts(pending, result == null ? null : result.getDistrict());
                } else {
                    pending.districtError = errorMessage(failure.getErrorCode());
                }
                pending.districtDone = true;
                finish(pending);
            }));
            search.searchDistrictAsyn();
        } catch (AMapException | RuntimeException error) {
            pending.districtError = error instanceof AMapException
                    ? errorMessage(((AMapException) error).getErrorCode()) : "地点服务暂时不可用";
            pending.districtDone = true;
            finish(pending);
        }
    }

    private void searchTips(String keyword, Pending pending) {
        try {
            InputtipsQuery query = new InputtipsQuery(keyword, "");
            query.setCityLimit(false);
            Inputtips search = new Inputtips(context, (tips, code) -> main.post(() -> {
                if (!current(pending)) return;
                if (code == AMapException.CODE_AMAP_SUCCESS) addTips(pending, tips);
                else pending.tipsError = errorMessage(code);
                pending.tipsDone = true;
                finish(pending);
            }));
            search.setQuery(query);
            search.requestInputtipsAsyn();
        } catch (AMapException | RuntimeException error) {
            pending.tipsError = error instanceof AMapException
                    ? errorMessage(((AMapException) error).getErrorCode()) : "地点服务暂时不可用";
            pending.tipsDone = true;
            finish(pending);
        }
    }

    private boolean current(Pending pending) {
        return pending.token == generation;
    }

    private void finish(Pending pending) {
        if (!current(pending) || !pending.districtDone || !pending.tipsDone) return;
        JSONArray places = new JSONArray();
        Map<String, JSONObject> ordered = new LinkedHashMap<>();
        ordered.putAll(pending.districtPlaces);
        for (Map.Entry<String, JSONObject> tip : pending.tipPlaces.entrySet()) {
            ordered.putIfAbsent(tip.getKey(), tip.getValue());
        }
        for (JSONObject place : ordered.values()) {
            if (places.length() >= MAX_RESULTS) break;
            places.put(place);
        }
        String error = null;
        if (places.length() == 0) {
            error = pending.districtError != null ? pending.districtError : pending.tipsError;
        }
        pending.callback.onResult(pending.request, places, error);
    }

    private static void addDistricts(Pending pending, List<DistrictItem> districts) {
        if (districts == null) return;
        for (DistrictItem district : districts) {
            LatLonPoint center = district.getCenter();
            String name = clean(district.getName());
            if (!valid(center) || name.isEmpty()) continue;
            JSONObject place = basePlace(name, districtSubtitle(district), center, zoomFor(district.getLevel()));
            double[] bounds = boundaryBounds(district.districtBoundary());
            if (bounds != null) {
                try {
                    place.put("bounds", new JSONObject()
                            .put("west", bounds[0]).put("south", bounds[1])
                            .put("east", bounds[2]).put("north", bounds[3]));
                } catch (Exception ignored) { }
            }
            pending.districtPlaces.putIfAbsent(key(name, center), place);
        }
    }

    private static void addTips(Pending pending, List<Tip> tips) {
        if (tips == null) return;
        for (Tip tip : tips) {
            LatLonPoint point = tip.getPoint();
            String name = clean(tip.getName());
            if (!valid(point) || name.isEmpty()) continue;
            String address = clean(tip.getAddress());
            String district = clean(tip.getDistrict());
            String subtitle = address.isEmpty() ? district
                    : district.isEmpty() || address.startsWith(district) ? address : district + " · " + address;
            pending.tipPlaces.putIfAbsent(key(name, point), basePlace(name, subtitle, point, 15));
        }
    }

    private static JSONObject basePlace(String name, String subtitle, LatLonPoint point, int zoom) {
        JSONObject place = new JSONObject();
        try {
            place.put("name", name);
            if (!subtitle.isEmpty()) place.put("subtitle", subtitle);
            place.put("lat", point.getLatitude());
            place.put("lng", point.getLongitude());
            place.put("zoom", zoom);
        } catch (Exception ignored) { }
        return place;
    }

    private static String key(String name, LatLonPoint point) {
        return name + '\u0000' + Math.round(point.getLatitude() * 100_000d)
                + ',' + Math.round(point.getLongitude() * 100_000d);
    }

    private static boolean valid(LatLonPoint point) {
        if (point == null) return false;
        double lat = point.getLatitude();
        double lng = point.getLongitude();
        return Double.isFinite(lat) && Double.isFinite(lng)
                && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
    }

    private static String districtSubtitle(DistrictItem district) {
        String level = clean(district.getLevel());
        switch (level) {
            case "country": return "国家或地区";
            case "province": return "省级行政区";
            case "city": return "城市";
            case "district": return "区县";
            case "street": return "街道";
            default: return "行政区域";
        }
    }

    private static int zoomFor(String level) {
        if ("country".equals(level)) return 4;
        if ("province".equals(level)) return 7;
        if ("city".equals(level)) return 10;
        if ("district".equals(level)) return 12;
        return 14;
    }

    private static double[] boundaryBounds(String[] boundaries) {
        if (boundaries == null || boundaries.length == 0) return null;
        double west = Double.POSITIVE_INFINITY;
        double south = Double.POSITIVE_INFINITY;
        double east = Double.NEGATIVE_INFINITY;
        double north = Double.NEGATIVE_INFINITY;
        int count = 0;
        for (String boundary : boundaries) {
            if (boundary == null) continue;
            for (String pair : boundary.split(";")) {
                String[] values = pair.split(",", -1);
                if (values.length != 2) continue;
                try {
                    double lng = Double.parseDouble(values[0]);
                    double lat = Double.parseDouble(values[1]);
                    if (!Double.isFinite(lat) || !Double.isFinite(lng)) continue;
                    west = Math.min(west, lng);
                    south = Math.min(south, lat);
                    east = Math.max(east, lng);
                    north = Math.max(north, lat);
                    count++;
                } catch (NumberFormatException ignored) { }
            }
        }
        return count == 0 ? null : new double[]{west, south, east, north};
    }

    private static String errorMessage(int code) {
        switch (code) {
            case AMapException.CODE_AMAP_INVALID_USER_KEY:
            case AMapException.CODE_AMAP_USERKEY_PLAT_NOMATCH:
            case AMapException.CODE_AMAP_INVALID_USER_SCODE:
            case AMapException.CODE_AMAP_SIGNATURE_ERROR:
                return "高德地图 Key 无效，请在设置中检查";
            case AMapException.CODE_AMAP_ENGINE_CONNECT_TIMEOUT:
            case AMapException.CODE_AMAP_ENGINE_RETURN_TIMEOUT:
            case AMapException.CODE_AMAP_CLIENT_SOCKET_TIMEOUT_EXCEPTION:
            case AMapException.CODE_AMAP_CLIENT_NETWORK_EXCEPTION:
            case AMapException.CODE_AMAP_CLIENT_UNKNOWHOST_EXCEPTION:
                return "网络连接失败，请稍后重试";
            case AMapException.CODE_AMAP_DAILY_QUERY_OVER_LIMIT:
            case AMapException.CODE_AMAP_ACCESS_TOO_FREQUENT:
            case AMapException.CODE_AMAP_IP_QUERY_OVER_LIMIT:
                return "搜索请求过于频繁，请稍后再试";
            default:
                return "地点搜索失败（" + code + "）";
        }
    }

    private static String clean(String value) {
        return value == null ? "" : value.trim();
    }

    private static final class Pending {
        final int token;
        final int request;
        final Callback callback;
        final Map<String, JSONObject> districtPlaces = new LinkedHashMap<>();
        final Map<String, JSONObject> tipPlaces = new LinkedHashMap<>();
        boolean districtDone;
        boolean tipsDone;
        String districtError;
        String tipsError;

        Pending(int token, int request, Callback callback) {
            this.token = token;
            this.request = request;
            this.callback = callback;
        }
    }
}
