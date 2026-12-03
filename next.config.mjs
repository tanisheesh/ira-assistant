/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Don't advertise the framework in an `X-Powered-By` response header.
  poweredByHeader: false,
  serverExternalPackages: ["@whiskeysockets/baileys", "pino", "nodemailer"],
};

export default nextConfig;
