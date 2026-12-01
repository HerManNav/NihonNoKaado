package com.example.japanesecards;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "DeckSyncBrowser")
public class DeckSyncBrowserPlugin extends Plugin {
    @PluginMethod
    public void open(PluginCall call) {
        String value = call.getString("url");
        Uri url = value == null ? null : Uri.parse(value);
        if (url == null || !"https".equals(url.getScheme()) || !"accounts.google.com".equals(url.getHost())) {
            call.reject("Invalid Google sign-in URL.");
            return;
        }
        try {
            Intent browser = new Intent(Intent.ACTION_VIEW, url).addCategory(Intent.CATEGORY_BROWSABLE);
            getActivity().startActivity(browser);
            call.resolve();
        } catch (ActivityNotFoundException error) {
            call.reject("No browser is available for Google sign-in.", error);
        }
    }
}
