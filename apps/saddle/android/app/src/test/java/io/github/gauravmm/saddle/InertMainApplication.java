package io.github.gauravmm.saddle;

import com.facebook.react.ReactHost;
import java.lang.reflect.Proxy;
import org.robolectric.annotation.Implementation;
import org.robolectric.annotation.Implements;
import org.robolectric.shadows.ShadowApplication;

/**
 * Lets JVM tests use the real application class without loading React Native's
 * native libraries. The React host reports no running instance, which is the
 * state native code already handles before JavaScript starts.
 */
@Implements(className = "io.github.gauravmm.saddle.MainApplication", isInAndroidSdk = false)
public class InertMainApplication extends ShadowApplication {
  @Implementation
  protected void onCreate() {}

  @Implementation
  public ReactHost getReactHost() {
    return (ReactHost) Proxy.newProxyInstance(
        ReactHost.class.getClassLoader(),
        new Class<?>[] {ReactHost.class},
        (proxy, method, args) -> {
          if (method.getName().equals("getCurrentReactContext")) return null;
          throw new UnsupportedOperationException(method.getName());
        });
  }
}
