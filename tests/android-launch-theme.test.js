const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');

test('Android cold-start, window, and WebView use the app background', () => {
  const css = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
  const styles = fs.readFileSync(path.join(root, 'android-app/android/app/src/main/res/values/styles.xml'), 'utf8');
  const activity = fs.readFileSync(path.join(root, 'android-app/android/app/src/main/java/com/example/japanesecards/MainActivity.java'), 'utf8');
  const background = /:root\s*\{[^}]*background:\s*(#[\da-f]{6})/i.exec(css)?.[1].toLowerCase();
  assert.equal(background, '#f7f6f2');
  const launch = /<style name="AppTheme\.NoActionBarLaunch\.Base"[^>]*>([\s\S]*?)<\/style>/.exec(styles)?.[1];
  const normal = /<style name="AppTheme\.NoActionBar"[^>]*>([\s\S]*?)<\/style>/.exec(styles)?.[1];
  assert(launch && normal, 'Expected both Android themes');
  assert(launch.includes(`<item name="android:windowBackground">${background}</item>`));
  assert(launch.includes(`<item name="windowSplashScreenBackground">${background}</item>`));
  assert(launch.includes('<item name="postSplashScreenTheme">@style/AppTheme.NoActionBar</item>'));
  assert(normal.includes(`<item name="android:windowBackground">${background}</item>`));
  assert.match(activity, /Color\.rgb\(247, 246, 242\)/);
  assert(activity.indexOf('SplashScreen.installSplashScreen(this)') < activity.indexOf('super.onCreate(savedInstanceState)'));
  assert.match(activity, /webView\.setBackgroundColor\(APP_BACKGROUND\)/);
  assert.match(activity, /startingCover = getDrawable\(R\.drawable\.launch_window\)/);
  assert.match(activity, /decor\.getOverlay\(\)\.add\(startingCover\)/);
  assert.match(activity, /postVisualStateCallback[\s\S]*?postOnAnimationDelayed\(\s*dismissStartingCover,/);
});

test('Android starting windows supply both brand images before the activity draws', () => {
  const res = path.join(root, 'android-app/android/app/src/main/res');
  const base = fs.readFileSync(path.join(res, 'values/styles.xml'), 'utf8');
  const platform = fs.readFileSync(path.join(res, 'values-v31/styles.xml'), 'utf8');
  const compat = fs.readFileSync(path.join(res, 'drawable/launch_window.xml'), 'utf8');
  assert.match(base, /windowSplashScreenAnimatedIcon">@drawable\/launch_kana_stack</);
  assert.match(base, /android:windowBackground">@drawable\/launch_window</);
  assert.match(platform, /android:windowSplashScreenBrandingImage">@drawable\/launch_branding</);
  assert.match(platform, /android:windowSplashScreenBehavior"[^>]*>icon_preferred</);
  assert.match(compat, /launch_kana_stack"[^>]*android:gravity="center"/);
  assert.match(compat, /launch_branding"[^>]*android:gravity="bottom\|center_horizontal"/);
  for (const [file, width, height] of [
    ['launch_kana_stack.png', 1152, 1152],
    ['launch_wordmark.png', 800, 320],
    ['launch_branding.png', 700, 280],
  ]) {
    const png = fs.readFileSync(path.join(res, 'drawable-xxxhdpi', file));
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [width, height]);
  }
});

test('Connected Android tests leave the app installed to preserve its local deck', () => {
  const properties = fs.readFileSync(path.join(root, 'android-app/android/gradle.properties'), 'utf8');
  assert.match(properties, /^android\.injected\.androidTest\.leaveApksInstalledAfterRun=true\r?$/m);
});
