package io.github.gauravmm.saddle.e2e.screen;

import android.accessibilityservice.AccessibilityServiceInfo;
import android.app.Instrumentation;
import android.app.UiAutomation;
import android.graphics.Rect;
import android.net.LocalServerSocket;
import android.net.LocalSocket;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.InputDevice;
import android.view.MotionEvent;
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
 * "double-tap X Y GAP_MS" taps twice and answers when both taps have been delivered.
 */
public final class ScreenServer extends Instrumentation {
    private static final String SOCKET = "saddle-e2e-screen";

    private static final long TAP_MS = 40;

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
            if (request.startsWith("double-tap ")) {
                String[] words = request.split(" ");
                doubleTap(Integer.parseInt(words[1]), Integer.parseInt(words[2]), Integer.parseInt(words[3]));
                replies.write("done\n".getBytes(StandardCharsets.UTF_8));
                replies.flush();
                continue;
            }
            // Cached nodes can be older than what is on screen.
            automation.clearCache();
            JSONArray nodes = new JSONArray();
            collect("keyboard".equals(request) ? keyboard() : automation.getRootInActiveWindow(), nodes);
            replies.write((nodes + "\n").getBytes(StandardCharsets.UTF_8));
            replies.flush();
        }
    }

    /** The events carry the intended times, so the app sees this gap even when injecting them is slow. */
    private void doubleTap(int x, int y, int gapMs) {
        long start = SystemClock.uptimeMillis();
        for (long down = start; down <= start + gapMs; down += gapMs) {
            touch(MotionEvent.ACTION_DOWN, down, down, x, y);
            touch(MotionEvent.ACTION_UP, down, down + TAP_MS, x, y);
        }
    }

    private void touch(int action, long down, long time, int x, int y) {
        SystemClock.sleep(Math.max(0, time - SystemClock.uptimeMillis()));
        MotionEvent event = MotionEvent.obtain(down, time, action, x, y, 0);
        event.setSource(InputDevice.SOURCE_TOUCHSCREEN);
        if (!automation.injectInputEvent(event, true)) throw new IllegalStateException("Android refused a touch");
        event.recycle();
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
