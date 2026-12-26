package com.workoutapp.phone;

import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;

/// The app's own pages come from the APK, and only its API paths come from the network. Android asks
/// shouldInterceptRequest about the first address of a navigation but not about where a redirect
/// leads, so the redirect that ends a sign-in would load the website's page instead. That page names
/// the scripts of the newest web release, which this APK does not hold, and its opening logo stays up.
final class BundledPages {
    private BundledPages() {}

    static boolean isAppPage(Uri uri, String appHost) {
        return isAppHost(uri, appHost) && !isApi(uri);
    }

    static boolean isAppApi(Uri uri, String appHost) {
        return isAppHost(uri, appHost) && isApi(uri);
    }

    /// Opens a redirect's app page as a navigation of its own, which the APK then answers. Cookies the
    /// redirect set are already stored. The new navigation is not a redirect, so this happens once.
    static boolean openRedirect(WebView view, WebResourceRequest request, String appHost) {
        if (!request.isForMainFrame() || !request.isRedirect() || !isAppPage(request.getUrl(), appHost)) return false;
        view.loadUrl(request.getUrl().toString());
        return true;
    }

    private static boolean isAppHost(Uri uri, String appHost) {
        return "https".equalsIgnoreCase(uri.getScheme()) && appHost.equalsIgnoreCase(uri.getHost());
    }

    private static boolean isApi(Uri uri) {
        String path = uri.getPath();
        return path != null && (path.equals("/api") || path.startsWith("/api/") || path.equals("/health"));
    }
}
