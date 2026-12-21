"use client";

import { SessionProvider } from "next-auth/react";
import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { ThemeInitializer } from "./ThemeInitializer";
import { AnalyticsTracker } from "../AnalyticsTracker";

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  useEffect(() => {
    if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator)
      navigator.serviceWorker.register("/sw.js").catch(() => {});
  }, []);
  if (path === "/") return children;
  return (
    <SessionProvider>
      <ThemeInitializer />
      <AnalyticsTracker />
      {children}
    </SessionProvider>
  );
}
