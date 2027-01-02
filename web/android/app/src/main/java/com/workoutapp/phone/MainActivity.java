package com.workoutapp.phone;

import android.content.Intent;
import android.os.Bundle;
import android.net.Uri;
import android.view.View;
import android.webkit.WebResourceResponse;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.RenderProcessGoneDetail;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    static final String EXTRA_WORKOUT_ID = "workout_id";
    static final String EXTRA_RETRY = "retry_webview";
    private static volatile boolean resumed;
    private boolean seen;

    static boolean isResumed() {
        return resumed;
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(WorkoutPlugin.class);
        super.onCreate(savedInstanceState);
        // Android sends TRIM_MEMORY_BACKGROUND soon after the app leaves the screen, and WebView answers
        // by dropping every rastered tile unless it pre-rasters offscreen. Returning then showed the
        // plain WebView background for about a second while the whole page was rastered again.
        getBridge().getWebView().getSettings().setOffscreenPreRaster(true);
        // The page answers a pull itself (PullToRefresh.tsx); Android's own stretch under it made two.
        getBridge().getWebView().setOverScrollMode(View.OVER_SCROLL_NEVER);
        AppLook.dress(this, getBridge().getWebView());
        // Match the configured origin so APIs bypass the APK asset server, as in Nutrition.
        final String appHost = Uri.parse(getBridge().getLocalUrl()).getHost();
        getBridge().setWebViewClient(new BridgeWebViewClient(getBridge()) {
            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                return RendererRecovery.handle(MainActivity.this, view);
            }
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (BundledPages.isAppApi(request.getUrl(), appHost)) return null;
                return super.shouldInterceptRequest(view, request);
            }
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return super.shouldOverrideUrlLoading(view, request) || BundledPages.openRedirect(view, request, appHost);
            }
            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                super.onReceivedError(view, request, error);
                if (request.isForMainFrame() && WorkoutOfflineRecoveryActivity.hasSavedWorkout(MainActivity.this)) {
                    startActivity(new Intent(MainActivity.this, WorkoutOfflineRecoveryActivity.class));
                }
            }
        });
    }

    /// A tap on the workout notification while the app is open goes straight to that workout; on
    /// a cold start the app already reopens the saved workout by itself. A running page opens it in
    /// place (app/useWorkoutLinkRequest.ts) so the tap never reloads the app mid-workout; only a
    /// page that does not take the request, such as an error page, is sent to the address.
    @Override
    public void onResume() {
        super.onResume();
        resumed = true;
        WorkoutForegroundService.onActivityVisibilityChanged(this, true);
        // Coming back to a page that is still open: it only tells Android about changes, so a notification
        // refused or lost while it was away returns here. A page just opening tells the whole workout itself.
        if (seen && !WorkoutForegroundService.isRunning()) WorkoutForegroundService.restore(this);
        seen = true;
    }

    @Override
    public void onPause() {
        resumed = false;
        WorkoutForegroundService.onActivityVisibilityChanged(this, false);
        super.onPause();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (getBridge() != null && intent.getBooleanExtra(EXTRA_RETRY, false)) {
            getBridge().getWebView().post(() -> getBridge().getWebView().reload());
            return;
        }
        String workoutId = intent.getStringExtra(EXTRA_WORKOUT_ID);
        if (workoutId == null || workoutId.isEmpty() || getBridge() == null) return;
        String id = JSONObject.quote(workoutId);
        String script = "(function(id){var request=new CustomEvent('workout-open-request',{cancelable:true,detail:{workoutId:id}});"
                + "if(window.dispatchEvent(request))window.location.assign('/?workout='+encodeURIComponent(id));})(" + id + ")";
        getBridge().getWebView().post(() -> getBridge().getWebView().evaluateJavascript(script, null));
    }
}
