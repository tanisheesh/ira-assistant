/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  serverExternalPackages: ["@whiskeysockets/baileys", "pino", "nodemailer"],
};

export default nextConfig;
