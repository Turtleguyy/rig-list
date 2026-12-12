"use client";

import { useEffect } from "react";
import { clearSnapshot } from "@/lib/offline/snapshot";

/** On the sign-in screen nobody is signed in: the list kept for offline use goes. */
export function ForgetSavedCopy() {
  useEffect(() => {
    void clearSnapshot();
  }, []);
  return null;
}
