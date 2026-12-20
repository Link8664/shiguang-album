package cn.shiguang.iosroads;

import btools.mapaccess.PhysicalFile;
import btools.router.OsmNodeNamed;
import btools.router.OsmPathElement;
import btools.router.OsmTrack;
import btools.router.RoutingContext;
import btools.router.RoutingEngine;

import java.io.File;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Native entry points for the same offline BRouter engine used on Android. */
public final class RouteBridge {
    private static final int LOOKUP_VERSION = 11;
    private static final long MAX_TILE_BYTES = 512L * 1024 * 1024;
    private static final int MAX_ROUTE_POINTS = 256;
    private volatile boolean cancelled;
    private volatile RoutingEngine engine;

    public static String validateTile(String path) {
        try {
            File file = new File(path);
            if (!file.isFile() || file.length() < 200 || file.length() > MAX_TILE_BYTES) {
                throw new IOException("路网文件大小异常");
            }
            if (PhysicalFile.checkVersionIntegrity(file) != LOOKUP_VERSION) {
                throw new IOException("路网版本不匹配，需要版本 " + LOOKUP_VERSION);
            }
            try (RandomAccessFile data = new RandomAccessFile(file, "r")) {
                long previous = 200;
                for (int i = 0; i < 25; i++) {
                    long index = data.readLong() & 0x0000ffffffffffffL;
                    if (index < previous || index > file.length()) throw new IOException("路网索引损坏");
                    previous = index;
                }
            }
            String integrity = PhysicalFile.checkFileIntegrity(file);
            return integrity == null ? null : cleanMessage(integrity, "路网校验失败");
        } catch (OutOfMemoryError memory) {
            return "设备内存不足，无法校验路网文件";
        } catch (Throwable failure) {
            return cleanMessage(failure.getMessage(), "路网校验失败");
        }
    }

    public void cancel() {
        cancelled = true;
        RoutingEngine running = engine;
        if (running != null) running.terminate();
    }

    public String route(String segments, String profiles, String profile,
                        double fromLat, double fromLon, double toLat, double toLon) {
        try {
            if (cancelled) return unavailable("路线计算已取消");
            double[] from = {fromLat, fromLon}, to = {toLat, toLon};
            if (!valid(from) || !valid(to) || !(profile.equals("foot") || profile.equals("car"))) {
                return unavailable("路线参数无效");
            }
            double direct = distance(from, to);
            if (direct < 1 || direct > 100_000) return unavailable("路段长度超出离线路由范围");
            RoutingContext context = new RoutingContext();
            context.localFunction = new File(profiles, profile.equals("foot") ? "hiking-mountain.brf" : "car-vario.brf").getAbsolutePath();
            context.memoryclass = 64;
            List<OsmNodeNamed> waypoints = new ArrayList<>();
            waypoints.add(waypoint("from", from));
            waypoints.add(waypoint("to", to));
            RoutingEngine running = new RoutingEngine(null, null, new File(segments), waypoints, context);
            running.quite = true;
            engine = running;
            if (cancelled) running.terminate();
            running.doRun(25_000L);
            if (cancelled) return unavailable("路线计算已取消");
            String error = running.getErrorMessage();
            if (error != null) return engineFailure(error);
            OsmTrack track = running.getFoundTrack();
            if (track == null || track.nodes == null || track.nodes.size() < 2 || track.nodes.size() > 400_000) {
                return unavailable("没有找到可用的离线路线");
            }

            List<double[]> points = new ArrayList<>();
            for (OsmPathElement node : track.nodes) {
                double[] point = {node.getILat() / 1_000_000d - 90d,
                        wrapLongitude(node.getILon() / 1_000_000d - 180d)};
                if (valid(point)) points.add(point);
            }
            if (points.size() < 2) return unavailable("没有找到可用的离线路线");
            double[] first = points.get(0), last = points.get(points.size() - 1);
            if (distance(from, last) + distance(to, first) < distance(from, first) + distance(to, last)) {
                Collections.reverse(points);
            }
            double snapLimit = profile.equals("foot") ? 1_000d : 2_000d;
            if (distance(from, points.get(0)) > snapLimit || distance(to, points.get(points.size() - 1)) > snapLimit) {
                return unavailable("起点或终点距离可通行路网过远");
            }
            points.add(0, from);
            points.add(to);
            List<double[]> unique = new ArrayList<>();
            double length = 0;
            for (double[] point : points) {
                if (unique.isEmpty()) unique.add(point);
                else {
                    double span = distance(unique.get(unique.size() - 1), point);
                    if (span > 0.2d) { length += span; unique.add(point); }
                }
            }
            if (unique.size() < 2 || length > Math.max(direct * 8d, direct + 100_000d)) {
                return unavailable("离线路线绕行距离异常");
            }
            List<double[]> simplified = simplify(unique);
            StringBuilder json = new StringBuilder("{\"status\":\"ready\",\"distanceMeters\":").append(length).append(",\"points\":[");
            for (int i = 0; i < simplified.size(); i++) {
                if (i > 0) json.append(',');
                double[] point = simplified.get(i);
                json.append('[').append(point[0]).append(',').append(point[1]).append(']');
            }
            return json.append("]}").toString();
        } catch (OutOfMemoryError memory) {
            return unavailable("设备内存不足，无法完成离线路线计算");
        } catch (Throwable failure) {
            return unavailable(cleanMessage(failure.getMessage(), "离线路线计算失败"));
        } finally {
            engine = null;
        }
    }

    private static OsmNodeNamed waypoint(String name, double[] point) {
        OsmNodeNamed node = new OsmNodeNamed();
        node.name = name;
        node.ilon = 180_000_000 + (int) Math.round(point[1] * 1_000_000d);
        node.ilat = 90_000_000 + (int) Math.round(point[0] * 1_000_000d);
        return node;
    }

    private static List<double[]> simplify(List<double[]> points) {
        if (points.size() <= MAX_ROUTE_POINTS) return points;
        double low = 0d, high = 100_000d;
        List<double[]> best = points;
        for (int i = 0; i < 24; i++) {
            double tolerance = (low + high) / 2d;
            List<double[]> candidate = douglasPeucker(points, tolerance);
            if (candidate.size() > MAX_ROUTE_POINTS) low = tolerance;
            else { high = tolerance; best = candidate; }
        }
        if (best.size() <= MAX_ROUTE_POINTS) return best;
        List<double[]> capped = new ArrayList<>();
        for (int i = 0; i < MAX_ROUTE_POINTS; i++) {
            capped.add(points.get((int) Math.round(i * (points.size() - 1d) / (MAX_ROUTE_POINTS - 1d))));
        }
        return capped;
    }

    private static List<double[]> douglasPeucker(List<double[]> points, double tolerance) {
        boolean[] keep = new boolean[points.size()];
        keep[0] = keep[points.size() - 1] = true;
        ArrayDeque<int[]> stack = new ArrayDeque<>();
        stack.push(new int[]{0, points.size() - 1});
        while (!stack.isEmpty()) {
            int[] range = stack.pop();
            double max = -1d;
            int chosen = -1;
            for (int i = range[0] + 1; i < range[1]; i++) {
                double span = segmentDistance(points.get(i), points.get(range[0]), points.get(range[1]));
                if (span > max) { max = span; chosen = i; }
            }
            if (chosen >= 0 && max > tolerance) {
                keep[chosen] = true;
                stack.push(new int[]{range[0], chosen});
                stack.push(new int[]{chosen, range[1]});
            }
        }
        List<double[]> result = new ArrayList<>();
        for (int i = 0; i < points.size(); i++) if (keep[i]) result.add(points.get(i));
        return result;
    }

    private static double segmentDistance(double[] point, double[] start, double[] end) {
        double scale = 111_320d * Math.cos(Math.toRadians((start[0] + end[0] + point[0]) / 3d));
        double ex = wrapLongitude(end[1] - start[1]) * scale;
        double ey = (end[0] - start[0]) * 111_320d;
        double px = wrapLongitude(point[1] - start[1]) * scale;
        double py = (point[0] - start[0]) * 111_320d;
        double denominator = ex * ex + ey * ey;
        double t = denominator == 0d ? 0d : Math.max(0d, Math.min(1d, (px * ex + py * ey) / denominator));
        return Math.hypot(px - t * ex, py - t * ey);
    }

    private static double distance(double[] first, double[] second) {
        double lat1 = Math.toRadians(first[0]), lat2 = Math.toRadians(second[0]);
        double dp = (lat2 - lat1) / 2d;
        double dl = Math.toRadians(wrapLongitude(second[1] - first[1])) / 2d;
        double a = Math.sin(dp) * Math.sin(dp) + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dl) * Math.sin(dl);
        return 12_742_000d * Math.asin(Math.sqrt(Math.min(1, Math.max(0, a))));
    }

    private static double wrapLongitude(double longitude) {
        double value = (longitude + 180d) % 360d;
        return (value < 0d ? value + 360d : value) - 180d;
    }

    private static boolean valid(double[] point) {
        return Double.isFinite(point[0]) && Double.isFinite(point[1]) && Math.abs(point[0]) <= 90d && Math.abs(point[1]) <= 180d;
    }

    private static String engineFailure(String error) {
        Matcher matcher = Pattern.compile("(?:datafile |file )([EW][0-9]{1,3}_[NS][0-9]{1,2}\\.rd5)(?: not found)?").matcher(error);
        List<String> missing = new ArrayList<>();
        while (matcher.find()) if (!missing.contains(matcher.group(1))) missing.add(matcher.group(1));
        if (missing.isEmpty()) return unavailable(cleanMessage(error, "没有找到可用的离线路线"));
        StringBuilder json = new StringBuilder("{\"status\":\"missing\",\"missing\":[");
        for (int i = 0; i < missing.size(); i++) {
            if (i > 0) json.append(',');
            json.append(quote(missing.get(i)));
        }
        return json.append("]}").toString();
    }

    private static String unavailable(String message) {
        return "{\"status\":\"unavailable\",\"message\":" + quote(message) + "}";
    }

    private static String cleanMessage(String message, String fallback) {
        if (message == null || message.trim().isEmpty()) return fallback;
        message = message.replaceAll("[/\\\\][^ ]+", "路网文件");
        return message.substring(0, Math.min(240, message.length()));
    }

    private static String quote(String value) {
        StringBuilder json = new StringBuilder("\"");
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            if (c == '"' || c == '\\') json.append('\\').append(c);
            else json.append(c < 0x20 ? ' ' : c);
        }
        return json.append('"').toString();
    }
}
