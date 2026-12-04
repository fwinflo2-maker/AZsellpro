"use client";

import { useState, type CSSProperties } from "react";
import { useRouter } from "next/navigation";
import SplashScreen from "@/components/boot/SplashScreen";
import { setBootScenario, type BootScenario } from "@/lib/platform";
import fr from "@/i18n/fr.json";

const D = fr.boot.demo;

export default function SplashDemo() {
  const router = useRouter();
  const [runId, setRunId] = useState(0);
  const [scenario, setScenario] = useState<BootScenario>("online");
  const [reduced, setReduced] = useState(false);

  const launch = (s: BootScenario) => {
    setBootScenario(s);
    setScenario(s);
    setRunId((k) => k + 1);
  };

  return (
    <div style={{ minHeight: "100vh", background: "#050B18" }}>
      <div
        style={{
          position: "fixed",
          top: 0,
          left: 0,
          right: 0,
          zIndex: 10000,
          display: "flex",
          flexWrap: "wrap",
          gap: 8,
          alignItems: "center",
          padding: "10px 14px",
          background: "rgb(5 11 24 / 92%)",
          borderBottom: "1px solid rgb(0 229 255 / 20%)",
          fontFamily: "monospace",
          fontSize: 12,
        }}
      >
        <strong style={{ color: "#00E5FF", letterSpacing: 2, marginRight: 8 }}>{D.title}</strong>
        <button onClick={() => launch(scenario)} style={btn(scenario === "online")}>{D.replay}</button>
        <button onClick={() => launch("online")} style={btn(scenario === "online")}>{D.online}</button>
        <button onClick={() => launch("offline")} style={btn(scenario === "offline")}>{D.offline}</button>
        <button onClick={() => launch("error")} style={btn(scenario === "error")}>{D.error}</button>
        <button onClick={() => setReduced((r) => !r)} style={btn(reduced)}>
          {D.reducedMotion}{reduced ? " ✓" : ""}
        </button>
        <span style={{ color: "#5f7ca0", marginLeft: "auto" }}>
          scénario : {scenario}
        </span>
      </div>

      <SplashScreen
        key={runId}
        forceReducedMotion={reduced}
        onComplete={() => router.replace("/connexion")}
      />
    </div>
  );
}

function btn(active: boolean): CSSProperties {
  return {
    padding: "6px 12px",
    fontFamily: "monospace",
    fontSize: 11,
    letterSpacing: 1,
    cursor: "pointer",
    border: `1px solid ${active ? "#00E5FF" : "rgb(0 229 255 / 25%)"}`,
    color: active ? "#00E5FF" : "#5f7ca0",
    background: active ? "rgb(0 229 255 / 10%)" : "transparent",
  };
}
