import { useEffect, useRef } from "react";
import { useStore } from "../../stores/useStore";
import { LoginScene as LoginSceneImpl } from "./loginBackground";

export default function LoginScene({
  booted,
  onBootComplete,
}: {
  booted: boolean;
  onBootComplete: () => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<LoginSceneImpl | null>(null);
  const cbRef = useRef(onBootComplete);
  useEffect(() => {
    cbRef.current = onBootComplete;
  });
  const dark = useStore((s) => s.dark);
  const bootedRef = useRef(booted);
  bootedRef.current = booted;
  const darkRef = useRef(dark);
  darkRef.current = dark;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const scene = new LoginSceneImpl(container, {
      booted: bootedRef.current,
      dark: darkRef.current,
      onBootComplete: () => cbRef.current(),
    });
    sceneRef.current = scene;
    if (import.meta.env.DEV) {
      (window as unknown as { __loginScene?: LoginSceneImpl }).__loginScene = scene;
    }
    return () => {
      scene.dispose();
      if (import.meta.env.DEV) {
        delete (window as unknown as { __loginScene?: LoginSceneImpl }).__loginScene;
      }
      sceneRef.current = null;
    };
  }, []);

  useEffect(() => {
    sceneRef.current?.setBooted(booted);
  }, [booted]);

  useEffect(() => {
    sceneRef.current?.setDark(dark);
  }, [dark]);

  return <div ref={containerRef} className="absolute inset-0" />;
}
