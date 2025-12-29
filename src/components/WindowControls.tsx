import React from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";

const WindowControls: React.FC = () => {
  const appWindow = getCurrentWindow();

  const minimizeWindow = () => {
    appWindow.minimize();
  };

  const maximizeWindow = () => {
    appWindow.toggleMaximize();
  };

  const closeWindow = () => {
    appWindow.close();
  };

  return (
    <div style={{ display: "flex", alignItems: "center" }}>
      <button
        className="window-control-btn"
        onClick={minimizeWindow}
        style={{
          width: "46px",
          height: "32px",
          border: "none",
          background: "transparent",
          color: "#fff",
          fontSize: "16px",
          cursor: "pointer",
          display: "flex",
          alignItems: "center",
          justifyContent: "center"
        }}
      >
        ─
      </button>
      <button
        className="window-control-btn"
        onClick={maximizeWindow}
        style={{
          width: "46px",
          height: "32px",
          border: "none",
          background: "transparent",
          color: "#fff",
          fontSize: "16px",
          cursor: "pointer",
          display: "flex",
          alignItems: "center",
          justifyContent: "center"
        }}
      >
        □
      </button>
      <button
        className="window-control-btn close-btn"
        onClick={closeWindow}
        style={{
          width: "46px",
          height: "32px",
          border: "none",
          background: "transparent",
          color: "#fff",
          fontSize: "18px",
          fontWeight: "bold",
          cursor: "pointer",
          display: "flex",
          alignItems: "center",
          justifyContent: "center"
        }}
      >
        ✕
      </button>
    </div>
  );
};

export default WindowControls;
