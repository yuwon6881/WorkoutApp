package com.workoutapp.phone;

import static org.junit.Assert.*;

import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import java.util.Collections;
import java.util.Map;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.Shadows;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 36)
public class BundledPagesTest {
    private static final String HOST = "workout.example";
    private static final String ORIGIN = "https://" + HOST;
    private WebView view;

    @Before public void createView() { view = new WebView(RuntimeEnvironment.getApplication()); }

    @Test public void signInReturnsToThePageInTheApk() {
        assertOpensFromTheApk(ORIGIN + "/");
        assertOpensFromTheApk(ORIGIN + "/?central_error=access_denied");
        assertOpensFromTheApk(ORIGIN + "/settings?central_error=connection_changed");
    }

    @Test public void theRestOfTheSignInKeepsItsOwnRedirects() {
        assertLeftAlone(redirect(ORIGIN + "/api/auth/central/callback?code=a&state=b"));
        assertLeftAlone(redirect("https://sign-in.example/connect/authorize?client_id=workout"));
        assertLeftAlone(redirect("http://" + HOST + "/"));
    }

    @Test public void anOrdinaryNavigationIsNotStartedAgain() {
        assertLeftAlone(new Request(ORIGIN + "/", true, false));
        assertLeftAlone(new Request(ORIGIN + "/", false, true));
    }

    @Test public void onlyApiAndHealthPathsUseTheNetwork() {
        for (String path : new String[] { "/api", "/api/bootstrap/launch", "/health" })
            assertTrue(path, BundledPages.isAppApi(Uri.parse(ORIGIN + path), HOST));
        for (String path : new String[] { "/", "/settings", "/apiary", "/assets/index-a1.js" })
            assertFalse(path, BundledPages.isAppApi(Uri.parse(ORIGIN + path), HOST));
        assertFalse(BundledPages.isAppApi(Uri.parse("https://sign-in.example/api/"), HOST));
    }

    private void assertOpensFromTheApk(String url) {
        assertTrue(url, BundledPages.openRedirect(view, redirect(url), HOST));
        assertEquals(url, Shadows.shadowOf(view).getLastLoadedUrl());
    }

    private void assertLeftAlone(Request request) {
        assertFalse(request.url, BundledPages.openRedirect(view, request, HOST));
        assertNull(request.url, Shadows.shadowOf(view).getLastLoadedUrl());
    }

    private static Request redirect(String url) { return new Request(url, true, true); }

    private static final class Request implements WebResourceRequest {
        final String url;
        private final boolean mainFrame;
        private final boolean redirect;

        Request(String url, boolean mainFrame, boolean redirect) {
            this.url = url;
            this.mainFrame = mainFrame;
            this.redirect = redirect;
        }

        @Override public Uri getUrl() { return Uri.parse(url); }
        @Override public boolean isForMainFrame() { return mainFrame; }
        @Override public boolean isRedirect() { return redirect; }
        @Override public boolean hasGesture() { return false; }
        @Override public String getMethod() { return "GET"; }
        @Override public Map<String, String> getRequestHeaders() { return Collections.emptyMap(); }
    }
}
