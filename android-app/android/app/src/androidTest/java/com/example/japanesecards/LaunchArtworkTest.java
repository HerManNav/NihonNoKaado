package com.example.japanesecards;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Rect;
import android.graphics.drawable.LayerDrawable;
import android.os.Build;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class LaunchArtworkTest {
    private final Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();

    @Test
    public void launchArtworkKeepsTheLogoCenteredAndTheWordmarkAtTheBottom() {
        int width = dp(400);
        int height = dp(800);
        LayerDrawable artwork = (LayerDrawable) context.getDrawable(R.drawable.launch_window);
        artwork.setBounds(0, 0, width, height);

        Rect logo = artwork.getDrawable(1).getBounds();
        Rect wordmark = artwork.getDrawable(2).getBounds();
        assertEquals(width / 2, logo.centerX(), 1);
        assertEquals(height / 2, logo.centerY(), 1);
        assertEquals(dp(288), logo.width(), 1);
        assertEquals(width / 2, wordmark.centerX(), 1);
        assertEquals(height - dp(100), wordmark.centerY(), 1);
        assertEquals(dp(Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? 200 : 280), wordmark.width(), 1);

        Bitmap frame = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
        artwork.draw(new Canvas(frame));
        assertEquals(Color.rgb(247, 246, 242), frame.getPixel(0, 0));
    }

    @Test
    public void systemBrandingUsesTheHarukazeWordmarkPixels() {
        BitmapFactory.Options options = new BitmapFactory.Options();
        options.inScaled = false;
        Bitmap original = BitmapFactory.decodeResource(context.getResources(), R.drawable.launch_wordmark, options);
        Bitmap branding = BitmapFactory.decodeResource(context.getResources(), R.drawable.launch_branding, options);
        assertEquals(700, branding.getWidth());
        assertEquals(280, branding.getHeight());

        int[] expected = new int[700 * 280];
        int[] actual = new int[expected.length];
        original.getPixels(expected, 0, 700, 50, 20, 700, 280);
        branding.getPixels(actual, 0, 700, 0, 0, 700, 280);
        assertArrayEquals(expected, actual);
    }

    private int dp(int value) {
        return Math.round(value * context.getResources().getDisplayMetrics().density);
    }
}
