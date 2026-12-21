"use client";

import React from "react";
import styles from "./AuthVisualPanel.module.css";

export function AuthVisualPanel() {
  return (
    <div className={styles.brandPanel} aria-label="About Veridox">
      <div className={styles.heroCopy}>
        <h2>
          Every client. Every action.
          <br />
          <span>Verified in one ledger.</span>
        </h2>
        <p>
          Isolated client workspaces, connected system telemetry, and
          tamper-evident audit governance.
        </p>
      </div>

      <div className={styles.artworkStage}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/images/veridox-login-artwork.svg"
          alt=""
          className={styles.artworkImage}
        />
      </div>

      <div className={styles.brandFooter}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          className={styles.smallMark}
          src="/images/veridox-icon-dark.svg"
          alt=""
        />
        <span>A Cypraon workspace</span>
      </div>
    </div>
  );
}
