import { useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import { idleSessionTimeoutMs } from "@/lib/idleSessionConfig";

const ACTIVITY_EVENTS: (keyof WindowEventMap)[] = ["pointerdown", "keydown", "touchstart"];

/**
 * Signs out after a period with no pointer/keyboard/touch activity while a session exists.
 */
export function useIdleSessionTimeout(): void {
  useEffect(() => {
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    let lastActivityAt = Date.now();
    let signingOut = false;
    let active = false;

    const clearTimer = () => {
      if (timeoutId !== undefined) {
        clearTimeout(timeoutId);
        timeoutId = undefined;
      }
    };

    const scheduleExpiry = () => {
      clearTimer();
      const limit = idleSessionTimeoutMs();
      const remaining = limit - (Date.now() - lastActivityAt);
      timeoutId = setTimeout(() => {
        void expireSession();
      }, Math.max(0, remaining));
    };

    const recordActivity = () => {
      lastActivityAt = Date.now();
      if (active) scheduleExpiry();
    };

    const expireSession = async () => {
      if (signingOut) return;
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session) return;

      const limit = idleSessionTimeoutMs();
      if (Date.now() - lastActivityAt < limit) {
        scheduleExpiry();
        return;
      }

      signingOut = true;
      clearTimer();
      stopListening();
      try {
        await supabase.auth.signOut();
      } catch {
        /* still redirect */
      }
      window.location.assign("/login");
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible" && active) {
        if (Date.now() - lastActivityAt >= idleSessionTimeoutMs()) {
          void expireSession();
        } else {
          scheduleExpiry();
        }
      }
    };

    const startListening = () => {
      if (active) return;
      active = true;
      lastActivityAt = Date.now();
      for (const event of ACTIVITY_EVENTS) {
        window.addEventListener(event, recordActivity, { passive: true, capture: true });
      }
      document.addEventListener("visibilitychange", onVisibility);
      scheduleExpiry();
    };

    const stopListening = () => {
      if (!active) return;
      active = false;
      clearTimer();
      for (const event of ACTIVITY_EVENTS) {
        window.removeEventListener(event, recordActivity, { capture: true });
      }
      document.removeEventListener("visibilitychange", onVisibility);
    };

    const syncSession = async () => {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (session) startListening();
      else stopListening();
    };

    void syncSession();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session) startListening();
      else {
        signingOut = false;
        stopListening();
      }
    });

    return () => {
      subscription.unsubscribe();
      stopListening();
    };
  }, []);
}