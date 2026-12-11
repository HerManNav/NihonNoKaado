package com.example.japanesecards;

import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.Drawable;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import androidx.core.splashscreen.SplashScreen;
import androidx.core.splashscreen.SplashScreenViewProvider;
import androidx.core.view.WindowCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;

public class MainActivity extends BridgeActivity {
    // Matches :root in styles.css. Android 15+ draws a transparent status bar;
    // the window background supplies the same color behind its inset.
    private static final int APP_BACKGROUND = Color.rgb(247, 246, 242);
    private static final long STARTING_COVER_PAINT_DELAY_MS = 180L;
    private static final long STARTING_COVER_TIMEOUT_MS = 3500L;

    private Drawable startingCover;
    private final Runnable dismissStartingCover = this::removeStartingCover;
    private final View.OnLayoutChangeListener resizeStartingCover =
        (view, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom) -> sizeStartingCover(view);

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        SplashScreen splashScreen = SplashScreen.installSplashScreen(this);
        registerPlugin(DeckExportPlugin.class);
        registerPlugin(DeckSyncBrowserPlugin.class);
        boolean startingFresh = savedInstanceState == null;
        if (startingFresh) observeInitialPage();
        super.onCreate(savedInstanceState);
        getWindow().setBackgroundDrawable(new ColorDrawable(APP_BACKGROUND));
        if (getBridge() != null && getBridge().getWebView() != null) {
            WebView webView = getBridge().getWebView();
            webView.setBackgroundColor(APP_BACKGROUND);
            if (startingFresh) showStartingCover(splashScreen);
        }
        applyStatusBarAppearance();
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            private boolean pending;

            @Override
            public void handleOnBackPressed() {
                if (pending) return;
                if (getBridge() == null || getBridge().getWebView() == null) {
                    fallbackToSystem();
                    return;
                }
                pending = true;
                getBridge().getWebView().evaluateJavascript(
                    "Boolean(window.JapaneseCardsHandleBack && window.JapaneseCardsHandleBack())",
                    handled -> {
                        pending = false;
                        if (!"true".equals(handled)) fallbackToSystem();
                    }
                );
            }

            private void fallbackToSystem() {
                setEnabled(false);
                getOnBackPressedDispatcher().onBackPressed();
                setEnabled(true);
            }
        });
    }

    private void observeInitialPage() {
        bridgeBuilder.addWebViewListener(new WebViewListener() {
            @Override
            public void onPageLoaded(WebView view) {
                if (startingCover == null) return;
                view.postVisualStateCallback(0, new WebView.VisualStateCallback() {
                    @Override
                    public void onComplete(long requestId) {
                        if (startingCover == null) return;
                        getWindow().getDecorView().postOnAnimationDelayed(
                            dismissStartingCover, STARTING_COVER_PAINT_DELAY_MS
                        );
                    }
                });
            }
        });
    }

    private void showStartingCover(SplashScreen splashScreen) {
        View decor = getWindow().getDecorView();
        startingCover = getDrawable(R.drawable.launch_window);
        sizeStartingCover(decor);
        decor.addOnLayoutChangeListener(resizeStartingCover);
        decor.getOverlay().add(startingCover);
        decor.postDelayed(dismissStartingCover, STARTING_COVER_TIMEOUT_MS);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            splashScreen.setOnExitAnimationListener(SplashScreenViewProvider::remove);
        }
    }

    private void sizeStartingCover(View decor) {
        startingCover.setBounds(0, 0, decor.getWidth(), decor.getHeight());
    }

    private void removeStartingCover() {
        if (startingCover == null) return;
        View decor = getWindow().getDecorView();
        decor.removeCallbacks(dismissStartingCover);
        decor.removeOnLayoutChangeListener(resizeStartingCover);
        decor.getOverlay().remove(startingCover);
        startingCover = null;
    }

    @Override
    public void onDestroy() {
        removeStartingCover();
        super.onDestroy();
    }

    @Override
    public void onResume() {
        super.onResume();
        // Capacitor initializes system bars asynchronously during startup.
        getWindow().getDecorView().post(this::applyStatusBarAppearance);
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        getWindow().getDecorView().post(this::applyStatusBarAppearance);
    }

    private void applyStatusBarAppearance() {
        if (Build.VERSION.SDK_INT < 35) getWindow().setStatusBarColor(APP_BACKGROUND);
        WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView())
            .setAppearanceLightStatusBars(true);
    }
}
