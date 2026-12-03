"use client";

import { Download, LogOut, QrCode, RefreshCw, Unplug } from "lucide-react";
import { DashboardState } from "@/lib/dashboard-state";

interface SetupSessionSectionProps {
  data: DashboardState;
  ownerEmail: string | null;
  syncBusy: boolean;
  awaitingQr: boolean;
  onConnectWhatsApp: () => void;
  onDisconnectWhatsApp: () => void;
  onCancelPairing: () => void;
  onExportBackup: () => Promise<unknown>;
  onLogout: () => Promise<unknown>;
}

/** WhatsApp pairing (QR), backup export and web sign-out. */
export function SetupSessionSection({
  data,
  ownerEmail,
  syncBusy,
  awaitingQr,
  onConnectWhatsApp,
  onDisconnectWhatsApp,
  onCancelPairing,
  onExportBackup,
  onLogout,
}: SetupSessionSectionProps) {
  return (
    <section className="p-4 sm:p-6 space-y-4">
      {(() => {
        const waState = data.workerStatus.state;
        const qrUrl = data.workerStatus.qrDataUrl;
        const linkedNumber = data.workerStatus.ownerJid?.split("@")[0];
        const isWaConnected = waState === "connected";
        const isQrReady = !isWaConnected && waState === "qr_ready" && Boolean(qrUrl);
        const isConnecting =
          !isWaConnected && !isQrReady && (waState === "connecting" || awaitingQr);

        return (
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span
                    aria-hidden="true"
                    className={`h-2 w-2 rounded-full shrink-0 ${
                      isWaConnected
                        ? "bg-emerald-400"
                        : isQrReady || isConnecting
                          ? "bg-accent"
                          : "bg-zinc-500"
                    }`}
                  />
                  <span className="text-sm font-medium text-ink">WhatsApp Session</span>
                </div>
                <p className="text-xs text-ink-muted mt-0.5 break-words">
                  {isWaConnected
                    ? `Connected as ${[data.workerStatus.ownerName, linkedNumber && `(${linkedNumber})`].filter(Boolean).join(" ") || "the linked account"}.`
                    : isQrReady
                      ? "Scan the QR code below in WhatsApp → Linked Devices → Link a Device."
                      : isConnecting
                        ? "Generating a fresh WhatsApp QR code..."
                        : "Not linked. Connect WhatsApp to start syncing chats and replies."}
                </p>
              </div>

              {isWaConnected ? (
                <button
                  type="button"
                  disabled={syncBusy}
                  onClick={onDisconnectWhatsApp}
                  className="w-full sm:w-auto h-10 sm:h-8 px-3 rounded-md border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 shrink-0 whitespace-nowrap"
                >
                  <Unplug className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Disconnect</span>
                </button>
              ) : isQrReady || isConnecting ? (
                <button
                  type="button"
                  disabled={syncBusy}
                  onClick={onCancelPairing}
                  className="w-full sm:w-auto h-10 sm:h-8 px-3 rounded-md border border-white/[0.12] bg-surface hover:bg-surface-hover text-ink-secondary hover:text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 shrink-0 whitespace-nowrap"
                >
                  <span>Cancel</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={syncBusy}
                  onClick={onConnectWhatsApp}
                  className="w-full sm:w-auto h-10 sm:h-8 px-3.5 rounded-md bg-ink hover:bg-accent text-canvas text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 shrink-0 whitespace-nowrap"
                >
                  <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Connect WhatsApp</span>
                </button>
              )}
            </div>

            {isConnecting ? (
              <div className="rounded-lg border border-white/[0.08] bg-surface p-4 flex items-center gap-3 text-xs font-mono text-ink-secondary">
                <RefreshCw
                  className="h-4 w-4 text-accent animate-spin shrink-0"
                  aria-hidden="true"
                />
                <span>Requesting fresh QR code from WhatsApp...</span>
              </div>
            ) : null}

            {isQrReady && qrUrl ? (
              <div className="rounded-lg border border-accent/35 bg-surface p-4 flex flex-col items-center text-center gap-3">
                <div className="bg-white p-3 rounded-lg">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={qrUrl} alt="WhatsApp QR Code" className="w-44 h-44" />
                </div>
                <div className="space-y-1">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-accent">
                    Waiting for scan...
                  </p>
                  <p className="text-xs text-ink-secondary">
                    Open WhatsApp → Linked Devices → Link a Device
                  </p>
                </div>
              </div>
            ) : null}
          </div>
        );
      })()}

      <div className="pt-4 border-t border-white/[0.06] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-sm font-medium text-ink">Export Ira Backup</div>
          <p className="text-xs text-ink-muted mt-0.5">
            Download memories, dossiers, reminders, tasks &amp; Voice DNA as JSON.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void onExportBackup()}
          className="w-full sm:w-auto h-10 sm:h-8 px-3 rounded-md border border-white/[0.12] bg-surface hover:bg-surface-hover text-ink text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
        >
          <Download className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
          <span>Export JSON</span>
        </button>
      </div>

      <div className="pt-4 border-t border-white/[0.06] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="font-mono text-[10px] uppercase tracking-wider text-ink-muted">
            Dashboard Owner Session
          </div>
          <div className="text-sm font-medium text-ink truncate mt-0.5">
            {ownerEmail ?? data.ownerEmail ?? "—"}
          </div>
        </div>
        <button
          type="button"
          onClick={() => void onLogout()}
          className="w-full sm:w-auto h-10 sm:h-8 px-3 rounded-md border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
        >
          <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Sign out web</span>
        </button>
      </div>
    </section>
  );
}
