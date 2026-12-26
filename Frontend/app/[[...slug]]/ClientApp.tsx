"use client";
import { useEffect } from "react";

let started = false;

/** Starts the app in the browser: src/main.tsx sets up the demo / API discovery, then mounts it in #root. */
export function ClientApp() {
  useEffect(() => {
    if (started) return; // React StrictMode runs effects twice in development
    started = true;
    void import("@/main");
  }, []);
  return <div id="root" />;
}
