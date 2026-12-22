package io.github.gauravmm.saddle.e2e.screen;

import android.accessibilityservice.AccessibilityServiceInfo;
import android.app.Instrumentation;
import android.app.UiAutomation;
import android.graphics.Rect;
import android.net.LocalServerSocket;
import android.net.LocalSocket;
import android.os.Bundle;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Stays running and answers what is on screen, one JSON line per request line: "active" for the
 * window with input, "keyboard" for the on-screen keyboard. `uiautomator dump` gives the same nodes
 * but takes seconds, because each call starts a runtime and waits for the screen to be idle.
 */
public final class ScreenServer extends Instrumentation {
    private static final String SOCKET = "saddle-e2e-screen";

    private UiAutomation automation;

    @Override
    public void onCreate(Bundle arguments) {
        super.onCreate(arguments);
        start();
    }

    @Override
    public void onStart() {
        automation = getUiAutomation();
        AccessibilityServiceInfo info = automation.getServiceInfo();
        info.flags |= AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS
                | AccessibilityServiceInfo.FLAG_REPORT_VIEW_IDS
                | AccessibilityServiceInfo.FLAG_INCLUDE_NOT_IMPORTANT_VIEWS;
        automation.setServiceInfo(info);
        try (LocalServerSocket server = new LocalServerSocket(SOCKET)) {
            while (true) {
                try (LocalSocket client = server.accept()) {
                    serve(client);
                } catch (IOException disconnected) {
                    // The next client gets a fresh connection.
                }
            }
        } catch (IOException | JSONException error) {
            throw new IllegalStateException(error);
        }
    }

    private void serve(LocalSocket client) throws IOException, JSONException {
        BufferedReader requests =
                new BufferedReader(new InputStreamReader(client.getInputStream(), StandardCharsets.UTF_8));
        OutputStream replies = client.getOutputStream();
        for (String request = requests.readLine(); request != null; request = requests.readLine()) {
            // Cached nodes can be older than what is on screen.
            automation.clearCache();
            JSONArray nodes = new JSONArray();
            collect("keyboard".equals(request) ? keyboard() : automation.getRootInActiveWindow(), nodes);
            replies.write((nodes + "\n").getBytes(StandardCharsets.UTF_8));
            replies.flush();
        }
    }

    private AccessibilityNodeInfo keyboard() {
        for (AccessibilityWindowInfo window : automation.getWindows()) {
            if (window.getType() == AccessibilityWindowInfo.TYPE_INPUT_METHOD) return window.getRoot();
        }
        return null;
    }

    private static void collect(AccessibilityNodeInfo node, JSONArray nodes) throws JSONException {
        if (node == null || !node.isVisibleToUser()) return;
        Rect bounds = new Rect();
        node.getBoundsInScreen(bounds);
        nodes.put(new JSONObject()
                .put("id", text(node.getViewIdResourceName()))
                .put("text", text(node.getText()))
                .put("label", text(node.getContentDescription()))
                .put("class", text(node.getClassName()))
                .put("focused", node.isFocused())
                .put("selected", node.isSelected())
                .put("bounds", new JSONArray()
                        .put(bounds.left).put(bounds.top).put(bounds.right).put(bounds.bottom)));
        for (int index = 0; index < node.getChildCount(); index++) collect(node.getChild(index), nodes);
    }

    private static String text(CharSequence value) {
        return value == null ? "" : value.toString();
    }
}
