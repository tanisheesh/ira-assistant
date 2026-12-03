/** Prominent QR prompt shown above every tab (except Setup) while WhatsApp waits to be linked. */
export function WhatsAppQrBanner({ qrDataUrl }: { qrDataUrl: string }) {
  return (
    <div className="border-b border-[#E8925A]/30 bg-[#141417] px-4 sm:px-6 py-4 flex flex-col sm:flex-row items-center gap-4 sm:gap-5 shrink-0">
      <div className="bg-white p-2.5 rounded-lg shrink-0">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={qrDataUrl} alt="WhatsApp QR Code" className="w-36 h-36" />
      </div>
      <div className="space-y-1 text-center sm:text-left">
        <p className="font-mono text-[10px] uppercase tracking-wider text-[#E8925A]">
          Link WhatsApp
        </p>
        <h2 className="text-base font-semibold text-[#F5F4F0]">
          Scan once to connect Ira &amp; sync A-to-Z history
        </h2>
        <p className="text-xs text-[#B4B2AC]">
          WhatsApp → Linked Devices → Link a Device. Auth &amp; contacts persist in Redis.
        </p>
      </div>
    </div>
  );
}
