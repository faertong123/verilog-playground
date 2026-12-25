import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  base: process.env.GITHUB_ACTIONS ? "/verilog-playground/" : "/",
  plugins: [react()],
  server: { port: 5177 },
  build: { outDir: "dist", emptyOutDir: true },
});
