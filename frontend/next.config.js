/** @type {import('next').NextConfig} */
const { version } = require("./package.json");

const appVersion =
  process.env.APP_VERSION?.trim() ||
  version;

const withSerwist = require("@serwist/next").default({
  swSrc: "src/sw.ts",
  swDest: "public/sw.js",
  disable: process.env.NODE_ENV === "development",
  reloadOnOnline: false,
  register: true,
});

const apiUrl = process.env.API_URL || "http://localhost:8080";

module.exports = withSerwist({
  transpilePackages: ["@uiw/react-md-editor", "@uiw/react-markdown-preview", "@controle-share/shared"],
  output: "standalone",
  images: {
    unoptimized: true,
  },
  cacheMaxMemorySize: 0,
  env: {
    VERSION: appVersion,
  },
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${apiUrl}/api/:path*`,
      },
    ];
  },
});
